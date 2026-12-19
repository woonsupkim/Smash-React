// Tests for the odds-snapshot -> graded-row closing-line join.
// Run: node --test data-pipeline/*.test.js data-pipeline/lib/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildSnapshotIndex, findClose } = require('./snapshotJoin');

const store = {
  // Ledger orientation: name1 = Arthur Fils (fils), scheduled Aug 22.
  'cobol_fils@2026-08-22': {
    tour: 'atp', name1: 'Arthur Fils', name2: 'Flavio Cobolli', date: '2026-08-22T17:30Z',
    lock: { o1: 1.34, o2: 3.24, at: '2026-08-21T09:28:50.907Z' },
    snaps: [{ o1: 1.30, o2: 3.40, at: '2026-08-22T13:49:33.252Z' }],
  },
  // Same pair, a week earlier - must lose to the nearer record.
  'cobol_fils@2026-08-15': {
    tour: 'atp', name1: 'Flavio Cobolli', name2: 'Arthur Fils', date: '2026-08-15T12:00Z',
    lock: { o1: 2.10, o2: 1.80, at: null },
    snaps: [{ o1: 2.10, o2: 1.80, at: '2026-08-15T12:05:00.000Z' }],
  },
};
const idx = buildSnapshotIndex(store);

test('exact pair joins, odds oriented to the graded row p1', () => {
  // Graded rows are winner-first: Cobolli (p1) beat Fils, played Aug 22.
  const row = { p1: 'cobol', p2: 'fils', name1: 'Flavio Cobolli', name2: 'Arthur Fils', date: '2026-08-22' };
  const c = findClose(idx, row);
  assert.ok(c);
  // Ledger o1 was Fils; the row's p1 is Cobolli, so the close flips.
  assert.equal(c.closeOd1, 3.40);
  assert.equal(c.closeOd2, 1.30);
  assert.equal(c.snapCount, 1);
  assert.equal(c.oddsMoved, true); // 1.34/3.24 at lock -> 1.30/3.40 at close
  assert.ok(c.closeProbP1 > 0 && c.closeProbP1 < 1);
  assert.ok(c.lockProbP1 > c.closeProbP1); // market moved toward Fils (p2)
});

test('date window: a match played 2 days after the scheduled date still joins', () => {
  const row = { p1: 'fils', p2: 'cobol', name1: 'Arthur Fils', name2: 'Flavio Cobolli', date: '2026-08-24' };
  const c = findClose(idx, row);
  assert.ok(c);
  assert.equal(c.closeOd1, 1.30); // same orientation as the ledger here
  assert.equal(c.closeOd2, 3.40);
});

test('date window: 3 days out does not join', () => {
  const row = { p1: 'fils', p2: 'cobol', name1: 'Arthur Fils', name2: 'Flavio Cobolli', date: '2026-08-26' };
  assert.equal(findClose(idx, row), null);
});

test('nearest record wins when the pair met twice inside the window', () => {
  const row = { p1: 'fils', p2: 'cobol', name1: 'Arthur Fils', name2: 'Flavio Cobolli', date: '2026-08-16' };
  const c = findClose(idx, row);
  assert.ok(c);
  assert.equal(c.closeOd1, 1.80); // the Aug 15 record, flipped (its name1 is Cobolli)
  assert.equal(c.oddsMoved, false); // that record never moved off its lock
});

test('unknown pair and empty snaps yield null', () => {
  const row = { p1: 'sinne', p2: 'alcar', name1: 'Jannik Sinner', name2: 'Carlos Alcaraz', date: '2026-08-22' };
  assert.equal(findClose(idx, row), null);
  const empty = buildSnapshotIndex({ 'a_b@2026-01-01': { name1: 'A', name2: 'B', date: '2026-01-01', lock: { o1: 2, o2: 2 }, snaps: [] } });
  assert.equal(findClose(empty, { p1: 'a', p2: 'b', name1: 'A', date: '2026-01-01' }), null);
});
