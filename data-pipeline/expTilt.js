// One-parameter logit tilt: p' = sigmoid(logit(smash) + b * logit(pairSurf)).
// smashProbP1 as stored IS current production output (wh=0), so this tests
// exactly the surgical production change. Walk-forward Apr-Aug 2026 with
// per-cell fit (fallback tour, then all), plus Sep-Nov fitted on Jan-Aug.
const path = require('path');
const clamp = (p) => Math.min(0.999, Math.max(0.001, p));
const lg = (p) => Math.log(clamp(p) / (1 - clamp(p)));
const sig = (z) => 1 / (1 + Math.exp(-z));
const ms = require(path.join(__dirname, '..', 'public', 'data', 'track_record.json')).matches
  .filter((m) => typeof m.smashProbP1 === 'number');
const sorted = [...ms].sort((a, b) => new Date(a.date) - new Date(b.date));
const pairKey = (a, b, s) => [a, b].sort().join('_') + '@' + s;
const pairHist = new Map();
for (const m of sorted) { const k = pairKey(m.p1, m.p2, m.surface); if (!pairHist.has(k)) pairHist.set(k, []); pairHist.get(k).push({ t: new Date(m.date).getTime(), winner: m.winner }); }
const rows = ms.map((m) => {
  const t = new Date(m.date).getTime();
  const h = (pairHist.get(pairKey(m.p1, m.p2, m.surface)) || []).filter((e) => e.t < t);
  const w1 = h.filter((e) => e.winner === m.p1).length;
  return { date: m.date, tour: m.tour, surface: m.surface, smash: m.smashProbP1, pairL: lg((w1 + 1) / (h.length + 2)) };
});
const ll = (list, f) => list.reduce((s, r) => s - Math.log(clamp(f(r))), 0) / list.length;
const acc = (list, f) => list.filter((r) => f(r) >= 0.5).length / list.length;
function fitB(train) {
  let best = { b: 0, ll: ll(train, (r) => r.smash) };
  for (let b = 0.05; b <= 1.51; b += 0.05) {
    const v = ll(train, (r) => sig(lg(r.smash) + b * r.pairL));
    if (v < best.ll) best = { b: +b.toFixed(2), ll: v };
  }
  return best;
}
function run(months, label) {
  let n = 0, l0 = 0, l1 = 0, a0 = 0, a1 = 0; const bs = {};
  for (const mo of months) {
    const test = rows.filter((r) => r.date.slice(0, 7) === mo);
    const train = rows.filter((r) => r.date.slice(0, 7) < mo);
    const cells = {};
    for (const r of test) (cells[r.tour + '_' + r.surface] = cells[r.tour + '_' + r.surface] || []).push(r);
    for (const [cell, list] of Object.entries(cells)) {
      let tr = train.filter((r) => r.tour + '_' + r.surface === cell);
      if (tr.length < 150) tr = train.filter((r) => r.tour === cell.split('_')[0]);
      if (tr.length < 150) tr = train;
      const { b } = fitB(tr); bs[cell] = b;
      for (const r of list) {
        const p = sig(lg(r.smash) + b * r.pairL);
        n++; l0 += -Math.log(clamp(r.smash)); l1 += -Math.log(clamp(p));
        if (r.smash >= 0.5) a0++; if (p >= 0.5) a1++;
      }
    }
  }
  console.log(label, `n=${n}`, 'shipped LL', (l0 / n).toFixed(4), 'acc', (100 * a0 / n).toFixed(1) + '%',
    '-> tilted LL', (l1 / n).toFixed(4), 'acc', (100 * a1 / n).toFixed(1) + '%', 'b per cell:', JSON.stringify(bs));
}
run(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08'], 'Walk-forward Apr-Aug:');
run(['2026-09', '2026-10', '2026-11'], 'Fit Jan-Aug, test Sep-Nov:');
