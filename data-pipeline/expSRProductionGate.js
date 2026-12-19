// data-pipeline/expSRProductionGate.js
//
// Re-gate for wiring the serve/return Elo feature (fSR, Track B) into the
// PRODUCTION blend, ATP only. The mechanism experiment (expServeReturnElo.js)
// gated fSR stacked on the stored analytic probability `ana` alone - but
// `ana` is only the sim component of the shipped model. The deployed ATP
// probability is the SMASH blend assembled in buildPredictions.predict()
// and buildTrackRecord.evaluate():
//
//   prodP = applyPairTilt(applyCalib(blendP(weights[tour][surface],
//             { probP1: sim, eloProbP1, rankProbP1, h2hProbP1 }), calibA),
//             h2hProbP1, pairTilt.b[tour][surface])
//
// (engine_accuracy.json picks 'smash' as the best engine for every ATP
// cell, so this is the probability that actually gets locked and graded.)
// This gate rebuilds that production probability point-in-time for every
// deduped ATP eval case - sim from the stored `ana`, Elo from an eloCore
// replay under production params, rank from the stored rankProbP1, and the
// pair-surface H2H rebuilt strict-day from the raw timeline (the
// tunePairTilt audit rule: one row per pair-day, a match only sees
// meetings from earlier DAYS) - and scores two wirings walk-forward by
// quarter under the same protocol as expServeReturnElo (weights fitted on
// strictly earlier folds only, 150-row burn-in):
//
//   Form A (tilt):  p' = sigmoid(logit(prodP) + b_surface * fSR), with
//                   b fitted per surface per fold on earlier folds by
//                   grid search (0..1.5, the tunePairTilt grid; a surface
//                   with fewer than MIN_CELL training rows in the fold
//                   falls back to the fold's tour-wide fit, the
//                   tunePairTilt fallback). The pairTilt-style wiring.
//   Form B (stack): p' = sigmoid(w0 * logit(prodP) + wSR * fSR), the
//                   no-intercept logistic stack of the mechanism
//                   experiment with prodP in place of `ana`.
//
// RESULT (2026-12-19): Form B passes the re-gate bar and is the wired
// form (engineConfig srTilt, ATP only, coefficients fitted on the full
// deduped record below; walk-forward is the evidence, the full fit is
// the shipped constant, the tunePairTilt pattern). Pooled n=3,124 LL
// 0.6253 -> 0.6242 (delta -0.0011), and it improves on every surface
// (hard -0.0013, clay -0.0004, grass -0.0023) and beats the
// recalibration-only control pooled and on every surface (control
// pooled -0.0004), so the gain is fSR, not the w0 rescale alone. Fold
// record, stated plainly: the stack hurts in 2025Q4 (+0.0008), 2026Q1
// (+0.0024) and 2026Q2 (+0.0012) - the three most recent folds before
// the n=23 2026Q3 - which the PR description carries verbatim. Form A
// FAILS the bar: it hurts hard pooled (+0.0005, n=1,691) despite
// improving pooled, clay and grass, so the tilt wiring was not used.
// The delta is smaller than on `ana` (-0.0033) because the production
// blend (LL 0.6253 vs ana 0.6641) already encodes part of the
// serve/return signal through its Elo component, and its fold-fitted
// wSR is 0.34-0.46 here vs 0.66-0.89 on ana. Full tables:
// ~/workspace/smash-phase1/track-b/production_gate_results.json.
//
// Identity discipline and the fSR snapshots are exactly expServeReturnElo's
// (PR #36 dedupe, date-grouped SR replay, pre-2024 base serve rates).
// The scored row set is smaller than the mechanism gate's, for a data
// reason, not a selection one: 1,014 of the 4,441 deduped cases belong to
// tournament editions absent from the current local tournament-surfaces
// map, so no point-in-time Elo exists for them and the production blend
// cannot be constructed - the same drop experiments.js withElo makes for
// every blend evaluation. 3,427 deduped rows remain, 3,124 of them OOF
// after the burn-in fold.
//
// Gate bar (standing rule): the wired form must not hurt ATP pooled or
// any ATP surface; the fold record is reported either way. WTA is not
// re-opened: the mechanism was rejected there (grass +0.0005, folds
// 2025Q3 and 2026Q3 hurt) and stays off.
//
// Usage:
//   SR_RAW_ROOT=~/workspace/smash-react-inspect/data-pipeline/raw \
//   SRGATE_OUT=~/workspace/smash-phase1/track-b/production_gate_results.json \
//     node data-pipeline/expSRProductionGate.js
const fs = require('fs');
const path = require('path');
const { foldKey, fitLogistic, predictLogistic, logLoss, logit, sigmoid, clampP, blendP, applyCalib, applyPairTilt } = require('./lib/evalCore');
const { buildTimeline, predElo, expected, setEloParams, eloParamsFor, parseSets } = require('./eloCore');
const { buildSRTimeline, serveProbDiff, serveLine } = require('./serveReturnEloCore');
const ENGINE = require('../src/engineConfig.json');

