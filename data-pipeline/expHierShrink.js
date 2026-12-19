// data-pipeline/expHierShrink.js
//
// Hierarchical shrinkage experiment (Phase 1, Track C): the shipped
// serve-stat derivation either does not shrink at all (the stored `ana`
// probability is shrinkC=0 - see experiments.js precompute) or, in the
// trialled variant, shrinks every player's p1-p6 toward the per-surface
// TOUR MEAN with one hand-set constant (lib/probabilities.js
// deriveProbabilities shrinkC, variants 200/400/800 in experiments.js;
// changelog: "trialed and rejected for no measurable gain").
//
// Candidate: two-level empirical-Bayes shrinkage (lib/hierShrink.js).
// A player's raw rates shrink toward their SURFACE x AGE-BAND mean,
// which itself shrinks toward the surface tour mean. Prior strength
// (tau^2 per component) is estimated by method of moments, and ALL
// priors for a fold are estimated only from player observations in
// strictly earlier folds. Ages are the eval cases' age1/age2 (age at
// the match date, from the cached profile birthdays at precompute
// time); a missing age would collapse that player to the tour-mean
// prior - in these caches ages are present for 100% of cases on both
// tours, so the fallback never fires in the gate (verified in the
// report).
//
// A/B isolation: baseline and candidate share the same raw rates, the
// same per-component EB weights, and the same analytic matchProb. The
// ONLY difference is the prior target: surface tour mean (baseline,
// the current shrinkage design) vs surface x age-band hierarchy
// (candidate). The stored `ana` (no shrinkage) and the recomputed raw
// probabilities are reported as references.
//
// Identity discipline (PR #36 lesson): eval cases are resolved through
// the raw cache by match id, unresolvable ids are dropped and counted,
// and cases are deduped to one row per unordered pair per day.
//
// Gate: walk-forward by quarter (evalCore foldKey). A fold is scored
// only once at least 150 earlier cases exist to estimate priors from.
// A change ships only if it does not hurt on clean walk-forward
// windows; the bar is improvement on two consecutive clean windows on
// the deduped record. Thin-data subset: rows where the thinner player
// (by prior matches on the match surface, strictly before the case)
// has <= THIN_MAX prior surface matches.
//
// RESULT (2026-12-19): REJECTED at the gate on both tours. Against the
// tour-mean EB baseline on identical rows (the A/B isolates the prior
// target): ATP OOF n=3,762 LL 0.6669 -> 0.6667 (delta -0.0002) but hurt
// in 2024Q4 (+0.0010), 2025Q2 (+0.0003) and 2026Q3 (+0.0113, n=15);
// WTA OOF n=1,071 LL 0.6662 -> 0.6671 (delta +0.0009, hurts pooled),
// hurt on clay (+0.0023) and grass (+0.0027) and in five of nine folds.
// Thin-data subset (thinner player <=10 prior matches on the surface):
// ATP n=310 improves 0.6729 -> 0.6701, WTA n=37 hurts 0.6810 -> 0.6816 -
// the thin benefit is one tour only. Both shrinkage variants also lose
// to the unshrunk recomputed rates (ATP 0.6614, WTA 0.6588) and to the
// stored `ana`, which is why the shipped model carries shrinkC=0: the
// age-band means sit within ~0.01-0.02 of the surface tour means, so
// the hierarchy adds a level without adding signal. Kept in the repo
// as a documented negative result; do not re-run without a new
// mechanism (e.g. priors from a wider player pool than the roster, or
// shrinkage applied to a less decay-dominated rate estimate).
//
// Usage:
//   HIER_RAW_ROOT=~/workspace/smash-react-inspect/data-pipeline/raw \
//   HIER_OUT=~/workspace/smash-phase1/track-c/gate_results.json \
//     node data-pipeline/expHierShrink.js [atp|wta|all]
const fs = require('fs');
const path = require('path');
const { emptyAgg, accumulateMatch, deriveTourAverages } = require('./lib/probabilities');
const { matchProb } = require('./lib/analyticProb');
const { foldKey, logLoss } = require('./lib/evalCore');
const HS = require('./lib/hierShrink');

const RAW_ROOT = process.env.HIER_RAW_ROOT || path.join(__dirname, 'raw');
const OUT = process.env.HIER_OUT || null;
const HALF_LIFE = { hard: 270, clay: 365, grass: 270 };
const SURFACE_DISPLAY = { hard: 'Hard', clay: 'Clay', grass: 'Grass' };
const MIN_TRAIN_CASES = 150;
const THIN_MAX = 10;

