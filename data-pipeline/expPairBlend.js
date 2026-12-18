// Production-form test for pair-surface H2H: fit the SHIPPED blend form
// (linear weight blend of engine probs, Platt a=1) with the h2h slot fed
// (a) nothing, (b) the current overall H2H, (c) pair-surface H2H.
// Walk-forward by month Apr..Aug 2026 (fit on earlier months), plus a
// final untouched window Sep..Nov fitted on Jan..Aug. Rows are the graded
// track record; probs are winner-oriented as stored, so fitting maximizes
// the likelihood of the winner's blended probability (= log loss).
const path = require('path');
const clamp = (p) => Math.min(0.999, Math.max(0.001, p));
const ms = require(path.join(__dirname, '..', 'public', 'data', 'track_record.json')).matches
  .filter((m) => typeof m.smashProbP1 === 'number' && typeof m.eloProbP1 === 'number' && typeof m.rankProbP1 === 'number');
// pair-surface H2H, leak-free, same construction as expFeatures
const sorted = [...ms].sort((a, b) => new Date(a.date) - new Date(b.date));
const pairKey = (a, b, s) => [a, b].sort().join('_') + '@' + s;
const pairHist = new Map();
for (const m of sorted) {
  const k = pairKey(m.p1, m.p2, m.surface);
  if (!pairHist.has(k)) pairHist.set(k, []);
  pairHist.get(k).push({ t: new Date(m.date).getTime(), winner: m.winner });
}
const pairSurf = (m) => {
  const t = new Date(m.date).getTime();
  const h = (pairHist.get(pairKey(m.p1, m.p2, m.surface)) || []).filter((e) => e.t < t);
  const w1 = h.filter((e) => e.winner === m.p1).length;
  return (w1 + 1) / (h.length + 2);
};
const rows = ms.map((m) => ({
  date: m.date, tour: m.tour, surface: m.surface,
  sim: m.probP1, elo: m.eloProbP1, rank: m.rankProbP1,
  h2hAll: typeof m.h2hProbP1 === 'number' ? m.h2hProbP1 : 0.5,
  pairS: pairSurf(m), smash: m.smashProbP1,
}));
const llOf = (list, fn) => list.reduce((s, r) => s - Math.log(clamp(fn(r))), 0) / list.length;
const accOf = (list, fn) => list.filter((r) => fn(r) >= 0.5).length / list.length;
// fit simplex weights (step .05) for a feature picker, per tour
function fitW(train, pick) {
  let best = null;
  for (let ws = 0; ws <= 20; ws++) for (let we = 0; we <= 20 - ws; we++) for (let wr = 0; wr <= 20 - ws - we; wr++) {
    const wh = 20 - ws - we - wr;
    const w = [ws / 20, we / 20, wr / 20, wh / 20];
    const ll = llOf(train, (r) => { const f = pick(r); return w[0] * f[0] + w[1] * f[1] + w[2] * f[2] + w[3] * f[3]; });
    if (!best || ll < best.ll) best = { w, ll };
  }
  return best;
}
const VARIANTS = {
  'no h2h (refit)': (r) => [r.sim, r.elo, r.rank, 0.5],
  'overall h2h': (r) => [r.sim, r.elo, r.rank, r.h2hAll],
  'pair-surface h2h': (r) => [r.sim, r.elo, r.rank, r.pairS],
};
function walkForward(months, fitFrom) {
  const out = {};
  for (const [name, pick] of Object.entries(VARIANTS)) {
    let n = 0, ll = 0, acc = 0;
    for (const mo of months) {
      const test = rows.filter((r) => r.date.slice(0, 7) === mo);
      const train = rows.filter((r) => r.date.slice(0, 7) < mo && r.date >= fitFrom);
      for (const tour of ['atp', 'wta']) {
        const tr = train.filter((r) => r.tour === tour);
        const te = test.filter((r) => r.tour === tour);
        if (!te.length || tr.length < 200) continue;
        const { w } = fitW(tr, pick);
        for (const r of te) {
          const f = pick(r); const p = w[0] * f[0] + w[1] * f[1] + w[2] * f[2] + w[3] * f[3];
          n++; ll += -Math.log(clamp(p)); if (p >= 0.5) acc++;
        }
      }
    }
    out[name] = { n, ll: ll / n, acc: acc / n };
  }
  // shipped blend as stored, same test rows
  let n = 0, ll = 0, acc = 0;
  for (const mo of months) for (const r of rows.filter((x) => x.date.slice(0, 7) === mo)) {
    n++; ll += -Math.log(clamp(r.smash)); if (r.smash >= 0.5) acc++;
  }
  out['SHIPPED blend (stored)'] = { n, ll: ll / n, acc: acc / n };
  return out;
}
console.log('Walk-forward Apr-Aug 2026 (fit per tour on prior months):');
for (const [k, v] of Object.entries(walkForward(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08'], '2026-01-01')))
  console.log(' ', k.padEnd(24), 'acc', (100 * v.acc).toFixed(1) + '%', 'LL', v.ll.toFixed(4), `(n=${v.n})`);
console.log('Untouched window Sep-Nov 2026 (fit on Jan-Aug):');
{
  const train = rows.filter((r) => r.date < '2026-09-01');
  const test = rows.filter((r) => r.date >= '2026-09-01');
  for (const [name, pick] of Object.entries(VARIANTS)) {
    let n = 0, ll = 0, acc = 0; const ws = {};
    for (const tour of ['atp', 'wta']) {
      const { w } = fitW(train.filter((r) => r.tour === tour), pick);
      ws[tour] = w.map((x) => x.toFixed(2)).join('/');
      for (const r of test.filter((x) => x.tour === tour)) {
        const f = pick(r); const p = w[0] * f[0] + w[1] * f[1] + w[2] * f[2] + w[3] * f[3];
        n++; ll += -Math.log(clamp(p)); if (p >= 0.5) acc++;
      }
    }
    console.log(' ', name.padEnd(24), 'acc', (100 * acc / n).toFixed(1) + '%', 'LL', (ll / n).toFixed(4), `(n=${n})`, 'weights sim/elo/rank/h2h atp', ws.atp, 'wta', ws.wta);
  }
  console.log(' ', 'SHIPPED blend (stored)'.padEnd(24), 'acc', (100 * accOf(test, (r) => r.smash)).toFixed(1) + '%', 'LL', llOf(test, (r) => r.smash).toFixed(4), `(n=${test.length})`);
}
