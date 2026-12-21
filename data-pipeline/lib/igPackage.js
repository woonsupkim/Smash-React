// data-pipeline/lib/igPackage.js
//
// The pure half of the Instagram package generator (buildIgPackage.js):
// day selection, the running record, title-odds movement, and caption
// drafting. No rendering and no fs beyond the ranks CSV, so every rule
// here is pinned by igPackage.test.js.
//
// The pick accessors and the upset test mirror buildShareAssets.js (the
// Share Kit) exactly - the cards, the site, and these packages must never
// disagree about what a call was or whether it landed. The no-call rule is
// NOT mirrored: it is imported from lib/noCall, the one canonical copy.
//
// Day bucketing is lib/eventDay (venue-local day), the same rule the rest
// of the pipeline uses, so a package for a date covers exactly the rows
// the site calls that day.

const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');
const { eventDay, fmtEventDate } = require('./eventDay');
const { rowNoCall, ledgerNoCall } = require('./noCall');
const { validateCaption } = require('./igGuardrails');

const MAX_MATCH_CARDS = 8; // the kit's per-carousel card cap
const MAX_RECEIPT_CARDS = 8;

// ── Pick accessors (mirror buildShareAssets.js) ────────────────────────────
const pickCorrect = (m) => (m.pickCorrect != null ? m.pickCorrect : m.smashCorrect);
const pickProbP1 = (m) => (m.pickProbP1 != null ? m.pickProbP1 : m.smashProbP1);
const pickFavProb = (m) => { const p = pickProbP1(m); return typeof p === 'number' ? Math.max(p, 1 - p) : null; };
const pickId = (m) => m.pickFavorite || m.smashFavorite;
const pickName = (m) => (pickId(m) === m.p1 ? m.name1 : m.name2);
const winnerName = (m) => (m.winner === m.p1 ? m.name1 : m.name2);

// An upset pick backs a materially worse-ranked player. Same constants and
// test as buildShareAssets.js (which took them from buildDailyScorecard).
const UPSET_RATIO = 2, UPSET_MIN_GAP = 10;
const isUpsetPick = (favRank, oppRank) =>
  !!favRank && !!oppRank && favRank >= oppRank * UPSET_RATIO && favRank - oppRank >= UPSET_MIN_GAP;

// A split: our pick is not the market's favourite at lock time. Same
// vig-stripped test as buildShareAssets.js; rows without lock odds are
// simply not splits (the off-season record carries few priced rows).
function marketDisagrees(p) {
  if (!(p.lockOdd1 > 1) || !(p.lockOdd2 > 1) || !p.favorite) return false;
  const q1 = 1 / p.lockOdd1, q2 = 1 / p.lockOdd2;
  const ourShare = (p.favorite === p.p1 ? q1 : q2) / (q1 + q2);
  return ourShare < 0.5;
}
function marketProbOfOurPick(p) {
  const q1 = 1 / p.lockOdd1, q2 = 1 / p.lockOdd2;
  return (p.favorite === p.p1 ? q1 : q2) / (q1 + q2);
}

// ── Ranks (mirror buildShareAssets loadRanks, exactly: the value is the
// us_seed column of smash_us.csv per tour - the kit calls them ranks and
// the cards print them as NO. n, so the packages read the same source the
// same way rather than inventing a second ranking.)
function loadRanks(dataDir) {
  const out = {};
  for (const tour of ['atp', 'wta']) {
    const dir = tour === 'wta' ? path.join(dataDir, 'women') : dataDir;
    const file = path.join(dir, 'smash_us.csv');
    if (!fs.existsSync(file)) { out[tour] = new Map(); continue; }
    const rows = Papa.parse(fs.readFileSync(file, 'utf8'), { header: true }).data.filter((r) => r.id);
    out[tour] = new Map(rows.map((r) => [r.id, Number(r.us_seed) || null]));
  }
  return out;
}

// Mirror of the kit's decorate(): the flags a call carries onto its card.
function decoratePred(p, ranks) {
  const favId = p.favorite;
  const oppId = favId === p.p1 ? p.p2 : p.p1;
  const favRank = ranks?.[p.tour]?.get(favId) ?? null;
  const oppRank = ranks?.[p.tour]?.get(oppId) ?? null;
  return {
    ...p,
    _flags: {
      upset: isUpsetPick(favRank, oppRank),
      confidence: p.favProb >= 0.70 ? 'high' : (p.favProb < 0.60 ? 'low' : null),
      rank1: ranks?.[p.tour]?.get(p.p1) ?? null,
      rank2: ranks?.[p.tour]?.get(p.p2) ?? null,
    },
    _split: marketDisagrees(p),
    _marketProb: marketDisagrees(p) ? marketProbOfOurPick(p) : null,
  };
}

