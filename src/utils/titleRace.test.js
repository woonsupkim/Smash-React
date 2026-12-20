// Movement counts only when the PRINTED number moved - the same rule the
// content machine's oddsMovement applies (data-pipeline/lib/igPackage.js).
import { describe, it, expect } from 'vitest';
import { oddsMovement, raceFavorite } from './titleRace';

const EVENT = {
  event: 'Australian Open', tour: 'atp', status: 'projection',
  odds: [{ id: 'a', name: 'Alpha', prob: 0.30 }],
  history: [
    { date: '2026-12-08', odds: { Alpha: 0.28, Beta: 0.20, Gamma: 0.152 } },
    { date: '2026-12-15', odds: { Alpha: 0.30, Beta: 0.17, Gamma: 0.154 } },
  ],
};

describe('oddsMovement', () => {
  it('reports risers and fallers between the last two snapshots', () => {
    const mv = oddsMovement(EVENT);
    expect(mv.fromDate).toBe('2026-12-08');
    expect(mv.toDate).toBe('2026-12-15');
    expect(mv.risers.map((m) => m.name)).toEqual(['Alpha']);
    expect(mv.fallers.map((m) => m.name)).toEqual(['Beta']);
  });
  it('a move that prints the same at both ends is not a move', () => {
    const mv = oddsMovement(EVENT);
    const names = [...mv.risers, ...mv.fallers].map((m) => m.name);
    expect(names).not.toContain('Gamma'); // 15.2% -> 15.4% prints 15% -> 15%
  });
  it('is null without two snapshots', () => {
    expect(oddsMovement({ history: [{ date: '2026-12-15', odds: { A: 0.5 } }] })).toBeNull();
    expect(oddsMovement(null)).toBeNull();
  });
});

describe('raceFavorite', () => {
  it('takes the head of the odds list', () => {
    expect(raceFavorite(EVENT)).toEqual({ id: 'a', name: 'Alpha', prob: 0.30 });
    expect(raceFavorite({ odds: [] })).toBeNull();
  });
});
