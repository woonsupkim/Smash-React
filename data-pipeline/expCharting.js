// data-pipeline/expCharting.js
//
// Match Charting Project experiment: do point-level charting tendencies
// (Jeff Sackmann's Match Charting Project, CC BY-NC-SA 4.0, attribution:
// The Tennis Abstract Match Charting Project) add anything to the shipped
// analytic probability on the deduped eval record?
//
// Candidate features, per player per surface, computed ONLY from charted
// matches dated strictly before the predicted match, shrunk toward a
// pre-2024 tour-surface prior (fitted before the eval window opens):
//   fDir   serve-direction tendency: share of serves down the T
//          (stats-ServeBasics Total wide/body/t counts)
//   f2nd   second-serve aggression outcome: second-serve points won share
//          (stats-ServeBasics row 2; double faults are lost second points,
//          so this nets aggression against its cost - the points files
//          carry no serve speed, so no purer aggression measure exists)
//   fRally rally-length win rate: share of points won in rallies of 7+
//          shots (stats-Rally rows 7-9 and 10)
//   fBp    break-point split: mean of BP save share as server
//          (stats-KeyPointsServe row BP) and BP conversion share as
//          returner (stats-KeyPointsReturn row BPO)
// Features enter as p1-minus-p2 differences, so the no-intercept logistic
// stack in lib/evalCore stays antisymmetric under a player swap.
//
// Identity discipline (PR #36 lesson): eval cases are resolved to players
// through the raw cache by match id, rows whose id no longer resolves to
// a match in the cache are dropped and counted, and cases are deduped to
// one row per unordered pair per day before scoring.
//
// Gate: walk-forward by quarter (evalCore foldKey / fitLogistic). A
// change passes only if it improves log loss on two consecutive clean
// walk-forward windows on the deduped record and does not hurt pooled.
//
// RESULT (2026-12-19): REJECTED at the gate on both tours. Pooled gains
// are negligible and the fold record is inconsistent: ATP n=4,095 LL
// 0.6643 -> 0.6637 (delta -0.0006) but hurt in 2024Q2 (+0.0015), 2024Q4
// (+0.0009), 2025Q1 (+0.0008) and 2025Q2 (+0.0016); WTA n=1,106 LL
// 0.6630 -> 0.6622 (delta -0.0008) but hurt in six of nine folds and on
// grass (+0.0010) and hard (+0.0005) pooled. Improvement appears only in
// isolated consecutive stretches (ATP 2025Q3-2026Q2, WTA 2025Q1-Q2) and
// is an order of magnitude smaller than the pair-tilt gains this gate
// has passed (expTilt: -0.0165 / -0.0353). The charting signal is real
// coverage (81% of deduped ATP rows, 92% of WTA rows have both players
// supported on surface) but, shrunk honestly, it restates what the
// analytic serve/return derivation already encodes. Kept as a
// documented negative result; do not re-run without a new mechanism
// (e.g. opponent-specific matchup tendencies, not player-level rates).
//
// Usage:
//   python3 data-pipeline/buildChartingFeatures.py   # build aggregates
//   CHARTING_FEATURES=... CHARTING_RAW_ROOT=... \
//     node data-pipeline/expCharting.js [atp|wta|all]
const fs = require('fs');
const path = require('path');
const { foldKey, fitLogistic, predictLogistic, logLoss, logit, clampP } = require('./lib/evalCore');

const RAW_ROOT = process.env.CHARTING_RAW_ROOT || path.join(__dirname, 'raw');
const FEATURES = process.env.CHARTING_FEATURES ||
  path.join(__dirname, 'output', 'charting_features.json');
const charting = JSON.parse(fs.readFileSync(FEATURES, 'utf8'));

const normToks = (name) => String(name || '').normalize('NFKD')
  .replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const keyCands = (name) => {
  const t = normToks(name);
  if (t.length < 2) return [];
  return [`${t[0][0]}|${t[t.length - 1]}`, `${t[0][0]}|${t[1]}`];
};

