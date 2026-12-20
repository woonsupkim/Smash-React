// The splits rebuild must match data-pipeline/buildMarketScoreboard.js
// exactly - same dedupe, same de-vig, same log loss - or the Track Record
// page's "rebuild it yourself" panel rebuilds a different claim.
import { describe, it, expect } from 'vitest';
import { devig, pricedRows, scoreRows, splitsTable } from './splits';

const MATCHES = [
  // A 20-point split: model 70%, market a coin flip. P1 won.
  { id: 'a', tour: 'atp', date: '2026-08-01T10:00:00.000Z', p1: 'a', p2: 'b', p1Won: true, smashProbP1: 0.7, od1: 2.0, od2: 2.0 },
  // The same pair on the same day again: a duplicate must not count twice.
  { id: 'a2', tour: 'atp', date: '2026-08-01T12:00:00.000Z', p1: 'b', p2: 'a', p1Won: false, smashProbP1: 0.3, od1: 2.0, od2: 2.0 },
  // Agreement: model 63%, market 62.5% de-vigged. P1 lost.
  { id: 'c', tour: 'wta', date: '2026-08-02T10:00:00.000Z', p1: 'c', p2: 'd', p1Won: false, smashProbP1: 0.63, od1: 1.5, od2: 2.5 },
  // No prices: not a scored row at all.
  { id: 'e', tour: 'atp', date: '2026-08-03T10:00:00.000Z', p1: 'e', p2: 'f', p1Won: true, smashProbP1: 0.9 },
];

describe('devig', () => {
  it('normalizes the two prices into a probability', () => {
    expect(devig(2.0, 2.0)).toBeCloseTo(0.5);
    expect(devig(1.5, 2.5)).toBeCloseTo(0.625);
  });
});

describe('pricedRows', () => {
  it('keeps priced rows only, one per pair per day', () => {
    const rows = pricedRows(MATCHES);
    expect(rows).toHaveLength(2);
    expect(rows[0].model).toBeCloseTo(0.7);
    expect(rows[0].market).toBeCloseTo(0.5);
    expect(rows[1].y).toBe(0);
  });
});

describe('scoreRows', () => {
  it('scores log loss on the actual winner', () => {
    const s = scoreRows(pricedRows(MATCHES).slice(0, 1));
    expect(s.n).toBe(1);
    expect(s.smashLogLoss).toBeCloseTo(0.3567, 4); // -ln(0.7)
    expect(s.marketLogLoss).toBeCloseTo(0.6931, 4); // -ln(0.5)
  });
});

describe('splitsTable', () => {
  it('the 15-point band holds only the genuine split', () => {
    const t = splitsTable(MATCHES, [0.15]);
    expect(t.priced.n).toBe(2);
    expect(t.bands[0].overall.n).toBe(1);
    expect(t.bands[0].overall.smashLogLoss).toBeCloseTo(0.3567, 4);
    expect(t.bands[0].atp.n).toBe(1);
    expect(t.bands[0].wta).toBeNull();
  });
});
