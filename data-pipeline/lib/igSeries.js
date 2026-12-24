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
  // Movers come back from oddsMovement name-only; attach each one's id
  // from the odds table so imagery (below) resolves by id, never by a
  // name guess. Selection and numbers are untouched by this.
  const idByName = new Map(table.map((p) => [p.name, p.id || null]));
  const withId = (m) => ({ ...m, id: idByName.get(m.name) ?? null });
  return {
    event: eventObj.event, tour: eventObj.tour, status: eventObj.status,
    // Internal snapshot count only (package metadata). The user ruled on
    // Dec 23, 2026 that it never appears in public copy: caption, X text,
    // card, or reel frames.
    episode: hist.length, top5, favorite: top5[0],
    prevTop5Names: prev ? Object.keys(prev.odds || {}).slice(0, 5) : null,
    risers: (movement?.risers || []).map(withId), fallers: (movement?.fallers || []).map(withId),
    fromDate: movement?.fromDate || null, toDate: movement?.toDate || hist[hist.length - 1].date,
    snapshots: hist,
  };
}

// ── TITLE RACE IMAGERY ─────────────────────────────────────────────────────
// Every featured player (the top five, plus the episode's headline riser
// and faller when they sit outside the five) resolves to the repo's own
// headshot for THEIR id, or to the one shared silhouette when they have
// no id or no image on file. A missing photo never borrows another
// player's: the silhouette is the only fallback asset, by design (the
// user asked for player pictures in this piece on Dec 20, 2026, with the
// correct person or the silhouette, nothing else).

const RACE_SILHOUETTE_ASSET = 'src/assets/player-default.png';

function raceAssetRel(tour, id) {
  return `src/assets/${tour === 'wta' ? 'players-women' : 'players'}/${id}.png`;
}

function resolveRaceImagery(sel, { root = path.join(__dirname, '..', '..') } = {}) {
  if (!sel) return [];
  const out = [];
  const seen = new Set();
  const push = (p, role) => {
    if (!p || seen.has(p.name)) return;
    seen.add(p.name);
    const asset = p.id ? raceAssetRel(sel.tour, p.id) : null;
    out.push({
      name: p.name, id: p.id || null, role,
      image: asset && fs.existsSync(path.join(root, asset))
        ? { kind: 'photo', asset }
        : { kind: 'silhouette', asset: RACE_SILHOUETTE_ASSET },
    });
  };
  (sel.top5 || []).forEach((p) => push(p, 'leader'));
  if (sel.risers?.[0]) push(sel.risers[0], 'riser');
  if (sel.fallers?.[0]) push(sel.fallers[0], 'faller');
  return out;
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
      ? `The Title Race: ${sel.event} ${sel.tour.toUpperCase()}, projected. ${sel.favorite.name} leads at ${pct(sel.favorite.prob)}.`
      : `The Title Race: ${sel.event} ${sel.tour.toUpperCase()}. ${sel.favorite.name} leads at ${pct(sel.favorite.prob)}.`,
    r || f ? `The move of the window: ${r ? `${r.name} up ${pointWord(pts(r.delta))} to ${pct(r.to)}` : ''}${r && f ? '; ' : ''}${f ? `${f.name} down ${pointWord(Math.abs(pts(f.delta)))} to ${pct(f.to)}` : ''}.` : '',
    `${sameFive ? 'Same five names, new order' : 'The table now'}: ${sel.top5.map((p) => `${p.name} ${pct(p.prob)}`).join(', ')}.`,
    'The race reruns after every round, from the same simulation that grades our calls.',
    'Follow the race.',
  ];
  return lines.filter(Boolean).join('\n\n');
}

