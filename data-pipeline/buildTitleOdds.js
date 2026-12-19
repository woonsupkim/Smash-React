/**
 * Championship odds - public/data/title_odds.json.
 *
 * Finds the grand slam that's live (or just finished), reconstructs the
 * remaining draw from ESPN's open scoreboard API, and simulates the rest of
 * the tournament N times with the same engine that locks match predictions.
 * Each run appends a dated snapshot per tour, so the odds carry their own
 * history ("Sinner 34% -> 41% after the quarterfinals").
 *
 * Off-season runs leave the previous tournament's final odds untouched.
 *
 * Usage: node buildTitleOdds.js
 */
const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');
const { matchProb } = require('./lib/analyticProb');
const { predElo, expected } = require('./eloCore');
const { normName, matchRoster } = require('./lib/espnParse');
const { SLAMS, findSlamEvent, extractDraw } = require('./lib/espnDraw');
const ENGINE = require('../src/engineConfig.json');

const N_SIM = 2000;

const SURFACE_CSV = { hard: 'smash_us.csv', clay: 'smash_fr.csv', grass: 'smash_wb.csv' };

// Best engine per tour x surface, same choice the locked predictions use.
const ACC = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'engine_accuracy.json'), 'utf8')); } catch { return {}; }
})();

// Per-tour Platt recalibration (mirrors src/engines.js calibrate).
const { applyCalib, applyPairTilt } = require('./lib/evalCore');
function calibrate(p, tour) {
  return applyCalib(p, ENGINE.calibration && ENGINE.calibration[tour] && ENGINE.calibration[tour].a);
}

// ── Roster/stats context (subset of buildPredictions.loadTour) ────────────
function loadTour(tour) {
  const ns = tour === 'wta' ? 'women' : '';
  const dir = path.join(__dirname, '..', 'public', 'data', ns);
  const statsBySurface = {};
  let roster = [];
  for (const [surface, file] of Object.entries(SURFACE_CSV)) {
    const p = path.join(dir, file);
    if (!fs.existsSync(p)) { statsBySurface[surface] = new Map(); continue; }
    const rows = Papa.parse(fs.readFileSync(p, 'utf8'), { header: true }).data.filter((r) => r.id);
    statsBySurface[surface] = new Map(rows.map((r) => [r.id, r]));
    if (surface === 'hard') roster = rows.map((r) => ({ id: r.id, name: r.name, norm: normName(r.name) }));
  }
  const eloPath = path.join(dir, 'elo.json');
  const elo = fs.existsSync(eloPath) ? JSON.parse(fs.readFileSync(eloPath, 'utf8')) : {};
  // Pair-surface head-to-head from the committed graded record, same
  // definition buildPredictions uses, so title odds price matchups with
  // the same deployed SMASH probability as the locked picks.
  const pairSurf = new Map();
  try {
    const tr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'track_record.json'), 'utf8'));
    const seenPairDay = new Set();
    for (const m of (tr.matches || [])) {
      if (m.tour !== tour || !m.winner || !m.surface) continue;
      const pd = [m.p1, m.p2].sort().join('_') + '@' + String(m.date).slice(0, 10);
      if (seenPairDay.has(pd)) continue;
      seenPairDay.add(pd);
      const first = [m.p1, m.p2].sort()[0];
      const k = [m.p1, m.p2].sort().join('_') + '@' + m.surface;
      const h = pairSurf.get(k) || { n: 0, wFirst: 0 };
      h.n++; if (m.winner === first) h.wFirst++;
      pairSurf.set(k, h);
    }
  } catch { /* no record yet - every pairing reads as no history (0.5) */ }
  return { tour, roster, statsBySurface, elo, pairSurf, bestOf: tour === 'wta' ? 3 : 5 };
}

const probsFromRow = (r) => [r.p1, r.p2, r.p3, r.p4, r.p5, r.p6].map((v) => Number(v) || 0);