const RAW_ROOT = process.env.SR_RAW_ROOT || path.join(__dirname, 'raw');
const OUT = process.env.SRGATE_OUT || null;
const TOUR = 'atp';
const MIN_TRAIN = 150;
const MIN_CELL = 150; // tunePairTilt convention for per-surface fits
const B_GRID = [];
for (let b = 0; b <= 1.5 + 1e-9; b += 0.05) B_GRID.push(+b.toFixed(2));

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

// Base serve-win rates from matches dated before 2024-01-01 only
// (identical to expServeReturnElo.js).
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
  for (const k of Object.keys(agg)) out[k] = agg[k][1] ? agg[k][0] / agg[k][1] : null;
  return out;
}

function loadRows(tour) {
  const { matchById, surfaceMap } = loadTourRaw(tour);
  const baseServe = baseServeRates(matchById, surfaceMap);
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'output', `evalcases_${tour}.json`), 'utf8')).cases;
  const caseSurfaceById = new Map(cases.map((c) => [String(c.id), c.surface]));
  const caseIds = new Set(cases.map((c) => String(c.id)));

  setEloParams(eloParamsFor(tour));

  // ── fSR snapshots (expServeReturnElo, unchanged) ──────────────────────
  const srTimeline = [];
  for (const m of matchById.values()) {
    if (m.result_type !== 'completed' || !m.stats) continue;
    const surface = normSurf(surfaceMap[String(m.tournamentId)]);
    const serve1 = serveLine(m.stats.player1), serve2 = serveLine(m.stats.player2);
    if (!serve1 && !serve2) continue;
    srTimeline.push({ id: String(m.id), date: m.date, surface, p1Id: String(m.player1Id), p2Id: String(m.player2Id), serve1, serve2 });
  }
  const srSnap = new Map();
  buildSRTimeline(srTimeline, (m, r1, r2) => {
    const surf = m.surface || caseSurfaceById.get(m.id);
    if (!surf) return;
    srSnap.set(m.id, serveProbDiff(r1, r2, surf, baseServe));
  }, baseServe);

  // ── Elo snapshots (experiments.js eloProbsFor, production params) ────
  const eloTimeline = [];
  {
    const seen = new Set();
    for (const m of matchById.values()) {
      if (m.result_type !== 'completed') continue;
      const id = String(m.id);
      if (seen.has(id)) continue;
      const w = String(m.match_winner || '');
      const p1 = String(m.player1Id || ''), p2 = String(m.player2Id || '');
      if (!w || (w !== p1 && w !== p2)) continue;
      const surface = normSurf(surfaceMap[String(m.tournamentId)]);
      if (!surface) continue;
      seen.add(id);
      const { setsW, setsL } = parseSets(m.result, w === p1);
      eloTimeline.push({ id, date: m.date, winnerId: w, loserId: w === p1 ? p2 : p1, surface, setsW, setsL, bestOf: Number(m.best_of) || null });
    }
  }
  const eloSnap = new Map(); // caseId -> P(p1 wins)
  buildTimeline(eloTimeline, (m, rw, rl) => {
    if (!caseIds.has(m.id)) return;
    const winnerProb = expected(predElo(rw, m.surface), predElo(rl, m.surface));
    const p1WonMatch = String(m.winnerId) === String(matchById.get(m.id).player1Id);
    eloSnap.set(m.id, p1WonMatch ? winnerProb : 1 - winnerProb);
  });

  // ── Pair-surface H2H snapshots, strict-day (tunePairTilt audit rule) ─
  // History is built over deduped pair-days from the raw timeline; a case
  // sees only meetings from earlier DAYS, never its own day.
  const h2hSnap = new Map(); // caseId -> P(p1 wins) from prior surface meetings
  {
    const byDay = new Map();
    for (const m of eloTimeline) {
      const day = String(m.date).slice(0, 10);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(m);
    }
    const hist = new Map(); // pairKey -> {n, wFirst}
    const pairKey = (a, b, s) => [a, b].sort().join('_') + '@' + s;
    for (const day of [...byDay.keys()].sort()) {
      const group = byDay.get(day);
      const seenToday = new Set();
      for (const m of group) {
        const raw = matchById.get(m.id);
        const p1 = String(raw.player1Id), p2 = String(raw.player2Id);
        const k = pairKey(p1, p2, m.surface);
        if (caseIds.has(m.id) && !h2hSnap.has(m.id)) {
          const h = hist.get(k) || { n: 0, wFirst: 0 };
          const first = [p1, p2].sort()[0];
          const pFirst = (h.wFirst + 1) / (h.n + 2);
          h2hSnap.set(m.id, p1 === first ? pFirst : 1 - pFirst);
        }
        if (seenToday.has(k)) continue; // one count per pair-day per surface
        seenToday.add(k);
        const h = hist.get(k) || { n: 0, wFirst: 0 };
        h.n++;
        if (String(m.winnerId) === [p1, p2].sort()[0]) h.wFirst++;
        hist.set(k, h);
      }
    }
  }

  // ── Assemble production rows on the Track B deduped row set ──────────
  const w = ENGINE.weights[tour];
  const calibA = ENGINE.calibration && ENGINE.calibration[tour] && ENGINE.calibration[tour].a;
  const tiltB = (ENGINE.pairTilt && ENGINE.pairTilt.b && ENGINE.pairTilt.b[tour]) || {};
  const seen = new Set();
  const rows = [];
  let noRaw = 0, dupes = 0, noSnap = 0;
  for (const c of cases) {
    const m = matchById.get(String(c.id));
    if (!m || c.ana == null) { noRaw++; continue; }
    const pd = [String(m.player1Id), String(m.player2Id)].sort().join('|') + '@' + String(m.date).slice(0, 10);
    if (seen.has(pd)) { dupes++; continue; }
    seen.add(pd);
    const fSR = srSnap.get(String(c.id));
    const eloProbP1 = eloSnap.get(String(c.id));
    const h2hProbP1 = h2hSnap.get(String(c.id));
    if (fSR == null || eloProbP1 == null || h2hProbP1 == null) { noSnap++; continue; }
    const blend = blendP(w[c.surface], { probP1: c.ana, eloProbP1, rankProbP1: c.rankProbP1, h2hProbP1 });
    const prod = applyPairTilt(applyCalib(blend, calibA), h2hProbP1, tiltB[c.surface] || 0);
    rows.push({
      tour, surface: c.surface, date: String(c.date).slice(0, 10), fold: foldKey(c.date),
      won: c.p1Won ? 1 : 0, ana: c.ana, prod, fSR,
    });
  }
  return { rows, total: cases.length, noRaw, dupes, noSnap, baseServe };
}

