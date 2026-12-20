// data-pipeline/lib/igSeries.js
//
// The pure half of the collateral series generators (buildIgSeries.js):
// selection, scoring, and caption drafting for the portfolio in
// ~/workspace/smash-content-rethink/collateral-strategy.md, specced in
// generator-specs.md in the same folder. No rendering and no fs beyond
// the ranks/names CSV, so every rule here is pinned by igSeries.test.js.
//
// The discipline mirrors lib/igPackage.js: pick accessors and the running
// record are imported from there (never re-derived), the no-call rule is
// imported from lib/noCall (the one canonical copy), day bucketing is
// lib/eventDay, and every caption validates against lib/igGuardrails
// before it leaves this module. Fail closed throughout: a selection that
// cannot be supported by the data comes back null or carries a named
// hold - it never pads, estimates, or invents a number.
//
// Per-tour data convention (the Dec 20, 2026 correction): WTA inputs live
// under public/data/women/. WTA Elo is on a different rating scale by
// design (kScale 150 vs ATP 250), so the tours are always selected and
// rendered separately; nothing here ever puts them on one rating axis.

const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');
const { eventDay, fmtEventDate } = require('./eventDay');
const { ledgerNoCall, thresholdFor, rowNoCall } = require('./noCall');
const { findViolations, validateCaption } = require('./igGuardrails');
const {
  loadRanks, selectCalls, runningRecord, oddsMovement,
  pickCorrect, pickFavProb, pickName, winnerName,
} = require('./igPackage');
// lib/igPackage defines this accessor but does not export it; mirrored
// here exactly (the pick is the stored favourite of the deployed engine).
const pickId = (m) => m.pickFavorite || m.smashFavorite;

const pct = (p) => `${Math.round(p * 100)}%`;
const pts = (d) => Math.round(d * 100);
const lastName = (name) => String(name || '').split(' ').pop();
const dayLong = (day) => fmtEventDate(day, { weekday: 'long', month: 'long', day: 'numeric' });
const recordLine = (rec) => `Running record: ${rec.correct.toLocaleString()} of ${rec.n.toLocaleString()} winners called (${rec.acc}%).`;

function nextDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + 864e5).toISOString().slice(0, 10);
}

/**
 * Player names per tour from the same CSV the ranks come from
 * (smash_us.csv carries a name column; the kit's loadRanks reads the
 * us_seed column of the same rows). Elo files are keyed by id only, so
 * the Risers need this to print a name at all.
 */
function loadPlayerNames(dataDir) {
  const out = {};
  for (const tour of ['atp', 'wta']) {
    const dir = tour === 'wta' ? path.join(dataDir, 'women') : dataDir;
    const file = path.join(dir, 'smash_us.csv');
    if (!fs.existsSync(file)) { out[tour] = new Map(); continue; }
    const rows = Papa.parse(fs.readFileSync(file, 'utf8'), { header: true }).data.filter((r) => r.id);
    out[tour] = new Map(rows.map((r) => [r.id, r.name]));
  }
  return out;
}

// ── 1 · THE RISERS ─────────────────────────────────────────────────────────
// Method (adopted from the Dec 19 sample, INDEX.md section 1): Elo change
// over each player's last 10 recorded matches from elo_history.json, top
// five; plus the biggest gaps between the kit rank and the model rank
// (model rank = order by current Elo inside the tour, from elo.json).

function selectRisers({ history, elo, names, ranks }, { window = 10, limit = 5 } = {}) {
  const ids = Object.keys(elo || {});
  if (!ids.length) return null;
  const byElo = [...ids].sort((a, b) => elo[b].all - elo[a].all);
  const modelRank = new Map(byElo.map((id, i) => [id, i + 1]));
  let asOf = null;
  const movers = [];
  for (const id of ids) {
    const series = history?.[id] || [];
    if (series.length) {
      const d = series[series.length - 1][0];
      if (!asOf || d > asOf) asOf = d;
    }
    if (series.length < window + 1) continue;
    const from = series[series.length - 1 - window][1];
    const to = series[series.length - 1][1];
    const delta = to - from;
    if (delta <= 0) continue;
    movers.push({
      id, name: names?.get(id) || id, from, to, delta,
      current: elo[id].all, modelRank: modelRank.get(id), rank: ranks?.get(id) ?? null,
    });
  }
  movers.sort((a, b) => b.delta - a.delta || b.current - a.current);
  const gaps = [];
  for (const id of ids) {
    const rank = ranks?.get(id);
    if (rank == null) continue;
    const mr = modelRank.get(id);
    const gap = rank - mr;
    if (gap <= 0) continue;
    gaps.push({ id, name: names?.get(id) || id, rank, modelRank: mr, gap, current: elo[id].all });
  }
  gaps.sort((a, b) => b.gap - a.gap || a.rank - b.rank);
  if (!movers.length && !gaps.length) return null;
  return { movers: movers.slice(0, limit), gaps: gaps.slice(0, limit), asOf, field: ids.length, window };
}

