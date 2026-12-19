/**
 * Writes public/data/sr-elo.json (and women/sr-elo.json) - current
 * serve-strength and return-strength Elo ratings for each roster player,
 * computed from the full cached match history with serveReturnEloCore.js.
 * buildPredictions reads the artifact to compute the fSR feature for the
 * engineConfig srTilt adjustment (ATP only; the WTA flag is off).
 *
 * Base serve-win rates are fitted on matches dated before 2024-01-01
 * only - the same constants the Track B gate and its production re-gate
 * were validated with (expServeReturnElo.js / expSRProductionGate.js),
 * stored in the artifact so every consumer anchors identically. The
 * anchor only sets the ratings' zero point; the ratings themselves
 * replay the full history.
 *
 * Runs standalone (node computeServeReturnElo.js) and at the end of
 * computeElo.js, so the refresh workflow's compute-elo step refreshes
 * both rating artifacts.
 */
const fs = require('fs');
const path = require('path');
const { buildSRTimeline, serveLine } = require('./serveReturnEloCore');
const { setEloParams, eloParamsFor } = require('./eloCore');

function normSurf(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();
  if (s.includes('clay')) return 'clay';
  if (s.includes('grass')) return 'grass';
  if (s.includes('hard') || s.includes('carpet')) return 'hard';
  return null;
}

// All completed matches carrying at least one usable serve line (roster
// and non-roster opponents alike, as in computeElo). Surface may be null:
// the tournament-surface map is partial, and such matches still update
// the overall serve/return ratings (serveReturnEloCore's convention).
function collectMatches(RAW, surfaces) {
  const seen = new Map();
  for (const f of fs.readdirSync(RAW).filter((f) => f.endsWith('.json') && !/surfaces|map|profiles/.test(f))) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8')); } catch { continue; }
    for (const m of (Array.isArray(j) ? j : (j.matches || j.data || []))) {
      if (m.result_type !== 'completed' || !m.stats) continue;
      if (seen.has(String(m.id))) continue;
      const serve1 = serveLine(m.stats.player1), serve2 = serveLine(m.stats.player2);
      if (!serve1 && !serve2) continue;
      seen.set(String(m.id), {
        date: m.date, surface: normSurf(surfaces[String(m.tournamentId)]),
        p1Id: String(m.player1Id), p2Id: String(m.player2Id), serve1, serve2,
      });
    }
  }
  return [...seen.values()];
}

// Tour base serve-win rates from matches dated before 2024-01-01 only
// (the gate-validated constants; see the header).
function baseServeRates(matches) {
  const agg = { all: [0, 0], hard: [0, 0], clay: [0, 0], grass: [0, 0] };
  for (const m of matches) {
    if (String(m.date) >= '2024-01-01') continue;
    for (const line of [m.serve1, m.serve2]) {
      if (!line) continue;
      if (m.surface) { agg[m.surface][0] += line.won; agg[m.surface][1] += line.pts; }
      agg.all[0] += line.won; agg.all[1] += line.pts;
    }
  }
  const out = {};
  for (const k of Object.keys(agg)) out[k] = agg[k][1] ? +(agg[k][0] / agg[k][1]).toFixed(4) : null;
  return out;
}

function run(tour) {
  const ns = tour === 'wta' ? 'women' : '';
  const RAW = path.join(__dirname, 'raw', ns);
  const idMap = JSON.parse(fs.readFileSync(path.join(RAW, 'player-id-map.json'), 'utf8'));
  const apiToShort = new Map(Object.entries(idMap).map(([shortId, apiId]) => [String(apiId), shortId]));
  const surfaces = JSON.parse(fs.readFileSync(path.join(RAW, 'tournament-surfaces.json'), 'utf8'));

  const matches = collectMatches(RAW, surfaces);
  const baseServe = baseServeRates(matches);
  // Per-tour K schedule, switched per run like computeElo (this process
  // replays both tours).
  setEloParams(eloParamsFor(tour));
  const ratings = buildSRTimeline(matches, null, baseServe);

  const round = (o) => ({ all: Math.round(o.all), hard: Math.round(o.hard), clay: Math.round(o.clay), grass: Math.round(o.grass) });
  const players = {};
  for (const [apiId, r] of ratings.entries()) {
    const shortId = apiToShort.get(String(apiId));
    if (!shortId) continue; // only export roster players
    players[shortId] = { serve: round(r.serve), ret: round(r.ret), n: r.n, ns: r.ns };
  }

  const dir = path.join(__dirname, '..', 'public', 'data', ns);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sr-elo.json'), JSON.stringify({ generatedAt: new Date().toISOString(), baseServe, players }));
  console.log(`  ${tour}: wrote serve/return Elo for ${Object.keys(players).length} players from ${matches.length} matches (baseServe all=${baseServe.all})`);
}

if (require.main === module) {
  run('atp');
  run('wta');
}

module.exports = { run, collectMatches, baseServeRates };