// Form A coefficient fit on a training list: grid search over b
// (tunePairTilt's fitB, on log-loss of the tilted probability).
function fitTiltB(list) {
  const ll = (b) => logLoss(list.map((r) => ({ p: sigmoid(logit(r.prod) + b * r.fSR), won: r.won })));
  let best = { b: 0, ll: ll(0) };
  for (const b of B_GRID) {
    const v = ll(b);
    if (v < best.ll) best = { b, ll: v };
  }
  return best;
}

function runGate(tour) {
  const { rows, total, noRaw, dupes, noSnap, baseServe } = loadRows(tour);
  const folds = [...new Set(rows.map((r) => r.fold))].sort();
  const oof = [];
  const perFold = [];
  for (const f of folds) {
    const train = rows.filter((r) => r.fold < f);
    const test = rows.filter((r) => r.fold === f);
    if (train.length < MIN_TRAIN || !test.length) continue;
    // Form A as shipped: one b per surface, fitted on the fold's training
    // rows for that surface, tour-wide fit as the small-cell fallback.
    const tourB = fitTiltB(train).b;
    const bBySurf = {};
    for (const s of ['hard', 'clay', 'grass']) {
      const cell = train.filter((r) => r.surface === s);
      bBySurf[s] = cell.length >= MIN_CELL ? fitTiltB(cell).b : tourB;
    }
    const wS = fitLogistic(train.map((r) => [logit(r.prod), r.fSR]), train.map((r) => r.won), { lambda: 1 });
    // Control (the ana-refit ablation of the mechanism gate, transplanted):
    // a recalibration-only refit [logit(prodP)] under the identical
    // protocol, isolating what fSR itself adds beyond rescaling prodP.
    const wR = fitLogistic(train.map((r) => [logit(r.prod)]), train.map((r) => r.won), { lambda: 1 });
    const scored = test.map((r) => ({
      ...r,
      pA: sigmoid(logit(r.prod) + bBySurf[r.surface] * r.fSR),
      pB: predictLogistic(wS, [logit(r.prod), r.fSR]),
      pR: predictLogistic(wR, [logit(r.prod)]),
      bFold: bBySurf[r.surface], w0: wS[0], wSR: wS[1], wR: wR[0],
    }));
    oof.push(...scored);
    const bySurfFold = {};
    for (const s of ['hard', 'clay', 'grass']) {
      const sub = scored.filter((r) => r.surface === s);
      if (sub.length) bySurfFold[s] = { n: sub.length,
        base: logLoss(sub.map((r) => ({ p: r.prod, won: r.won }))),
        tilt: logLoss(sub.map((r) => ({ p: r.pA, won: r.won }))),
        stack: logLoss(sub.map((r) => ({ p: r.pB, won: r.won }))) };
    }
    perFold.push({ fold: f, n: test.length, trainN: train.length, bBySurf, w0: +wS[0].toFixed(4), wSR: +wS[1].toFixed(4), wR: +wR[0].toFixed(4),
      base: logLoss(test.map((r) => ({ p: r.prod, won: r.won }))),
      tilt: logLoss(scored.map((r) => ({ p: r.pA, won: r.won }))),
      stack: logLoss(scored.map((r) => ({ p: r.pB, won: r.won }))),
      refit: logLoss(scored.map((r) => ({ p: r.pR, won: r.won }))),
      bySurf: bySurfFold });
  }
  const summarize = (list) => list.length ? {
    n: list.length,
    base: logLoss(list.map((r) => ({ p: r.prod, won: r.won }))),
    tilt: logLoss(list.map((r) => ({ p: r.pA, won: r.won }))),
    stack: logLoss(list.map((r) => ({ p: r.pB, won: r.won }))),
    refit: logLoss(list.map((r) => ({ p: r.pR, won: r.won }))),
  } : null;
  const bySurf = {};
  for (const s of ['hard', 'clay', 'grass']) {
    const sub = oof.filter((r) => r.surface === s);
    if (sub.length) bySurf[s] = summarize(sub);
  }
  // Full-data fits (the shipped constants if the gate passes; walk-forward
  // above is the evidence, these are the tunePairTilt-style in-sample fits
  // on the full deduped record). Form A: per surface with the MIN_CELL
  // fallback to the tour fit. Form B: one stack per tour, as the
  // mechanism experiment fitted it.
  const tourFit = fitTiltB(rows);
  const shipB = {};
  for (const s of ['hard', 'clay', 'grass']) {
    const cell = rows.filter((r) => r.surface === s);
    shipB[s] = cell.length >= MIN_CELL ? fitTiltB(cell).b : tourFit.b;
  }
  const wFull = fitLogistic(rows.map((r) => [logit(r.prod), r.fSR]), rows.map((r) => r.won), { lambda: 1 });
  const shipStack = { w0: +wFull[0].toFixed(4), wSR: +wFull[1].toFixed(4), n: rows.length };
  return { tour, total, noRaw, dupes, noSnap, baseServe, deduped: rows.length,
    pooled: summarize(oof), bySurf, perFold, shipB, shipBTour: tourFit.b, shipStack };
}