function loadTour(tour) {
  const sub = tour === 'wta' ? 'women' : '';
  const rawDir = path.join(RAW_ROOT, sub);
  const idMap = JSON.parse(fs.readFileSync(path.join(rawDir, 'player-id-map.json'), 'utf8'));
  const surfaceMap = JSON.parse(fs.readFileSync(path.join(rawDir, 'tournament-surfaces.json'), 'utf8'));
  const apiToOur = new Map(Object.entries(idMap).map(([o, a]) => [String(a), o]));
  const files = new Map();
  const matchById = new Map();
  for (const ourId of Object.keys(idMap)) {
    const f = path.join(rawDir, `${ourId}.json`);
    if (!fs.existsSync(f)) continue;
    const ms = JSON.parse(fs.readFileSync(f, 'utf8'));
    files.set(ourId, ms);
    for (const m of ms) if (!matchById.has(String(m.id))) matchById.set(String(m.id), m);
  }
  // Global per-surface tour averages (experiments.js / expOppAdjust.js
  // snapshot simplification: constant across cases AND across variants,
  // used only for p3/p4 fallback and p5 centering, so the A/B is clean).
  const tourAvgs = {};
  for (const s of ['hard', 'clay', 'grass']) {
    const totals = emptyAgg();
    for (const [ourId, matches] of files) {
      const apiId = idMap[ourId];
      for (const m of matches) {
        const ms = surfaceMap[String(m.tournamentId)];
        if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[s]) continue;
        accumulateMatch(emptyAgg(), totals, m, apiId, new Date(), HALF_LIFE[s]);
      }
    }
    tourAvgs[s] = deriveTourAverages(totals);
  }
  // Point-in-time aggregate + prior surface match count for one player.
  const cache = new Map();
  function aggAsOf(ourId, surface, asOfMs, excludeId) {
    const key = `${ourId}|${surface}|${asOfMs}|${excludeId}`;
    if (cache.has(key)) return cache.get(key);
    const apiId = idMap[ourId];
    const agg = emptyAgg();
    let count = 0;
    for (const m of files.get(ourId) || []) {
      if (String(m.id) === String(excludeId)) continue;
      const ms = surfaceMap[String(m.tournamentId)];
      if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[surface]) continue;
      if (!m.date || !m.stats) continue;
      if (new Date(m.date).getTime() >= asOfMs) continue;
      count++;
      accumulateMatch(agg, null, m, apiId, new Date(asOfMs), HALF_LIFE[surface]);
    }
    const out = { agg, count };
    cache.set(key, out);
    return out;
  }
  const cases = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'output', `evalcases_${tour}.json`), 'utf8')).cases;
  const seen = new Set();
  const rows = [];
  let noRaw = 0, dupes = 0, noProbs = 0, ageMissingSlots = 0, ageSlots = 0;
  for (const c of cases) {
    const m = matchById.get(String(c.id));
    if (!m || c.ana == null) { noRaw++; continue; }
    const p1Our = apiToOur.get(String(m.player1Id));
    const p2Our = apiToOur.get(String(m.player2Id));
    if (!p1Our || !p2Our) { noRaw++; continue; }
    const pd = [String(m.player1Id), String(m.player2Id)].sort().join('|') + '@' + String(m.date).slice(0, 10);
    if (seen.has(pd)) { dupes++; continue; }
    seen.add(pd);
    ageSlots += 2;
    if (c.age1 == null) ageMissingSlots++;
    if (c.age2 == null) ageMissingSlots++;
    const asOfMs = new Date(m.date).getTime();
    const A = aggAsOf(p1Our, c.surface, asOfMs, m.id);
    const B = aggAsOf(p2Our, c.surface, asOfMs, m.id);
    const rawA = HS.rawRates(A.agg, tourAvgs[c.surface], 200);
    const rawB = HS.rawRates(B.agg, tourAvgs[c.surface], 200);
    if (!rawA || !rawB) { noProbs++; continue; }
    const won = String(m.match_winner) === String(m.player1Id);
    rows.push({
      id: c.id, date: c.date, fold: foldKey(c.date), surface: c.surface,
      won: won ? 1 : 0, bestOf: c.bestOf || 3, ana: c.ana,
      rawP: matchProb(rawA.rates, rawB.rates, c.bestOf || 3),
      obs: [
        { surface: c.surface, age: c.age1, ...rawA },
        { surface: c.surface, age: c.age2, ...rawB },
      ],
      countMin: Math.min(A.count, B.count),
      count1: A.count, count2: B.count,
    });
  }
  rows.sort((a, b) => new Date(a.date) - new Date(b.date));
  return { rows, total: cases.length, noRaw, dupes, noProbs, ageMissingSlots, ageSlots };
}