// Pre-2024 tour-surface priors (fitted strictly before the eval window).
function priors(tour) {
  const agg = {};
  for (const recs of Object.values(charting[tour] || {})) {
    for (const r of recs) {
      if (r.d >= '2024-01-01') continue;
      const a = agg[r.s] || (agg[r.s] = { tN: 0, tD: 0, s2W: 0, s2A: 0, rW: 0, rP: 0, bpW: 0, bpP: 0 });
      a.tN += r.tNum; a.tD += r.tDen; a.s2W += r.s2Won; a.s2A += r.s2Att;
      a.rW += r.rallyWon; a.rP += r.rallyPts;
      a.bpW += r.bpSaveWon + r.bpConvWon; a.bpP += r.bpSavePts + r.bpConvPts;
    }
  }
  const out = {};
  for (const [s, a] of Object.entries(agg)) {
    out[s] = {
      t: a.tD ? a.tN / a.tD : 0.35, s2: a.s2A ? a.s2W / a.s2A : 0.5,
      rally: a.rP ? a.rW / a.rP : 0.5, bp: a.bpP ? a.bpW / a.bpP : 0.5,
    };
  }
  return out;
}

const recCache = new Map();
function playerRecs(tour, name) {
  const ck = tour + '|' + name;
  if (recCache.has(ck)) return recCache.get(ck);
  let recs = [];
  for (const k of keyCands(name)) {
    if (charting[tour] && charting[tour][k]) { recs = charting[tour][k]; break; }
  }
  recCache.set(ck, recs);
  return recs;
}

// Shrunk per-surface rates from charted matches strictly before dateISO.
function playerFeatures(tour, name, surface, dateISO, prior) {
  let tN = 0, tD = 0, s2W = 0, s2A = 0, rW = 0, rP = 0, bsW = 0, bsP = 0, bcW = 0, bcP = 0, matches = 0;
  for (const r of playerRecs(tour, name)) {
    if (r.d >= dateISO) break; // records sorted by date
    if (r.s !== surface) continue;
    matches++;
    tN += r.tNum; tD += r.tDen; s2W += r.s2Won; s2A += r.s2Att;
    rW += r.rallyWon; rP += r.rallyPts;
    bsW += r.bpSaveWon; bsP += r.bpSavePts; bcW += r.bpConvWon; bcP += r.bpConvPts;
  }
  const shr = (n, d, p, k) => (n + k * p) / (d + k);
  return {
    support: matches,
    fDir: shr(tN, tD, prior.t, 60),
    f2nd: shr(s2W, s2A, prior.s2, 40),
    fRally: shr(rW, rP, prior.rally, 40),
    fBp: 0.5 * (shr(bsW, bsP, prior.bp, 20) + shr(bcW, bcP, prior.bp, 20)),
  };
}

function loadTour(tour) {
  const sub = tour === 'wta' ? 'women' : '';
  const rawDir = path.join(RAW_ROOT, sub);
  const idMap = JSON.parse(fs.readFileSync(path.join(rawDir, 'player-id-map.json'), 'utf8'));
  const matchById = new Map();
  for (const ourId of Object.keys(idMap)) {
    const f = path.join(rawDir, `${ourId}.json`);
    if (!fs.existsSync(f)) continue;
    for (const m of JSON.parse(fs.readFileSync(f, 'utf8'))) {
      if (!matchById.has(String(m.id))) matchById.set(String(m.id), m);
    }
  }
  const cases = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'output', `evalcases_${tour}.json`), 'utf8')).cases;
  const prior = priors(tour);
  const seen = new Set();
  const rows = [];
  let noRaw = 0, dupes = 0;
  for (const c of cases) {
    const m = matchById.get(String(c.id));
    if (!m || c.ana == null) { noRaw++; continue; }
    const n1 = m.player1 && m.player1.name, n2 = m.player2 && m.player2.name;
    if (!n1 || !n2) { noRaw++; continue; }
    const pd = [n1, n2].sort().join('|') + '@' + String(m.date).slice(0, 10);
    if (seen.has(pd)) { dupes++; continue; }
    seen.add(pd);
    const dateISO = String(c.date).slice(0, 10);
    const pr = prior[c.surface] || { t: 0.35, s2: 0.5, rally: 0.5, bp: 0.5 };
    const a = playerFeatures(tour, n1, c.surface, dateISO, pr);
    const b = playerFeatures(tour, n2, c.surface, dateISO, pr);
    rows.push({
      tour, surface: c.surface, date: dateISO, fold: foldKey(c.date),
      p: c.ana, won: c.p1Won ? 1 : 0,
      support: Math.min(a.support, b.support),
      x: [logit(c.ana), a.fDir - b.fDir, a.f2nd - b.f2nd, a.fRally - b.fRally, a.fBp - b.fBp],
    });
  }
  return { rows, total: cases.length, noRaw, dupes };
}

