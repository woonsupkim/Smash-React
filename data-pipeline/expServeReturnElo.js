// data-pipeline/expServeReturnElo.js
//
// Serve/return Elo split experiment (SMASH Phase 1, Track B): do separate
// serve-strength and return-strength Elo ratings (serveReturnEloCore.js),
// computed point-in-time from the raw cache's per-match point aggregates,
// add anything to the stored analytic probability `ana` on the deduped
// eval record?
//
// Baseline choice: the eval caches on this commit carry no eloProbP1 /
// probP1 fields (sim is empty), so `ana` is the lightest honest baseline
// the harness supports (same choice as expOppAdjust.js and Track A's
// expCharting.js). Market data is never used.
//
// Candidate: per-tour no-intercept logistic stack [logit(ana), fSR],
// where fSR = P(p1 wins a serve point vs p2's return) - P(p2 wins a serve
// point vs p1's return) from pre-match serve/return ratings on the case
// surface. Features are antisymmetric under a player swap, so the
// no-intercept stack in lib/evalCore stays swap-consistent. Weights are
// fitted walk-forward by quarter on folds strictly before the scored
// fold (evalCore foldKey / fitLogistic). Surface base serve-win rates
// are fitted on matches dated before 2024-01-01 only (before the eval
// window opens).
//
// Identity discipline (PR #36): eval cases are resolved through the raw
// cache by match id, unresolvable ids are dropped and counted, and cases
// are deduped to one row per unordered pair per day before scoring.
// Point-in-time: the serve/return timeline groups matches by date and
// snapshots every match on a date before any of that date's updates.
//
// Gate: a change ships only if it does not hurt on clean walk-forward
// windows; the bar is improvement on two consecutive clean walk-forward
// windows on the deduped record.
//
// RESULT (2026-12-19): SPLIT. ATP PASSES the gate: pooled n=4,050 LL
// 0.6641 -> 0.6608 (delta -0.0033), improves in all 10 walk-forward folds
// and on all three surfaces, and beats an ana-only refit ablation in
// every fold (pooled -0.0029 vs the refit), so the gain is the fSR term,
// not recalibration. WTA is REJECTED under the does-not-hurt clause
// despite a larger pooled gain (n=1,098 LL 0.6624 -> 0.6553, -0.0071):
// it hurts on grass pooled (+0.0005) and in folds 2025Q3 (+0.0011) and
// 2026Q3 (+0.0101, n=26). Ship the mechanism for ATP only; do not enable
// the WTA term without a new mechanism or more grass data. Full tables:
// ~/workspace/smash-phase1/track-b/TRACK_B_REPORT.md and gate_results.json.
//
// Usage:
//   SR_RAW_ROOT=~/workspace/smash-react-inspect/data-pipeline/raw \
//   SR_OUT=~/workspace/smash-phase1/track-b/gate_results.json \
//     node data-pipeline/expServeReturnElo.js [atp|wta|all]
const fs = require('fs');
const path = require('path');
const { foldKey, fitLogistic, predictLogistic, logLoss, logit } = require('./lib/evalCore');
const { setEloParams, eloParamsFor } = require('./eloCore');
const { buildSRTimeline, serveProbDiff, serveLine } = require('./serveReturnEloCore');

const RAW_ROOT = process.env.SR_RAW_ROOT || path.join(__dirname, 'raw');
const OUT = process.env.SR_OUT || null;

const normSurf = (raw) => {
  const s = String(raw || '').toLowerCase();
  if (s.includes('clay')) return 'clay';
  if (s.includes('grass')) return 'grass';
  if (s.includes('hard') || s.includes('carpet')) return 'hard';
  return null;
};

function loadTourRaw(tour) {
  const sub = tour === 'wta' ? 'women' : '';
  const rawDir = path.join(RAW_ROOT, sub);
  const idMap = JSON.parse(fs.readFileSync(path.join(rawDir, 'player-id-map.json'), 'utf8'));
  const surfaceMap = JSON.parse(fs.readFileSync(path.join(rawDir, 'tournament-surfaces.json'), 'utf8'));
  const matchById = new Map();
  for (const ourId of Object.keys(idMap)) {
    const f = path.join(rawDir, `${ourId}.json`);
    if (!fs.existsSync(f)) continue;
    for (const m of JSON.parse(fs.readFileSync(f, 'utf8'))) {
      if (!matchById.has(String(m.id))) matchById.set(String(m.id), m);
    }
  }
  return { matchById, surfaceMap };
}

