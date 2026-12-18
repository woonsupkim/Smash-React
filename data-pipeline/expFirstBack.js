// Targeted test: on matches where a player is in their FIRST match back
// after a 45+ day gap (tour-level timeline from the graded record itself),
// does shrinking SMASH's probability toward 0.5 help? One parameter, tuned
// on Jan-Jun 2026, tested on Jul-Nov 2026. Subset-only log loss.
const path = require('path');
const ms = require(path.join(__dirname, '..', 'public', 'data', 'track_record.json')).matches
  .filter((m) => typeof m.smashProbP1 === 'number');
const DAY = 864e5;
const sorted = [...ms].sort((a, b) => new Date(a.date) - new Date(b.date));
const lastSeen = new Map();
const rows = [];
for (const m of sorted) {
  const t = new Date(m.date).getTime();
  const gap1 = lastSeen.has(m.p1) ? (t - lastSeen.get(m.p1)) / DAY : 0;
  const gap2 = lastSeen.has(m.p2) ? (t - lastSeen.get(m.p2)) / DAY : 0;
  rows.push({ date: m.date, p: m.smashProbP1, fb1: gap1 >= 45 ? 1 : 0, fb2: gap2 >= 45 ? 1 : 0 });
  lastSeen.set(m.p1, t); lastSeen.set(m.p2, t);
}
const clamp = (p) => Math.min(0.999, Math.max(0.001, p));
const llr = (p) => -Math.log(clamp(p)); // p1 is the recorded winner in every row
function evalSet(list, k) {
  let n = 0, ll0 = 0, llk = 0;
  for (const r of list) {
    if (!r.fb1 && !r.fb2) continue;
    let p = r.p;
    if (r.fb1) p = 0.5 + (p - 0.5) * (1 - k);       // shrink confidence in p1 (first-back)
    if (r.fb2) p = 0.5 + (p - 0.5) * (1 - k);       // shrink toward .5 either way: reduces |p-.5|
    // note: shrinking toward 0.5 is symmetric; direction handled by (p-0.5) sign
    n++; ll0 += llr(r.p); llk += llr(p);
  }
  return { n, base: ll0 / n, shrunk: llk / n };
}
const tune = rows.filter((r) => r.date < '2026-07-01');
const test = rows.filter((r) => r.date >= '2026-07-01');
for (const k of [0.1, 0.2, 0.3, 0.4, 0.5]) {
  const a = evalSet(tune, k), b = evalSet(test, k);
  console.log(`k=${k}  tune(Jan-Jun): n=${a.n} LL ${a.base.toFixed(4)} -> ${a.shrunk.toFixed(4)}   test(Jul-Nov): n=${b.n} LL ${b.base.toFixed(4)} -> ${b.shrunk.toFixed(4)}`);
}