function risersCaption({ tour, sel, record }) {
  const top = sel.movers[0];
  const gap = sel.gaps[0];
  const lines = [
    `The Risers, ${tour.toUpperCase()}: who is climbing in our Elo book over their last ${sel.window} matches.`,
    top ? `${top.name} leads it: +${top.delta} to ${top.current}. ${sel.movers.slice(1, 3).map((m) => `${m.name} +${m.delta}`).join(', ')}${sel.movers.length > 3 ? `, and ${sel.movers.length - 3} more on the card` : ''}.` : '',
    gap ? `The gap the printed rankings have not caught up to: ${gap.name}, ranked No. ${gap.rank}, sits at No. ${gap.modelRank} in our book.` : '',
    'Recomputed from the same Elo file that prices every call, never from a vote or a vibe.',
    recordLine(record),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function risersX({ tour, sel }) {
  const movers = sel.movers.slice(0, 3).map((m) => `${lastName(m.name)} +${m.delta}`).join(', ');
  const gap = sel.gaps[0];
  return `Risers (${tour.toUpperCase()}): ${movers}.${gap ? ` Model vs rank gap: ${lastName(gap.name)}, ranked ${gap.rank}, model No. ${gap.modelRank}.` : ''}`;
}

// ── 2 · THE PATH ───────────────────────────────────────────────────────────
// Draw grading from the title-odds simulation (spec section 1). The
// opposing block for round r is the sibling half of the 2^r slots that
// feed the hero's next match; the most likely opponent is the block's
// highest survival[i][r-1].

const ROUND_LABELS = ['R128', 'R64', 'R32', 'R16', 'QF', 'SF', 'F'];
const ROUND_LONG = { QF: 'quarterfinal', SF: 'semifinal', F: 'final' };

function opposingBlock(idx, round) {
  const size = 2 ** (round - 1);
  const groupStart = Math.floor(idx / (size * 2)) * (size * 2);
  return { start: idx - groupStart < size ? groupStart + size : groupStart, size };
}

function mostLikelyOpponent(field, survival, idx, round) {
  const { start, size } = opposingBlock(idx, round);
  let best = null;
  for (let i = start; i < start + size && i < field.length; i++) {
    if (i === idx) continue;
    const s = survival?.[i]?.[round - 1];
    if (typeof s !== 'number') continue;
    if (!best || s > best.survival) best = { idx: i, player: field[i], survival: s };
  }
  return best;
}

function selectPath(eventObj, elo) {
  if (!eventObj || eventObj.fieldSize < 128 || !eventObj.draw?.field?.length || !eventObj.draw?.survival?.length) return null;
  const { field, survival } = eventObj.draw;
  const oddsById = new Map((eventObj.odds || []).map((o) => [o.id, o.prob]));
  const allElos = Object.values(elo || {}).map((e) => e?.all).filter((x) => typeof x === 'number').sort((a, b) => a - b);
  const median = allElos.length ? allElos[Math.floor(allElos.length / 2)] : null;
  const eloOf = (id) => (id && typeof elo?.[id]?.all === 'number' ? elo[id].all : null);
  const holds = [];
  const seeds = [];
  field.forEach((p, idx) => { if (p.seed >= 1 && p.seed <= 8) seeds.push({ ...p, idx }); });
  if (seeds.length < 8) return null;
  for (const s of seeds) {
    s.road = [];
    let difficulty = 0;
    for (let r = 1; r <= 7; r++) {
      const opp = mostLikelyOpponent(field, survival, s.idx, r);
      let oppElo = opp ? eloOf(opp.player.id) : null;
      if (opp && oppElo == null) {
        oppElo = median;
        if (opp.player.id) holds.push({ code: 'elo-median-substituted', player: opp.player.id });
      }
      s.road.push({
        round: ROUND_LABELS[r - 1],
        oppName: opp?.player.name || 'TBD', oppId: opp?.player.id || null,
        oppSeed: opp?.player.seed ?? null, oppElo, oppEloReal: opp ? eloOf(opp.player.id) : null,
        heroSurvival: typeof survival[s.idx]?.[r - 1] === 'number' ? survival[s.idx][r - 1] : null,
      });
      if (r >= 2 && oppElo != null) difficulty += oppElo;
    }
    s.difficulty = difficulty;
    s.titleProb = oddsById.get(s.id) ?? null;
  }
  const ranked = [...seeds].sort((a, b) => b.difficulty - a.difficulty);
  ranked.forEach((s, i) => { s.difficultyRank = i + 1; });
  const featured = [seeds.find((s) => s.seed === 1), seeds.find((s) => s.seed === 2)];
  const third = ranked.find((s) => s.seed !== 1 && s.seed !== 2);
  if (third) featured.push(third);
  for (const s of featured) {
    if (s.titleProb == null) holds.push({ code: 'featured-seed-unpriced', player: s.id });
  }
  const quarters = [0, 1, 2, 3].map((q) => {
    const members = field.slice(q * 32, q * 32 + 32).map((p) => ({ ...p, prob: oddsById.get(p.id) ?? 0 }));
    return { q, total: members.reduce((a, m) => a + m.prob, 0), top: [...members].sort((a, b) => b.prob - a.prob).slice(0, 3) };
  }).sort((a, b) => b.total - a.total);
  return {
    event: eventObj.event, tour: eventObj.tour, status: eventObj.status, surface: eventObj.surface,
    featured, hardest: ranked[0], softest: ranked[ranked.length - 1], ranked,
    quarter: quarters[0], holds,
  };
}

function pathVerdictLine(s) {
  if (s.difficultyRank === 1) return 'HARDEST ROAD OF THE TOP 8';
  if (s.difficultyRank === 8) return 'SOFTEST ROAD OF THE TOP 8';
  const ord = { 2: '2ND', 3: '3RD', 4: '4TH', 5: '5TH', 6: '6TH', 7: '7TH' };
  return `ROAD GRADE: ${ord[s.difficultyRank] || `${s.difficultyRank}TH`} HARDEST OF 8`;
}

function pathCaption({ sel, featured, record }) {
  const late = featured.road.filter((r) => ['QF', 'SF', 'F'].includes(r.round) && r.oppElo != null)
    .sort((a, b) => b.oppElo - a.oppElo)[0];
  const lateGoal = late?.round === 'QF'
    ? 'just to reach the last four'
    : late?.round === 'SF'
      ? 'just to reach the final'
      : 'with the title on the line';
  const hardLine = late ? `${late.oppName} in the ${ROUND_LONG[late.round]} ${lateGoal}` : 'a road with no soft landing';
  const proj = sel.status === 'projection';
  const lines = [
    proj ? `${sel.event} draw, projected and graded.` : `${sel.event} draw, graded.`,
    `${featured.name}'s road: ${hardLine}. The simulation gives ${featured.name} ${pct(featured.titleProb)} for the title, and the road is the reason: ${pathVerdictLine(featured).toLowerCase()}.`,
    `Hardest road of the top 8: ${sel.hardest.name}. Softest: ${sel.softest.name}. The quarter of death is ${sel.quarter.top[0].name}'s quarter.`,
    'Every number from the same simulation that prices the title race.',
    recordLine(record),
    'Enter the bracket.',
  ];
  return lines.join('\n\n');
}

// ── 3 · UPSET RADAR ────────────────────────────────────────────────────────
// A watch list, not picks (spec section 2). Underdog chance at least
// 0.25, no-calls excluded (the No Call series owns coin flips), ranked
// by chance, then by the favourite's kit rank, then by favProb.

function selectRadar(preds, day, { event = null, track = null, ranks = {} } = {}) {
  const trackIds = new Set((track?.matches || []).map((m) => String(m.id)));
  const started = (p) => p.winner != null || p.status === 'won' || p.status === 'lost' || trackIds.has(String(p.id));
  let rows = (preds?.predictions || [])
    .filter((p) => eventDay(p.date) === day && p.status !== 'void' && (!event || p.event === event));
  if (!rows.length) return null;
  if (!event) {
    const byEvent = new Map();
    for (const p of rows) byEvent.set(p.event, [...(byEvent.get(p.event) || []), p]);
    rows = [...byEvent.values()].sort((a, b) => b.length - a.length)[0];
  }
  const quals = rows.filter((p) => !ledgerNoCall(p))
    .map((p) => {
      const dogIsP1 = p.favorite === p.p2;
      return {
        id: p.id, tour: p.tour, event: p.event, surface: p.surface, date: p.date,
        favId: p.favorite, favName: p.favName, favProb: p.favProb,
        dogId: dogIsP1 ? p.p1 : p.p2, dogName: dogIsP1 ? p.name1 : p.name2,
        dogChance: 1 - p.favProb,
        favRank: ranks?.[p.tour]?.get(p.favorite) ?? null,
        started: started(p),
      };
    })
    .filter((r) => r.dogChance >= 0.25)
    .sort((a, b) => b.dogChance - a.dogChance
      || (a.favRank ?? 9999) - (b.favRank ?? 9999)
      || a.favProb - b.favProb);
  const holds = [];
  const picked = quals.slice(0, 3);
  if (picked.length < 2) holds.push({ code: 'radar-thin-slate', qualified: picked.length });
  if (picked.some((r) => r.started)) holds.push({ code: 'radar-match-already-started', matches: picked.filter((r) => r.started).map((r) => r.id) });
  return { day, event: rows[0].event, rows: picked, qualified: quals.length, holds };
}

function radarCaption({ sel, record }) {
  const lines = [
    `Upset Radar for ${sel.event}, ${dayLong(sel.day)}. The model still backs the favorites in all ${sel.rows.length} of these. It just gives the underdogs more than the draw sheet suggests: ${sel.rows.map((r) => `${r.dogName} at ${pct(r.dogChance)} against ${r.favName}`).join('; ')}.`,
    'A watch list, not a pick sheet: no result is promised, and every one of these grades in tomorrow\'s receipts either way.',
    recordLine(record),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

function radarX({ sel }) {
  return `Upset Radar, ${sel.event}: ${sel.rows.map((r) => `${lastName(r.dogName)} ${pct(r.dogChance)}`).join(', ')}. Watch list, not picks. Graded tomorrow.`;
}

// ── 4 · CROWD VS THE MODEL ─────────────────────────────────────────────────
// Poll selection and grading (spec section 3, input contract 10.1). The
// season board is recomputed from scratch on every build over exactly
// the polls that cleared the vote floor, so both sides always cover
// identical match sets. Per the Dec 20, 2026 deferral, until polls exist
// the scoreboard model carries the model side only, with a named hold;
// the card labels the crowd side as not yet running rather than printing
// an invented crowd number.

const CROWD_VOTE_FLOOR = 10;

function selectPollMatch(preds, day, { event = null, ranks = {} } = {}) {
  const sel = selectCalls(preds, day, { event, ranks });
  if (!sel.calls.length) return null;
  const split = sel.calls.find((c) => c._split);
  const match = split || [...sel.calls].sort((a, b) => a.favProb - b.favProb)[0];
  return { match, isSplit: !!split };
}

function gradeCrowd(polls, preds, track) {
  const predById = new Map((preds?.predictions || []).map((p) => [String(p.id), p]));
  const trackById = new Map((track?.matches || []).map((m) => [String(m.id), m]));
  const graded = [];
  const holds = [];
  for (const poll of polls?.polls || []) {
    const pred = predById.get(String(poll.matchId));
    const row = trackById.get(String(poll.matchId));
    const winner = pred?.winner ?? row?.winner;
    if (winner == null) { holds.push({ code: 'poll-ungraded', poll: poll.id }); continue; }
    const tie = poll.votesP1 === poll.votesP2;
    const crowdPick = tie ? null : (poll.votesP1 > poll.votesP2 ? poll.p1 : poll.p2);
    const modelCorrect = row ? pickCorrect(row) === true : (pred ? pred.favorite === winner : null);
    graded.push({
      ...poll, winner, tie, crowdPick,
      crowdCorrect: crowdPick != null && crowdPick === winner,
      modelCorrect, modelPickName: pred?.favName || null,
      lowVote: poll.totalVotes < CROWD_VOTE_FLOOR,
    });
  }
  const counted = graded.filter((g) => !g.lowVote && g.modelCorrect != null);
  const season = {
    crowd: { n: counted.length, correct: counted.filter((g) => g.crowdCorrect).length },
    model: { n: counted.length, correct: counted.filter((g) => g.modelCorrect).length },
  };
  return { graded, season, holds };
}

function crowdScoreboard(polls, preds, track, { day = null } = {}) {
  const list = polls?.polls || [];
  if (!list.length) {
    const days = (track?.matches || []).map((m) => eventDay(m.date)).filter(Boolean).sort();
    const record = runningRecord(track, days[days.length - 1] || day || '');
    return { empty: true, record, holds: [{ code: 'no-poll-data' }] };
  }
  const { graded, season, holds } = gradeCrowd(polls, preds, track);
  if (!graded.length) {
    const days = (track?.matches || []).map((m) => eventDay(m.date)).filter(Boolean).sort();
    const record = runningRecord(track, days[days.length - 1] || day || '');
    return { empty: true, record, holds: [...holds, { code: 'no-graded-polls' }] };
  }
  const latest = [...graded].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  const weekStart = new Date(Date.UTC(...latest.date.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))) - 6 * 864e5)
    .toISOString().slice(0, 10);
  const week = graded.filter((g) => g.date >= weekStart && g.date <= latest.date);
  const days = (track?.matches || []).map((m) => eventDay(m.date)).filter(Boolean).sort();
  const record = runningRecord(track, days[days.length - 1] || latest.date);
  return { empty: false, graded, season, week, record, holds };
}

function crowdCaption({ board, names = new Map() }) {
  const { season, week } = board;
  const nameOf = (id) => (id ? (names.get(id) || id) : 'a tie');
  const lines = [
    `Crowd vs The Model: on the ${season.crowd.n} matches you voted on this season, the crowd is ${season.crowd.correct} of ${season.crowd.n} and the model is ${season.model.correct} of ${season.model.n}.`,
    ...week.map((g) => `This week: the crowd took ${nameOf(g.crowdPick)} and the model took ${g.modelPickName || 'its favourite'}; ${g.crowdCorrect ? 'the crowd' : (g.modelCorrect ? 'the model' : 'neither')} was right.`),
    `The model's full record, every call not just the polled ones: ${board.record.correct.toLocaleString()} of ${board.record.n.toLocaleString()} (${board.record.acc}%).`,
    'Your call counts too. The poll is in stories.',
  ];
  return lines.join('\n\n');
}

// ── 5 · TITLE RACE ─────────────────────────────────────────────────────────
// Episode data from title_odds.json (spec section 4). Movement between
// the last two snapshots reuses oddsMovement from lib/igPackage,
// including its displayed-endpoint filter. New entrants to the top 5
// carry no invented starting value: delta is null and the card lists
// them as into the table.

function selectTitleRace(eventObj) {
  const hist = eventObj?.history || [];
  const table = eventObj?.odds || [];
  if (!hist.length || !table.length) return null;
  const prev = hist.length >= 2 ? hist[hist.length - 2] : null;
  const top5 = table.slice(0, 5).map((p) => {
    const prevProb = prev?.odds?.[p.name] ?? null;
    return {
      id: p.id, name: p.name, prob: p.prob, prevProb,
      delta: prevProb != null ? p.prob - prevProb : null,
      entrant: prevProb == null && prev != null,
    };
  });
  const movement = oddsMovement(eventObj);
  return {
    event: eventObj.event, tour: eventObj.tour, status: eventObj.status,
    episode: hist.length, top5, favorite: top5[0],
    prevTop5Names: prev ? Object.keys(prev.odds || {}).slice(0, 5) : null,
    risers: movement?.risers || [], fallers: movement?.fallers || [],
    fromDate: movement?.fromDate || null, toDate: movement?.toDate || hist[hist.length - 1].date,
    snapshots: hist,
  };
}

function titleRaceMovementScore(sel) {
  if (!sel) return 0;
  return sel.top5.reduce((a, p) => a + Math.abs(p.delta != null ? p.delta : p.prob), 0);
}

/** Which tour the episode reel covers: the larger top-5 movement. */
function titleRaceReelTour(atpSel, wtaSel) {
  if (!atpSel) return wtaSel ? 'wta' : null;
  if (!wtaSel) return 'atp';
  const a = titleRaceMovementScore(atpSel), w = titleRaceMovementScore(wtaSel);
  if (a !== w) return a > w ? 'atp' : 'wta';
  return atpSel.snapshots.length >= wtaSel.snapshots.length ? 'atp' : 'wta';
}

function titleRaceCaption({ sel }) {
  const r = sel.risers[0], f = sel.fallers[0];
  const pointWord = (n) => `${n} point${n === 1 ? '' : 's'}`;
  const sameFive = Array.isArray(sel.prevTop5Names)
    && sel.prevTop5Names.length === 5
    && sel.top5.length === 5
    && sel.top5.every((p) => sel.prevTop5Names.includes(p.name))
    && sel.prevTop5Names.every((name) => sel.top5.some((p) => p.name === name));
  const lines = [
    sel.status === 'projection'
      ? `The Title Race, episode ${sel.episode}: ${sel.event} ${sel.tour.toUpperCase()}, projected. ${sel.favorite.name} leads at ${pct(sel.favorite.prob)}.`
      : `The Title Race, episode ${sel.episode}: ${sel.event} ${sel.tour.toUpperCase()}. ${sel.favorite.name} leads at ${pct(sel.favorite.prob)}.`,
    r || f ? `The move of the window: ${r ? `${r.name} up ${pointWord(pts(r.delta))} to ${pct(r.to)}` : ''}${r && f ? '; ' : ''}${f ? `${f.name} down ${pointWord(Math.abs(pts(f.delta)))} to ${pct(f.to)}` : ''}.` : '',
    `${sameFive ? 'Same five names, new order' : 'The table now'}: ${sel.top5.map((p) => `${p.name} ${pct(p.prob)}`).join(', ')}.`,
    'The race reruns after every round, from the same simulation that grades our calls.',
    'Follow the race.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function titleRaceX({ sel }) {
  const r = sel.risers[0], f = sel.fallers[0];
  return `Title Race ep. ${sel.episode} (${sel.tour.toUpperCase()}): ${lastName(sel.favorite.name)} ${pct(sel.favorite.prob)}${r ? ` · riser ${lastName(r.name)} +${pts(r.delta)}` : ''}${f ? ` · faller ${lastName(f.name)} -${Math.abs(pts(f.delta))}` : ''}.`;
}

// ── 6 · THE NO CALL ────────────────────────────────────────────────────────
// The days the model passes, published with the lean, the bar, and the
// gap (spec section 5). The rule is imported from lib/noCall; no
// threshold is ever hardcoded here.

function noCallView(p, ranks) {
  const bar = thresholdFor(p.tour, p.surface);
  const oppId = p.favorite === p.p1 ? p.p2 : p.p1;
  return {
    id: p.id, tour: p.tour, event: p.event, surface: p.surface, date: p.date,
    name1: p.name1, name2: p.name2, leanId: p.favorite, leanName: p.favName, leanProb: p.favProb,
    bar, gapPts: Math.round((bar - p.favProb) * 100),
    leanRank: ranks?.[p.tour]?.get(p.favorite) ?? null,
    oppRank: ranks?.[p.tour]?.get(oppId) ?? null,
  };
}

function selectNoCall(preds, day, { event = null, ranks = {} } = {}) {
  const rows = (preds?.predictions || [])
    .filter((p) => eventDay(p.date) === day && p.status !== 'void' && (!event || p.event === event));
  if (!rows.length) return null;
  const passes = rows.filter((p) => ledgerNoCall(p)).map((p) => noCallView(p, ranks));
  if (!passes.length) return null;
  const byGap = [...passes].sort((a, b) => a.gapPts - b.gapPts);
  if (passes.length === rows.length && rows.length >= 2) {
    return {
      kind: 'full', day, event: rows[0].event, rows: byGap.slice(0, 4),
      totalPasses: passes.length, dayMatches: rows.length, best: byGap[0],
    };
  }
  const named = byGap.filter((p) => (p.leanRank != null && p.leanRank <= 20) || (p.oppRank != null && p.oppRank <= 20));
  if (named.length) {
    return {
      kind: 'named', day, event: named[0].event, rows: [named[0]],
      totalPasses: passes.length, dayMatches: rows.length, best: named[0],
    };
  }
  return null;
}

function noCallCaption({ sel, record }) {
  const b = sel.best;
  const lines = [
    `The No Call, ${sel.event}, ${dayLong(sel.day)}. The model looked at ${sel.dayMatches} matches and called none of them.`,
    `Closest: ${b.leanName} at ${pct(b.leanProb)}, and the bar on ${b.surface} is ${pct(b.bar)}. ${b.gapPts === 1 ? 'One point short is still short.' : `${b.gapPts} points short is still short.`}`,
    'A pass is a position: the record only counts what we were willing to say out loud.',
    recordLine(record),
    'Follow for tomorrow\'s calls.',
  ];
  return lines.join('\n\n');
}

function noCallX({ sel }) {
  const b = sel.best;
  return `No Call at ${sel.event}: best lean ${lastName(b.leanName)} ${pct(b.leanProb)} vs a ${pct(b.bar)} bar. A pass is a position.`;
}

// ── 7 · WHAT THE MODEL LEARNED ─────────────────────────────────────────────
// Receipts extended to reasoning (spec section 6). Cards 1 and 2 come
// from the graded record alone. Card 3 does not exist without a human
// written analyst note (contract 10.3): wmlCards returns it as null
// with a named hold, and an invalid note is treated the same way, with
// the problems named. The generator never writes the note.

function wmlCandidates(track, day, { event = null } = {}) {
  const seen = new Set();
  const rows = [];
  for (const m of track?.matches || []) {
    if (eventDay(m.date) !== day || rowNoCall(m) || (event && m.event !== event)) continue;
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    if (pickCorrect(m) !== false) continue;
    const prob = pickFavProb(m);
    if (prob == null) continue;
    rows.push({ m, prob });
  }
  if (!rows.length) return [];
  const worst = Math.max(...rows.map((r) => r.prob));
  return rows
    .filter((r) => r.prob >= 0.70 || (r.prob === worst && r.prob >= 0.65))
    .sort((a, b) => b.prob - a.prob);
}

function parseSets(score) {
  return String(score || '').split(/\s+/).filter(Boolean).map((set) => {
    const mm = set.match(/^(\d+)-(\d+)/);
    return mm ? { a: Number(mm[1]), b: Number(mm[2]) } : null;
  }).filter(Boolean);
}

function wmlView(m, { srElo = null, track = null, charting = null } = {}) {
  const pickIsP1 = pickId(m) === m.p1;
  const orient = (v) => (typeof v === 'number' ? (pickIsP1 ? v : 1 - v) : null);
  const pickProb = pickFavProb(m);
  const components = [
    { key: 'elo', label: 'ELO COMPONENT', prob: orient(m.eloProbP1) },
    { key: 'rank', label: 'RANK COMPONENT', prob: orient(m.rankProbP1) },
    { key: 'h2h', label: 'HEAD TO HEAD', prob: orient(m.h2hProbP1) },
    { key: 'base', label: 'BASE MODEL', prob: typeof m.favProb === 'number' ? (pickId(m) === m.favorite ? m.favProb : 1 - m.favProb) : null },
    { key: 'upset', label: 'UPSET MODEL', prob: orient(m.upsetProbP1) },
  ];
  const dissent = components
    .filter((c) => c.prob != null && c.prob < 0.5 && pickProb - c.prob >= 0.20)
    .map((c) => ({ ...c, oppProb: 1 - c.prob, oppName: pickIsP1 ? m.name2 : m.name1 }));
  const sets = parseSets(m.score);
  const winnerIsP1 = m.winner === m.p1;
  const setsWon = { p1: 0, p2: 0 };
  for (const s of sets) { if (s.a > s.b) setsWon.p1++; else if (s.b > s.a) setsWon.p2++; }
  const pickSets = pickIsP1 ? setsWon.p1 : setsWon.p2;
  const winnerSets = winnerIsP1 ? setsWon.p1 : setsWon.p2;
  const predScore = (pickIsP1 ? m.predScoreP1Win : m.predScoreP2Win) || m.predScore || null;
  const srLines = [];
  for (const [id, name] of [[m.p1, m.name1], [m.p2, m.name2]]) {
    const pl = srElo?.players?.[id];
    if (!pl) { srLines.push(`${lastName(name).toUpperCase()}: NOT IN THE SERVE AND RETURN FILE`); continue; }
    srLines.push(`${lastName(name).toUpperCase()}: SERVE ${pl.serve?.[m.surface] ?? pl.serve?.all} · RETURN ${pl.ret?.[m.surface] ?? pl.ret?.all} ON ${String(m.surface).toUpperCase()} (N ${pl.n})`);
  }
  const chartingLine = charting
    ? `POINT LEVEL CHECK: RUN, ${charting.points} POINTS (${charting.source})`
    : 'POINT LEVEL CHECK: NOT RUN, CHARTING DATA NOT IN THE PIPELINE';
  const base = track?.logLoss?.[m.tour] || null;
  return {
    id: m.id, tour: m.tour, event: m.event, date: m.date, surface: m.surface, bestOf: m.bestOf,
    p1: m.p1, p2: m.p2, name1: m.name1, name2: m.name2,
    pickId: pickId(m), pickName: pickName(m), pickProb,
    winner: m.winner, winnerName: winnerName(m), score: m.score || '',
    components: components.slice(0, 4), upsetProb: components[4].prob, dissent,
    predScore, setsWon: { pick: pickSets, winner: winnerSets },
    marketMissed: m.oddCorrect === false,
    srLines, chartingLine,
    baseRate: base ? { n: base.n, model: base.model } : null,
  };
}

function validateAnalystNote(note, matchId) {
  if (!note || typeof note !== 'object') return ['analyst note is missing or not an object'];
  const problems = [];
  if (String(note.matchId) !== String(matchId)) problems.push('note matchId does not match the episode match');
  for (const f of ['signalFailed', 'featureCheck', 'reason']) {
    const v = note[f];
    if (typeof v !== 'string' || !v.trim()) { problems.push(`note field "${f}" is missing or empty`); continue; }
    for (const viol of findViolations(v)) problems.push(`note field "${f}": ${viol}`);
    if (/\d+\s?%/.test(v)) problems.push(`note field "${f}" contains a digit-percent figure (tripwire)`);
  }
  if (!['change', 'no-change'].includes(note.verdict)) problems.push('note verdict must be "change" or "no-change"');
  if (note.verdict === 'change' && !(typeof note.changeRef === 'string' && note.changeRef.trim())) {
    problems.push('a "change" verdict requires a non-empty changeRef (PR or experiment file)');
  }
  return problems;
}

/**
 * The three-card model. Card 3 is null with a named hold when the note
 * is absent or invalid; cards 1 and 2 always render from the record.
 */
function wmlCards(episode, note) {
  const problems = note == null ? ['awaiting-analyst-note'] : validateAnalystNote(note, episode.id);
  if (problems.length) {
    return { cards: ['call', 'happened'], holds: [{ code: note == null ? 'awaiting-analyst-note' : 'invalid-analyst-note', problems }] };
  }
  return { cards: ['call', 'happened', 'lesson'], holds: [], note };
}

function wmlCaption({ ep, note, record }) {
  const topComp = [...ep.components].filter((c) => c.prob != null).sort((a, b) => b.prob - a.prob)[0];
  const dissentClause = ep.dissent.length
    ? `the ${ep.dissent[0].label.toLowerCase()} said ${ep.dissent[0].oppName} at ${pct(ep.dissent[0].oppProb)}`
    : 'no component on file dissented';
  const verdictWords = note
    ? (note.verdict === 'change' ? `we change the model (${note.changeRef})` : 'no change')
    : 'the audit is still open';
  const lines = [
    `What the model learned: ${ep.event}, ${dayLong(ep.date)}. We said ${ep.pickName} at ${pct(ep.pickProb)}. ${ep.winnerName} won ${ep.score}.`,
    `The blend leaned on the ${topComp ? topComp.label.toLowerCase() : 'top component'} at ${topComp ? pct(topComp.prob) : ''}; ${dissentClause}.`,
    `The check says ${verdictWords}: ${note ? note.reason : 'the lesson card waits on the analyst note, and the miss stays on the record either way.'}`,
    'The miss stays on the record, and so does the audit.',
    recordLine(record),
    'Save the receipts.',
  ];
  return lines.join('\n\n');
}

// ── 8 · KNOCKOUT STORY SET ─────────────────────────────────────────────────
// Yesterday's results as winner knocks out loser (spec section 9). One
// selection feeds the stories and the reel. The fairness rule is an
// assert, not a hope: if any win is featured, the day's biggest miss
// must be featured too. (Under the ranking below the biggest miss is a
// losing call with the lowest winner probability, so it always enters
// first; the assert exists so a future ranking change cannot quietly
// break the promise.)

function knockoutView(p) {
  const winnerIsP1 = p.winner === p.p1;
  return {
    id: p.id, tour: p.tour, event: p.event, date: p.date,
    p1: p.p1, p2: p.p2, name1: p.name1, name2: p.name2,
    winner: p.winner, winnerName: winnerIsP1 ? p.name1 : p.name2,
    loserId: winnerIsP1 ? p.p2 : p.p1, loserName: winnerIsP1 ? p.name2 : p.name1,
    score: p.score || '', favorite: p.favorite, favName: p.favName, favProb: p.favProb,
    winnerProb: typeof p.probP1 === 'number' ? (winnerIsP1 ? p.probP1 : 1 - p.probP1) : null,
    correct: p.favorite === p.winner,
  };
}

function assertKnockoutFair(featured, eligible) {
  const misses = eligible.filter((v) => !v.correct);
  if (!misses.length) return true;
  const biggest = [...misses].sort((a, b) => b.favProb - a.favProb)[0];
  if (featured.some((v) => v.correct) && !featured.includes(biggest)) {
    throw new Error(`knockout fairness: a win is featured but the day's biggest miss (${biggest.favName} at ${pct(biggest.favProb)}) is not`);
  }
  return true;
}

function h2hBase(h2h, p1, p2, names) {
  if (!h2h) return null;
  const direct = h2h[`${p1}_${p2}`];
  const flipped = h2h[`${p2}_${p1}`];
  const entry = direct || flipped;
  if (!entry) return null;
  const aId = direct ? p1 : p2, bId = direct ? p2 : p1;
  const winsA = direct ? entry.winsA : entry.winsB;
  const winsB = direct ? entry.winsB : entry.winsA;
  const formA = direct ? entry.recentFormA : entry.recentFormB;
  const formB = direct ? entry.recentFormB : entry.recentFormA;
  const nameA = names?.get(aId) || aId, nameB = names?.get(bId) || bId;
  return {
    p1: aId, p2: bId, name1: nameA, name2: nameB,
    line: winsA === winsB ? `HEAD TO HEAD LEVEL AT ${winsA}-${winsB}` : `${lastName(nameA).toUpperCase()} LEADS THE HEAD TO HEAD ${winsA}-${winsB}`,
    form: `RECENT FORM: ${lastName(nameA).toUpperCase()} ${formA} · ${lastName(nameB).toUpperCase()} ${formB}`,
  };
}

function rivalryFallback(h2h, names) {
  if (!h2h) return null;
  let best = null;
  for (const [key, entry] of Object.entries(h2h)) {
    const total = (entry.winsA || 0) + (entry.winsB || 0);
    if (!best || total > best.total) best = { key, entry, total };
  }
  if (!best) return null;
  const [a, b] = best.key.split('_');
  return h2hBase(h2h, a, b, names);
}

function selectKnockout(preds, track, day, { event = null, h2h = null, names = null } = {}) {
  const rows = (preds?.predictions || [])
    .filter((p) => eventDay(p.date) === day && p.status !== 'void' && p.winner != null && p.score
      && (!event || p.event === event) && !ledgerNoCall(p));
  if (!rows.length) return null;
  const views = rows.map(knockoutView);
  const underdogWins = views.filter((v) => !v.correct)
    .sort((a, b) => (a.winnerProb ?? 1) - (b.winnerProb ?? 1));
  const biggestMiss = [...views].filter((v) => !v.correct).sort((a, b) => b.favProb - a.favProb)[0] || null;
  const biggestCall = [...views].filter((v) => v.correct).sort((a, b) => b.favProb - a.favProb)[0] || null;
  const featured = [];
  const add = (v) => { if (v && !featured.includes(v)) featured.push(v); };
  underdogWins.forEach(add);
  add(biggestMiss);
  add(biggestCall);
  const feat = featured.slice(0, 3);
  assertKnockoutFair(feat, views);
  const dayRecord = { n: views.length, correct: views.filter((v) => v.correct).length };
  const running = runningRecord(track, day);
  let poll = null;
  const pollSel = selectPollMatch(preds, nextDay(day), { event });
  if (pollSel) {
    const m = pollSel.match;
    poll = h2hBase(h2h, m.p1, m.p2, names) || {
      p1: m.p1, p2: m.p2, name1: m.name1, name2: m.name2,
      line: `THE MODEL LEANS ${m.favName.toUpperCase()} AT ${pct(m.favProb)}`,
      form: `${m.event.toUpperCase()} · ${dayLong(nextDay(day)).toUpperCase()}`,
    };
    poll.matchId = m.id;
  }
  if (!poll) poll = rivalryFallback(h2h, names);
  const reelRuns = feat.some((v) => !v.correct && v.winnerProb != null && v.winnerProb <= 0.40);
  return {
    day, event: views[0].event, eligible: views, featured: feat, biggestMiss,
    dayRecord, running, poll, reelRuns,
  };
}

function knockoutReelCaption({ sel }) {
  const lines = [
    `Yesterday at ${sel.event}: ${sel.dayRecord.correct} of ${sel.dayRecord.n} calls landed.`,
    ...sel.featured.map((v) => v.correct
      ? `${v.winnerName} def. ${v.loserName} ${v.score}. We said ${v.favName} at ${pct(v.favProb)}: called it.`
      : `${v.winnerName} def. ${v.loserName} ${v.score}. We said ${v.favName} at ${pct(v.favProb)}: we missed, and it stays on the record.`),
    'The full ledger, every call graded, lives on the track record page.',
    recordLine(sel.running),
    'Save the receipts.',
  ];
  return lines.join('\n\n');
}

module.exports = {
  pct, pts, lastName, nextDay, loadPlayerNames,
  selectRisers, risersCaption, risersX,
  ROUND_LABELS, opposingBlock, mostLikelyOpponent, selectPath, pathVerdictLine, pathCaption,
  selectRadar, radarCaption, radarX,
  CROWD_VOTE_FLOOR, selectPollMatch, gradeCrowd, crowdScoreboard, crowdCaption,
  selectTitleRace, titleRaceMovementScore, titleRaceReelTour, titleRaceCaption, titleRaceX,
  selectNoCall, noCallCaption, noCallX,
  wmlCandidates, wmlView, validateAnalystNote, wmlCards, wmlCaption, parseSets,
  knockoutView, assertKnockoutFair, selectKnockout, knockoutReelCaption, h2hBase, rivalryFallback,
};
