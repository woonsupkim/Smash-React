// Tests for lib/igKept.js - the selection and caption rules behind the
// kept-format generators (bracket, one-number, closest-poll, climb,
// fortnight, rivalry, explainer, knockout-live). Fixtures are small
// and synthetic, plus one defensive real-data test for the bracket
// sample rerun. The behaviours pinned here are the ones a silent
// drift would break: the bracket percentages are the standard Elo
// formula on surface ratings, the poll frame can never carry the
// model number, the Climb fails closed under its bar, the explainer
// is exactly two plain lines, and Knockout Live keeps the v9 fade
// constants.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  eloWinProb, selectBracket, bracketCaption, bracketTrackedCaption,
  selectOneNumber, selectClosestPoll,
  CLIMB_BAR, selectClimb, climbCaption,
  selectFortnight, fortnightCaption,
  selectRivalry, rivalryCaption,
  validateExplainer, selectExplainer, explainerCaption,
  KNOCKOUT_LIVE, smoothstep, fadeAlphas, validateKnockoutLiveInput, knockoutLiveChip,
} = require('./igKept');
const { validateCaption } = require('./igGuardrails');

const record = { n: 100, correct: 74, acc: 74 };
const DAY = '2027-01-18';
const pred = (over) => ({
  id: 'x', tour: 'atp', surface: 'hard', event: 'Australian Open', date: `${DAY}T05:00:00Z`,
  p1: 'a', p2: 'b', name1: 'Anna A', name2: 'Boris B',
  favorite: 'a', favName: 'Anna A', favProb: 0.7, probP1: 0.7, status: 'locked', ...over,
});

// ── Elo formula ──────────────────────────────────────────────────────────

test('elo formula: equal ratings are a coin flip, 268 points is about 82 percent', () => {
  assert.equal(eloWinProb(2000, 2000), 0.5);
  assert.ok(Math.abs(eloWinProb(2071, 1803) - 0.823) < 0.002);
  assert.equal(eloWinProb(null, 2000), null);
});

// ── Bracket ──────────────────────────────────────────────────────────────

function bracketFixture() {
  const ids = ['sinne', 'alcar', 'zvere', 'djoko', 'demin', 'shelt', 'auger', 'fritz'];
  const names = { sinne: 'Jannik Sinner', alcar: 'Carlos Alcaraz', zvere: 'Alexander Zverev', djoko: 'Novak Djokovic', demin: 'Alex De Minaur', shelt: 'Ben Shelton', auger: 'Felix Auger Aliassime', fritz: 'Taylor Fritz' };
  const hard = { sinne: 2071, fritz: 1803, djoko: 1905, demin: 1826, zvere: 1871, auger: 1790, alcar: 1996, shelt: 1816 };
  const elo = {};
  for (const id of ids) elo[id] = { all: hard[id], hard: hard[id] };
  const eventObj = {
    event: 'Australian Open', tour: 'atp', surface: 'hard', status: 'projection',
    odds: ids.map((id, i) => ({ id, name: names[id], prob: 0.4 - i * 0.04 })),
  };
  return { eventObj, elo };
}
const SAMPLE_PAIRS = [['sinne', 'fritz'], ['djoko', 'demin'], ['zvere', 'auger'], ['alcar', 'shelt']];

test('bracket: sample pairings reproduce the sample percentages and champion', () => {
  const { eventObj, elo } = bracketFixture();
  const sel = selectBracket({ eventObj, elo, pairings: SAMPLE_PAIRS });
  assert.deepEqual(sel.qf.map((m) => Math.round(m.a.prob * 100)), [82, 61, 61, 74]);
  assert.deepEqual(sel.sf.map((m) => m.callName), ['Jannik Sinner', 'Carlos Alcaraz']);
  assert.equal(Math.round(sel.sf[0].callProb * 100), 72);
  assert.equal(Math.round(sel.sf[1].callProb * 100), 67);
  assert.equal(sel.champion.name, 'Jannik Sinner');
  assert.equal(Math.round(sel.champion.prob * 100), 61);
  const cap = bracketCaption({ sel, record });
  assert.equal(validateCaption(cap, { mustInclude: ['Enter the bracket.'] }).length, 0);
  assert.ok(!/—/.test(cap));
});

