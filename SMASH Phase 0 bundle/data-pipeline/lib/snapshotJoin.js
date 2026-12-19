// lib/snapshotJoin.js
//
// Join between the odds snapshot log (fetchOddsSnapshots.js) and graded
// track-record rows, for closing-line measurement.
//
// Why a window join: the snapshot store keys each record by the LEDGER's
// scheduled date, but graded rows carry the date the match was actually
// played - often one or two days later after rain and scheduling drift.
// An exact-date join found only 59 of 137 tracked matches (Dec 2026
// audit). So: match on the sorted player-id pair plus a date window of
// ±2 days, nearest date wins. Orientation is resolved explicitly by
// name: snapshot odds are stored in ledger orientation (name1/name2),
// graded rows are winner-first, so the close is flipped onto the graded
// row's p1/p2 by comparing normalized names, never assumed.
const { normName } = require('./espnParse');
const { marketProb } = require('./evalCore');

// store: the parsed odds_snapshots.json object (key -> record).
// Returns Map<sortedPairKey, record[]>.
function buildSnapshotIndex(store) {
  const byPair = new Map();
  for (const [key, rec] of Object.entries(store || {})) {
    if (!rec || !Array.isArray(rec.snaps) || !rec.snaps.length) continue;
    const ids = String(key).split('@')[0].split('_');
    if (ids.length !== 2) continue;
    const pair = ids.slice().sort().join('_');
    if (!byPair.has(pair)) byPair.set(pair, []);
    byPair.get(pair).push(rec);
  }
  return byPair;
}

const dayMs = (d) => {
  const t = new Date(String(d).slice(0, 10)).getTime();
  return Number.isNaN(t) ? null : t;
};

// row: a graded track-record row ({p1, p2, name1, date}).
// Returns the closing line oriented to the row's p1, or null when no
// snapshot record covers this fixture.
function findClose(index, row) {
  const cands = index.get([String(row.p1), String(row.p2)].sort().join('_'));
  if (!cands) return null;
  const rd = dayMs(row.date);
  if (rd == null) return null;
  let best = null, bestDiff = Infinity;
  for (const rec of cands) {
    const sd = dayMs(rec.date);
    if (sd == null) continue;
    const diff = Math.abs(sd - rd) / 864e5;
    if (diff > 2) continue;
    if (diff < bestDiff || (diff === bestDiff && sd > dayMs(best.date))) { best = rec; bestDiff = diff; }
  }
  if (!best) return null;
  const last = best.snaps[best.snaps.length - 1];
  const flip = normName(best.name1) !== normName(row.name1);
  const closeOd1 = flip ? last.o2 : last.o1;
  const closeOd2 = flip ? last.o1 : last.o2;
  const lock = best.lock || {};
  const lockO1 = flip ? lock.o2 : lock.o1;
  const lockO2 = flip ? lock.o1 : lock.o2;
  return {
    closeOd1,
    closeOd2,
    closeAt: last.at || null,
    snapCount: best.snaps.length,
    oddsMoved: lock.o1 > 1 && lock.o2 > 1
      ? (Math.abs(last.o1 - lock.o1) > 1e-9 || Math.abs(last.o2 - lock.o2) > 1e-9)
      : false,
    // De-vigged probabilities of the ROW's p1 at lock and at close, for
    // closing-line-value reporting.
    lockProbP1: lockO1 > 1 && lockO2 > 1 ? marketProb(lockO1, lockO2) : null,
    closeProbP1: marketProb(closeOd1, closeOd2),
  };
}

module.exports = { buildSnapshotIndex, findClose };
