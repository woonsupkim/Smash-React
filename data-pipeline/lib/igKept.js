// data-pipeline/lib/igKept.js
//
// The pure half of the kept-format generators (buildIgSeries.js series:
// bracket, one-number, closest-poll, climb, fortnight, rivalry,
// explainer, knockout-live). These are the formats Woon kept from the
// Dec 20, 2026 sample set (pick sheet in
// ~/workspace/proactivity/smash-sample-picks-2026-12-20/, samples in
// ~/workspace/smash-idea-samples/ and ~/workspace/smash-bracket-sample/).
//
// Same discipline as lib/igSeries.js: no rendering, no fs beyond what
// callers pass in, the no-call rule imported from lib/noCall (the one
// canonical copy), captions validated against lib/igGuardrails, and
// fail closed throughout - a selection the data cannot support comes
// back null or carries a named hold. No format here needs live
// in-match data; the pipeline has none and none is invented.
//
// Copy rules, enforced in the templates below and pinned by tests:
// no em dashes, no betting language (calls, not picks), and wherever a
// scoreboard-style number appears the winner backing is stated in
// plain language ("THE MODEL BACKS X"), never as a bare tip.

const { eventDay } = require('./eventDay');
const { ledgerNoCall } = require('./noCall');
const { findViolations } = require('./igGuardrails');
const { selectRisers, selectTitleRace, h2hBase } = require('./igSeries');
const { selectCalls, pickFavProb, pickName } = require('./igPackage');

const pct = (p) => `${Math.round(p * 100)}%`;
const lastName = (name) => String(name || '').split(' ').pop();

// ── Shared Elo formula ───────────────────────────────────────────────────
// The standard Elo win formula, the same one the bracket sample used:
// P(a beats b) = 1 / (1 + 10^(-(ra - rb) / 400)) on the tour's ratings
// for the event surface.

function eloWinProb(ra, rb) {
  if (typeof ra !== 'number' || typeof rb !== 'number') return null;
  return 1 / (1 + Math.pow(10, -(ra - rb) / 400));
}

function surfaceRating(elo, id, surface) {
  const row = elo?.[id];
  if (!row) return null;
  if (typeof row[surface] === 'number') return row[surface];
  return typeof row.all === 'number' ? row.all : null;
}

// ── 1 · THE BRACKET ──────────────────────────────────────────────────────
// Feed carousel (1080x1350) from the quarterfinals, both tours.
// Prediction edition: the full bracket, a model percentage per match
// (Elo formula on the tour's surface ratings), advancing calls to a
// champion. Tracked edition: results filled in, missed calls struck
// and tagged, advancing winners in colour, a running calls line.
//
// The field is the top 8 of title_odds for the tour. Default QF
// pairings are the standard seeded bracket slots against that field
// order (1v8, 4v5, 3v6, 2v7); a real draw's pairings can be passed in
// explicitly (the proof rerun passes the sample's pairings).

const BRACKET_QF_SLOTS = [[0, 7], [3, 4], [2, 5], [1, 6]];

function bracketMatch(a, b, elo, surface, round, slot) {
  const ra = surfaceRating(elo, a.id, surface);
  const rb = surfaceRating(elo, b.id, surface);
  if (ra == null || rb == null) return null;
  const probA = eloWinProb(ra, rb);
  return {
    round, slot,
    a: { ...a, rating: ra, prob: probA },
    b: { ...b, rating: rb, prob: 1 - probA },
    callId: probA >= 0.5 ? a.id : b.id,
    callName: probA >= 0.5 ? a.name : b.name,
    callProb: Math.max(probA, 1 - probA),
  };
}

function advance(match, winnerId) {
  const w = winnerId === match.a.id ? match.a : match.b;
  return { id: w.id, name: w.name, titleProb: w.titleProb };
}

