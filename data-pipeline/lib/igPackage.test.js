// Tests for lib/igPackage.js - the selection and caption rules behind the
// IG package generator. Fixtures are small and synthetic; the point is to
// pin the behaviours a silent drift would break: void and no-call rows
// never become calls, receipts dedupe, the boldest hit is the correct
// call we were least sure of, the worst miss is the confident one that
// lost, and every caption carries its event names and closer action.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  selectCalls, selectReceipts, runningRecord, oddsMovement, buildPackageModel,
  edgeCaption, winnerBacking, winnerBackingPct, WINNER_BACKING_EXPLAINER,
  MATCH_DIGIT_SIZE, MATCH_DIGIT_SIZE_SUB, MATCH_SUB_BASELINE, matchDigitTop, matchDigitSize,
} = require('./igPackage');

const DAY = '2026-09-05';
const pred = (over) => ({
  id: 'x', tour: 'wta', surface: 'hard', event: 'U.S. Open', date: `${DAY}T15:00:00Z`,
  p1: 'a', p2: 'b', name1: 'Anna A', name2: 'Bella B',
  favorite: 'a', favName: 'Anna A', favProb: 0.77, status: 'won', ...over,
});
const row = (over) => ({
  // Midday UTC: a midnight stamp belongs to the previous venue day under
  // eventDay, which is the pipeline's rule working as designed.
  id: 'r', tour: 'wta', surface: 'hard', event: 'U.S. Open', date: `${DAY}T12:00:00.000Z`,
  p1: 'a', p2: 'b', name1: 'Anna A', name2: 'Bella B', winner: 'a', score: '6-4 6-4',
  pickFavorite: 'a', pickProbP1: 0.77, pickCorrect: true, ...over,
});

test('selectCalls drops voids and no-calls, biggest first', () => {
  const preds = { predictions: [
    pred({ id: '1', favProb: 0.68 }),
    pred({ id: '2', favProb: 0.9 }),
    pred({ id: '3', status: 'void' }),
    pred({ id: '4', favProb: 0.55 }), // below the wta|hard no-call threshold
    pred({ id: '5', date: '2026-09-06T15:00:00Z' }),
  ] };
  const { calls, total } = selectCalls(preds, DAY, {});
  assert.equal(total, 2);
  assert.deepEqual(calls.map((c) => c.id), ['2', '1']);
  assert.equal(calls[0]._flags.confidence, 'high');
});

test('selectCalls flags a split only from lock odds', () => {
  const preds = { predictions: [
    pred({ id: '1', lockOdd1: 2.4, lockOdd2: 1.6 }), // market favours b; we picked a
    pred({ id: '2' }), // no odds: never a split
  ] };
  const { calls, splits } = selectCalls(preds, DAY, {});
  assert.equal(splits.length, 1);
  assert.equal(splits[0].id, '1');
  assert.ok(calls.find((c) => c.id === '1')._split);
});

test('selectReceipts dedupes and features boldest hit + worst miss', () => {
  const track = { matches: [
    row({ id: '1', pickProbP1: 0.66, pickCorrect: true }),                    // boldest hit
    row({ id: '2', pickProbP1: 0.9, pickCorrect: false, winner: 'b' }),       // worst miss
    row({ id: '3', pickProbP1: 0.8, pickCorrect: true }),
    row({ id: '3', pickProbP1: 0.8, pickCorrect: true }),                    // duplicate id
    row({ id: '4', pickProbP1: 0.55, pickCorrect: true }),                   // no-call: out
  ] };
  const r = selectReceipts(track, DAY, {});
  assert.equal(r.n, 3);
  assert.equal(r.correct, 2);
  assert.equal(r.boldest.id, '1');
  assert.equal(r.worstMiss.id, '2');
  assert.deepEqual(r.rows.map((x) => x.kind), ['boldest', 'worst', 'hit']);
  assert.equal(r.rows[0].pickName, 'Anna A');
  assert.equal(r.rows[1].winnerName, 'Bella B');
});

test('runningRecord counts through the day, no-calls out', () => {
  const track = { matches: [
    row({ id: '1', date: '2026-09-04T12:00:00.000Z', pickCorrect: true }),
    row({ id: '2', date: `${DAY}T12:00:00.000Z`, pickCorrect: false, winner: 'b' }),
    row({ id: '3', date: '2026-09-06T12:00:00.000Z', pickCorrect: true }), // after the day
    row({ id: '4', date: `${DAY}T12:00:00.000Z`, pickProbP1: 0.55 }),       // no-call
  ] };
  assert.deepEqual(runningRecord(track, DAY), { n: 2, correct: 1, acc: 50 });
});

