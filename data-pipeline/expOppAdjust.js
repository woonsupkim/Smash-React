// data-pipeline/expOppAdjust.js
//
// Opponent adjustment experiment: the shipped p1-p6 derivation averages a
// player's serve and return rates over whoever they happened to face, so a
// player who farmed weak servers posts the same p3 as one who faced aces.
// This adjusts each rate by the strength of the opposition behind it:
//
//   adjSrv1 = srv1 + (oppReturn1 - tourReturn1)   // faced better returners
//   adjSrv2 = srv2 + (oppReturn2 - tourReturn2)   // than average? srv was
//   adjP3   = p3   + (tourSrv1 - oppServe1)       // suppressed; credit it
//   adjP4   = p4   + (tourSrv2 - oppServe2)
//   p5      = rebuilt from the adjusted serve deltas, same baseline/clamp
//
// Opposition indices are decayed, points-weighted averages of opponents'
// own raw derived rates on this surface, point-in-time as of the case
// date (one iteration, opponents at raw strength). p1/p2/p6 are not
// adjusted (serve placement and aces are not opponent-driven in this
// model - see the p6 note in lib/probabilities.js).
//
// Judged on the existing eval cases (2024+, intra-roster): match log
// loss of the analytic prob with adjustment vs the stored `ana` column,
// which is the same derivation without adjustment. Full strength and
// half strength both reported; adjustments often overcorrect.
//
// RESULT (2026-12-18): REJECTED at the gate on both tours. Against the
// baseline recomputed on identical data (the local surface map is
// partial; recomputed ATP baseline 0.6620 vs stored 0.6628, so the A/B
// is clean): ATP n=4,122 LL 0.6620 -> 0.6709 (x1.0) / 0.6659 (x0.5);
// WTA worse at both strengths on every surface (hard 0.6502 -> 0.6573,
// clay 0.6722 -> 0.6932, grass 0.6659 -> 0.6763). Half strength hurts
// about half as much: inside a top-120 roster the schedule-strength
// signal is smaller than the noise the correction injects. Kept in the
// repo as a documented negative result; do not re-run without a new
// mechanism (e.g. iterative adjustment or a much wider player pool).
//
// Usage: node data-pipeline/expOppAdjust.js [atp|wta]
const fs = require('fs');
const path = require('path');
const { emptyAgg, accumulateMatch, deriveProbabilities, deriveTourAverages } = require('./lib/probabilities');
const { matchProb } = require('./lib/analyticProb');

const TOUR = process.argv[2] || 'atp';
const HALF_LIFE = { hard: 270, clay: 365, grass: 270 };
const SURFACE_DISPLAY = { hard: 'Hard', clay: 'Clay', grass: 'Grass' };
const normSurf = (raw) => {
  const s = String(raw || '').toLowerCase();
  if (s.includes('clay')) return 'clay';
  if (s.includes('grass')) return 'grass';
  if (s.includes('hard') || s.includes('carpet')) return 'hard';
  return null;
};

// ── Raw bundle (loadTourRaw pattern from experiments.js) ─────────────────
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

// Per-surface tour averages, global snapshot (same simplification as
// backtest.js / precompute: constant across cases, fair for A/B).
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

// Memoized point-in-time derivation: {probs, srv1, srv2} or null.
const derivCache = new Map();
function deriveAsOf(ourId, surface, asOfMs, excludeId) {
  const key = `${ourId}|${surface}|${asOfMs}|${excludeId}`;
  if (derivCache.has(key)) return derivCache.get(key);
  const apiId = idMap[ourId];
  const agg = emptyAgg();
  for (const m of files.get(ourId) || []) {
    if (String(m.id) === String(excludeId)) continue;
    const ms = surfaceMap[String(m.tournamentId)];
    if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[surface]) continue;
    accumulateMatch(agg, null, m, apiId, new Date(asOfMs), HALF_LIFE[surface]);
  }
  const probs = deriveProbabilities(agg, tourAvgs[surface]);
  let out = null;
  if (probs) {
    const nonAceFirstWon = Math.max(agg.firstWon - agg.aces, 0);
    const nonAceFirstIn = Math.max(agg.firstIn - agg.aces, 1e-9);
    out = { probs, srv1: nonAceFirstWon / nonAceFirstIn, srv2: agg.secondAttempts > 0 ? agg.secondWon / agg.secondAttempts : null };
  }
  derivCache.set(key, out);
  return out;
}

const decayW = (tMs, asOfMs, hl) => Math.pow(0.5, (asOfMs - tMs) / 864e5 / hl);

