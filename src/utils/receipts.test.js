// The site receipts selection must agree with the content machine's
// (data-pipeline/lib/igPackage.js selectReceipts / runningRecord): the
// front page and the Instagram receipts print the same day, and a drift
// between the two copies is exactly how a public record goes wrong.
import { describe, it, expect } from 'vitest';
import {
  venueDay, receiptsForDay, runningRecordThrough, gradedDays, lastReceiptDay,
} from './receipts';

const row = (over) => ({
  tour: 'atp', surface: 'hard', event: 'Test Open', score: '6-4 6-4',
  p1: 'p1', p2: 'p2', name1: 'Player One', name2: 'Player Two',
  winner: 'p1', pickFavorite: 'p1', pickProbP1: 0.9, pickCorrect: true,
  ...over,
});

const MATCHES = [
  // An earlier day, for the running record.
  row({ id: 'd10', date: '2026-11-10T18:00:00.000Z' }),
  // The day itself: a routine hit, the worst miss, the boldest hit.
  row({ id: 'hit', date: '2026-11-11T18:00:00.000Z' }),
  row({
    id: 'miss', date: '2026-11-11T19:00:00.000Z',
    p1: 'p3', p2: 'p4', name1: 'Player Three', name2: 'Player Four',
    winner: 'p4', pickFavorite: 'p3', pickProbP1: 0.77, pickCorrect: false,
  }),
  row({
    id: 'bold', date: '2026-11-11T20:00:00.000Z',
    p1: 'p5', p2: 'p6', name1: 'Player Five', name2: 'Player Six',
    winner: 'p6', pickFavorite: 'p6', pickProbP1: 0.32, pickCorrect: true,
  }),
  // A night-session stamp: Nov 12 in UTC, still Nov 11 at the venue.
  row({ id: 'night', date: '2026-11-12T02:30:00.000Z', pickProbP1: 0.8 }),
  // A pass: a 52% lean is under every cell's call bar.
  row({ id: 'pass', date: '2026-11-11T21:00:00.000Z', pickProbP1: 0.52 }),
  // A duplicate of the routine hit (same id): the record has carried
  // duplicate rows before, and a receipt printed twice is a lie.
  row({ id: 'hit', date: '2026-11-11T18:00:00.000Z' }),
];

describe('venueDay', () => {
  it('buckets by the venue day, not the UTC day', () => {
    expect(venueDay('2026-11-12T02:30:00.000Z')).toBe('2026-11-11');
    expect(venueDay('2026-11-11T18:00:00.000Z')).toBe('2026-11-11');
  });
  it('passes a bare date through untouched, like lib/eventDay', () => {
    expect(venueDay('2026-11-11')).toBe('2026-11-11');
  });
});

describe('receiptsForDay', () => {
  const r = receiptsForDay(MATCHES, '2026-11-11');
  it('counts calls only, deduped, passes aside', () => {
    expect(r.n).toBe(4);
    expect(r.correct).toBe(3);
    expect(r.passes.map((p) => p.id)).toEqual(['pass']);
  });
  it('orders boldest hit, then worst miss, then the rest by confidence', () => {
    expect(r.allRows.map((x) => x.id)).toEqual(['bold', 'miss', 'hit', 'night']);
    expect(r.allRows.map((x) => x.kind)).toEqual(['boldest', 'worst', 'hit', 'hit']);
  });
  it('views carry winner, pick and probability', () => {
    const miss = r.allRows.find((x) => x.id === 'miss');
    expect(miss.winnerName).toBe('Player Four');
    expect(miss.pickName).toBe('Player Three');
    expect(miss.pickProb).toBeCloseTo(0.77);
    expect(miss.correct).toBe(false);
  });
});

describe('runningRecordThrough', () => {
  it('accumulates calls through the end of the day', () => {
    expect(runningRecordThrough(MATCHES, '2026-11-10')).toEqual({ n: 1, correct: 1, acc: 100 });
    // n=6, not 5: the running record counts ROWS, exactly as the
    // pipeline's runningRecord and the daily scorecard's season line do -
    // only the day's receipt rows dedupe. The two surfaces quote the
    // scorecard's totals, so the port keeps the machine's own asymmetry
    // rather than quietly "fixing" one side of it.
    expect(runningRecordThrough(MATCHES, '2026-11-11')).toEqual({ n: 6, correct: 5, acc: 83 });
  });
});

describe('gradedDays / lastReceiptDay', () => {
  it('lists venue days newest first', () => {
    expect(gradedDays(MATCHES)).toEqual(['2026-11-11', '2026-11-10']);
  });
  it('the last receipt day is the newest day holding a call', () => {
    const last = lastReceiptDay(MATCHES);
    expect(last.day).toBe('2026-11-11');
    expect(last.n).toBe(4);
  });
});
