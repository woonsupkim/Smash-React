/**
 * Serve-strength and return-strength Elo ratings, per surface, alongside
 * the match-outcome Elo in eloCore.js.
 *
 * Data actually available: the raw match cache carries, per player per
 * match, exact point aggregates (winningOnFirstServe + winningOnSecondServe
 * won out of firstServeOf serve points; the opponent's serve line gives
 * return points by complement, and the two sum to totalPointsWon). So the
 * ratings update from TRUE point shares per match, not a game- or
 * set-level proxy. There is no point SEQUENCE, so updates are applied per
 * match (fractional Elo), grouped by calendar date.
 *
 * Mechanism (interpretable, Elo-native):
 *   Expected serve-point win probability for server S vs returner R on a
 *   surface with tour base serve-win rate b:
 *     odds(E) = odds(b) * 10^((serveRating(S) - returnRating(R)) / 400)
 *   Ratings start at 1500, so two newcomers reproduce b exactly. A rating
 *   gap moves serve-point odds multiplicatively, exactly as Elo moves
 *   match odds.
 *   After a match in which S won share `a` of his serve points:
 *     serveRating(S)  += K(S) * (a - E)
 *     returnRating(R) += K(R) * ((1 - a) - (1 - E)) = K(R) * (E - a)
 *   with K from eloCore's tour schedule (kFactor on the player's
 *   serve/return match count). Both directions are updated from both
 *   players' serve lines in the same match.
 *
 * Predicting ratings blend overall and surface ratings with the same rho
 * as eloCore (predElo convention). Point-in-time: buildSRTimeline groups
 * matches by date, fires onMatch for every match on a date BEFORE any of
 * that date's updates are applied, and only then updates. A case can
 * therefore never see its own match, or any same-day match.
 */
const { BASE, kFactor } = require('./eloCore');

const SURFACES = ['hard', 'clay', 'grass'];
// Fallback base serve-win rates (used only if a caller passes none). The
// experiment passes rates fitted on pre-2024 matches only.
const DEFAULT_BASE_SERVE = { all: 0.60, hard: 0.60, clay: 0.58, grass: 0.62 };

function newSRRating() {
  const blank = () => ({ all: BASE, hard: BASE, clay: BASE, grass: BASE });
  return { serve: blank(), ret: blank(), n: 0, ns: { hard: 0, clay: 0, grass: 0 } };
}

function rhoOf() {
  // Read rho the same way eloCore resolves it: root engineConfig value via
  // DEFAULT_PARAMS (per-tour blocks do not override rho; pinned by test).
  return require('./eloCore').DEFAULT_PARAMS.rho;
}

function predSR(r, kind, surface) {
  const rho = rhoOf();
  const surf = r[kind][surface] != null ? r[kind][surface] : BASE;
  return rho * r[kind].all + (1 - rho) * surf;
}

// P(server wins a serve point) from rating objects.
function expectedServeProb(rServer, rReturner, surface, baseServe) {
  const b = (baseServe && (baseServe[surface] || baseServe.all)) || DEFAULT_BASE_SERVE[surface] || DEFAULT_BASE_SERVE.all;
  const diff = predSR(rServer, 'serve', surface) - predSR(rReturner, 'ret', surface);
  const odds = (b / (1 - b)) * Math.pow(10, diff / 400);
  return odds / (1 + odds);
}

// Antisymmetric match feature: P(p1 wins own serve point) minus
// P(p2 wins own serve point), each against the other's return rating.
function serveProbDiff(r1, r2, surface, baseServe) {
  return expectedServeProb(r1, r2, surface, baseServe) - expectedServeProb(r2, r1, surface, baseServe);
}

// Serve-point line for one side of a raw-cache match stats block.
// Returns {pts, won} or null when the stats are missing/degenerate.
function serveLine(statsSide) {
  if (!statsSide) return null;
  const pts = Number(statsSide.firstServeOf) || 0;
  const won = (Number(statsSide.winningOnFirstServe) || 0) + (Number(statsSide.winningOnSecondServe) || 0);
  if (!(pts > 0) || won < 0 || won > pts) return null;
  return { pts, won };
}

/**
 * Replays matches in date order, grouped by date (see header).
 * matches: [{date, surface, p1Id, p2Id, serve1:{pts,won}, serve2:{pts,won}}]
 * onMatch(m, r1, r2) fires with PRE-date ratings for every match in a date
 * group before any update from that group.
 */
function buildSRTimeline(matches, onMatch, baseServe) {
  const ratings = new Map();
  const get = (id) => {
    if (!ratings.has(id)) ratings.set(id, newSRRating());
    return ratings.get(id);
  };
  const sorted = [...matches].sort((a, b) => new Date(a.date) - new Date(b.date));
  let i = 0;
  while (i < sorted.length) {
    const day = String(sorted[i].date).slice(0, 10);
    const group = [];
    while (i < sorted.length && String(sorted[i].date).slice(0, 10) === day) group.push(sorted[i++]);
    const valid = group.filter((m) => m.p1Id && m.p2Id && m.p1Id !== m.p2Id && (m.serve1 || m.serve2));
    for (const m of valid) { if (onMatch) onMatch(m, get(m.p1Id), get(m.p2Id)); }
    for (const m of valid) {
      const r1 = get(m.p1Id), r2 = get(m.p2Id);
      // Surface may be null: the local tournament-surface map is partial
      // (see expOppAdjust.js). Such matches still carry serve/return
      // information, so they update the OVERALL ratings only; the surface
      // rating and its count are touched only when the surface is known.
      const s = SURFACES.includes(m.surface) ? m.surface : null;
      // One serving direction: server rating vs returner rating.
      const applyServe = (rSrv, rRet, line) => {
        if (!line || line.pts < 1) return;
        const e = expectedServeProb(rSrv, rRet, s, baseServe);
        const a = line.won / line.pts;
        rSrv.serve.all += kFactor(rSrv.n) * (a - e);
        rRet.ret.all += kFactor(rRet.n) * (e - a);
        if (s) {
          rSrv.serve[s] += kFactor(rSrv.ns[s]) * (a - e);
          rRet.ret[s] += kFactor(rRet.ns[s]) * (e - a);
        }
      };
      applyServe(r1, r2, m.serve1);
      applyServe(r2, r1, m.serve2);
      r1.n++; r2.n++; if (s) { r1.ns[s]++; r2.ns[s]++; }
    }
  }
  return ratings;
}

module.exports = { BASE, SURFACES, DEFAULT_BASE_SERVE, newSRRating, predSR, expectedServeProb, serveProbDiff, serveLine, buildSRTimeline };