test('bracket: tracked edition strikes the miss and keeps the running line', () => {
  const { eventObj, elo } = bracketFixture();
  const sel = selectBracket({
    eventObj, elo, pairings: SAMPLE_PAIRS,
    results: { QF1: 'sinne', QF2: 'demin', QF3: 'zvere', QF4: 'alcar' },
  });
  assert.equal(sel.tracked.callsCorrect, 3);
  assert.equal(sel.tracked.callsTotal, 4);
  assert.equal(sel.tracked.qf[1].correct, false);
  assert.equal(sel.tracked.qf[1].winnerName, 'Alex De Minaur');
  assert.equal(sel.tracked.championAlive, true);
  assert.deepEqual(sel.tracked.sfNext.map((m) => `${m.a.name} vs ${m.b.name}`),
    ['Jannik Sinner vs Alex De Minaur', 'Carlos Alcaraz vs Alexander Zverev']);
  const cap = bracketTrackedCaption({ sel, record });
  assert.equal(validateCaption(cap, { mustInclude: ['Enter the bracket.'] }).length, 0);
});

test('bracket: a short field or a bogus result fails closed', () => {
  const { eventObj, elo } = bracketFixture();
  assert.equal(selectBracket({ eventObj: { ...eventObj, odds: eventObj.odds.slice(0, 7) }, elo }), null);
  assert.equal(selectBracket({ eventObj, elo, pairings: SAMPLE_PAIRS, results: { QF1: 'nobody' } }), null);
  assert.equal(selectBracket({ eventObj, elo: {} }), null);
});

// ── One Number ───────────────────────────────────────────────────────────

test('one number: the most one-sided call wins, no-calls never qualify', () => {
  const preds = { predictions: [
    pred({ id: '1', favProb: 0.93 }),
    pred({ id: '2', favProb: 0.84 }),
    pred({ id: '3', favProb: 0.55 }), // under the atp hard bar: a no-call
    pred({ id: '4', favProb: 0.99, status: 'void' }),
  ] };
  const sel = selectOneNumber(preds, DAY, {});
  assert.equal(sel.id, '1');
  assert.equal(sel.favProb, 0.93);
  assert.ok(sel.backingLine.includes('THE MODEL BACKS'));
});

// ── Closest Match Poll ───────────────────────────────────────────────────

test('closest poll: the poll frame carries no probability anywhere', () => {
  const preds = { predictions: [
    pred({ id: '1', favProb: 0.93 }),
    pred({ id: '2', favProb: 0.62, favorite: 'b', favName: 'Boris B' }),
    pred({ id: '3', favProb: 0.68 }),
  ] };
  const sel = selectClosestPoll(preds, DAY, {});
  assert.equal(sel.reveal.id, '2');
  assert.equal(sel.reveal.favProb, 0.62);
  assert.ok(!('favProb' in sel.poll));
  assert.ok(!JSON.stringify(sel.poll).includes('0.62'));
  assert.deepEqual(sel.poll.options, ['Anna A', 'Boris B']);
});

// ── The Climb ────────────────────────────────────────────────────────────

test('climb: the bar is +100 over the last 10, and under it the format fails closed', () => {
  assert.equal(CLIMB_BAR, 100);
  const mk = (step) => Array.from({ length: 15 }, (_, i) => [`2026-01-${String(i + 1).padStart(2, '0')}`, 2000 + step * i]);
  const names = new Map([['up', 'Ugo Up'], ['flat', 'Fred Flat']]);
  const ranks = new Map([['up', 90], ['flat', 40]]);
  // up gains 12 per match: last-10 delta is 120, clears the bar.
  const sel = selectClimb({ history: { up: mk(12), flat: mk(0) }, elo: { up: { all: 2168 }, flat: { all: 2000 } }, names, ranks });
  assert.equal(sel.id, 'up');
  assert.equal(sel.delta, 120);
  assert.equal(sel.series.length, 15);
  assert.equal(validateCaption(climbCaption({ sel, record }), { mustInclude: ['Follow for tomorrow\'s calls.'] }).length, 0);
  // up gains 5 per match: last-10 delta is 50, under the bar, no episode.
  const none = selectClimb({ history: { up: mk(5), flat: mk(0) }, elo: { up: { all: 2070 }, flat: { all: 2000 } }, names, ranks });
  assert.equal(none, null);
});