function runTour(tour) {
  const { rows, total, noRaw, dupes } = loadTour(tour);
  const folds = [...new Set(rows.map((r) => r.fold))].sort();
  const oof = [];
  const perFold = [];
  for (const f of folds) {
    const train = rows.filter((r) => r.fold < f);
    const test = rows.filter((r) => r.fold === f);
    if (train.length < 150 || !test.length) continue;
    const w = fitLogistic(train.map((r) => r.x), train.map((r) => r.won), { lambda: 1 });
    const scored = test.map((r) => ({ ...r, pChart: predictLogistic(w, r.x) }));
    oof.push(...scored);
    perFold.push({ fold: f, n: test.length,
      base: logLoss(test.map((r) => ({ p: r.p, won: r.won }))),
      chart: logLoss(scored.map((r) => ({ p: r.pChart, won: r.won }))) });
  }
  const by = (key) => {
    const g = {};
    for (const r of oof) { (g[r[key]] = g[r[key]] || []).push(r); }
    return Object.fromEntries(Object.entries(g).map(([k, list]) => [k, {
      n: list.length,
      base: logLoss(list.map((r) => ({ p: r.p, won: r.won }))),
      chart: logLoss(list.map((r) => ({ p: r.pChart, won: r.won }))),
    }]));
  };
  const supported = oof.filter((r) => r.support > 0);
  return {
    tour, cases: total, noRaw, dupes, rows: rows.length, oofN: oof.length,
    pooled: { base: logLoss(oof.map((r) => ({ p: r.p, won: r.won }))),
              chart: logLoss(oof.map((r) => ({ p: r.pChart, won: r.won }))) },
    bySurface: by('surface'), perFold,
    supported: { n: supported.length,
      base: supported.length ? logLoss(supported.map((r) => ({ p: r.p, won: r.won }))) : null,
      chart: supported.length ? logLoss(supported.map((r) => ({ p: r.pChart, won: r.won }))) : null },
    coverageAllRows: {
      bothSupported: rows.filter((r) => r.support > 0).length, rows: rows.length },
  };
}

const which = process.argv[2] || 'all';
const tours = which === 'all' ? ['atp', 'wta'] : [which];
const results = tours.map(runTour);
for (const r of results) {
  console.log(`\n${r.tour.toUpperCase()} cases=${r.cases} noRaw=${r.noRaw} dupes=${r.dupes} dedupedRows=${r.rows} oofN=${r.oofN}`);
  console.log(` pooled  base ${r.pooled.base.toFixed(4)}  chart ${r.pooled.chart.toFixed(4)}  delta ${(r.pooled.chart - r.pooled.base).toFixed(4)}`);
  for (const [s, v] of Object.entries(r.bySurface)) {
    console.log(` ${s.padEnd(6)} n=${v.n} base ${v.base.toFixed(4)} chart ${v.chart.toFixed(4)} delta ${(v.chart - v.base).toFixed(4)}`);
  }
  console.log(` supported (both players have prior charted matches on surface) n=${r.supported.n}` +
    (r.supported.n ? ` base ${r.supported.base.toFixed(4)} chart ${r.supported.chart.toFixed(4)}` : ''));
  console.log(` coverage: ${r.coverageAllRows.bothSupported}/${r.coverageAllRows.rows} deduped rows have both players supported (any fold)`);
  for (const f of r.perFold) {
    console.log(` fold ${f.fold} n=${f.n} base ${f.base.toFixed(4)} chart ${f.chart.toFixed(4)} delta ${(f.chart - f.base).toFixed(4)}`);
  }
}
if (process.env.CHARTING_OUT) fs.writeFileSync(process.env.CHARTING_OUT, JSON.stringify(results, null, 1));
console.log('\nclamp check', clampP(2));
