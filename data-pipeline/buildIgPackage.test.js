// Tests for buildIgPackage.js - the CLI shell only (arg parsing and the
// latest-day rule). Selection and captions are pinned in
// lib/igPackage.test.js; rendering is exercised end-to-end by the dry run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, latestDataDay } = require('./buildIgPackage');

test('parseArgs reads the documented flags', () => {
  const a = parseArgs(['--date', '2026-11-11', '--out', '/tmp/pkg', '--event', 'WTA Finals', '--label', 'MACHINE TEST']);
  assert.equal(a.date, '2026-11-11');
  assert.equal(a.out, '/tmp/pkg');
  assert.equal(a.event, 'WTA Finals');
  assert.equal(a.label, 'MACHINE TEST');
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
});

test('latestDataDay picks the newest day with calls or receipts', () => {
  const preds = { predictions: [
    { date: '2026-09-05T15:00:00Z', status: 'won', tour: 'wta', surface: 'hard', favProb: 0.8 },
    { date: '2026-09-07T15:00:00Z', status: 'void', tour: 'wta', surface: 'hard', favProb: 0.8 },
  ] };
  const track = { matches: [
    { date: '2026-09-06T00:00:00.000Z', tour: 'wta', surface: 'hard', pickProbP1: 0.8, pickCorrect: true },
  ] };
  // The void on Sep 7 does not count; the graded row on Sep 6 (venue day
  // Sep 5 in Eastern - the row is stamped midnight UTC) does.
  assert.equal(latestDataDay(preds, track), '2026-09-05');
  assert.equal(latestDataDay({ predictions: [] }, { matches: [] }), null);
});
