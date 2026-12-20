// Tests for buildIgSeries.js - the CLI shell only (arg parsing).
// Selection and captions are pinned in lib/igSeries.test.js; rendering
// is exercised end-to-end by the generator runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, SERIES } = require('./buildIgSeries');

test('parseArgs accepts the lab series and its takeaway flag', () => {
  const a = parseArgs(['--series', 'lab', '--tour', 'wta', '--takeaway', 'PRICE HER AS TWO PLAYERS.']);
  assert.equal(a.series, 'lab');
  assert.equal(a.tour, 'wta');
  assert.equal(a.takeaway, 'PRICE HER AS TWO PLAYERS.');
  assert.ok(SERIES.includes('lab'));
});

test('parseArgs still rejects bracket-compare and unknown series', () => {
  assert.throws(() => parseArgs(['--series', 'bracket-compare']), /not part of this build/);
  assert.throws(() => parseArgs(['--series', 'nope']), /unknown series/);
  assert.throws(() => parseArgs(['--series', 'lab', '--nope']), /unknown argument/);
});