// P(a beats b) with the best engine for this tour x surface (mirrors
// buildPredictions.predict, minus the hot-form branch: title odds always use
// season stats for stability across a fortnight).
function pairProb(ctx, a, b, surface) {
  const rowA = a.rostered ? ctx.statsBySurface[surface].get(a.id) : null;
  const rowB = b.rostered ? ctx.statsBySurface[surface].get(b.id) : null;
  // Unrostered players (qualifiers/wildcards without stats): treated as heavy
  // underdogs vs a rostered player, a coin flip vs each other.
  if (!rowA && !rowB) return 0.5;
  if (!rowA) return 0.2;
  if (!rowB) return 0.8;

  const simP = matchProb(probsFromRow(rowA), probsFromRow(rowB), ctx.bestOf);
  const eA = ctx.elo[a.id], eB = ctx.elo[b.id];
  const eloP = eA && eB ? expected(predElo(eA, surface), predElo(eB, surface)) : simP;
  const rankA = Number(rowA.us_seed) || 999, rankB = Number(rowB.us_seed) || 999;
  const rankP = 1 / (1 + Math.pow(10, (Math.log10(rankA) - Math.log10(rankB)) * ENGINE.rankScale));
  const w = (ENGINE.weights[ctx.tour] && ENGINE.weights[ctx.tour][surface]) || { ws: 0.5, we: 0.5, wr: 0 };
  const first = [a.id, b.id].sort()[0];
  const hRec = ctx.pairSurf.get([a.id, b.id].sort().join('_') + '@' + surface);
  const pFirst = hRec ? (hRec.wFirst + 1) / (hRec.n + 2) : 0.5;
  const h2hP = a.id === first ? pFirst : 1 - pFirst;
  const tiltB = (ENGINE.pairTilt && ENGINE.pairTilt.b && ENGINE.pairTilt.b[ctx.tour] && ENGINE.pairTilt.b[ctx.tour][surface]) || 0;
  const smashP = applyPairTilt(calibrate(w.ws * simP + w.we * eloP + w.wr * rankP, ctx.tour), h2hP, tiltB);
  const probs = { smash: smashP, sim: simP, elo: eloP, rank: rankP, upset: simP };
  const best = ACC?.[ctx.tour]?.[surface]?.best || 'smash';
  return probs[best] != null ? probs[best] : smashP;
}

// ── Tournament simulation ──────────────────────────────────────────────────
// Also tracks round-by-round survival: advance[playerIdx][r] counts sims
// where the player won their round-r match, so the draw page can show
// "makes the QF 61% / wins it all 24%" for every line of the bracket.
// decided: Map(roundIndex -> [names in draw order, 'TBD' where undecided]),
// i.e. the rounds ESPN has already filled in below `field`. A round that is
// only PARTLY played is still useful - every slot in it that carries a real
// name is a result, and a result is not something to simulate.
// ESPN writes later rounds with its own spelling of a name, so the winner is
// matched against the two players who could possibly be there rather than
// looked up globally. Returns null when neither matches, and the caller then
// simulates - a name we cannot resolve must not silently eliminate both.
function matchName(name, a, b) {
  const norm = (v) => String(v || '').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, '').trim();
  const n = norm(name);
  if (!n) return null;
  const last = (v) => norm(v).split(' ').filter(Boolean).pop() || '';
  for (const p of [a, b]) {
    if (norm(p.name) === n) return p;
  }
  for (const p of [a, b]) {
    if (last(p.name) && last(p.name) === last(name)) return p;
  }
  return null;
}

function simulateTitles(ctx, field, surface, decided = new Map()) {
  // field: [{id, name, rostered}] in draw order, power-of-two length
  const memo = new Map();
  const prob = (a, b) => {
    const key = a.id + '|' + b.id;
    if (!memo.has(key)) memo.set(key, pairProb(ctx, a, b, surface));
    return memo.get(key);
  };
  const nRounds = Math.round(Math.log2(field.length));
  const idx = new Map(field.map((p, i) => [p.id, i]));
  const advance = field.map(() => Array(nRounds).fill(0));
  const titles = new Map(field.map((p) => [p.id, 0]));
  for (let t = 0; t < N_SIM; t++) {
    let cur = field;
    let r = 0;
    while (cur.length > 1) {
      const known = decided.get(r) || null;
      const next = [];
      for (let i = 0; i < cur.length; i += 2) {
        // A match that has been played is forced, not sampled. Without this
        // the whole round was re-simulated the moment ANY match in it was
        // still outstanding, so a player who had already lost kept a title
        // chance - Djokovic sat at 9.4% having gone out to Navone.
        const settled = known && known[i / 2] && known[i / 2] !== 'TBD'
          ? matchName(known[i / 2], cur[i], cur[i + 1])
          : null;
        const winner = settled
          || (Math.random() < prob(cur[i], cur[i + 1]) ? cur[i] : cur[i + 1]);
        advance[idx.get(winner.id)][r]++;
        next.push(winner);
      }
      cur = next;
      r++;
    }
    titles.set(cur[0].id, titles.get(cur[0].id) + 1);
  }
  const odds = field
    .map((p) => ({ id: p.rostered ? p.id : null, name: p.name, prob: titles.get(p.id) / N_SIM }))
    .sort((a, b) => b.prob - a.prob);
  const survival = advance.map((row) => row.map((c) => Math.round((c / N_SIM) * 1000) / 1000));
  return { odds, survival };
}