const r = runGate(TOUR);
console.log(`\n${TOUR.toUpperCase()} serve/return production re-gate (deduped, walk-forward):`);
console.log(`  cases=${r.total} deduped=${r.deduped} noRaw=${r.noRaw} dupes=${r.dupes} noSnap=${r.noSnap}`);
console.log(`  baseServe(pre-2024): all=${r.baseServe.all.toFixed(4)} hard=${r.baseServe.hard.toFixed(4)} clay=${r.baseServe.clay.toFixed(4)} grass=${r.baseServe.grass.toFixed(4)}`);
const fmt = (label, s) => s && console.log(`  ${label}: n=${s.n} production LL ${s.base.toFixed(4)} -> tilt ${s.tilt.toFixed(4)} (delta ${(s.tilt - s.base).toFixed(4)}) -> stack ${s.stack.toFixed(4)} (delta ${(s.stack - s.base).toFixed(4)}) -> refit-only ${s.refit.toFixed(4)} (delta ${(s.refit - s.base).toFixed(4)})`);
fmt('pooled', r.pooled);
for (const [s, v] of Object.entries(r.bySurf)) fmt(s, v);
for (const f of r.perFold) {
  console.log(`  ${f.fold}: n=${f.n} train=${f.trainN} b=${JSON.stringify(f.bBySurf)} w0=${f.w0} wSR=${f.wSR} wR=${f.wR} LL ${f.base.toFixed(4)} -> tilt ${f.tilt.toFixed(4)} (delta ${(f.tilt - f.base).toFixed(4)}) -> stack ${f.stack.toFixed(4)} (delta ${(f.stack - f.base).toFixed(4)}) -> refit ${f.refit.toFixed(4)} (delta ${(f.refit - f.base).toFixed(4)})`);
  for (const [s, v] of Object.entries(f.bySurf)) console.log(`      ${s}: n=${v.n} LL ${v.base.toFixed(4)} -> tilt ${v.tilt.toFixed(4)} (delta ${(v.tilt - v.base).toFixed(4)}) -> stack ${v.stack.toFixed(4)} (delta ${(v.stack - v.base).toFixed(4)})`);
}
console.log(`  full-data Form A fits: tour b=${r.shipBTour}, by surface ${JSON.stringify(r.shipB)}`);
console.log(`  full-data Form B fit (ships in engineConfig srTilt): w0=${r.shipStack.w0} wSR=${r.shipStack.wSR} on n=${r.shipStack.n} deduped rows`);
if (OUT) { fs.writeFileSync(OUT, JSON.stringify(r, null, 2)); console.log(`\nwrote ${OUT}`); }
