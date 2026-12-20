// Pure parsing/normalization helpers for the ESPN schedule -> roster matching
// used by buildPredictions.js. Extracted so the logic that has broken before
// (name normalization, surface inference, Slam detection) is unit-testable
// without running the whole forward-prediction pipeline.

// Lowercase, strip accents, collapse punctuation/whitespace so ESPN's display
// names line up with our roster names regardless of diacritics or hyphenation.
function normName(s) {
  return (s || '')
    .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[-–]/g, ' ').replace(/[^a-z\s']/g, '').replace(/\s+/g, ' ').trim();
}

// Map a raw API surface label to our three canonical surfaces.
function normSurface(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();
  if (s.includes('clay')) return 'clay';
  if (s.includes('grass')) return 'grass';
  if (s.includes('hard') || s.includes('carpet')) return 'hard';
  return null;
}

// Forward predictions are locked only for Grand Slams.
function isGrandSlam(name) {
  return /wimbledon|roland garros|french open|us open|australian open/i.test(name || '');
}

// Best-effort surface from an ESPN event name (schedule doesn't expose it
// directly). Falls back to hard, the most common surface.
function surfaceFromEventName(name) {
  const n = (name || '').toLowerCase();
  if (/wimbledon|newport|hall of fame|grass|halle|queen|s-hertogenbosch|eastbourne|mallorca|stuttgart/.test(n)) return 'grass';
  if (/roland garros|french open|madrid|rome|monte|bastad|gstaad|hamburg|kitzbuhel|umag|bucharest|clay|barcelona|estoril|munich/.test(n)) return 'clay';
  return 'hard';
}

// Given-name spellings the tours list for a player whose stored roster name
// uses a different form of the same first name (a nickname). Keyed by the
// listed first name, valued by the stored one. Deliberately tiny: add a pair
// only when the tours themselves use both forms for the same player.
const FIRST_NAME_ALIASES = new Map([
  ['coco', 'cori'], // Coco Gauff, stored as Cori Gauff
]);

// Do the listed and stored first names fail to conflict? They are compatible
// when they are equal, when the listed one is the stored one's initial, or
// when the pair is a known alias above. Anything else is a different person
// until proven otherwise.
function firstNameCompatible(listed, stored) {
  if (listed === stored) return true;
  if (listed.length === 1) return listed === stored.charAt(0);
  return FIRST_NAME_ALIASES.get(listed) === stored;
}

// Is the listed name a shortened form of the stored name? True when every
// listed token appears in the stored tokens, in order (a single-letter token
// matches a stored token by its initial). Stored long forms such as "Jaume
// Antoni Munar Clar" and "Maria Camila Osorio Serrano" list on tour as
// "Jaume Munar" and "Camila Osorio": the listed tokens are all there, just
// with the extra given name / second surname dropped. A different player who
// merely shares a surname fails this, because their given name appears
// nowhere in the stored name.
function isShortForm(listedTokens, storedTokens) {
  if (listedTokens.length < 2 || listedTokens.length > storedTokens.length) return false;
  let i = 0;
  for (const tok of storedTokens) {
    const want = listedTokens[i];
    if (tok === want || (want.length === 1 && tok.charAt(0) === want)) i += 1;
    if (i === listedTokens.length) return true;
  }
  return false;
}

// Same tokens, different order: some stored names keep family-name-first
// order ("Bu Yunchaokete") while the tours list given name first
// ("Yunchaokete Bu"). Every token must be accounted for, so this cannot
// cross people either.
function sameTokens(a, b) {
  return a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ');
}

// Resolve an ESPN display name to a roster entry, most evidence first:
//   1. exact normalized match;
//   2. same tokens in a different order (family-name-first stored forms);
//   3. short-form match (the listed name is a shortened form of one stored
//      name, uniquely);
//   4. unique last-name match, guarded so it cannot cross people: it fires
//      only when the first names do not conflict, so "Emerson Jones" can
//      never inherit Francesca Jones's record through the shared surname.
// Ambiguity at any step returns null rather than guessing.
function matchRoster(espnName, roster) {
  const norm = normName(espnName);
  const hit = roster.find((p) => p.norm === norm);
  if (hit) return hit;
  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length === 0) return null;
  const orderHits = roster.filter((p) => sameTokens(tokens, p.norm.split(' ')));
  if (orderHits.length === 1) return orderHits[0];
  if (orderHits.length > 1) return null;
  const formHits = roster.filter((p) => isShortForm(tokens, p.norm.split(' ')));
  if (formHits.length === 1) return formHits[0];
  if (formHits.length > 1) return null;
  const last = tokens[tokens.length - 1];
  const lastHits = roster.filter((p) => p.norm.split(' ').pop() === last);
  if (lastHits.length !== 1) return null;
  if (tokens.length === 1) return lastHits[0]; // surname only: no first name to conflict
  const storedFirst = lastHits[0].norm.split(' ')[0];
  return firstNameCompatible(tokens[0], storedFirst) ? lastHits[0] : null;
}

module.exports = { normName, normSurface, isGrandSlam, surfaceFromEventName, matchRoster };
