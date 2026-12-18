// data-pipeline/expAvailability.js
//
// Availability experiment: do injury-adjacent signals that the shipped model
// cannot see move the walk-forward needle? The graded record voids
// retirement markers, so these features are built from the raw API cache
// (data-pipeline/raw), which keeps result_type per match.
//
// Features (leak-free, strictly before the row's date, p1-minus-p2 diffs):
//   dLayoff    days since last match beyond 30, capped at 180, scaled /30.
//              expFeatures capped rest at 30, so a 45-day injury layoff and
//              a normal month off were the same number there.
//   dFirstBack 1 if this is the player's first match after a 45+ day gap.
//   dRet60     own retirements (lost by retiring) in the prior 60 days.
//   dRet180    own retirements in the prior 180 days.
//
// Protocol mirrors expFeatures.js exactly: symmetrized orientation,
// per tour x surface logistic stack over [logit(sim), logit(elo),
// logit(rank)], walk-forward Apr..Aug 2026, cells under 150 rows fall back
// to tour, then to all. Runs: engines only, + pair-surface H2H (the
// expFeatures winner, replicated as the bar), + availability pack,
// + both, and the availability pack without engines as a control.
//
// Usage: node data-pipeline/expAvailability.js
const fs = require('fs');
const path = require('path');

const clamp = (p) => Math.min(0.999, Math.max(0.001, p));
const lg = (p) => Math.log(clamp(p) / (1 - clamp(p)));
const sig = (z) => 1 / (1 + Math.exp(-z));
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const DAY = 864e5;

// ── Raw timelines per API player id, per tour ─────────────────────────────
function loadTimelines(tour) {
  const dir = path.join(__dirname, 'raw', tour === 'wta' ? 'women' : '');
  const idMap = JSON.parse(fs.readFileSync(path.join(dir, 'player-id-map.json'), 'utf8')); // ourId -> apiId
  const seen = new Set();
  const byPlayer = new Map(); // apiId -> [{t, type, won}]
  for (const fn of fs.readdirSync(dir)) {
    if (!fn.endsWith('.json') || fn.includes('map') || fn.includes('surfaces')) continue;
    let matches;
    try { matches = JSON.parse(fs.readFileSync(path.join(dir, fn), 'utf8')); } catch { continue; }
    if (!Array.isArray(matches)) continue;
    for (const m of matches) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      const t = new Date(m.date).getTime();
      for (const [pid, won] of [[m.player1Id, m.match_winner === m.player1Id], [m.player2Id, m.match_winner === m.player2Id]]) {
        if (!byPlayer.has(pid)) byPlayer.set(pid, []);
        byPlayer.get(pid).push({ t, type: m.result_type || 'completed', won });
      }
    }
  }
  for (const list of byPlayer.values()) list.sort((a, b) => a.t - b.t);
  return { idMap, byPlayer };
}
const TOURS = { atp: loadTimelines('atp'), wta: loadTimelines('wta') };

function avail(tour, ourId, t) {
  const { idMap, byPlayer } = TOURS[tour];
  const apiId = idMap[ourId];
  const h = (apiId && byPlayer.get(apiId)) || [];
  let prev = null, ret60 = 0, ret180 = 0;
  for (const e of h) {
    if (e.t >= t) break;
    prev = e;
    if (!e.won && e.type === 'retired') {
      if (t - e.t <= 60 * DAY) ret60++;
      if (t - e.t <= 180 * DAY) ret180++;
    }
  }
  if (!prev) return { layoff: 0, firstBack: 0, ret60: 0, ret180: 0, known: 0 };
  const days = (t - prev.t) / DAY;
  return {
    layoff: Math.max(0, Math.min(days, 180) - 30) / 30,
    firstBack: days >= 45 ? 1 : 0,
    ret60: Math.min(ret60, 2), ret180: Math.min(ret180, 3), known: 1,
  };
}

// ── Pair-surface H2H, same construction as expFeatures ────────────────────
const rowsRaw = require(path.join(__dirname, '..', 'public', 'data', 'track_record.json')).matches
  .filter((m) => m.winner && typeof m.probP1 === 'number' && typeof m.eloProbP1 === 'number' && typeof m.rankProbP1 === 'number');
