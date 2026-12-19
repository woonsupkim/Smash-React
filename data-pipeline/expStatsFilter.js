// data-pipeline/expStatsFilter.js
//
// Completion-filter A/B for the serve/return aggregates.
//
// computeStats.js (via lib/probabilities accumulateMatch) folds EVERY
// match with a stats block into the p1-p6 aggregates - including retired
// matches, whose partial stats (a set and a half of serve points, skewed
// by whoever was winning when play stopped) are not a fair sample of a
// player's serve/return level. computeElo and buildTrackRecord both skip
// non-completed matches; the stats pipeline is the inconsistent one.
//
// This experiment rebuilds the eval-case derivations the way
// expOppAdjust does (point-in-time, decayed, same surface map and tour
// averages) in two variants that differ ONLY in whether non-completed
// matches are accumulated:
//   unfiltered - current behavior (any result_type with stats counts)
//   filtered   - result_type === 'completed' only
// and scores both on the 2024+ eval cases with the analytic prob.
//
// Gate (standing rule, set when this was commissioned): the filter ships
// if it does not hurt. A neutral result still counts as a correctness
// fix worth shipping, because the inconsistency with Elo and the graded
// record is itself the defect.
//
// Usage: node data-pipeline/expStatsFilter.js [atp|wta]
const fs = require('fs');
const path = require('path');
const { emptyAgg, accumulateMatch, deriveProbabilities, deriveTourAverages } = require('./lib/probabilities');
const { matchProb } = require('./lib/analyticProb');

const TOUR = process.argv[2] || 'atp';
const HALF_LIFE = { hard: 270, clay: 365, grass: 270 };
const SURFACE_DISPLAY = { hard: 'Hard', clay: 'Clay', grass: 'Grass' };

const RAW = path.join(__dirname, 'raw', TOUR === 'wta' ? 'women' : '');
const idMap = JSON.parse(fs.readFileSync(path.join(RAW, 'player-id-map.json'), 'utf8'));
const apiToOur = new Map(Object.entries(idMap).map(([o, a]) => [String(a), o]));
const surfaceMap = JSON.parse(fs.readFileSync(path.join(RAW, 'tournament-surfaces.json'), 'utf8'));
const files = new Map();
for (const ourId of Object.keys(idMap)) {
  const f = path.join(RAW, `${ourId}.json`);
  if (fs.existsSync(f)) files.set(ourId, JSON.parse(fs.readFileSync(f, 'utf8')));
}
const matchById = new Map();
for (const [, matches] of files) for (const m of matches) if (!matchById.has(String(m.id))) matchById.set(String(m.id), m);

// Exposure: how much of the accumulated material is non-completed?
{
  let withStats = 0, nonCompleted = 0;
  for (const m of matchById.values()) {
    if (!m.stats) continue;
    withStats++;
    if (m.result_type !== 'completed') nonCompleted++;
  }
  console.log(`${TOUR.toUpperCase()}: ${withStats} unique matches with stats, ${nonCompleted} non-completed (${(100 * nonCompleted / withStats).toFixed(1)}%)`);
}

const keep = (m, filtered) => !filtered || m.result_type === 'completed';

// Per-surface tour averages per variant (global snapshot, same
// simplification as expOppAdjust: constant across cases, fair for A/B).
const tourAvgs = { false: {}, true: {} };
for (const filtered of [false, true]) {
  for (const s of ['hard', 'clay', 'grass']) {
    const totals = emptyAgg();
    for (const [ourId, matches] of files) {
      const apiId = idMap[ourId];
      for (const m of matches) {
        if (!keep(m, filtered)) continue;
        const ms = surfaceMap[String(m.tournamentId)];
        if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[s]) continue;
        accumulateMatch(emptyAgg(), totals, m, apiId, new Date(), HALF_LIFE[s]);
      }
    }
    tourAvgs[filtered][s] = deriveTourAverages(totals);
  }
}