// Base serve-win rates from matches dated before 2024-01-01 only.
function baseServeRates(matchById, surfaceMap) {
  const agg = { all: [0, 0], hard: [0, 0], clay: [0, 0], grass: [0, 0] };
  for (const m of matchById.values()) {
    if (String(m.date) >= '2024-01-01' || m.result_type !== 'completed' || !m.stats) continue;
    const s = normSurf(surfaceMap[String(m.tournamentId)]);
    for (const side of ['player1', 'player2']) {
      const line = serveLine(m.stats[side]);
      if (!line) continue;
      if (s) { agg[s][0] += line.won; agg[s][1] += line.pts; }
      agg.all[0] += line.won; agg.all[1] += line.pts;
    }
  }
  const out = {};
  for (const [k, [w, p]] of Object.entries(agg)) out[k] = p ? w / p : 0.6;
  return out;
}

function loadTour(tour) {
  const { matchById, surfaceMap } = loadTourRaw(tour);
  const baseServe = baseServeRates(matchById, surfaceMap);
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'output', `evalcases_${tour}.json`), 'utf8')).cases;
  const caseSurfaceById = new Map(cases.map((c) => [String(c.id), c.surface]));
  // Full timeline (all opponents, not just roster pairs), deduped by id.
  // The local tournament-surface map is partial, so matches whose surface
  // is unknown stay in the timeline with surface=null and update only the
  // overall serve/return ratings (serveReturnEloCore handles this).
  const timeline = [];
  for (const m of matchById.values()) {
    if (m.result_type !== 'completed' || !m.stats) continue;
    const surface = normSurf(surfaceMap[String(m.tournamentId)]);
    const serve1 = serveLine(m.stats.player1), serve2 = serveLine(m.stats.player2);
    if (!serve1 && !serve2) continue;
    timeline.push({ id: String(m.id), date: m.date, surface, p1Id: String(m.player1Id), p2Id: String(m.player2Id), serve1, serve2 });
  }
  setEloParams(eloParamsFor(tour));
  const snap = new Map();
  buildSRTimeline(timeline, (m, r1, r2) => {
    const surf = m.surface || caseSurfaceById.get(m.id);
    if (!surf) return;
    snap.set(m.id, { fSR: serveProbDiff(r1, r2, surf, baseServe), support: Math.min(r1.n, r2.n) });
  }, baseServe);

  const seen = new Set();
  const rows = [];
  let noRaw = 0, dupes = 0, noSnap = 0;
  for (const c of cases) {
    const m = matchById.get(String(c.id));
    if (!m || c.ana == null) { noRaw++; continue; }
    const pd = [String(m.player1Id), String(m.player2Id)].sort().join('|') + '@' + String(m.date).slice(0, 10);
    if (seen.has(pd)) { dupes++; continue; }
    seen.add(pd);
    const sn = snap.get(String(c.id));
    if (!sn) { noSnap++; continue; }
    rows.push({
      tour, surface: c.surface, date: String(c.date).slice(0, 10), fold: foldKey(c.date),
      p: c.ana, won: c.p1Won ? 1 : 0, fSR: sn.fSR, support: sn.support,
      x: [logit(c.ana), sn.fSR],
    });
  }
  return { rows, total: cases.length, noRaw, dupes, noSnap, baseServe, timelineMatches: timeline.length };
}