// Opposition indices + adjusted probs for one player in one case.
function adjustedProbs(ourId, surface, asOfMs, excludeId, strength) {
  const base = deriveAsOf(ourId, surface, asOfMs, excludeId);
  if (!base) return null;
  const apiId = String(idMap[ourId]);
  const ta = tourAvgs[surface];
  let r1n = 0, r1d = 0, r2n = 0, r2d = 0, s1n = 0, s1d = 0, s2n = 0, s2d = 0;
  for (const m of files.get(ourId) || []) {
    if (String(m.id) === String(excludeId) || !m.stats || !m.date) continue;
    const ms = surfaceMap[String(m.tournamentId)];
    if ((ms === 'I.hard' ? 'Hard' : ms) !== SURFACE_DISPLAY[surface]) continue;
    const t = new Date(m.date).getTime();
    if (t >= asOfMs) continue;
    const w = decayW(t, asOfMs, HALF_LIFE[surface]);
    if (w < 1e-6) continue;
    const isP1 = String(m.player1Id) === apiId;
    const oppOur = apiToOur.get(String(isP1 ? m.player2Id : m.player1Id));
    if (!oppOur) continue;
    const opp = deriveAsOf(oppOur, surface, asOfMs, excludeId);
    if (!opp) continue;
    const my = isP1 ? m.stats.player1 : m.stats.player2;
    const op = isP1 ? m.stats.player2 : m.stats.player1;
    if (!my || !op) continue;
    const myFirstIn = Number(my.firstServe) || 0;
    const mySecondAtt = Math.max((Number(my.winningOnSecondServeOf) || 0) - (Number(my.doubleFaults) || 0), 0);
    const opFirstIn = Number(op.firstServe) || 0;
    const opSecondAtt = Math.max((Number(op.winningOnSecondServeOf) || 0) - (Number(op.doubleFaults) || 0), 0);
    r1n += w * myFirstIn * opp.probs[2]; r1d += w * myFirstIn;
    r2n += w * mySecondAtt * opp.probs[3]; r2d += w * mySecondAtt;
    if (opp.srv1 != null) { s1n += w * opFirstIn * opp.srv1; s1d += w * opFirstIn; }
    if (opp.srv2 != null) { s2n += w * opSecondAtt * opp.srv2; s2d += w * opSecondAtt; }
  }
  const p = [...base.probs];
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  let srv1 = base.srv1, srv2 = base.srv2;
  if (r1d > 0 && srv1 != null) srv1 += strength * ((r1n / r1d) - ta.r3Avg);
  if (r2d > 0 && srv2 != null) srv2 += strength * ((r2n / r2d) - ta.r4Avg);
  if (s1d > 0) p[2] = clamp01(p[2] + strength * (ta.tourServerWin1stNonAce - s1n / s1d));
  if (s2d > 0) p[3] = clamp01(p[3] + strength * (ta.tourServerWin2nd - s2n / s2d));
  if (srv1 != null && srv2 != null) {
    const d1 = srv1 - ta.tourServerWin1stNonAce;
    const d2 = srv2 - ta.tourServerWin2nd;
    p[4] = Math.min(0.65, Math.max(0.05, 0.38 + (d1 + d2) / 2));
  }
  return p;
}

// ── Score the eval cases ──────────────────────────────────────────────────
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'output', `evalcases_${TOUR}.json`), 'utf8')).cases;
const clampP = (x) => Math.min(0.999, Math.max(0.001, x));
function blank() { return { n: 0, ll: 0, acc: 0, brier: 0 }; }
function add(acc, p, won) { acc.n++; acc.ll += -(won ? Math.log(clampP(p)) : Math.log(clampP(1 - p))); if ((p >= 0.5) === won) acc.acc++; acc.brier += (p - (won ? 1 : 0)) ** 2; }
const res = { ana: blank(), local: blank(), full: blank(), half: blank() };
const bySurf = {};
let done = 0;
for (const c of cases) {
  const m = matchById.get(String(c.id));
  if (!m || c.ana == null) continue;
  const p1Our = apiToOur.get(String(m.player1Id)), p2Our = apiToOur.get(String(m.player2Id));
  if (!p1Our || !p2Our) continue;
  const asOfMs = new Date(m.date).getTime();
  const won = String(m.match_winner) === String(m.player1Id);
  const paF = adjustedProbs(p1Our, c.surface, asOfMs, m.id, 1);
  const pbF = adjustedProbs(p2Our, c.surface, asOfMs, m.id, 1);
  const paH = adjustedProbs(p1Our, c.surface, asOfMs, m.id, 0.5);
  const pbH = adjustedProbs(p2Our, c.surface, asOfMs, m.id, 0.5);
  if (!paF || !pbF || !paH || !pbH) continue;
  const base1 = deriveAsOf(p1Our, c.surface, asOfMs, m.id);
  const base2 = deriveAsOf(p2Our, c.surface, asOfMs, m.id);
  if (!base1 || !base2) continue;
  const p0 = matchProb(base1.probs, base2.probs, c.bestOf || 3);
  const pF = matchProb(paF, pbF, c.bestOf || 3);
  const pH = matchProb(paH, pbH, c.bestOf || 3);
  add(res.ana, c.ana, won); add(res.local, p0, won); add(res.full, pF, won); add(res.half, pH, won);
  bySurf[c.surface] = bySurf[c.surface] || { ana: blank(), local: blank(), full: blank(), half: blank() };
  add(bySurf[c.surface].ana, c.ana, won); add(bySurf[c.surface].local, p0, won); add(bySurf[c.surface].full, pF, won); add(bySurf[c.surface].half, pH, won);
  if (++done % 500 === 0) console.log(`  ${done} cases scored`);
}
function show(label, r) {
  console.log(`${label.padEnd(28)} n=${r.n} LL ${(r.ll / r.n).toFixed(4)} acc ${(100 * r.acc / r.n).toFixed(1)}% brier ${(r.brier / r.n).toFixed(4)}`);
}
console.log(`\n${TOUR.toUpperCase()} opponent adjustment (eval cases 2024+):`);
show('ana (stored, full surf map)', res.ana);
show('ana recomputed (local map)', res.local);
show('opponent-adjusted x1.0', res.full);
show('opponent-adjusted x0.5', res.half);
for (const [s, r] of Object.entries(bySurf)) {
  console.log(` ${s}:`);
  show('  ana recomputed', r.local); show('  adjusted x1.0', r.full); show('  adjusted x0.5', r.half);
}