function selectBracket({ eventObj, elo, pairings = null, results = null } = {}) {
  if (!eventObj || !Array.isArray(eventObj.odds) || eventObj.odds.length < 8) return null;
  const surface = eventObj.surface || 'hard';
  const field = eventObj.odds.slice(0, 8).map((o) => ({ id: o.id, name: o.name, titleProb: o.prob }));
  const byId = new Map(field.map((p) => [p.id, p]));
  let pairs;
  if (pairings) {
    if (!Array.isArray(pairings) || pairings.length !== 4) return null;
    pairs = pairings.map((pr) => [byId.get(pr[0]), byId.get(pr[1])]);
    if (pairs.some((pr) => !pr[0] || !pr[1])) return null;
  } else {
    pairs = BRACKET_QF_SLOTS.map(([i, j]) => [field[i], field[j]]);
  }
  const qf = pairs.map((pr, i) => bracketMatch(pr[0], pr[1], elo, surface, 'QF', `QF${i + 1}`));
  if (qf.some((m) => !m)) return null;
  // Prediction path: calls advance. SF1 = call of QF1 vs call of QF2,
  // SF2 = call of QF4 vs call of QF3 (the sample's bracket geometry).
  const sfCalls = [
    bracketMatch(advance(qf[0], qf[0].callId), advance(qf[1], qf[1].callId), elo, surface, 'SF', 'SF1'),
    bracketMatch(advance(qf[3], qf[3].callId), advance(qf[2], qf[2].callId), elo, surface, 'SF', 'SF2'),
  ];
  if (sfCalls.some((m) => !m)) return null;
  const finalCall = bracketMatch(advance(sfCalls[0], sfCalls[0].callId), advance(sfCalls[1], sfCalls[1].callId), elo, surface, 'F', 'F');
  if (!finalCall) return null;
  const champion = { id: finalCall.callId, name: finalCall.callName, prob: finalCall.callProb };
  const base = {
    event: eventObj.event, tour: eventObj.tour, surface, status: eventObj.status || null,
    field, qf, sf: sfCalls, final: finalCall, champion, tracked: null,
  };
  if (!results) return base;
  // Tracked edition: results maps a QF slot ("QF1") to the winner id.
  const tqf = [];
  for (const m of qf) {
    const winnerId = results[m.slot];
    if (!winnerId || (winnerId !== m.a.id && winnerId !== m.b.id)) return null;
    tqf.push({ ...m, winnerId, winnerName: winnerId === m.a.id ? m.a.name : m.b.name, correct: winnerId === m.callId });
  }
  const sfPairs = [
    [advance(tqf[0], tqf[0].winnerId), advance(tqf[1], tqf[1].winnerId)],
    [advance(tqf[3], tqf[3].winnerId), advance(tqf[2], tqf[2].winnerId)],
  ];
  const sfNext = sfPairs.map((pr, i) => bracketMatch(pr[0], pr[1], elo, surface, 'SF', `SF${i + 1}`));
  if (sfNext.some((m) => !m)) return null;
  const correct = tqf.filter((m) => m.correct).length;
  const champMatches = tqf.filter((m) => m.a.id === champion.id || m.b.id === champion.id);
  base.tracked = {
    qf: tqf, sfNext, callsCorrect: correct, callsTotal: tqf.length,
    championAlive: champMatches.length > 0 && champMatches.every((m) => m.winnerId === champion.id),
  };
  return base;
}

function bracketCaption({ sel, record = null }) {
  const lines = [
    `The Bracket, ${sel.event} ${sel.tour.toUpperCase()}, from the quarterfinals. Every percentage is the model on ${sel.surface} court ratings, and every call is on the record.`,
    `The road: ${sel.qf.map((m) => `${m.callName} ${pct(m.callProb)}`).join('; ')}.`,
    `Champion call: ${sel.champion.name}. The bracket updates as results land, misses included.`,
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Enter the bracket.',
  ];
  return lines.join('\n\n');
}

