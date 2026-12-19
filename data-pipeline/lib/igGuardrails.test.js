// Tests for lib/igGuardrails.js - the Instagram guardrails are hard rules,
// so the banned list itself is pinned: if a phrase stops being caught,
// these fail before a caption can reach a post.
const test = require('node:test');
const assert = require('node:assert/strict');
const { findViolations, assertClean, validateCaption } = require('./igGuardrails');

test('tipster language is caught', () => {
  for (const s of [
    'Our lock of the day is in.',
    'This one is a lock.',
    'A guaranteed winner.',
    'Free money on the early match.',
    'A sure thing at the Open.',
    "This can't lose.",
    'Screenshot of my betting slip.',
    'We stake $10 a call.', // stake language AND a money amount: two hits
    'The parlay builder is live.',
    'Not betting advice, but wager anyway.',
    'We beat the bookies again.',
    'Grab the odds boost now.',
    'It returns $42 if it lands.',
  ]) {
    assert.ok(findViolations(s).length > 0, `expected a violation in: ${s}`);
  }
});

test('the brand language passes', () => {
  // "Locked before play" is the timestamp claim, not a certainty claim.
  assert.deepEqual(findViolations('Every call is locked before play and graded after, hits and misses alike.'), []);
  assert.deepEqual(findViolations('SMASH 0.5976 vs the market 0.6048 on log loss. Lower wins.'), []);
  assert.deepEqual(findViolations('Title odds, re-priced daily: Sinner 35%, Alcaraz 20%.'), []);
  assert.equal(assertClean('Follow for tomorrow\'s calls.'), 'Follow for tomorrow\'s calls.');
});

test('hashtag walls are caught, a tag or two is not', () => {
  assert.ok(findViolations('#tennis #atp #wta #sportsbetting').some((v) => v.includes('hashtag')));
  assert.deepEqual(findViolations('One tag is fine #tennis'), []);
});

test('validateCaption enforces the closer action line', () => {
  assert.deepEqual(validateCaption('Receipts are in.\n\nSave the receipts.', { mustInclude: ['Save the receipts.'] }), []);
  const problems = validateCaption('Receipts are in.', { mustInclude: ['Save the receipts.'] });
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes('Save the receipts.'));
});
