// data-pipeline/tunePairTilt.js
//
// Fits the pair-surface tilt coefficient b per tour x surface on the
// committed graded record and writes it into src/engineConfig.json as
// pairTilt.b. The tilt is p' = sigmoid(logit(p) + b * logit(pairSurfP)),
// applied by buildPredictions on top of the calibrated blend.
//
// Why a separate tuner: inside the linear blend the surface H2H record
// earned zero weight in every cell (the probability-space weight drags
// no-history pairings toward 0.5), so tuneWeights has nothing to fit.
// As a log-odds tilt it walked forward clear of the shipped blend in
// both windows (expTilt.js: Apr-Aug 2026 LL 0.6081 -> 0.5916, accuracy
// 65.7% -> 68.1%; fit Jan-Aug, test Sep-Nov: 0.6114 -> 0.5761,
// 66.0% -> 69.5%). Cells with fewer than 150 graded rows fall back to
// the tour fit, then to 0. b is capped at 1.5 for stability.
//
// The pair history is rebuilt from the record itself, strictly before
// each row's date, same definition as buildPredictions ((wins+1)/(n+2)
// over prior meetings on this surface). Rows are winner-first, so the
// fit minimizes -log(tilted P(winner)) directly.
//
// Usage: node data-pipeline/tunePairTilt.js [--dry]
const fs = require('fs');
const path = require('path');
const { logit, sigmoid, clampP } = require('./lib/evalCore');

const CONFIG_PATH = path.join(__dirname, '..', 'src', 'engineConfig.json');
const DRY = process.argv.includes('--dry');
const MIN_CELL = 150;
const GRID = [];
for (let b = 0; b <= 1.5 + 1e-9; b += 0.05) GRID.push(+b.toFixed(2));

const tr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'track_record.json'), 'utf8'));
const sorted = [...(tr.matches || [])]
  .filter((m) => m.winner && typeof (m.blendProbP1 ?? m.smashProbP1) === 'number' && m.surface)
  .sort((a, b) => new Date(a.date) - new Date(b.date));

const pairKey = (a, b, s) => [a, b].sort().join('_') + '@' + s;
// Dedupe pair-days and use STRICT-DAY history. The committed record carries
// duplicate copies of the same match under reassigned feed ids, with
// timestamps minutes apart: sequential history lets the original count as a
// prior meeting for its own duplicate, leaking the winner into the fit
// (Dec 2026 audit: Sep-Nov tilted log loss 0.5761 with duplicates, 0.6137
// clean; duplicate rows alone scored 0.3231). One row per pair-day, and a
// match only sees meetings from earlier DAYS.
const seenPairDay = new Set();
const deduped = sorted.filter((m) => {
  const k = m.tour + '|' + pairKey(m.p1, m.p2, m.surface) + '|' + String(m.date).slice(0, 10);
  if (seenPairDay.has(k)) return false;
  seenPairDay.add(k);
  return true;
});
const pairHist = new Map();
const rows = [];
for (const m of deduped) {
  const k = pairKey(m.p1, m.p2, m.surface);
  const day = String(m.date).slice(0, 10);
  const h = (pairHist.get(k) || []).filter((e) => e.day < day);
  const w1 = h.filter((e) => e.winner === m.p1).length;
  rows.push({
    tour: m.tour, surface: m.surface, date: m.date,
    // Fit on the PRE-tilt blend. Rows graded after Dec 2026 store it as
    // blendProbP1 (smashProbP1 already includes the tilt, so fitting on it
    // would double-count); older rows have no blendProbP1 and their
    // smashProbP1 IS the pre-tilt blend.
    smash: m.blendProbP1 ?? m.smashProbP1, pairL: logit((w1 + 1) / (h.length + 2)),
  });
  if (!pairHist.has(k)) pairHist.set(k, []);
  pairHist.get(k).push({ winner: m.winner, day });
}

const ll = (list, b) => list.reduce((s, r) => s - Math.log(clampP(sigmoid(logit(r.smash) + b * r.pairL))), 0) / list.length;
function fitB(list) {
  let best = { b: 0, ll: ll(list, 0) };
  for (const b of GRID) {
    const v = ll(list, b);
    if (v < best.ll) best = { b, ll: v };
  }
  return best;
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const out = { fittedAt: new Date().toISOString(), n: rows.length, b: {} };
for (const tour of ['atp', 'wta']) {
  out.b[tour] = {};
  const tourRows = rows.filter((r) => r.tour === tour);
  const tourFit = tourRows.length >= MIN_CELL ? fitB(tourRows) : { b: 0, ll: ll(tourRows, 0) };
  for (const surface of ['hard', 'clay', 'grass']) {
    const cell = tourRows.filter((r) => r.surface === surface);
    const fit = cell.length >= MIN_CELL ? fitB(cell) : tourFit;
    out.b[tour][surface] = fit.b;
    console.log(`${tour} ${surface}: n=${cell.length} b=${fit.b} (cell LL ${ll(cell, 0).toFixed(4)} -> ${ll(cell, fit.b).toFixed(4)})${cell.length < MIN_CELL ? ' [tour fallback]' : ''}`);
  }
}
const before = ll(rows, 0);
let after = 0;
for (const r of rows) after += -Math.log(clampP(sigmoid(logit(r.smash) + (out.b[r.tour][r.surface] || 0) * r.pairL)));
console.log(`all rows in-sample LL: ${before.toFixed(4)} -> ${(after / rows.length).toFixed(4)} (walk-forward evidence: expTilt.js)`);

if (!DRY) {
  config.pairTilt = out;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  console.log('pairTilt written to src/engineConfig.json');
} else {
  console.log('--dry: config not written');
}