function bracketTrackedCaption({ sel, record = null }) {
  const t = sel.tracked;
  const miss = t.qf.find((m) => !m.correct);
  const lines = [
    `The Bracket, tracked: ${t.callsCorrect} of ${t.callsTotal} quarterfinal calls right at ${sel.event} ${sel.tour.toUpperCase()}.`,
    miss ? `The miss: we called ${miss.callName} at ${pct(miss.callProb)}; ${miss.winnerName} won it. It stays on the bracket, struck and tagged.` : 'No misses in the quarterfinals. The bracket keeps score either way.',
    `Next: ${t.sfNext.map((m) => `${m.a.name} vs ${m.b.name}`).join('; ')}. Champion call ${sel.champion.name} is ${t.championAlive ? 'still alive' : 'out'}.`,
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Enter the bracket.',
  ];
  return lines.join('\n\n');
}

// ── 2 · ONE NUMBER ───────────────────────────────────────────────────────
// Story: the day's most one-sided call as one giant percentage, with a
// link sticker slot to the match page. No-calls are excluded through
// the canonical rule: a pass can never be the day's biggest call.

function dayCalls(preds, day, { event = null } = {}) {
  return (preds?.predictions || [])
    .filter((p) => eventDay(p.date) === day && p.status !== 'void' && (!event || p.event === event))
    .filter((p) => !ledgerNoCall(p));
}

function callView(p) {
  const oppId = p.favorite === p.p1 ? p.p2 : p.p1;
  const oppName = p.favorite === p.p1 ? p.name2 : p.name1;
  return {
    id: p.id, tour: p.tour, event: p.event, surface: p.surface, date: p.date,
    favId: p.favorite, favName: p.favName, favProb: p.favProb,
    oppId, oppName, name1: p.name1, name2: p.name2, p1: p.p1, p2: p.p2,
    backingLine: `THE MODEL BACKS ${String(p.favName).toUpperCase()} AT ${pct(p.favProb)}`,
  };
}

function selectOneNumber(preds, day, opts = {}) {
  const calls = dayCalls(preds, day, opts);
  if (!calls.length) return null;
  const best = [...calls].sort((a, b) => b.favProb - a.favProb || String(a.id).localeCompare(String(b.id)))[0];
  return { day, ...callView(best) };
}

