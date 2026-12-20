// src/utils/splits.js
//
// The market splits, rebuilt in the browser from the raw ledger rows.
//
// The published scoreboard (public/data/market_scoreboard.json, written by
// data-pipeline/buildMarketScoreboard.js) claims that when SMASH and the
// market disagree by 15+ points, SMASH's log loss beats the market's
// (0.630 vs 0.671, n=223). A claim a skeptic cannot rebuild is a claim
// they have to take on trust, so the Track Record page recomputes the
// whole table from track_record.json with this module - the same rules
// as the builder, ported line for line:
//
//   - one row per pair per day (the stored record has carried duplicate
//     pair-days before; a duplicated match must not count twice),
//   - the model probability is the locked Smart Blend probability
//     (smashProbP1), the market probability is the lock-time price
//     (od1/od2) de-vigged proportionally - lock prices, not closing lines,
//   - a split is |model - market| >= the band, on the p1 orientation,
//   - log loss is scored on the actual winner, probabilities clamped.
// splits.test.js pins the math; the page cross-checks the 15-point row
// against the published scoreboard file and says so when they agree.

const clampP = (p) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const logLoss = (p, y) => -(y ? Math.log(clampP(p)) : Math.log(clampP(1 - p)));
export const devig = (o1, o2) => { const q1 = 1 / o1, q2 = 1 / o2; return q1 / (q1 + q2); };
const round4 = (x) => Math.round(x * 10000) / 10000;

/** Priced, deduped scoring rows from raw track_record matches. */
export function pricedRows(matches) {
  const seen = new Set();
  const rows = [];
  for (const m of matches || []) {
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
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Mean log loss for both sides over a set of priced rows. */
export function scoreRows(rows) {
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

/**
 * The splits table: for each disagreement band, the overall score and the
 * per-tour split, all recomputed from the rows passed in.
 */
export function splitsTable(matches, bands = [0.10, 0.15, 0.20, 0.25]) {
  const rows = pricedRows(matches);
  return {
    priced: scoreRows(rows),
    bands: bands.map((band) => {
      const d = rows.filter((r) => Math.abs(r.model - r.market) >= band);
      return {
        band,
        overall: scoreRows(d),
        atp: scoreRows(d.filter((r) => r.tour === 'atp')),
        wta: scoreRows(d.filter((r) => r.tour === 'wta')),
      };
    }),
  };
}