async function buildTour(tour) {
  const ctx = loadTour(tour);
  const event = await findSlamEvent(tour);
  if (!event) return null;
  const slam = SLAMS.find((s) => s.pattern.test(event.name));
  const draw = extractDraw(event, tour);
  if (!draw) return null;

  // Debug hook: TITLE_ODDS_SIM_FROM=16 simulates from that round size even
  // when the tournament is decided - for testing the sim path off-season.
  const simFrom = Number(process.env.TITLE_ODDS_SIM_FROM) || 0;

  if (draw.champion && !simFrom) {
    const hit = matchRoster(draw.champion, ctx.roster);
    return {
      event: slam.label, tour, surface: slam.surface, status: 'final',
      updatedAt: new Date().toISOString(),
      champion: { id: hit?.id || null, name: hit?.name || draw.champion },
      odds: [{ id: hit?.id || null, name: hit?.name || draw.champion, prob: 1 }],
      fieldSize: 1,
    };
  }

  // Deepest fully-known round = the current remaining field.
  const sizes = [...draw.fields.keys()].sort((a, b) => a - b);
  let fieldNames = null, fieldSize = null;
  for (const size of sizes) {
    if (simFrom && size < simFrom) continue;
    const names = draw.fields.get(size);
    if (names.every((n) => n !== 'TBD')) { fieldNames = names; fieldSize = size; break; }
  }
  if (!fieldNames || fieldSize > 128) return null;

  const field = fieldNames.map((n, i) => {
    const hit = matchRoster(n, ctx.roster);
    return hit
      ? { id: hit.id, name: hit.name, rostered: true }
      : { id: `x${i}:${n}`, name: n, rostered: false };
  });

  // Every round BELOW the one we simulate from, as far as ESPN has filled it
  // in. Round index r of the simulation produces a field of fieldSize/2^(r+1),
  // so that is the key to look up.
  const decided = new Map();
  for (let r = 0, size = fieldSize / 2; size >= 1; r++, size /= 2) {
    const names = draw.fields.get(size);
    if (names && names.length === size) decided.set(r, names);
  }

  const { odds, survival } = simulateTitles(ctx, field, slam.surface, decided);
  const ranks = ctx.statsBySurface[slam.surface];
  return {
    event: slam.label, tour, surface: slam.surface, status: 'live',
    updatedAt: new Date().toISOString(),
    fieldSize,
    odds: odds.map((o) => ({ ...o, prob: Math.round(o.prob * 1000) / 1000 })),
    draw: {
      field: field.map((p) => ({
        id: p.rostered ? p.id : null,
        name: p.name,
        rank: p.rostered ? (Number(ranks.get(p.id)?.us_seed) || null) : null,
      })),
      survival,
    },
  };
}

// Off-season projection: no live draw, so seed a hypothetical field from the
// current rankings on the NEXT slam's surface and simulate that instead
// ("road to the US Open"). Standard seeding order, so the bracket shape is
// realistic - the top two can only meet in the final.
//
// PROJECT_SIZE is the full slam draw. The projection used to be 16 players,
// which made the bracket pages start at the round of 16 and quietly turned a
// tournament into its last four rounds. Our roster carries about 119 players
// per tour, so a 128 draw is short by single digits; buildSeededField pads
// the gap with neutral Qualifier entries at the weakest seed positions,
// exactly where real qualifiers land. They carry no roster id, so every
// surface can label them as unknown instead of inventing a name.
const { buildSeededField, largestPowerOfTwo } = require('./lib/seedOrder');
const NEXT_SLAM = require('./lib/slamCalendar');

