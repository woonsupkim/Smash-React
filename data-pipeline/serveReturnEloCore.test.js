// Tests for serve/return Elo core. Run: node --test data-pipeline/serveReturnEloCore.test.js
const test = require('node:test');
const assert = require('node:assert');
const { newSRRating, expectedServeProb, serveProbDiff, serveLine, buildSRTimeline } = require('./serveReturnEloCore');
const { setEloParams, eloParamsFor } = require('./eloCore');

const BASE_SERVE = { all: 0.63, hard: 0.64, clay: 0.61, grass: 0.66 };

test('newcomers reproduce the surface base serve-win rate exactly', () => {
  for (const s of ['hard', 'clay', 'grass']) {
    assert.ok(Math.abs(expectedServeProb(newSRRating(), newSRRating(), s, BASE_SERVE) - BASE_SERVE[s]) < 1e-12, s);
  }
});

test('serveProbDiff is antisymmetric and zero for equal ratings', () => {
  const a = newSRRating(), b = newSRRating();
  assert.strictEqual(serveProbDiff(a, b, 'hard', BASE_SERVE), 0);
  a.serve.hard += 80; b.ret.hard -= 40;
  const d = serveProbDiff(a, b, 'hard', BASE_SERVE);
  assert.ok(d > 0);
  assert.ok(Math.abs(serveProbDiff(b, a, 'hard', BASE_SERVE) + d) < 1e-12);
});

test('serveLine sums first and second serve points won', () => {
  assert.deepStrictEqual(
    serveLine({ firstServeOf: 60, winningOnFirstServe: 34, winningOnSecondServe: 11 }),
    { pts: 60, won: 45 });
  assert.strictEqual(serveLine(null), null);
  assert.strictEqual(serveLine({ firstServeOf: 0 }), null);
});

test('timeline is point-in-time by date: same-day matches never see each other', () => {
  setEloParams(eloParamsFor('atp'));
  const mk = (date, id) => ({ date, id, surface: 'hard', p1Id: 'A', p2Id: 'B', serve1: { pts: 50, won: 45 }, serve2: { pts: 50, won: 20 } });
  const seen = [];
  buildSRTimeline([mk('2025-01-02', 1), mk('2025-01-02', 2), mk('2025-01-03', 3)], (m, r1) => seen.push(r1.serve.hard));
  // Both Jan 2 matches snapshot the untouched 1500; Jan 3 sees updates.
  assert.strictEqual(seen[0], 1500);
  assert.strictEqual(seen[1], 1500);
  assert.ok(seen[2] > 1500, 'dominant server rating should rise');
});

test('a dominant server gains serve rating and the returner loses return rating', () => {
  setEloParams(eloParamsFor('atp'));
  const matches = [];
  for (let d = 1; d <= 5; d++) {
    matches.push({ date: `2025-02-0${d}`, surface: 'clay', p1Id: 'A', p2Id: 'B', serve1: { pts: 60, won: 50 }, serve2: { pts: 60, won: 30 } });
  }
  const ratings = buildSRTimeline(matches, null, BASE_SERVE);
  assert.ok(ratings.get('A').serve.clay > 1500);
  assert.ok(ratings.get('B').ret.clay < 1500);
});