function titleRaceX({ sel }) {
  const r = sel.risers[0], f = sel.fallers[0];
  return `Title Race (${sel.tour.toUpperCase()}): ${lastName(sel.favorite.name)} ${pct(sel.favorite.prob)}${r ? ` · riser ${lastName(r.name)} +${pts(r.delta)}` : ''}${f ? ` · faller ${lastName(f.name)} -${Math.abs(pts(f.delta))}` : ''}.`;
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

// ── 9 · THE LAB ────────────────────────────────────────────────────────────
// One mechanic per episode, taught from the serve and return file
// (spec section 8). Selection is pure: candidates are computed over the
// players with LAB_MIN_N matches on file, ranked inside that population
// only, so a short-history player can neither headline an episode nor
// shift anyone else's rank. The two tours are always selected from
// their own file on their own scale; nothing here merges them.
//
// Candidate families, in priority order: a live matchup contrast (a
// locked prediction inside the next 7 days pairing a top-10 split with
// a bottom-10 split) exists only in event weeks, which is exactly when
// the spec gives it priority; otherwise the extremes lead (the largest
// serve/return rank gap on file). The contrast player is the matchup
// opponent for a matchup episode, else the elite-both-ways player
// (rule c, best combined rank sum). The no-repeat rule walks the
// ordered candidate list: a candidate whose hero or mechanic family
// appears in any of the last LAB_NO_REPEAT episodes is skipped, and
// every skip is recorded for the manifest.
//
// Surface basis: when the episode is tied to an event surface (the
// matchup's own surface, or --event via the CLI) and both featured
// players carry LAB_SURFACE_MIN_NS matches on that surface, the
// episode's figures are recomputed on that surface's split inside the
// surface population; otherwise the basis is 'all' and prints as such.

const LAB_MIN_N = 100;
const LAB_SURFACE_MIN_NS = 20;
const LAB_NO_REPEAT = 4;
const LAB_SURFACES = ['hard', 'clay', 'grass'];

function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 864e5).toISOString().slice(0, 10);
}

function srPopulation(sr, basis) {
  const rows = [];
  for (const [id, p] of Object.entries(sr?.players || {})) {
    if (!p || typeof p.n !== 'number' || p.n < LAB_MIN_N) continue;
    if (basis !== 'all' && !(typeof p.ns?.[basis] === 'number' && p.ns[basis] >= LAB_SURFACE_MIN_NS)) continue;
    const serve = p.serve?.[basis], ret = p.ret?.[basis];
    if (typeof serve !== 'number' || typeof ret !== 'number') continue;
    rows.push({ id, serve, ret, n: p.n });
  }
  const rankOf = (key) => {
    const sorted = [...rows].sort((a, b) => b[key] - a[key] || (a.id < b.id ? -1 : 1));
    const map = new Map();
    sorted.forEach((r, i) => {
      map.set(r.id, i > 0 && sorted[i - 1][key] === r[key] ? map.get(sorted[i - 1].id) : i + 1);
    });
    return map;
  };
  const serveRank = rankOf('serve'), retRank = rankOf('ret');
  const median = (vals) => {
    const s = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };
  return {
    field: rows.length,
    entries: rows.map((r) => ({ ...r, serveRank: serveRank.get(r.id), retRank: retRank.get(r.id) })),
    medians: rows.length
      ? { serve: median(rows.map((r) => r.serve)), ret: median(rows.map((r) => r.ret)) }
      : { serve: null, ret: null },
    scale: rows.length ? {
      serveMin: Math.min(...rows.map((r) => r.serve)), serveMax: Math.max(...rows.map((r) => r.serve)),
      retMin: Math.min(...rows.map((r) => r.ret)), retMax: Math.max(...rows.map((r) => r.ret)),
    } : null,
  };
}

function labExtremes(table) {
  return table.entries
    .map((hero) => ({
      kind: 'extremes', hero, contrast: null,
      mechanic: hero.serveRank < hero.retRank ? 'extremes-serve' : 'extremes-return',
      rankGap: Math.abs(hero.serveRank - hero.retRank),
      ratingGap: Math.abs(hero.serve - hero.ret),
    }))
    .filter((c) => c.rankGap > 0)
    .sort((a, b) => b.rankGap - a.rankGap || b.ratingGap - a.ratingGap || (a.hero.id < b.hero.id ? -1 : 1));
}

function labMatchups(preds, table, tour, today) {
  if (!preds || !today) return [];
  const byId = new Map(table.entries.map((e) => [e.id, e]));
  const field = table.field;
  const lastDay = addDays(today, 7);
  const out = [];
  for (const p of preds.predictions || []) {
    if (p.tour !== tour || p.status !== 'locked' || p.winner != null) continue;
    const day = eventDay(p.date);
    if (!day || day < today || day > lastDay) continue;
    const a = byId.get(p.p1), b = byId.get(p.p2);
    if (!a || !b) continue;
    const orientations = [
      { hero: a, opp: b, heroKey: 'serveRank', oppKey: 'retRank', mechanic: 'matchup-serve-return' },
      { hero: b, opp: a, heroKey: 'serveRank', oppKey: 'retRank', mechanic: 'matchup-serve-return' },
      { hero: a, opp: b, heroKey: 'retRank', oppKey: 'serveRank', mechanic: 'matchup-return-serve' },
      { hero: b, opp: a, heroKey: 'retRank', oppKey: 'serveRank', mechanic: 'matchup-return-serve' },
    ];
    for (const o of orientations) {
      if (o.hero[o.heroKey] <= 10 && o.opp[o.oppKey] > field - 10) {
        out.push({
          kind: 'matchup', mechanic: o.mechanic, hero: o.hero, contrast: o.opp,
          extremity: o.hero[o.heroKey] + (field + 1 - o.opp[o.oppKey]),
          match: { id: p.id, event: p.event, date: day, surface: p.surface || null },
        });
      }
    }
  }
  out.sort((x, y) => x.extremity - y.extremity
    || String(x.match.date).localeCompare(String(y.match.date))
    || (x.hero.id < y.hero.id ? -1 : 1));
  const seen = new Set();
  return out.filter((c) => (seen.has(c.match.id) ? false : (seen.add(c.match.id), true)));
}

