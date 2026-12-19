// data-pipeline/buildMarketScoreboard.js
//
// SMASH vs the market, season to date, on every graded match that carries
// prices: log loss and accuracy of the locked SMASH probability against
// the de-vigged market probability from the same lock odds. Written to
// public/data/market_scoreboard.json and read by the site (Home strip,
// Track Record panel) and the Share Kit scoreboard card, so all three
// surfaces quote the same numbers from one file.
//
// Rows are deduped to one per pair per day before scoring: the stored
// record has carried duplicate pair-days (see the Dec 2026 tilt audit),
// and a duplicated match must not count twice in a public claim.
//
// Method note: market probabilities come from the odds stamped at lock
// time (od1/od2 on the graded row), de-vigged proportionally. These are
// lock prices, not closing lines; the scoreboard says so wherever the
// methodology is spelled out.
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'public', 'data');
const clampP = (p) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const logLoss = (p, y) => -(y ? Math.log(clampP(p)) : Math.log(clampP(1 - p)));
const devig = (o1, o2) => { const q1 = 1 / o1, q2 = 1 / o2; return q1 / (q1 + q2); };
const round4 = (x) => Math.round(x * 10000) / 10000;

function score(rows) {
  if (!rows.length) return null;
  let sLL = 0, mLL = 0, sAcc = 0, mAcc = 0;
  for (const r of rows) {
    sLL += logLoss(r.model, r.y); mLL += logLoss(r.market, r.y);
    if ((r.model >= 0.5) === (r.y === 1)) sAcc++;
    if ((r.market >= 0.5) === (r.y === 1)) mAcc++;
  }
  return {
    n: rows.length,
    smashLogLoss: round4(sLL / rows.length),
    marketLogLoss: round4(mLL / rows.length),
    smashAcc: round4(sAcc / rows.length),
    marketAcc: round4(mAcc / rows.length),
  };
}

function main() {
  const track = JSON.parse(fs.readFileSync(path.join(DATA, 'track_record.json'), 'utf8'));
  const seen = new Set();
  const rows = [];
  for (const m of track.matches || []) {
    if (!m.od1 || !m.od2 || m.smashProbP1 == null || !m.date) continue;
    const day = String(m.date).slice(0, 10);
    const key = `${[String(m.p1), String(m.p2)].sort().join('|')}|${day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      tour: m.tour, date: day,
      y: m.p1Won ? 1 : 0,
      model: m.smashProbP1,
      market: devig(m.od1, m.od2),
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  const disagree = rows.filter((r) => Math.abs(r.model - r.market) >= 0.15);
  const out = {
    generatedAt: new Date().toISOString(),
    season: rows.length ? Number(rows[rows.length - 1].date.slice(0, 4)) : null,
    from: rows.length ? rows[0].date : null,
    to: rows.length ? rows[rows.length - 1].date : null,
    overall: score(rows),
    atp: score(rows.filter((r) => r.tour === 'atp')),
    wta: score(rows.filter((r) => r.tour === 'wta')),
    disagreement15: score(disagree),
    method: 'Log loss on locked pre-match probabilities vs de-vigged market probabilities from lock-time odds. One row per pair per day. Lower is better.',
  };
  fs.writeFileSync(path.join(DATA, 'market_scoreboard.json'), JSON.stringify(out, null, 2));
  console.log(`market scoreboard: ${rows.length} priced matches (${out.from} to ${out.to})`);
  for (const [k, v] of Object.entries({ overall: out.overall, atp: out.atp, wta: out.wta, disagreement15: out.disagreement15 })) {
    if (v) console.log(` ${k}: n=${v.n} SMASH ${v.smashLogLoss} vs MARKET ${v.marketLogLoss}`);
  }
}

if (require.main === module) main();
module.exports = { score, devig };