// ── Selection ──────────────────────────────────────────────────────────────

/**
 * The day's calls: locked predictions for the venue day, void and no-call
 * rows out, biggest first (highest stated probability), splits flagged.
 * Capped at MAX_MATCH_CARDS; `total` reports what the day really held.
 */
function selectCalls(preds, day, { event = null, ranks = {} } = {}) {
  const rows = (preds?.predictions || [])
    .filter((p) => eventDay(p.date) === day && p.status !== 'void' && !ledgerNoCall(p) && (!event || p.event === event))
    .map((p) => decoratePred(p, ranks))
    .sort((a, b) => b.favProb - a.favProb);
  return { calls: rows.slice(0, MAX_MATCH_CARDS), total: rows.length, splits: rows.filter((p) => p._split) };
}

/** One graded track-record row as the view a receipt card renders. */
function receiptView(m) {
  return {
    id: m.id, tour: m.tour, surface: m.surface, event: m.event, date: m.date,
    p1: m.p1, p2: m.p2, name1: m.name1, name2: m.name2,
    winner: m.winner, winnerName: winnerName(m), score: m.score || '',
    pickId: pickId(m), pickName: pickName(m), pickProb: pickFavProb(m),
    correct: pickCorrect(m) === true,
  };
}

/**
 * The day's receipts: graded rows for the venue day, deduped by id (the
 * record has carried duplicate rows before; a receipt printed twice is a
 * lie about the record), no-calls out. Carousel order: the boldest hit
 * first (the correct call we were least sure of), then the worst miss
 * (the call we were most sure of that lost), then the rest by confidence.
 */