test('oddsMovement needs two snapshots and reports both directions', () => {
  assert.equal(oddsMovement({ history: [{ date: '2026-12-08', odds: { A: 0.3 } }] }), null);
  const mv = oddsMovement({
    event: 'Australian Open', tour: 'atp', status: 'projection',
    odds: [{ name: 'A', prob: 0.34 }, { name: 'B', prob: 0.2 }],
    history: [
      { date: '2026-12-08', odds: { A: 0.3, B: 0.22, C: 0.1 } },
      { date: '2026-12-15', odds: { A: 0.34, B: 0.2, C: 0.1 } },
    ],
  });
  assert.equal(mv.risers[0].name, 'A');
  assert.equal(mv.fallers[0].name, 'B');
  assert.equal(mv.top[0].name, 'A');
  // A move that displays as "12% -> 12%" is not a riser - with no
  // displayed movers at all, the movement is null and no card is built.
  const flat = oddsMovement({
    event: 'Australian Open', tour: 'wta', status: 'projection',
    odds: [{ name: 'A', prob: 0.123 }],
    history: [
      { date: '2026-12-08', odds: { A: 0.115 } },
      { date: '2026-12-15', odds: { A: 0.123 } },
    ],
  });
  assert.equal(flat, null);
});

test('buildPackageModel captions carry names, record, and closers', () => {
  const data = {
    preds: { predictions: [pred({ id: '1' })] },
    track: { matches: [row({ id: '1' }), row({ id: '2', pickProbP1: 0.9, pickCorrect: false, winner: 'b' })] },
    scoreboard: {
      season: 2026,
      overall: { n: 100, smashLogLoss: 0.59, marketLogLoss: 0.6 },
      atp: { n: 50, smashLogLoss: 0.6, marketLogLoss: 0.6 },
      wta: { n: 50, smashLogLoss: 0.58, marketLogLoss: 0.6 },
      disagreement15: { n: 20, smashLogLoss: 0.55, marketLogLoss: 0.62 },
    },
    titleOdds: { events: {} },
  };
  const model = buildPackageModel(data, DAY, {});
  assert.ok(model.calls && model.receipts && model.edge);
  assert.ok(model.captions.calls.includes('U.S. Open'));
  assert.ok(model.captions.calls.includes('Anna A'));
  assert.ok(model.captions.calls.endsWith('Follow for tomorrow\'s calls.'));
  assert.ok(model.captions.receipts.includes('The one we own'));
  assert.ok(model.captions.receipts.endsWith('Save the receipts.'));
  assert.ok(model.captions.edge.endsWith('Enter the bracket.'));
  for (const c of Object.values(model.captions)) assert.ok(!c.includes('#'), 'no hashtags');
});

test('winnerBackingPct converts log loss to the plain-language percentage', () => {
  // The pinned pair is the live scoreboard: SMASH 0.5976 vs market 0.6048.
  assert.equal(winnerBackingPct(0.5976), '55.0%');
  assert.equal(winnerBackingPct(0.6048), '54.6%');
  // Monotonic: a worse (higher) log loss always backs the winner less.
  assert.ok(winnerBacking(0.55) > winnerBacking(0.65));
});

test('match card digits clear the hook sub line on sub cards only', () => {
  // The defect this pins: at the full 430 the Anton digits' tops land at
  // y≈195, straight through the hook sub line printed at baseline 220 -
  // a split card shipped with its market line half covered by the number.
  assert.ok(matchDigitTop(MATCH_DIGIT_SIZE) < MATCH_SUB_BASELINE,
    'the full size really does collide with the sub line');
  // A card with a sub (split, upset, toss-up) sets the reduced size, and
  // its digit tops clear the sub line's baseline with room to spare. The
  // rise ratio is the tallest digits ('6'/'9'), and fitT only ever
  // shrinks the sub line, so a long market line cannot reopen the gap.
  assert.equal(matchDigitSize(true), MATCH_DIGIT_SIZE_SUB);
  assert.ok(matchDigitTop(MATCH_DIGIT_SIZE_SUB) > MATCH_SUB_BASELINE + 12,
    `digit top ${matchDigitTop(MATCH_DIGIT_SIZE_SUB)} must clear sub baseline ${MATCH_SUB_BASELINE}`);
  // A card without a sub keeps the full size: its layout does not move.
  assert.equal(matchDigitSize(false), MATCH_DIGIT_SIZE);
});

test('edgeCaption speaks winner backing, never log loss', () => {
  const caption = edgeCaption({
    scoreboard: {
      season: 2026,
      overall: { n: 2374, smashLogLoss: 0.5976, marketLogLoss: 0.6048 },
      atp: { n: 1180, smashLogLoss: 0.61, marketLogLoss: 0.61 },
      wta: { n: 1194, smashLogLoss: 0.585, marketLogLoss: 0.6 },
      disagreement15: { n: 223, smashLogLoss: 0.63, marketLogLoss: 0.671 },
    },
    movements: [],
    site: 'https://smash-react.vercel.app',
  });
  assert.ok(caption.includes('winner backing SMASH 55.0% vs the market 54.6%'));
  assert.ok(caption.includes('53.3% vs 51.1% across 223 matches'));
  assert.ok(caption.includes(WINNER_BACKING_EXPLAINER));
  assert.ok(!/log loss/i.test(caption), 'audience caption must not say log loss');
});

test('buildPackageModel skips empty posts instead of padding them', () => {
  const model = buildPackageModel({ preds: { predictions: [] }, track: { matches: [] }, scoreboard: null, titleOdds: { events: {} } }, DAY, {});
  assert.equal(model.calls, null);
  assert.equal(model.receipts, null);
  assert.equal(model.edge, null);
});