// Memoized point-in-time derivation per variant.
const derivCache = new Map();
function deriveAsOf(ourId, surface, asOfMs, excludeId, filtered) {
  const key = `${ourId}|${surface}|${asOfMs}|${excludeId}|${filtered}`;
  if (derivCache.has(key)) return derivCache.get(key);
  const apiId = idMap[ourId];
  const agg = emptyAgg();
  for (const m of files.get(ourId) || []) {
    if (String(m.id) === String(excludeId)) continue;
    if (!keep(m, filtered)) continue;
    const ms = surfaceMap[String(m.tournamentId)];
    if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[surface]) continue;
    accumulateMatch(agg, null, m, apiId, new Date(asOfMs), HALF_LIFE[surface]);
  }
  const probs = deriveProbabilities(agg, tourAvgs[filtered][surface]);
  derivCache.set(key, probs);
  return probs;
}

// ── Score the eval cases ──────────────────────────────────────────────────
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'output', `evalcases_${TOUR}.json`), 'utf8')).cases;
const clampP = (x) => Math.min(0.999, Math.max(0.001, x));
function blank() { return { n: 0, ll: 0, acc: 0 }; }
function add(acc, p, won) { acc.n++; acc.ll += -(won ? Math.log(clampP(p)) : Math.log(clampP(1 - p))); if ((p >= 0.5) === won) acc.acc++; }
const res = { ana: blank(), unfiltered: blank(), filtered: blank() };
const bySurf = {};
const paired = [];
let changed = 0;
let done = 0;
for (const c of cases) {
  const m = matchById.get(String(c.id));
  if (!m || c.ana == null) continue;
  const p1Our = apiToOur.get(String(m.player1Id)), p2Our = apiToOur.get(String(m.player2Id));
  if (!p1Our || !p2Our) continue;
  const asOfMs = new Date(m.date).getTime();
  const won = String(m.match_winner) === String(m.player1Id);
  const u1 = deriveAsOf(p1Our, c.surface, asOfMs, m.id, false);
  const u2 = deriveAsOf(p2Our, c.surface, asOfMs, m.id, false);
  const f1 = deriveAsOf(p1Our, c.surface, asOfMs, m.id, true);
  const f2 = deriveAsOf(p2Our, c.surface, asOfMs, m.id, true);
  if (!u1 || !u2 || !f1 || !f2) continue;
  const pU = matchProb(u1, u2, c.bestOf || 3);
  const pF = matchProb(f1, f2, c.bestOf || 3);
  const llU = -(won ? Math.log(clampP(pU)) : Math.log(clampP(1 - pU)));
  const llF = -(won ? Math.log(clampP(pF)) : Math.log(clampP(1 - pF)));
  paired.push(llF - llU);
  if (Math.abs(pF - pU) > 1e-9) changed++;
  add(res.ana, c.ana, won); add(res.unfiltered, pU, won); add(res.filtered, pF, won);
  bySurf[c.surface] = bySurf[c.surface] || { unfiltered: blank(), filtered: blank() };
  add(bySurf[c.surface].unfiltered, pU, won); add(bySurf[c.surface].filtered, pF, won);
  if (++done % 1000 === 0) console.log(`  ${done} cases scored`);
}
function show(label, r) {
  console.log(`${label.padEnd(28)} n=${r.n} LL ${(r.ll / r.n).toFixed(4)} acc ${(100 * r.acc / r.n).toFixed(1)}%`);
}
console.log(`\n${TOUR.toUpperCase()} completion filter (eval cases 2024+, analytic prob):`);
show('ana (stored)', res.ana);
show('unfiltered (current)', res.unfiltered);
show('filtered (completed only)', res.filtered);
for (const [s, r] of Object.entries(bySurf)) {
  console.log(` ${s}:`);
  show('  unfiltered', r.unfiltered); show('  filtered', r.filtered);
}
{
  const n = paired.length;
  const mean = paired.reduce((s, v) => s + v, 0) / n;
  const se = Math.sqrt(paired.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) / n);
  console.log(` paired LL diff (filtered - unfiltered): ${mean >= 0 ? '+' : ''}${mean.toFixed(4)} ± ${se.toFixed(4)} (SE); prob changed on ${changed}/${n} cases`);
}
