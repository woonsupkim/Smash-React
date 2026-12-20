// src/utils/receipts.js
//
// The graded day, as the site renders it: the home page's lead receipt and
// the per-day ledger pages (/track-record/day/<day>) both read from here.
//
// This is the site-side twin of the content machine's selection in
// data-pipeline/lib/igPackage.js (selectReceipts / runningRecord), so the
// front page, the day pages and the Instagram receipts describe the same
// day the same way, off the same rules:
//   - days are VENUE days (lib/eventDay's rule, via utils/matchTime),
//   - a day's receipts are its CALLS only - the leans under the per-cell
//     call bar (utils/deployedPick.pickNoCall, the site copy of
//     lib/noCall) are reported separately as passes, never graded as claims,
//   - rows dedupe by id (the record has carried duplicate rows before; a
//     receipt printed twice is a lie about the record),
//   - order is the receipts order: the boldest hit first (the correct call
//     we were least sure of), then the worst miss (the call we were most
//     sure of that lost), then the rest by confidence.
// Pinned against that behavior by receipts.test.js.
import { eventDayOf } from './matchTime';
import { pickCorrect, pickFavorite, pickFavProb, pickNoCall } from './deployedPick';
import { cleanEventName } from './eventName';

// lib/eventDay treats a bare YYYY-MM-DD as already a day (parsing it would
// re-introduce the timezone shift the function exists to remove);
// eventDayOf only promises the stamp case, so the guard lives here.
export const venueDay = (v) => {
  const s = String(v ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : eventDayOf(s);
};

export const MAX_RECEIPT_ROWS = 8;

/** One graded track-record row as the view a receipt renders. */
export function receiptView(m) {
  const pickId = pickFavorite(m);
  return {
    id: m.id, tour: m.tour, surface: m.surface, event: m.event, date: m.date,
    p1: m.p1, p2: m.p2, name1: m.name1, name2: m.name2,
    winner: m.winner,
    winnerName: m.winner === m.p1 ? m.name1 : m.name2,
    loserName: m.winner === m.p1 ? m.name2 : m.name1,
    winnerId: m.winner,
    loserId: m.winner === m.p1 ? m.p2 : m.p1,
    score: m.score || '',
    pickId,
    pickName: pickId === m.p1 ? m.name1 : m.name2,
    pickProb: pickFavProb(m),
    correct: pickCorrect(m) === true,
  };
}

/** The day's passes: leans under the call bar, graded but never claimed. */
export function passesForDay(matches, day) {
  const seen = new Set();
  const out = [];
  for (const m of matches || []) {
    if (venueDay(m.date) !== day || !pickNoCall(m) || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(receiptView(m));
  }
  return out.sort((a, b) => (b.pickProb ?? 0) - (a.pickProb ?? 0));
}

/**
 * The day's receipts: graded calls for the venue day, in receipts order.
 * `rows` is capped at MAX_RECEIPT_ROWS for card-shaped surfaces; `allRows`
 * carries the full day for the day page, and `overflow` says how many the
 * cap held back.
 */
export function receiptsForDay(matches, day) {
  const seen = new Set();
  const rows = [];
  for (const m of matches || []) {
    if (venueDay(m.date) !== day || pickNoCall(m) || seen.has(m.id)) continue;
    seen.add(m.id);
    rows.push(receiptView(m));
  }
  const correct = rows.filter((r) => r.correct).length;
  const byProbAsc = [...rows].sort((a, b) => (a.pickProb ?? 1) - (b.pickProb ?? 1));
  const byProbDesc = [...rows].sort((a, b) => (b.pickProb ?? 0) - (a.pickProb ?? 0));
  const boldest = byProbAsc.find((r) => r.correct) || null;
  const worstMiss = byProbDesc.find((r) => !r.correct) || null;
  const featured = [boldest, worstMiss].filter(Boolean);
  const rest = byProbDesc.filter((r) => !featured.includes(r));
  const ordered = [...featured, ...rest]
    .map((r) => ({ ...r, kind: r === boldest ? 'boldest' : (r === worstMiss ? 'worst' : (r.correct ? 'hit' : 'miss')) }));
  return {
    day,
    rows: ordered.slice(0, MAX_RECEIPT_ROWS),
    allRows: ordered,
    n: rows.length,
    correct,
    boldest,
    worstMiss,
    overflow: Math.max(0, rows.length - MAX_RECEIPT_ROWS),
    passes: passesForDay(matches, day),
  };
}

/** The running graded record through the end of `day` (venue days). */
export function runningRecordThrough(matches, day) {
  const rows = (matches || []).filter((m) => venueDay(m.date) <= day && !pickNoCall(m));
  const n = rows.length;
  const correct = rows.filter((m) => pickCorrect(m)).length;
  return { n, correct, acc: n ? Math.round((correct / n) * 100) : 0 };
}

/** Every venue day carrying at least one graded row, newest first. */
export function gradedDays(matches) {
  const days = new Set();
  for (const m of matches || []) {
    const d = venueDay(m.date);
    if (d) days.add(d);
  }
  return [...days].sort().reverse();
}

/**
 * The most recent day that holds at least one graded CALL - the home
 * page's lead day in the off-season, honestly dated by the caller. A day
 * of nothing but passes has no receipt to lead with, so it is skipped.
 */
export function lastReceiptDay(matches) {
  for (const day of gradedDays(matches)) {
    const r = receiptsForDay(matches, day);
    if (r.n > 0) return r;
  }
  return null;
}

/** The day's events, cleaned the way the rest of the site cleans them. */
export function dayEvents(rows) {
  const seen = [];
  for (const r of rows || []) {
    const ev = cleanEventName(r.event || '');
    if (ev && !seen.includes(ev)) seen.push(ev);
  }
  return seen;
}

/** "TUE NOV 11, 2026" for a venue day - noon UTC, so no zone can move it. */
export function fmtDayLong(day, opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!day) return '';
  return new Date(`${day}T12:00:00Z`)
    .toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
    .toUpperCase();
}