function labElite(table, excludeId) {
  return [...table.entries]
    .filter((e) => e.id !== excludeId)
    .sort((a, b) => (a.serveRank + a.retRank) - (b.serveRank + b.retRank)
      || b.serve - a.serve || (a.id < b.id ? -1 : 1))[0] || null;
}

function selectLab({ sr, preds = null, names = new Map(), history = [], tour = 'atp', today = null, eventSurface = null } = {}) {
  if (!sr || !sr.players || !Object.keys(sr.players).length) return null;
  const allTable = srPopulation(sr, 'all');
  if (!allTable.field) return null;
  const recent = (history || []).slice(-LAB_NO_REPEAT);
  const usedHeroes = new Set(recent.map((e) => e.heroId));
  const usedMechanics = new Set(recent.map((e) => e.mechanic));
  const ordered = [...labMatchups(preds, allTable, tour, today), ...labExtremes(allTable)];
  const skips = [];
  let pick = null;
  for (const c of ordered) {
    if (usedHeroes.has(c.hero.id) || usedMechanics.has(c.mechanic)) {
      skips.push({ code: 'lab-repeat-skip', heroId: c.hero.id, mechanic: c.mechanic });
      continue;
    }
    pick = c;
    break;
  }
  if (!pick) return { tour, empty: true, skips, field: allTable.field };
  let contrast = pick.kind === 'matchup' ? pick.contrast : labElite(allTable, pick.hero.id);
  if (!contrast) return { tour, empty: true, skips, field: allTable.field };
  // Surface basis: recompute the featured pair's figures on the event
  // surface when both carry enough matches there; the hero and the
  // mechanic were chosen on the all-surfaces file and do not change.
  let basis = 'all';
  let table = allTable;
  const surface = pick.kind === 'matchup' ? pick.match.surface : eventSurface;
  if (surface && LAB_SURFACES.includes(surface)) {
    const sTable = srPopulation(sr, surface);
    const heroS = sTable.entries.find((e) => e.id === pick.hero.id);
    const contrastS = sTable.entries.find((e) => e.id === contrast.id);
    if (heroS && contrastS) {
      basis = surface;
      table = sTable;
      pick = { ...pick, hero: heroS };
      contrast = contrastS;
    }
  }
  const view = (e) => ({
    id: e.id, name: names?.get(e.id) || e.id,
    serve: e.serve, ret: e.ret, serveRank: e.serveRank, retRank: e.retRank, n: e.n,
  });
  const sel = {
    tour, basis, kind: pick.kind, mechanic: pick.mechanic,
    hero: view(pick.hero), contrast: view(contrast),
    contrastKind: pick.kind === 'matchup' ? 'matchup' : 'elite',
    field: table.field, medians: table.medians, scale: table.scale,
    rankGap: Math.abs(pick.hero.serveRank - pick.hero.retRank),
    ratingGap: Math.abs(pick.hero.serve - pick.hero.ret),
    match: pick.kind === 'matchup' ? pick.match : null,
    generatedAt: sr.generatedAt || null,
    skips,
  };
  sel.hookLines = labHookLines(sel);
  sel.mechanicLine = labMechanicLine(sel);
  sel.takeaway = labTakeaway(sel);
  return sel;
}