function runTour(tour) {
  const { rows, total, noRaw, dupes, noSnap, baseServe, timelineMatches } = loadTour(tour);
  const folds = [...new Set(rows.map((r) => r.fold))].sort();
  const oof = [];
  const perFold = [];
  for (const f of folds) {
    const train = rows.filter((r) => r.fold < f);
    const test = rows.filter((r) => r.fold === f);
    if (train.length < 150 || !test.length) continue;
    const w = fitLogistic(train.map((r) => r.x), train.map((r) => r.won), { lambda: 1 });
    // Ablation: ana-only refit stack, same protocol, isolates what the
    // fSR term itself adds beyond recalibrating logit(ana).
    const wA = fitLogistic(train.map((r) => [r.x[0]]), train.map((r) => r.won), { lambda: 1 });
    const scored = test.map((r) => ({ ...r, pSR: predictLogistic(w, r.x),
      pAnaRefit: predictLogistic(wA, [r.x[0]]), wAna: w[0], wSR: w[1] }));
    oof.push(...scored);
    perFold.push({ fold: f, n: test.length, trainN: train.length, wAna: +w[0].toFixed(4), wSR: +w[1].toFixed(4),
      base: logLoss(test.map((r) => ({ p: r.p, won: r.won }))),
      anaRefit: logLoss(scored.map((r) => ({ p: r.pAnaRefit, won: r.won }))),
      cand: logLoss(scored.map((r) => ({ p: r.pSR, won: r.won }))) });
  }
  const bySurf = {};
  for (const s of ['hard', 'clay', 'grass']) {
    const sub = oof.filter((r) => r.surface === s);
    if (sub.length) bySurf[s] = { n: sub.length,
      base: logLoss(sub.map((r) => ({ p: r.p, won: r.won }))),
      anaRefit: logLoss(sub.map((r) => ({ p: r.pAnaRefit, won: r.won }))),
      cand: logLoss(sub.map((r) => ({ p: r.pSR, won: r.won }))) };
  }
  const pooled = oof.length ? { n: oof.length,
    base: logLoss(oof.map((r) => ({ p: r.p, won: r.won }))),
    anaRefit: logLoss(oof.map((r) => ({ p: r.pAnaRefit, won: r.won }))),
    cand: logLoss(oof.map((r) => ({ p: r.pSR, won: r.won }))) } : null;
  const supported = oof.filter((r) => r.support >= 20);
  const pooledSupported = supported.length ? { n: supported.length,
    base: logLoss(supported.map((r) => ({ p: r.p, won: r.won }))),
    anaRefit: logLoss(supported.map((r) => ({ p: r.pAnaRefit, won: r.won }))),
    cand: logLoss(supported.map((r) => ({ p: r.pSR, won: r.won }))) } : null;
  return { tour, total, noRaw, dupes, noSnap, baseServe, timelineMatches, deduped: rows.length, pooled, pooledSupported, bySurf, perFold };
}

const arg = process.argv[2] || 'all';
const tours = arg === 'all' ? ['atp', 'wta'] : [arg];
const results = {};
for (const t of tours) {
  results[t] = runTour(t);
  const r = results[t];
  console.log(`\n${t.toUpperCase()} serve/return Elo split vs ana (deduped, walk-forward):`);
  console.log(`  cases=${r.total} deduped=${r.deduped} noRaw=${r.noRaw} dupes=${r.dupes} noSnap=${r.noSnap} timelineMatches=${r.timelineMatches}`);
  console.log(`  baseServe(pre-2024): all=${r.baseServe.all.toFixed(4)} hard=${r.baseServe.hard.toFixed(4)} clay=${r.baseServe.clay.toFixed(4)} grass=${r.baseServe.grass.toFixed(4)}`);
  if (r.pooled) console.log(`  pooled n=${r.pooled.n} LL ${r.pooled.base.toFixed(4)} -> anaRefit ${r.pooled.anaRefit.toFixed(4)} -> cand ${r.pooled.cand.toFixed(4)} (delta vs base ${(r.pooled.cand - r.pooled.base).toFixed(4)}, vs anaRefit ${(r.pooled.cand - r.pooled.anaRefit).toFixed(4)})`);
  if (r.pooledSupported) console.log(`  pooled support>=20 n=${r.pooledSupported.n} LL ${r.pooledSupported.base.toFixed(4)} -> ${r.pooledSupported.cand.toFixed(4)} (delta ${(r.pooledSupported.cand - r.pooledSupported.base).toFixed(4)})`);
  for (const [s, v] of Object.entries(r.bySurf)) console.log(`  ${s}: n=${v.n} LL ${v.base.toFixed(4)} -> anaRefit ${v.anaRefit.toFixed(4)} -> cand ${v.cand.toFixed(4)} (delta vs base ${(v.cand - v.base).toFixed(4)}, vs anaRefit ${(v.cand - v.anaRefit).toFixed(4)})`);
  for (const f of r.perFold) console.log(`  ${f.fold}: n=${f.n} train=${f.trainN} wAna=${f.wAna} wSR=${f.wSR} LL ${f.base.toFixed(4)} -> anaRefit ${f.anaRefit.toFixed(4)} -> cand ${f.cand.toFixed(4)} (delta vs base ${(f.cand - f.base).toFixed(4)}, vs anaRefit ${(f.cand - f.anaRefit).toFixed(4)})`);
}
if (OUT) { fs.writeFileSync(OUT, JSON.stringify(results, null, 2)); console.log(`\nwrote ${OUT}`); }