const PROJECT_SIZE = 128;
// Below this much of the draw we would be simulating mostly placeholders, so
// fall back to the largest full round the roster can actually fill.
const MIN_REAL_SHARE = 0.75;

function buildProjection(tour) {
  const ctx = loadTour(tour);
  const next = NEXT_SLAM.nextSlam(new Date());
  if (!next) return null;
  const ranked = [...ctx.statsBySurface[next.surface].values()]
    .map((r) => ({ id: r.id, name: r.name, rank: Number(r.us_seed) || 999 }))
    .sort((a, b) => a.rank - b.rank);
  if (ranked.length < 8) return null;
  const size = ranked.length >= PROJECT_SIZE * MIN_REAL_SHARE
    ? PROJECT_SIZE
    : largestPowerOfTwo(ranked.length);
  if (size < 8) return null;
  const seeded = buildSeededField(ranked.slice(0, size), size);
  // `rostered` gates whether the odds row carries a linkable player id, so a
  // qualifier is explicitly not rostered rather than an id that 404s.
  const field = seeded.map((p) => ({ ...p, rostered: !p.qualifier }));
  const { odds, survival } = simulateTitles(ctx, field, next.surface);
  return {
    event: next.label, tour, surface: next.surface, status: 'projection',
    startsAt: next.startsAt,
    updatedAt: new Date().toISOString(),
    fieldSize: size,
    qualifierSlots: field.filter((p) => p.qualifier).length,
    odds: odds.map((o) => ({ ...o, prob: Math.round(o.prob * 1000) / 1000 })),
    draw: {
      field: field.map((p) => ({
        id: p.qualifier ? null : p.id,
        name: p.name,
        rank: p.rank,
        seed: p.seed,
        ...(p.qualifier ? { qualifier: true } : {}),
      })),
      survival,
    },
  };
}

async function run() {
  const outPath = path.join(__dirname, '..', 'public', 'data', 'title_odds.json');
  // A corrupt prior artifact must not kill the run - start fresh instead.
  let prev = { events: {} };
  try { prev = JSON.parse(fs.readFileSync(outPath, 'utf8')); } catch { /* first run or corrupt file */ }
  const out = { generatedAt: new Date().toISOString(), events: { ...prev.events } };
  const today = new Date().toISOString().slice(0, 10);

  for (const tour of ['atp', 'wta']) {
    let result = await buildTour(tour);
    if (!result) {
      // Off-season: project the next slam from current rankings instead of
      // going dark ("road to the US Open").
      result = buildProjection(tour);
      if (!result) { console.log(`${tour}: no live slam and no projection possible; keeping previous odds.`); continue; }
      console.log(`${tour}: off-season - projecting ${result.event} from current rankings.`);
    }

    // History: carry it across runs of the SAME event; a new slam starts
    // fresh. A projection that becomes the real tournament keeps its
    // history: that IS the road-to-the-slam tracker.
    const prevEntry = prev.events?.[tour];
    const history = (prevEntry && prevEntry.event === result.event) ? [...(prevEntry.history || [])] : [];

    // A decided slam has no remaining draw to simulate; keep the last live
    // bracket snapshot so the draw page can still show how it ended.
    if (!result.draw && prevEntry && prevEntry.event === result.event && prevEntry.draw) {
      result.draw = prevEntry.draw;
    }
    const snapshot = {
      date: today,
      fieldSize: result.fieldSize,
      odds: Object.fromEntries(result.odds.slice(0, 10).map((o) => [o.name, o.prob])),
    };
    const dupIdx = history.findIndex((h) => h.date === today);
    if (dupIdx >= 0) history[dupIdx] = snapshot; else history.push(snapshot);
    out.events[tour] = { ...result, history };
    const top = result.odds.slice(0, 3).map((o) => `${o.name} ${(o.prob * 100).toFixed(0)}%`).join(', ');
    console.log(`${tour}: ${result.event} ${result.status} (field of ${result.fieldSize}) -> ${top}`);
  }

  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log(`Wrote ${outPath}`);
}

run().catch((e) => { console.error(e); process.exit(1); });