function oneNumberCaption({ sel, record = null }) {
  const lines = [
    `One Number: ${sel.favName} at ${pct(sel.favProb)} against ${sel.oppName} at ${sel.event}. The most one-sided call on today's card, stated plainly.`,
    'The full card, every call public and graded daily, is on the match page linked in the story.',
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

// ── 3 · CLOSEST MATCH POLL ───────────────────────────────────────────────
// Story pair: frame 1 asks who wins, with a native poll sticker slot
// and NO model number anywhere on it (the poll view below physically
// carries no probability, so the renderer cannot leak one). Frame 2 is
// the reveal, and it is the only frame that carries the number.

function selectClosestPoll(preds, day, opts = {}) {
  const calls = dayCalls(preds, day, opts);
  if (!calls.length) return null;
  const best = [...calls].sort((a, b) =>
    Math.abs(a.favProb - 0.5) - Math.abs(b.favProb - 0.5) || String(a.id).localeCompare(String(b.id)))[0];
  const v = callView(best);
  const poll = {
    id: v.id, tour: v.tour, event: v.event, surface: v.surface, date: v.date, day,
    p1: v.p1, p2: v.p2, name1: v.name1, name2: v.name2,
    options: [v.name1, v.name2],
  };
  const reveal = { ...poll, favId: v.favId, favName: v.favName, favProb: v.favProb, backingLine: v.backingLine };
  return { day, poll, reveal };
}

function closestPollCaption({ sel, record = null }) {
  const r = sel.reveal;
  const lines = [
    `Closest Match Poll: ${r.name1} vs ${r.name2} at ${r.event} is the tightest call on today's card. The poll ran first, in stories, with no number on it.`,
    `The reveal: the model backs ${r.favName} at ${pct(r.favProb)}. That is as close to a coin flip as a call gets, and it grades like every other call.`,
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

// ── 4 · THE CLIMB ────────────────────────────────────────────────────────
// Reel: one player's rating line drawn match by match from
// elo_history, ending on model rank vs printed rank. Real data only.
// THE BAR: a climber must have gained at least CLIMB_BAR points over
// their last 10 recorded matches. Below the bar there is no episode:
// the selection returns null and the CLI holds with the named hold
// "climb-no-climber". The bar exists so a flat week cannot be dressed
// up as a climb.

const CLIMB_BAR = 100;
const CLIMB_WINDOW = 10;

function selectClimb({ history, elo, names, ranks }, { window = CLIMB_WINDOW, bar = CLIMB_BAR } = {}) {
  const risers = selectRisers({ history, elo, names, ranks }, { window, limit: 50 });
  if (!risers) return null;
  const climber = risers.movers.find((m) => m.delta >= bar);
  if (!climber) return null;
  const series = history?.[climber.id] || [];
  return {
    ...climber, bar, window, series,
    asOf: risers.asOf, field: risers.field,
    start: series[0] || null, end: series[series.length - 1] || null,
  };
}

function climbCaption({ sel, record = null }) {
  const lines = [
    `The Climb: ${sel.name} gained ${sel.delta} Elo points over the last ${sel.window} matches, up to ${sel.current}. The line is drawn match by match from the same history file that prices every call.`,
    `Our book has ${sel.name} at No. ${sel.modelRank}${sel.rank != null ? `; the printed ranking says No. ${sel.rank}` : ''}. The printed rankings have not caught up.`,
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

// ── 5 · ONE PLAYER, ONE FORTNIGHT (FAST) ─────────────────────────────────
// Reel: the title race bar race, cut fast. Total runtime target is
// 10 to 12 seconds (FORTNIGHT_TIMING, enforced by the renderer's frame
// budget and probed in the manifest): quick steps between snapshots,
// no lingering frames. The featured player is the biggest mover across
// the full snapshot history among the final top five.

const FORTNIGHT_TIMING = { fps: 24, targetSec: 11, minSec: 10, maxSec: 12 };

function selectFortnight(eventObj) {
  const race = selectTitleRace(eventObj);
  if (!race || race.snapshots.length < 2) return null;
  const first = race.snapshots[0], last = race.snapshots[race.snapshots.length - 1];
  let featured = null;
  for (const p of race.top5) {
    const from = first.odds?.[p.name];
    const to = last.odds?.[p.name];
    if (typeof from !== 'number' || typeof to !== 'number') continue;
    const delta = to - from;
    if (!featured || delta > featured.delta) featured = { id: p.id, name: p.name, from, to, delta };
  }
  if (!featured) return null;
  return { race, featured, snapshots: race.snapshots, timing: FORTNIGHT_TIMING };
}

function fortnightCaption({ sel }) {
  const f = sel.featured;
  const lines = [
    `One Player, One Fortnight: ${f.name} moved from ${pct(f.from)} to ${pct(f.to)} for the ${sel.race.event} title across ${sel.snapshots.length} snapshots, the biggest move in the race.`,
    `The table now: ${sel.race.top5.map((p) => `${p.name} ${pct(p.prob)}`).join(', ')}.`,
    'The race reruns after every round, from the same simulation that grades our calls.',
    'Follow the race.',
  ];
  return lines.join('\n\n');
}

// ── 6 · RIVALRY, BY THE NUMBERS (FAST) ───────────────────────────────────
// Reel, about 12 seconds: the last five graded meetings of a pair
// stepping through quickly, ending on the head-to-head line when no
// current pair price exists (a locked, unplayed prediction between
// the pair). Meetings and model numbers come from track_record.json
// through the deployed-pick accessors in lib/igPackage; the head to
// head comes from h2h.json through igSeries.h2hBase.

const RIVALRY_TIMING = { fps: 24, targetSec: 12 };

function pairKey(a, b) { return [a, b].sort().join('_'); }

function selectRivalry({ track, h2h, names, preds = null }, { pair = null, limit = 5 } = {}) {
  const byPair = new Map();
  for (const m of track?.matches || []) {
    const key = pairKey(m.p1, m.p2);
    byPair.set(key, [...(byPair.get(key) || []), m]);
  }
  let chosen = null;
  if (pair) {
    const rows = byPair.get(pairKey(pair[0], pair[1])) || [];
    if (rows.length) chosen = { ids: [...pair], rows };
  } else {
    const candidates = [];
    for (const [key, rows] of byPair) {
      if (rows.length < limit) continue;
      const ids = key.split('_');
      if (!h2hBase(h2h, ids[0], ids[1], names)) continue;
      const latest = rows.map((m) => m.date).sort().pop();
      candidates.push({ ids, rows, latest });
    }
    candidates.sort((a, b) => b.rows.length - a.rows.length || String(b.latest).localeCompare(String(a.latest)));
    if (candidates.length) chosen = candidates[0];
  }
  if (!chosen) return null;
  const meetings = [...chosen.rows]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-limit)
    .map((m) => ({
      id: m.id, date: eventDay(m.date), event: m.event, surface: m.surface, score: m.score || '',
      winnerId: m.winner, winnerName: m.winner === m.p1 ? m.name1 : m.name2,
      loserName: m.winner === m.p1 ? m.name2 : m.name1,
      pickName: pickName(m), pickProb: pickFavProb(m),
    }));
  if (meetings.length < limit) return null;
  const [aId, bId] = chosen.ids;
  const nameA = names?.get(aId) || meetings[0].winnerName;
  const base = h2hBase(h2h, aId, bId, names);
  let pairPrice = null;
  for (const p of preds?.predictions || []) {
    if (p.winner == null && p.status !== 'void' && pairKey(p.p1, p.p2) === pairKey(aId, bId) && !ledgerNoCall(p)) {
      pairPrice = callView(p);
      break;
    }
  }
  const ending = pairPrice
    ? { kind: 'price', line: `NEXT MEETING: THE MODEL BACKS ${pairPrice.favName.toUpperCase()} AT ${pct(pairPrice.favProb)}`, pairPrice }
    : { kind: 'h2h', line: base ? base.line : null, form: base ? base.form : null };
  if (ending.kind === 'h2h' && !ending.line) return null;
  return {
    pair: chosen.ids, nameA, nameB: names?.get(bId) || null,
    meetings, ending, timing: RIVALRY_TIMING,
    wins: {
      [aId]: meetings.filter((m) => m.winnerId === aId).length,
      [bId]: meetings.filter((m) => m.winnerId === bId).length,
    },
  };
}

function rivalryCaption({ sel, record = null }) {
  const lastM = sel.meetings[sel.meetings.length - 1];
  const lines = [
    `Rivalry, by the Numbers: the last ${sel.meetings.length} graded meetings, stepping through fast. Most recent: ${lastM.winnerName} def. ${lastM.loserName} ${lastM.score} at ${lastM.event}, and the model backed ${lastM.pickName} at ${pct(lastM.pickProb)} before it.`,
    sel.ending.kind === 'h2h'
      ? `No current price exists for the next meeting, so it ends on the head to head: ${sel.ending.line.toLowerCase()}.`
      : `A current price exists for the next meeting: the model backs ${sel.ending.pairPrice.favName} at ${pct(sel.ending.pairPrice.favProb)}.`,
    ...(record ? [`Running record: ${record.correct.toLocaleString()} of ${record.n.toLocaleString()} winners called (${record.acc}%).`] : []),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

// ── 7 · PLAIN EXPLAINER ──────────────────────────────────────────────────
// Story, occasional: a template that takes a concept, a two-line
// plain English explanation, and one live example. The built-in first
// concept is What a Split Means. The validation is the format: the
// explanation must be exactly two lines, each short enough to read at
// story size, and guardrail clean; anything else is a named hold, not
// a render.

const EXPLAINER_MAX_LINE = 110;

const BUILTIN_EXPLAINERS = {
  split: {
    key: 'split',
    concept: 'WHAT A SPLIT MEANS',
    lines: [
      'Our number and the market number name different winners.',
      'That is a split: the call we are graded hardest on.',
    ],
  },
};

function validateExplainer(exp) {
  const problems = [];
  if (!exp || typeof exp !== 'object') return ['explainer is missing or not an object'];
  if (typeof exp.concept !== 'string' || !exp.concept.trim()) problems.push('concept is missing or empty');
  if (!Array.isArray(exp.lines) || exp.lines.length !== 2) {
    problems.push('explanation must be exactly two lines');
  } else {
    exp.lines.forEach((ln, i) => {
      if (typeof ln !== 'string' || !ln.trim()) problems.push(`line ${i + 1} is missing or empty`);
      else if (ln.length > EXPLAINER_MAX_LINE) problems.push(`line ${i + 1} is ${ln.length} chars, over the ${EXPLAINER_MAX_LINE} char plain-language cap`);
    });
  }
  const text = [exp.concept || '', ...(Array.isArray(exp.lines) ? exp.lines : [])].join('\n');
  for (const v of findViolations(text)) problems.push(`guardrail: ${v}`);
  if (/—/.test(text)) problems.push('em dash in explainer copy');
  return problems;
}

function selectExplainer({ conceptKey = 'split', custom = null, preds = null, day = null, event = null } = {}) {
  const exp = custom || BUILTIN_EXPLAINERS[conceptKey];
  if (!exp) return { explainer: null, holds: [{ code: 'explainer-unknown-concept', concept: conceptKey }] };
  const problems = validateExplainer(exp);
  if (problems.length) return { explainer: null, holds: [{ code: 'explainer-invalid', problems }] };
  let example = null;
  if (exp.key === 'split' || conceptKey === 'split') {
    if (!preds || !day) return { explainer: null, holds: [{ code: 'explainer-no-live-example', note: 'the split explainer needs a day slate' }] };
    const sel = selectCalls(preds, day, { event });
    const split = (sel?.calls || []).find((c) => c._split);
    if (!split) return { explainer: null, holds: [{ code: 'explainer-no-live-example', note: 'no split call on the day slate' }] };
    const market = typeof split._marketProb === 'number' ? split._marketProb : null;
    example = {
      matchId: split.id, name1: split.name1, name2: split.name2, event: split.event,
      favName: split.favName, favProb: split.favProb, marketProb: market,
      line: market != null
        ? `WE SAY ${split.favName.toUpperCase()} ${pct(split.favProb)}. THE MARKET SAID ${pct(market)}.`
        : `WE SAY ${split.favName.toUpperCase()} ${pct(split.favProb)}. THE MARKET NAMED THE OTHER WINNER.`,
    };
  } else if (custom?.example) {
    example = custom.example;
  }
  if (!example) return { explainer: null, holds: [{ code: 'explainer-no-live-example' }] };
  return { explainer: { concept: exp.concept, lines: exp.lines, example }, holds: [] };
}

function explainerCaption({ sel }) {
  const e = sel.explainer;
  const lines = [
    `${e.concept.charAt(0)}${e.concept.slice(1).toLowerCase()}: ${e.lines.join(' ')}`,
    `Today's example: ${e.example.line.toLowerCase()}.`,
    'Plain language, one idea, one live example. Used when a concept in the day\'s content needs it.',
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

// ── 8 · KNOCKOUT LIVE ────────────────────────────────────────────────────
// Story, the AI come-to-life format, built to the APPROVED v9 standard
// (Woon, Dec 21, 2026: "Love it"). The generator spends NO new video
// generation: it takes an existing AI motion take plus the result
// inputs, and assembles with data-pipeline/knockoutLive.py, a port of
// the v8/v9 sample assembly (scratch/build-frames-v8.py,
// build-result-v8.py, build-v8.py, build-v9.py in
// ~/workspace/smash-idea-samples/).
//
// The v9 standard, as constants so a drift fails a test:
// - the take opens at full brightness, no fade in;
// - the action in the take is the v6 PLAYFUL PUSH: the winner turns
//   with a smile and gives the loser one light open-handed push, the
//   loser stumbles or slides out playfully. Generation wording note:
//   a firm or serious push wording was blocked twice by the video
//   tool's integrity check on Dec 21, 2026, while the playful push
//   wording passed. Production takes must be generated with the
//   playful push pattern, never a firm-push rewording.
// - the ending still is the winner's CROPPED (waist-up) repo cutout
//   placed at the SAME eye level and position where the motion leaves
//   her: the still is composed around the measured settle offset, and
//   the result block (photo plus name, KNOCKS OUT line, score, chip)
//   is shifted by the same offset to meet her. The player is never
//   glided or moved down to a recomposed card.
// - the motion-to-still transition is a GRADUAL eased crossfade of
//   1.0 second: FADE_FRAMES frames at FADE_FPS, smoothstep, starting
//   once she has settled front-facing. The final motion frame is
//   pixel-identical to the still, and the result segment opens on
//   that same still with the text animating in around it.
// - cap: ONE generation per day in production use
//   (GENERATION_CAP_PER_DAY, recorded in every manifest); the motion
//   graphics Knockout remains the fallback.
// With no take supplied the series fails closed with the named hold
// "no-motion-take" (see buildIgSeries.js).

const KNOCKOUT_LIVE = {
  fadeFrames: 30,
  fadeFps: 30,
  takeFps: 30,
  takeTrimSec: 4.6,
  resultSec: 2.4,
  generationCapPerDay: 1,
  width: 1080,
  height: 1920,
};

function smoothstep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function fadeAlphas(frames = KNOCKOUT_LIVE.fadeFrames) {
  return Array.from({ length: frames }, (_, i) => smoothstep((i + 1) / frames));
}

function validateKnockoutLiveInput(input) {
  const problems = [];
  if (!input || typeof input !== 'object') return ['knockout-live input is missing'];
  if (!input.take) problems.push('no-motion-take');
  for (const f of ['winnerId', 'loserId', 'winnerName', 'loserName', 'score', 'eventLabel', 'dayLabel']) {
    if (typeof input[f] !== 'string' || !input[f].trim()) problems.push(`missing ${f}`);
  }
  if (typeof input.modelProb !== 'number' || input.modelProb <= 0.5 || input.modelProb >= 1) {
    problems.push('modelProb must be the winner\'s model probability, above 0.5 and below 1');
  }
  if (typeof input.score === 'string' && !/^\d+-\d+/.test(input.score.trim())) problems.push('score does not look like a tennis score');
  const text = [input.winnerName, input.loserName, input.eventLabel, input.dayLabel].filter(Boolean).join(' ');
  for (const v of findViolations(text)) problems.push(`guardrail: ${v}`);
  return problems;
}

function knockoutLiveChip(modelProb) {
  return `THE MODEL CALLED IT - ${pct(modelProb)}`;
}

module.exports = {
  pct, lastName, eloWinProb, surfaceRating,
  BRACKET_QF_SLOTS, selectBracket, bracketCaption, bracketTrackedCaption,
  dayCalls, callView, selectOneNumber, oneNumberCaption,
  selectClosestPoll, closestPollCaption,
  CLIMB_BAR, CLIMB_WINDOW, selectClimb, climbCaption,
  FORTNIGHT_TIMING, selectFortnight, fortnightCaption,
  RIVALRY_TIMING, pairKey, selectRivalry, rivalryCaption,
  EXPLAINER_MAX_LINE, BUILTIN_EXPLAINERS, validateExplainer, selectExplainer, explainerCaption,
  KNOCKOUT_LIVE, smoothstep, fadeAlphas, validateKnockoutLiveInput, knockoutLiveChip,
};
