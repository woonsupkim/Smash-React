const test = require('node:test');
const assert = require('node:assert');
const { normName, normSurface, isGrandSlam, surfaceFromEventName, matchRoster } = require('./espnParse');

test('normName strips accents, hyphens, and case', () => {
  assert.strictEqual(normName('Félix Auger-Aliassime'), 'felix auger aliassime');
  assert.strictEqual(normName('Stefanos Tsitsipás'), 'stefanos tsitsipas');
  assert.strictEqual(normName('  Carlos   ALCARAZ '), 'carlos alcaraz');
});

test('normSurface canonicalizes labels', () => {
  assert.strictEqual(normSurface('Red clay'), 'clay');
  assert.strictEqual(normSurface('Grass'), 'grass');
  assert.strictEqual(normSurface('I.hard'), 'hard');
  assert.strictEqual(normSurface('Carpet'), 'hard');
  assert.strictEqual(normSurface(''), null);
  assert.strictEqual(normSurface(undefined), null);
});

test('isGrandSlam matches the four majors only', () => {
  assert.ok(isGrandSlam('Wimbledon'));
  assert.ok(isGrandSlam('Roland Garros'));
  assert.ok(isGrandSlam('US Open'));
  assert.ok(isGrandSlam('Australian Open'));
  assert.ok(!isGrandSlam('Miami Open'));
  assert.ok(!isGrandSlam(''));
});

test('surfaceFromEventName infers surface, defaulting to hard', () => {
  assert.strictEqual(surfaceFromEventName('Wimbledon'), 'grass');
  assert.strictEqual(surfaceFromEventName('Halle Open'), 'grass');
  assert.strictEqual(surfaceFromEventName('Roland Garros'), 'clay');
  assert.strictEqual(surfaceFromEventName('Rome Masters'), 'clay');
  assert.strictEqual(surfaceFromEventName('US Open'), 'hard');
  assert.strictEqual(surfaceFromEventName('Some Unknown 250'), 'hard');
});

test('matchRoster: exact normalized match wins', () => {
  const roster = [
    { id: 'alcar', name: 'Carlos Alcaraz', norm: normName('Carlos Alcaraz') },
    { id: 'sinne', name: 'Jannik Sinner', norm: normName('Jannik Sinner') },
  ];
  assert.strictEqual(matchRoster('Carlos Alcaraz', roster).id, 'alcar');
  // Accented / hyphenated ESPN spelling still resolves
  assert.strictEqual(matchRoster('Jannik  Sinner', roster).id, 'sinne');
});

test('matchRoster: unique last-name fallback, but ambiguous returns null', () => {
  const roster = [
    { id: 'cerud', name: 'Juan Manuel Cerundolo', norm: normName('Juan Manuel Cerundolo') },
    { id: 'ceruf', name: 'Francisco Cerundolo', norm: normName('Francisco Cerundolo') },
    { id: 'mus',   name: 'Lorenzo Musetti', norm: normName('Lorenzo Musetti') },
  ];
  // Unique last name resolves even without the full first name
  assert.strictEqual(matchRoster('L. Musetti', roster).id, 'mus');
  // Two Cerundolos -> ambiguous last name -> null (never guess)
  assert.strictEqual(matchRoster('Cerundolo', roster), null);
});

test('matchRoster: stored long forms resolve from their listed short forms', () => {
  const roster = [
    { id: 'clar',  name: 'Jaume Antoni Munar Clar',    norm: normName('Jaume Antoni Munar Clar') },
    { id: 'serra', name: 'Maria Camila Osorio Serrano', norm: normName('Maria Camila Osorio Serrano') },
    { id: 'aguil', name: 'Daniel Merida Aguilar',       norm: normName('Daniel Merida Aguilar') },
  ];
  // The tours list first given name + first surname; the stored names carry
  // an extra given name and/or a second surname (AO 2027 entry list cases).
  assert.strictEqual(matchRoster('Jaume Munar', roster).id, 'clar');
  assert.strictEqual(matchRoster('Camila Osorio', roster).id, 'serra');
  assert.strictEqual(matchRoster('Daniel Merida', roster).id, 'aguil');
});

test('matchRoster: a shared surname never crosses people', () => {
  const roster = [
    { id: 'jones', name: 'Francesca Jones', norm: normName('Francesca Jones') },
    { id: 'mus',   name: 'Lorenzo Musetti', norm: normName('Lorenzo Musetti') },
  ];
  // Emerson Jones is a different player who is not in the data; the unique
  // last-name rule must not hand her Francesca Jones's record.
  assert.strictEqual(matchRoster('Emerson Jones', roster), null);
  assert.strictEqual(matchRoster('Paolo Musetti', roster), null);
  // The stored player herself still resolves, exactly and by surname alone.
  assert.strictEqual(matchRoster('Francesca Jones', roster).id, 'jones');
  assert.strictEqual(matchRoster('Jones', roster).id, 'jones');
});

test('matchRoster: listed variants that resolved before still resolve', () => {
  const roster = [
    { id: 'gauff', name: 'Cori Gauff',              norm: normName('Cori Gauff') },
    { id: 'ferna', name: 'Leylah Annie Fernandez',  norm: normName('Leylah Annie Fernandez') },
    { id: 'wong',  name: 'Chak Lam Coleman Wong',   norm: normName('Chak Lam Coleman Wong') },
  ];
  assert.strictEqual(matchRoster('Coco Gauff', roster).id, 'gauff'); // nickname alias
  assert.strictEqual(matchRoster('Leylah Fernandez', roster).id, 'ferna'); // dropped middle name
  assert.strictEqual(matchRoster('Coleman Wong', roster).id, 'wong'); // listed under a later given name
});

test('matchRoster: family-name-first stored forms resolve in listed order', () => {
  const roster = [
    { id: 'bu',    name: 'Bu Yunchaokete', norm: normName('Bu Yunchaokete') },
    { id: 'wang',  name: 'Xinyu Wang',     norm: normName('Xinyu Wang') },
    { id: 'wang1', name: 'Xiyu Wang',      norm: normName('Xiyu Wang') },
  ];
  assert.strictEqual(matchRoster('Yunchaokete Bu', roster).id, 'bu');
  // A Wang with no record of her own still resolves to nothing.
  assert.strictEqual(matchRoster('Yafan Wang', roster), null);
});

test('matchRoster: an ambiguous short form returns null rather than guessing', () => {
  const roster = [
    { id: 'a', name: 'Ana Maria Garcia Lopez', norm: normName('Ana Maria Garcia Lopez') },
    { id: 'b', name: 'Maria Garcia Lopez',     norm: normName('Maria Garcia Lopez') },
  ];
  assert.strictEqual(matchRoster('Maria Garcia', roster), null);
});