function selectReceipts(track, day, { event = null } = {}) {
  const seen = new Set();
  const rows = [];
  for (const m of track?.matches || []) {
    if (eventDay(m.date) !== day || rowNoCall(m) || (event && m.event !== event)) continue;
    if (seen.has(m.id)) continue;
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
  const ordered = [...featured, ...rest].slice(0, MAX_RECEIPT_CARDS)
    .map((r) => ({ ...r, kind: r === boldest ? 'boldest' : (r === worstMiss ? 'worst' : (r.correct ? 'hit' : 'miss')) }));
  return { rows: ordered, n: rows.length, correct, boldest, worstMiss, overflow: rows.length - ordered.length };
}

/** The running graded record through the end of `day` (venue days). */
function runningRecord(track, day) {
  const rows = (track?.matches || []).filter((m) => eventDay(m.date) <= day && !rowNoCall(m));
  const n = rows.length;
  const correct = rows.filter((m) => pickCorrect(m)).length;
  return { n, correct, acc: n ? Math.round((correct / n) * 100) : 0 };
}

// ── Title-odds movement ────────────────────────────────────────────────────

/**
 * Movement between the last two history snapshots of a title-odds event.
 * Null when the data cannot support the card (fewer than two snapshots, or
 * no player priced in both) - the generator skips the card rather than
 * inventing a move.
 */
function oddsMovement(eventObj) {
  const hist = eventObj?.history || [];
  if (hist.length < 2) return null;
  const prev = hist[hist.length - 2], last = hist[hist.length - 1];
  const names = Object.keys(last.odds || {}).filter((k) => prev.odds && prev.odds[k] != null);
  if (!names.length) return null;
  const moves = names.map((name) => ({ name, from: prev.odds[name], to: last.odds[name], delta: last.odds[name] - prev.odds[name] }));
  // Filter on the DISPLAYED endpoints, the numbers the card and caption
  // print: a move that reads "12% -> 12%" is not a rise, whatever the
  // unrounded delta says (the first dry run listed exactly one of those).
  const risers = moves.filter((m) => Math.round(m.to * 100) > Math.round(m.from * 100)).sort((a, b) => b.delta - a.delta).slice(0, 3);
  const fallers = moves.filter((m) => Math.round(m.to * 100) < Math.round(m.from * 100)).sort((a, b) => a.delta - b.delta).slice(0, 3);
  if (!risers.length && !fallers.length) return null;
  return {
    event: eventObj.event, tour: eventObj.tour, status: eventObj.status,
    fromDate: prev.date, toDate: last.date, risers, fallers,
    top: (eventObj.odds || []).slice(0, 3).map((p) => ({ name: p.name, prob: p.prob })),
  };
}

// ── Captions ───────────────────────────────────────────────────────────────
// One caption per post (the kit's rule since the thread era ended). Every
// caption: event and player names in the text, one number worth quoting,
// the record line, and the pillar's closer action as the last line. No
// hashtag walls - the generator writes zero hashtags.

const pct = (p) => `${Math.round(p * 100)}%`;

// Winner backing: the audience-facing form of log loss. exp(-logLoss) is
// the average probability the model put on the player who actually won,
// so it says in plain words what log loss measures, and being a direct
// monotonic transform it ranks models and markets exactly as log loss
// does. Social surfaces (cards, captions) print winner backing; log loss
// itself stays on the site's track record page, whose audience wants the
// technical number. Never hardcode a backing figure - always convert the
// scoreboard's log loss here.
const winnerBacking = (logLoss) => Math.exp(-Number(logLoss));
const winnerBackingPct = (logLoss) => `${(winnerBacking(logLoss) * 100).toFixed(1)}%`;
const WINNER_BACKING_EXPLAINER = 'On every match, how much the model believed in the player who won, on average. Higher is better.';

// ── Calls match-card digit geometry ─────────────────────────────────────
// The giant percentage on a Calls match card is Anton, baseline
// MATCH_DIGIT_BASELINE. Anton's digits rise ANTON_DIGIT_RISE of the font
// size above the baseline (digit bbox maxY 1776 on a 2048 upem, the '6'
// and '9' are the tallest). A card whose hook carries a sub line (a split,
// an upset pick, a toss-up) prints that line at MATCH_SUB_BASELINE, and at
// the full MATCH_DIGIT_SIZE the digit tops land at y≈195, straight through
// the sub line's 206-220 band: the Muchova split card shipped with its
// market line half covered by the 62. Cards with a sub therefore set the
// number at MATCH_DIGIT_SIZE_SUB, whose tops clear the line; cards
// without a sub keep the full size, byte for byte the old layout.
const MATCH_DIGIT_BASELINE = 568;
const MATCH_SUB_BASELINE = 220;
const MATCH_DIGIT_SIZE = 430;
const MATCH_DIGIT_SIZE_SUB = 380;
const ANTON_DIGIT_RISE = 1776 / 2048;
const matchDigitTop = (size) => MATCH_DIGIT_BASELINE - size * ANTON_DIGIT_RISE;
const matchDigitSize = (hasSub) => (hasSub ? MATCH_DIGIT_SIZE_SUB : MATCH_DIGIT_SIZE);

const dayLong = (day) => fmtEventDate(day, { weekday: 'long', month: 'long', day: 'numeric' });
const recordLine = (rec) => `Running record: ${rec.correct.toLocaleString()} of ${rec.n.toLocaleString()} winners called (${rec.acc}%).`;

function callsCaption({ day, calls, splits, events, record }) {
  const top = calls[0];
  const lines = [
    `${events.join(' + ')}: ${calls.length} calls for ${dayLong(day)}.`,
    top ? `Top of the card: ${top.favName} over ${top.favorite === top.p1 ? top.name2 : top.name1} at ${pct(top.favProb)}.` : '',
    splits.length ? `Where we split with the market: ${splits.map((p) => `${p.favName} (we say ${pct(p.favProb)}, the market said ${pct(p._marketProb)})`).join('; ')}.` : '',
    'Every probability is computed before play and locked. The results grade us tomorrow, hits and misses alike.',
    recordLine(record),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function receiptsCaption({ day, receipts, events, record }) {
  const lines = [
    `Receipts for ${dayLong(day)} at ${events.join(' + ')}: called ${receipts.correct} of ${receipts.n} winners.`,
    receipts.boldest ? `Boldest hit: ${receipts.boldest.pickName} at ${pct(receipts.boldest.pickProb)} - won ${receipts.boldest.score}.` : '',
    receipts.worstMiss ? `The one we own: we said ${receipts.worstMiss.pickName} at ${pct(receipts.worstMiss.pickProb)}; ${receipts.worstMiss.winnerName} won ${receipts.worstMiss.score}. It stays on the record.` : 'A clean day: no miss to own. It happens less often than we would like.',
    'Wins and misses, graded in public. That is the whole deal.',
    recordLine(record),
    'Save the receipts.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function edgeCaption({ scoreboard, movements, site }) {
  const o = scoreboard.overall, dis = scoreboard.disagreement15;
  const lines = [
    `The Edge, ${scoreboard.season} season: winner backing SMASH ${winnerBackingPct(o.smashLogLoss)} vs the market ${winnerBackingPct(o.marketLogLoss)} across ${o.n.toLocaleString()} matches with odds, locked before play. ${WINNER_BACKING_EXPLAINER}`,
    `By tour: ATP ${winnerBackingPct(scoreboard.atp.smashLogLoss)} vs ${winnerBackingPct(scoreboard.atp.marketLogLoss)} · WTA ${winnerBackingPct(scoreboard.wta.smashLogLoss)} vs ${winnerBackingPct(scoreboard.wta.marketLogLoss)}.`,
    dis ? `When we disagree with the market by 15+ points, the gap widens: ${winnerBackingPct(dis.smashLogLoss)} vs ${winnerBackingPct(dis.marketLogLoss)} across ${dis.n} matches.` : '',
    ...movements.filter(Boolean).map((mv) => {
      const r = mv.risers[0], f = mv.fallers[0];
      const bits = [`${mv.event} ${mv.tour.toUpperCase()} title odds, ${mv.fromDate} to ${mv.toDate}: ${mv.top.map((t) => `${t.name} ${pct(t.prob)}`).join(', ')}.`];
      if (r) bits.push(`Riser: ${r.name}, ${pct(r.from)} to ${pct(r.to)}.`);
      if (f) bits.push(`Sliding: ${f.name}, ${pct(f.from)} to ${pct(f.to)}.`);
      return bits.join(' ');
    }),
    'The model is a public record, not a tip sheet: every number above is reproducible from the track record page.',
    `Full ledger: ${site}/track-record`,
    'Enter the bracket.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

/**
 * Assemble the full day model the generator renders from. Posts with no
 * data behind them come back null and are skipped, never padded.
 */
function buildPackageModel({ preds, track, scoreboard, titleOdds }, day, { event = null, ranks = {}, site = 'https://smash-react.vercel.app' } = {}) {
  const record = runningRecord(track, day);
  const callsSel = selectCalls(preds, day, { event, ranks });
  const receiptsSel = selectReceipts(track, day, { event });
  const eventsOf = (rows) => [...new Set(rows.map((r) => r.event).filter(Boolean))];
  const movements = ['atp', 'wta'].map((t) => (titleOdds?.events?.[t] ? oddsMovement(titleOdds.events[t]) : null));

  const calls = callsSel.calls.length ? {
    day, calls: callsSel.calls, total: callsSel.total, splits: callsSel.splits,
    events: eventsOf(callsSel.calls), record,
  } : null;
  const receipts = receiptsSel.n ? {
    day, ...receiptsSel, events: eventsOf(receiptsSel.rows), record,
  } : null;
  const edge = scoreboard ? { scoreboard, movements, record } : null;

  const captions = {};
  if (calls) captions.calls = callsCaption({ day, calls: calls.calls, splits: calls.splits, events: calls.events, record });
  if (receipts) captions.receipts = receiptsCaption({ day, receipts, events: receipts.events, record });
  if (edge) captions.edge = edgeCaption({ scoreboard, movements, site });

  // The discipline is enforced, not hoped for: a caption that breaks a
  // guardrail or drops its closer action fails the whole package.
  const closers = { calls: 'Follow for tomorrow\'s calls.', receipts: 'Save the receipts.', edge: 'Enter the bracket.' };
  for (const [k, caption] of Object.entries(captions)) {
    const problems = validateCaption(caption, { mustInclude: [closers[k]] });
    if (problems.length) throw new Error(`caption "${k}" failed validation: ${problems.join('; ')}`);
  }
  return { day, record, calls, receipts, edge, captions };
}

module.exports = {
  MAX_MATCH_CARDS, MAX_RECEIPT_CARDS,
  pickCorrect, pickProbP1, pickFavProb, pickName, winnerName,
  isUpsetPick, marketDisagrees, marketProbOfOurPick,
  loadRanks, decoratePred, selectCalls, selectReceipts, receiptView,
  runningRecord, oddsMovement, callsCaption, receiptsCaption, edgeCaption,
  winnerBacking, winnerBackingPct, WINNER_BACKING_EXPLAINER,
  MATCH_DIGIT_BASELINE, MATCH_SUB_BASELINE, MATCH_DIGIT_SIZE, MATCH_DIGIT_SIZE_SUB,
  matchDigitTop, matchDigitSize,
  buildPackageModel,
};