// ── Fortnight ────────────────────────────────────────────────────────────

test('fortnight: featured is the biggest mover across the whole history', () => {
  const eventObj = {
    event: 'Australian Open', tour: 'wta', status: 'projection',
    odds: [
      { id: 'a', name: 'Anna A', prob: 0.30 }, { id: 'b', name: 'Bella B', prob: 0.20 },
      { id: 'c', name: 'Cora C', prob: 0.15 }, { id: 'd', name: 'Dana D', prob: 0.10 }, { id: 'e', name: 'Elsa E', prob: 0.08 },
    ],
    history: [
      { date: '2026-12-01', odds: { 'Anna A': 0.28, 'Bella B': 0.05, 'Cora C': 0.15, 'Dana D': 0.12, 'Elsa E': 0.07 } },
      { date: '2026-12-15', odds: { 'Anna A': 0.30, 'Bella B': 0.20, 'Cora C': 0.15, 'Dana D': 0.10, 'Elsa E': 0.08 } },
    ],
  };
  const sel = selectFortnight(eventObj);
  assert.equal(sel.featured.name, 'Bella B');
  assert.ok(Math.abs(sel.featured.delta - 0.15) < 1e-9);
  assert.ok(sel.timing.targetSec >= 10 && sel.timing.targetSec <= 12);
  assert.equal(validateCaption(fortnightCaption({ sel }), { mustInclude: ['Follow the race.'] }).length, 0);
});

// ── Rivalry ──────────────────────────────────────────────────────────────

const trackRow = (over) => ({
  id: 'm', tour: 'atp', surface: 'hard', event: 'Test Open', date: '2026-03-14T00:00:00.000Z',
  p1: 'sinne', p2: 'zvere', name1: 'Jannik Sinner', name2: 'Alexander Zverev',
  winner: 'sinne', score: '6-2 6-4', pickFavorite: 'sinne', pickProbP1: 0.7, ...over,
});

test('rivalry: last five meetings, head to head ending when no pair price exists', () => {
  const track = { matches: [0, 1, 2, 3, 4, 5].map((i) => trackRow({ id: `m${i}`, date: `2026-0${i + 1}-01T00:00:00.000Z` })) };
  const h2h = { sinne_zvere: { winsA: 10, winsB: 1, recentFormA: '9-1', recentFormB: '7-3' } };
  const names = new Map([['sinne', 'Jannik Sinner'], ['zvere', 'Alexander Zverev']]);
  const sel = selectRivalry({ track, h2h, names }, { pair: ['sinne', 'zvere'] });
  assert.equal(sel.meetings.length, 5);
  assert.equal(sel.meetings[0].id, 'm1'); // the oldest of the six is dropped
  assert.equal(sel.ending.kind, 'h2h');
  assert.ok(sel.ending.line.includes('10-1'));
  assert.equal(validateCaption(rivalryCaption({ sel, record }), { mustInclude: ['Follow for tomorrow\'s calls.'] }).length, 0);
  const priced = selectRivalry({ track, h2h, names, preds: { predictions: [pred({ p1: 'sinne', p2: 'zvere', name1: 'Jannik Sinner', name2: 'Alexander Zverev', favProb: 0.66 })] } }, { pair: ['sinne', 'zvere'] });
  assert.equal(priced.ending.kind, 'price');
  assert.equal(selectRivalry({ track: { matches: track.matches.slice(0, 3) }, h2h, names }, { pair: ['sinne', 'zvere'] }), null);
});