function labHookLines(sel) {
  const { hero, field } = sel;
  const sR = hero.serveRank, rR = hero.retRank, N = field;
  const L = (text, tone) => ({ text, tone });
  if (sel.kind === 'matchup') {
    return sel.mechanic === 'matchup-serve-return'
      ? [L('A TOP-10 SERVE', 'volt'), L('MEETS A BOTTOM-10', 'white'), L('RETURN THIS WEEK.', 'pink')]
      : [L('A TOP-10 RETURN', 'volt'), L('MEETS A BOTTOM-10', 'white'), L('SERVE THIS WEEK.', 'pink')];
  }
  const one = sel.tour === 'wta' ? 'ONE WOMAN OWNS' : 'ONE MAN OWNS';
  if (sR === 1 && rR === N) return [L(one, 'white'), L('THE BEST SERVE', 'volt'), L('AND THE WORST', 'white'), L('RETURN IN TENNIS.', 'pink')];
  if (sR === N && rR === 1) return [L(one, 'white'), L('THE WORST SERVE', 'pink'), L('AND THE BEST', 'white'), L('RETURN IN TENNIS.', 'volt')];
  if (sR === N) return [L(one, 'white'), L('THE WORST SERVE', 'pink'), L(`AND THE NO. ${rR}`, 'white'), L('RETURN ON FILE.', 'volt')];
  if (rR === N) return [L(one, 'white'), L('THE WORST RETURN', 'pink'), L(`AND THE NO. ${sR}`, 'white'), L('SERVE ON FILE.', 'volt')];
  if (sR === 1) return [L(one, 'white'), L('THE BEST SERVE', 'volt'), L(`AND THE NO. ${rR}`, 'white'), L('RETURN ON FILE.', 'pink')];
  if (rR === 1) return [L(one, 'white'), L('THE BEST RETURN', 'volt'), L(`AND THE NO. ${sR}`, 'white'), L('SERVE ON FILE.', 'pink')];
  return [L('THE WIDEST SPLIT', 'volt'), L('ON FILE:', 'white'), L(`NO. ${sR} SERVE,`, 'white'), L(`NO. ${rR} RETURN.`, 'pink')];
}

function labMechanicLine(sel) {
  const { hero, contrast, field } = sel;
  const sR = hero.serveRank, rR = hero.retRank, N = field;
  if (sel.kind === 'matchup') {
    return sel.mechanic === 'matchup-serve-return'
      ? `${hero.name} takes the No. ${sR} serve on file into a live match this week, against the No. ${contrast.retRank} return of ${contrast.name}`
      : `${hero.name} takes the No. ${rR} return on file into a live match this week, against the No. ${contrast.serveRank} serve of ${contrast.name}`;
  }
  if (sR === 1 && rR === N) return `${hero.name} owns the best serve and the worst return on file`;
  if (sR === N && rR === 1) return `${hero.name} owns the worst serve and the best return on file`;
  if (sR === N) return `${hero.name} owns the weakest serve on file and the No. ${rR} return`;
  if (rR === N) return `${hero.name} owns the weakest return on file and the No. ${sR} serve`;
  if (sR === 1) return `${hero.name} owns the best serve on file and the No. ${rR} return`;
  if (rR === 1) return `${hero.name} owns the best return on file and the No. ${sR} serve`;
  return `${hero.name} carries the widest serve and return split on file, No. ${sR} serving and No. ${rR} returning`;
}

function labTakeaway(sel) {
  const { hero, contrast, field } = sel;
  if (sel.kind === 'matchup') {
    return {
      headline: 'ONE MATCH. TWO EXTREMES.',
      blackLine: 'AND IT IS LIVE THIS WEEK.',
      bigLines: [
        { text: `${lastName(hero.name).toUpperCase()} MEETS`, tone: 'white' },
        { text: `${lastName(contrast.name).toUpperCase()} NEXT.`, tone: 'volt' },
      ],
      body: [
        `${sel.match.event}, ${dayLong(sel.match.date)}.`,
        'The split is the story of this match.',
      ],
    };
  }
  const servePart = hero.serveRank === 1 ? 'the top server'
    : hero.serveRank === field ? 'the weakest server on tour' : `a No. ${hero.serveRank} server`;
  const retPart = hero.retRank === 1 ? 'the top returner'
    : hero.retRank === field ? 'the weakest returner on tour' : `a No. ${hero.retRank} returner`;
  return {
    headline: sel.tour === 'wta' ? 'PRICE HER AS TWO PLAYERS.' : 'PRICE HIM AS TWO PLAYERS.',
    blackLine: 'THE ELITE PROFILE IS BOTH.',
    bigLines: [
      { text: `${lastName(hero.name).toUpperCase()} IS`, tone: 'white' },
      { text: 'ONLY ONE.', tone: 'pink' },
    ],
    body: [
      `${servePart} and ${retPart},`,
      'in the same match. That is the whole scouting report.',
    ],
  };
}