const sorted = [...rowsRaw].sort((a, b) => new Date(a.date) - new Date(b.date));
const pairKey = (a, b, s) => [a, b].sort().join('_') + '@' + s;
const pairHist = new Map();
for (const m of sorted) {
  const k = pairKey(m.p1, m.p2, m.surface);
  if (!pairHist.has(k)) pairHist.set(k, []);
  pairHist.get(k).push({ t: new Date(m.date).getTime(), winner: m.winner });
}
const pairSurf = (p1, p2, s, t) => {
  const h = (pairHist.get(pairKey(p1, p2, s)) || []).filter((e) => e.t < t);
  const w1 = h.filter((e) => e.winner === p1).length;
  return (w1 + 1) / (h.length + 2);
};

let knownCount = 0, rowCount = 0;
const rows = rowsRaw.map((m) => {
  const flip = hash(m.id) % 2 === 1;
  const t = new Date(m.date).getTime();
  const [A, B] = flip ? [m.p2, m.p1] : [m.p1, m.p2];
  const f = (p) => (flip ? 1 - p : p);
  const aA = avail(m.tour, A, t), aB = avail(m.tour, B, t);
  rowCount++; knownCount += aA.known && aB.known ? 1 : 0;
  return {
    tour: m.tour, surface: m.surface, date: m.date, t,
    sim: f(m.probP1), elo: f(m.eloProbP1), rank: f(m.rankProbP1),
    pairS: lg(pairSurf(A, B, m.surface, t)),
    dLayoff: aA.layoff - aB.layoff,
    dFirstBack: aA.firstBack - aB.firstBack,
    dRet60: aA.ret60 - aB.ret60,
    dRet180: aA.ret180 - aB.ret180,
    y: flip ? 0 : 1,
  };
}).sort((a, b) => a.t - b.t);
console.log(`rows with both players' raw history known: ${knownCount}/${rowCount}`);

function fitLogit(X, y, iters = 500, lr = 0.6) {
  const d = X[0].length; let b = new Array(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      const e = sig(X[i].reduce((s, x, j) => s + x * b[j], 0)) - y[i];
      for (let j = 0; j < d; j++) g[j] += e * X[i][j];
    }
    for (let j = 0; j < d; j++) b[j] -= lr * g[j] / X.length;
  }
  return b;
}

const MONTHS = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08'];
const cellOf = (m) => m.tour + '_' + m.surface;
function run(name, feat) {
  let n = 0, c = 0, ll = 0;
  for (const mo of MONTHS) {
    const test = rows.filter((m) => String(m.date).slice(0, 7) === mo);
    const train = rows.filter((m) => String(m.date).slice(0, 7) < mo);
    if (!test.length || train.length < 300) continue;
    const byCell = {};
    for (const m of test) (byCell[cellOf(m)] = byCell[cellOf(m)] || []).push(m);
    for (const [cell, list] of Object.entries(byCell)) {
      let tr = train.filter((m) => cellOf(m) === cell);
      if (tr.length < 150) tr = train.filter((m) => m.tour === cell.split('_')[0]);
      if (tr.length < 150) tr = train;
      const beta = fitLogit(tr.map(feat), tr.map((m) => m.y));
      for (const m of list) {
        const p = sig(feat(m).reduce((s, x, j) => s + x * beta[j], 0));
        n++; if ((p >= 0.5) === (m.y === 1)) c++;
        ll -= m.y * Math.log(clamp(p)) + (1 - m.y) * Math.log(1 - clamp(p));
      }
    }
  }
  console.log(name.padEnd(38), 'acc', (100 * c / n).toFixed(1) + '%', 'LL', (ll / n).toFixed(4), `(n=${n})`);
}

const ENG = (m) => [1, lg(m.sim), lg(m.elo), lg(m.rank)];
const AV = (m) => [m.dLayoff, m.dFirstBack, m.dRet60, m.dRet180];
run('engines only', ENG);
run('  + pair-surface H2H', (m) => [...ENG(m), m.pairS]);
run('  + availability pack', (m) => [...ENG(m), ...AV(m)]);
run('  + pairS + availability', (m) => [...ENG(m), m.pairS, ...AV(m)]);
run('availability WITHOUT engines (control)', (m) => [1, ...AV(m)]);