// ── Explainer ────────────────────────────────────────────────────────────

test('explainer: exactly two plain lines or a named hold', () => {
  assert.deepEqual(validateExplainer({ concept: 'X', lines: ['One line.', 'Two line.'] }), []);
  assert.ok(validateExplainer({ concept: 'X', lines: ['Only one.'] }).some((p) => p.includes('exactly two')));
  assert.ok(validateExplainer({ concept: 'X', lines: ['a'.repeat(200), 'Two.'] }).some((p) => p.includes('plain-language cap')));
  assert.ok(validateExplainer({ concept: 'X', lines: ['This is a lock of the day.', 'Two.'] }).length > 0);
});

test('explainer: the built-in split needs a live split example', () => {
  const preds = { predictions: [
    pred({ id: 's1', favProb: 0.62, favorite: 'b', favName: 'Boris B', lockOdd1: 1.85, lockOdd2: 1.95 }),
    pred({ id: 'n1', favProb: 0.9 }),
  ] };
  const sel = selectExplainer({ preds, day: DAY });
  assert.equal(sel.holds.length, 0);
  assert.equal(sel.explainer.example.matchId, 's1');
  assert.ok(sel.explainer.example.line.includes('62%'));
  assert.equal(validateCaption(explainerCaption({ sel }), { mustInclude: ['Follow for tomorrow\'s calls.'] }).length, 0);
  const none = selectExplainer({ preds: { predictions: [pred({ id: 'n1', favProb: 0.9 })] }, day: DAY });
  assert.equal(none.explainer, null);
  assert.equal(none.holds[0].code, 'explainer-no-live-example');
});

// ── Knockout Live ────────────────────────────────────────────────────────

test('knockout live: the v9 constants and the smoothstep fade are pinned', () => {
  assert.equal(KNOCKOUT_LIVE.fadeFrames, 30);
  assert.equal(KNOCKOUT_LIVE.fadeFps, 30);
  assert.equal(KNOCKOUT_LIVE.generationCapPerDay, 1);
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(1), 1);
  assert.equal(smoothstep(0.5), 0.5);
  const alphas = fadeAlphas();
  assert.equal(alphas.length, 30);
  assert.equal(alphas[29], 1);
  assert.ok(alphas.every((a, i) => i === 0 || a >= alphas[i - 1]));
  assert.equal(knockoutLiveChip(0.63), 'THE MODEL CALLED IT - 63%');
});

test('knockout live: input validation fails closed, no take is the named hold', () => {
  const good = {
    take: '/tmp/take.mp4', winnerId: 'kosty', loserId: 'pegul',
    winnerName: 'Marta Kostyuk', loserName: 'Jessica Pegula',
    score: '4-6 6-3 6-4', modelProb: 0.63, eventLabel: 'Australian Open', dayLabel: 'Day 1',
  };
  assert.deepEqual(validateKnockoutLiveInput(good), []);
  assert.ok(validateKnockoutLiveInput({ ...good, take: null }).includes('no-motion-take'));
  assert.ok(validateKnockoutLiveInput({ ...good, modelProb: 0.4 }).length > 0);
});

// ── Real data (defensive) ────────────────────────────────────────────────

test('real data: the current title odds build a bracket for both tours', (t) => {
  const dataDir = path.join(__dirname, '..', '..', 'public', 'data');
  const titleOdds = JSON.parse(fs.readFileSync(path.join(dataDir, 'title_odds.json'), 'utf8'));
  for (const tour of ['atp', 'wta']) {
    const elo = JSON.parse(fs.readFileSync(path.join(dataDir, tour === 'wta' ? 'women/elo.json' : 'elo.json'), 'utf8'));
    const sel = selectBracket({ eventObj: titleOdds.events[tour], elo });
    if (!sel) { t.skip(`no bracket for ${tour} in current data`); continue; }
    assert.equal(sel.qf.length, 4);
    assert.equal(sel.field.length, 8);
    assert.ok(sel.champion.prob > 0.5);
  }
});