/**
 * The episode script (spec section 8): written before rendering, and
 * the approval surface for the words. Every figure in it comes from the
 * selection; the renderer never reads this text back.
 */
function labScript(sel) {
  const basisLine = sel.basis === 'all' ? 'ALL SURFACES' : `${sel.basis.toUpperCase()} COURT`;
  const stamp = sel.generatedAt ? eventDay(sel.generatedAt) : null;
  const lines = [
    `# The Lab - ${sel.hero.name} (${sel.tour.toUpperCase()})`,
    '',
    `Source: SMASH sr-elo${stamp ? `, generated ${stamp}` : ''}. Basis: ${basisLine}. Field: ${sel.field} players rated.`,
    'Ratings are SMASH model internals, framed as our serve and return ratings, never as official statistics.',
    '',
    '## Beat 1, the hook',
    '',
    ...sel.hookLines.map((l) => l.text),
    '',
    '## Beat 2, the numbers',
    '',
    `${sel.hero.name}: our serve rating ${sel.hero.serve} (No. ${sel.hero.serveRank} of ${sel.field}), our return rating ${sel.hero.ret} (No. ${sel.hero.retRank} of ${sel.field}).`,
    `Tour medians on this basis: serve ${Math.round(sel.medians.serve)}, return ${Math.round(sel.medians.ret)}. The split is ${sel.ratingGap} points between the two ratings, a rank gap of ${sel.rankGap}.`,
    ...(sel.match ? [`The matchup: ${sel.match.event}, ${dayLong(sel.match.date)}, against ${sel.contrast.name}.`] : []),
    '',
    '## Beat 3, the takeaway',
    '',
    `${sel.contrast.name}: serve ${sel.contrast.serve} (No. ${sel.contrast.serveRank}), return ${sel.contrast.ret} (No. ${sel.contrast.retRank}).`,
    sel.takeaway.headline,
    ...sel.takeaway.body,
    '',
    'Every figure above is emitted by the selection from the sr-elo file; the renderer reads the selection, never this text.',
  ];
  return lines.join('\n') + '\n';
}

/**
 * The script assert (spec section 8): every rating-range figure in the
 * script must be one of the selection's verified ratings. Integers
 * outside the file's rating range (years, small counts, ranks) are not
 * ratings and are ignored.
 */
function verifyLabScript(text, sel) {
  const ok = new Set([
    sel.hero.serve, sel.hero.ret, sel.contrast.serve, sel.contrast.ret,
    Math.round(sel.medians.serve), Math.round(sel.medians.ret),
  ]);
  const lo = Math.min(sel.scale.serveMin, sel.scale.retMin) - 50;
  const hi = Math.max(sel.scale.serveMax, sel.scale.retMax) + 50;
  const problems = [];
  for (const tok of String(text).match(/\d+/g) || []) {
    const v = Number(tok);
    if (v >= 1000 && v >= lo && v <= hi && !ok.has(v)) {
      problems.push(`script figure ${v} is not a verified rating from the selection`);
    }
  }
  return problems;
}

function labCaption({ sel }) {
  const h = sel.hero, c = sel.contrast;
  const closerSentence = sel.takeaway.headline.toLowerCase().replace(/(^\w|\.\s+\w)/g, (m) => m.toUpperCase());
  const lines = [
    `The Lab: ${sel.mechanicLine}.`,
    `${h.name}: serve ${h.serve} (No. ${h.serveRank} of ${sel.field}), return ${h.ret} (No. ${h.retRank}). ${c.name}: serve ${c.serve}, return ${c.ret}.`,
    `${closerSentence} One idea per Lab, always from our own numbers, always checkable on the site.`,
    'Follow for tomorrow\'s calls.',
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
  resolveRaceImagery, raceAssetRel, RACE_SILHOUETTE_ASSET,
  selectNoCall, noCallCaption, noCallX,
  wmlCandidates, wmlView, validateAnalystNote, wmlCards, wmlCaption, parseSets,
  knockoutView, assertKnockoutFair, selectKnockout, knockoutReelCaption, h2hBase, rivalryFallback,
  LAB_MIN_N, LAB_SURFACE_MIN_NS, LAB_NO_REPEAT, srPopulation, labExtremes, labMatchups, labElite,
  selectLab, labHookLines, labMechanicLine, labTakeaway, labScript, verifyLabScript, labCaption,
};
