// Parity tests for the WTA rating artifacts in public/data/women/.
// Run: node --test data-pipeline/*.test.js data-pipeline/lib/*.test.js
//
// Why this exists: on Dec 19, 2026 the WTA Elo history and serve/return
// series were reported missing because the inspection read only the
// top-level public/data/elo_history.json and public/data/sr-elo.json.
// Those files are the ATP artifacts by long-standing convention; the WTA
// series live in public/data/women/ and are written by the same
// computeElo.js / computeServeReturnElo.js run() pass on every refresh
// (computeElo runs both tours, and the refresh workflow's compute-elo
// step is shared). The series were never missing - but nothing in CI
// would have caught it if a refresh ever did drop the WTA pass, and the
// false report cost a day of planning. These tests pin the parity:
// schema identity with the ATP artifacts, roster consistency, and loose
// coverage floors (a dropped or truncated WTA run fails; ordinary
// roster churn does not).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'public', 'data');
const read = (p) => JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8'));

const atpElo = read('elo.json');
const wtaElo = read(path.join('women', 'elo.json'));
const atpHist = read('elo_history.json');
const wtaHist = read(path.join('women', 'elo_history.json'));
const atpSR = read('sr-elo.json');
const wtaSR = read(path.join('women', 'sr-elo.json'));

const RATING_KEYS = ['all', 'clay', 'grass', 'hard'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

test('women/elo.json matches the ATP elo schema, player for player shape', () => {
  for (const [id, r] of Object.entries(wtaElo)) {
    assert.deepEqual(Object.keys(r).sort(), [...RATING_KEYS, 'n'].sort(), `wta elo ${id} keys`);
    for (const k of [...RATING_KEYS, 'n']) assert.ok(Number.isFinite(r[k]), `wta elo ${id}.${k} finite`);
  }
  assert.ok(Object.keys(wtaElo).length >= 0.75 * Object.keys(atpElo).length,
    `WTA roster ${Object.keys(wtaElo).length} vs ATP ${Object.keys(atpElo).length}`);
});

test('women/elo_history.json matches the ATP history schema and coverage band', () => {
  let points = 0;
  let maxDate = '';
  for (const [id, series] of Object.entries(wtaHist)) {
    assert.ok(Array.isArray(series) && series.length > 0, `wta history ${id} non-empty`);
    assert.ok(id in wtaElo, `wta history ${id} is a roster player`);
    for (const pt of series) {
      assert.ok(Array.isArray(pt) && pt.length === 2, `wta history ${id} point shape`);
      assert.match(pt[0], DATE_RE, `wta history ${id} date shape`);
      assert.ok(Number.isFinite(pt[1]), `wta history ${id} rating finite`);
      if (pt[0] > maxDate) maxDate = pt[0];
    }
    points += series.length;
  }
  const atpPoints = Object.values(atpHist).reduce((s, v) => s + v.length, 0);
  const atpMax = Object.values(atpHist).reduce((m, v) => (v[v.length - 1][0] > m ? v[v.length - 1][0] : m), '');
  assert.ok(Object.keys(wtaHist).length >= 0.75 * Object.keys(atpHist).length, 'WTA history player parity');
  assert.ok(points >= 0.5 * atpPoints, `WTA history points ${points} vs ATP ${atpPoints}`);
  assert.ok(Date.parse(atpMax) - Date.parse(maxDate) <= 14 * 86400e3,
    `WTA history freshest ${maxDate} vs ATP ${atpMax}`);
});

test('women/sr-elo.json matches the ATP serve/return schema and coverage band', () => {
  assert.deepEqual(Object.keys(wtaSR).sort(), Object.keys(atpSR).sort(), 'sr top-level keys');
  assert.deepEqual(Object.keys(wtaSR.baseServe).sort(), RATING_KEYS, 'sr baseServe keys');
  for (const k of RATING_KEYS) {
    assert.ok(wtaSR.baseServe[k] > 0 && wtaSR.baseServe[k] < 1, `wta baseServe.${k} is a rate`);
  }
  let totalN = 0;
  for (const [id, p] of Object.entries(wtaSR.players)) {
    assert.deepEqual(Object.keys(p).sort(), ['n', 'ns', 'ret', 'serve'], `wta sr ${id} keys`);
    for (const side of ['serve', 'ret']) {
      assert.deepEqual(Object.keys(p[side]).sort(), RATING_KEYS, `wta sr ${id}.${side} keys`);
      for (const k of RATING_KEYS) assert.ok(Number.isFinite(p[side][k]), `wta sr ${id}.${side}.${k} finite`);
    }
    assert.ok(id in wtaElo, `wta sr ${id} is a roster player`);
    totalN += p.n;
  }
  const atpTotalN = Object.values(atpSR.players).reduce((s, p) => s + p.n, 0);
  assert.ok(Object.keys(wtaSR.players).length >= 0.75 * Object.keys(atpSR.players).length,
    'WTA sr player parity');
  assert.ok(totalN >= 0.5 * atpTotalN, `WTA sr player-matches ${totalN} vs ATP ${atpTotalN}`);
  assert.ok(Math.abs(Date.parse(wtaSR.generatedAt) - Date.parse(atpSR.generatedAt)) <= 7 * 86400e3,
    'WTA and ATP sr artifacts generated in the same refresh window');
});