function runTour(tour) {
  const { rows, total, noRaw, dupes, noProbs, ageMissingSlots, ageSlots } = loadTour(tour);
  const folds = [...new Set(rows.map((r) => r.fold))].sort();
  const oof = [];
  const perFold = [];
  for (const f of folds) {
    const train = rows.filter((r) => r.fold < f);
    const test = rows.filter((r) => r.fold === f);
    if (train.length < MIN_TRAIN_CASES || !test.length) continue;
    const priors = HS.estimatePriors(train.flatMap((r) => r.obs));
    const scored = test.map((r) => {
      const sp = priors[r.surface] || priors.__pool;
      const tourA = HS.shrinkRates(r.obs[0], sp.tourMean, sp.tau2);
      const tourB = HS.shrinkRates(r.obs[1], sp.tourMean, sp.tau2);
      const hierA = HS.shrinkRates(r.obs[0], HS.priorMeanFor(sp, r.obs[0].age), sp.tau2);
      const hierB = HS.shrinkRates(r.obs[1], HS.priorMeanFor(sp, r.obs[1].age), sp.tau2);
      return {
        ...r,
        pTour: matchProb(tourA, tourB, r.bestOf),
        pHier: matchProb(hierA, hierB, r.bestOf),
      };
    });
    oof.push(...scored);
    const L = (list, k) => logLoss(list.map((r) => ({ p: r[k], won: r.won })));
    perFold.push({
      fold: f, n: test.length, trainCases: train.length,
      ana: L(test, 'ana'), raw: L(test, 'rawP'),
      tour: L(scored, 'pTour'), hier: L(scored, 'pHier'),
    });
  }
  const L = (list, k) => (list.length ? logLoss(list.map((r) => ({ p: r[k], won: r.won }))) : null);
  const grp = (list) => ({
    n: list.length, ana: L(list, 'ana'), raw: L(list, 'rawP'),
    tour: L(list, 'pTour'), hier: L(list, 'pHier'),
  });
  const bySurface = {};
  for (const s of ['hard', 'clay', 'grass']) bySurface[s] = grp(oof.filter((r) => r.surface === s));
  const thin = oof.filter((r) => r.countMin <= THIN_MAX);
  const thinBySurface = {};
  for (const s of ['hard', 'clay', 'grass']) thinBySurface[s] = grp(thin.filter((r) => r.surface === s));
  return {
    tour, cases: total, noRaw, dupes, noProbs, rows: rows.length, oofN: oof.length,
    ageCoverage: { slots: ageSlots, missing: ageMissingSlots },
    pooled: grp(oof), bySurface, perFold,
    thin: { def: `min prior surface matches (either player) <= ${THIN_MAX}`, ...grp(thin), bySurface: thinBySurface },
    thin20: { def: 'min prior surface matches <= 20 (sensitivity)', ...grp(oof.filter((r) => r.countMin <= 20)) },
  };
}

const arg = process.argv[2] || 'all';
const tours = arg === 'all' ? ['atp', 'wta'] : [arg];
const results = tours.map(runTour);
for (const r of results) {
  const f4 = (x) => (x == null ? '  n/a ' : x.toFixed(4));
  console.log(`\n${r.tour.toUpperCase()} hierarchical shrinkage (deduped, walk-forward):`);
  console.log(` cases=${r.cases} noRaw=${r.noRaw} dupes=${r.dupes} noProbs=${r.noProbs} rows=${r.rows} oof=${r.oofN}`);
  console.log(` pooled  n=${r.pooled.n} ana ${f4(r.pooled.ana)} raw ${f4(r.pooled.raw)} tourMeanEB ${f4(r.pooled.tour)} hier ${f4(r.pooled.hier)} delta(hier-tour) ${f4(r.pooled.hier - r.pooled.tour)}`);
  for (const [s, g] of Object.entries(r.bySurface)) {
    console.log(`  ${s.padEnd(5)} n=${g.n} tour ${f4(g.tour)} hier ${f4(g.hier)} delta ${g.n ? f4(g.hier - g.tour) : 'n/a'}`);
  }
  for (const f of r.perFold) {
    console.log(`  ${f.fold} n=${f.n} tour ${f4(f.tour)} hier ${f4(f.hier)} delta ${f4(f.hier - f.tour)}`);
  }
  console.log(` thin (min prior surface matches <= ${THIN_MAX}) n=${r.thin.n} tour ${f4(r.thin.tour)} hier ${f4(r.thin.hier)} delta ${r.thin.n ? f4(r.thin.hier - r.thin.tour) : 'n/a'}`);
  console.log(` thin20 sensitivity n=${r.thin20.n} tour ${f4(r.thin20.tour)} hier ${f4(r.thin20.hier)}`);
}
if (OUT) { fs.writeFileSync(OUT, JSON.stringify(results, null, 1)); console.log(`\nwrote ${OUT}`); }
