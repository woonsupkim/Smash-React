// Tests for buildPrerender.js - the pure helpers only (the main() pass is
// an fs stamp over build output; CI exercises it end-to-end via
// `npm run build`, and these pin the pieces a silent drift would break:
// URL slugs must match buildSitemap/buildShareAssets, titles must stay
// unique, and the template stamp must actually replace the shell's
// generic title/description.
const test = require('node:test');
const assert = require('node:assert/strict');
const { slugify, esc, lastName, verdictLine, matchSlug, matchTitle, makeTitleRegistry, stampPage } = require('./buildPrerender');

test('slugify matches the sitemap/share-assets rule', () => {
  assert.equal(slugify('Jannik Sinner'), 'jannik-sinner');
  assert.equal(slugify('Jaume Antoni Munar Clar'), 'jaume-antoni-munar-clar');
  assert.equal(slugify('Tomáš Macháč'), 'tomas-machac'); // diacritics stripped
  assert.equal(slugify('  Ons Jabeur '), 'ons-jabeur');
  assert.equal(slugify(''), '');
});

test('matchSlug is name1-vs-name2-id, the shape MatchPage parses', () => {
  const p = { id: '187379', name1: 'Elina Svitolina', name2: 'Aryna Sabalenka' };
  assert.equal(matchSlug(p), 'elina-svitolina-vs-aryna-sabalenka-187379');
});

test('esc neutralizes markup in data fields', () => {
  assert.equal(esc('A & B <Open> "x"'), 'A &amp; B &lt;Open&gt; &quot;x&quot;');
  assert.equal(esc(null), '');
});

test('lastName takes the final token', () => {
  assert.equal(lastName('Jaume Antoni Munar Clar'), 'Clar');
  assert.equal(lastName('Sinner'), 'Sinner');
});

test('verdictLine mirrors MatchPage thresholds', () => {
  assert.match(verdictLine(0.52, 'Sinner'), /Coin-flip/);
  assert.match(verdictLine(0.58, 'Sinner'), /Too close/);
  assert.match(verdictLine(0.8, 'Sinner'), /Statement incoming/);
  assert.match(verdictLine(0.65, 'Sinner'), /Clear favorite/);
});

test('matchTitle carries the event and year for search queries', () => {
  const p = { name1: 'A B', name2: 'C D', event: 'Australian Open', date: '2027-01-18T00:00Z' };
  assert.equal(matchTitle(p), 'A B vs C D Prediction | Australian Open 2027 | Smash');
});

test('title registry keeps the first title clean and disambiguates repeats', () => {
  const unique = makeTitleRegistry();
  assert.equal(unique('Same | Smash', 'Jan 1, 2027'), 'Same | Smash');
  assert.equal(unique('Same | Smash', 'Jan 1, 2027'), 'Same | Smash · Jan 1, 2027');
  assert.notEqual(unique('Same | Smash', 'Jan 1, 2027'), 'Same | Smash · Jan 1, 2027');
});

test('stampPage replaces title, description, og tags and fills #root', () => {
  const template = `<html><head>
<title>Smash · Grand Slam Prediction Engine</title>
<meta
  name="description"
  content="Generic shell description."
/>
<meta property="og:title" content="Smash · Grand Slam Prediction Engine" />
<meta property="og:description" content="Generic og." />
<meta name="twitter:title" content="Smash" />
<meta name="twitter:description" content="Generic tw." />
</head><body><div id="root"></div><script type="module" src="/assets/index-abc.js"></script></body></html>`;
  const out = stampPage(template, {
    title: 'A vs B Prediction | Event 2027 | Smash',
    description: 'Our locked prediction for A vs B.',
    url: 'https://example.test/match/a-vs-b-1',
    jsonLd: { '@type': 'SportsEvent', name: 'A vs B' },
    body: '<main class="ssr"><h1>A vs B</h1></main>',
  });
  assert.match(out, /<title>A vs B Prediction \| Event 2027 \| Smash<\/title>/);
  assert.match(out, /content="Our locked prediction for A vs B\."/);
  assert.match(out, /property="og:title" content="A vs B Prediction/);
  assert.match(out, /rel="canonical" href="https:\/\/example\.test\/match\/a-vs-b-1"/);
  assert.match(out, /application\/ld\+json/);
  assert.match(out, /<div id="root"><main class="ssr"><h1>A vs B<\/h1><\/main><\/div>/);
  assert.match(out, /\/assets\/index-abc\.js/); // bundle tag survives for hydration
  assert.ok(!out.includes('Generic shell description.'));
});

const { cleanEventName, topRivalryPairs, rivalryTitle, eventTitle } = require('./buildPrerender');

test('cleanEventName follows the app rule, aliases included', () => {
  // The app resolves /event/<slug> against these names; the pre-render
  // set and the sitemap must enumerate the same ones or the stamped page
  // and the URL disagree.
  assert.equal(cleanEventName('National Bank Open'), 'Canada');
  assert.equal(cleanEventName('Cincinnati Open'), 'Cincinnati');
  assert.equal(cleanEventName('Wimbledon - London'), 'Wimbledon');
  assert.equal(cleanEventName('The HSBC Championships'), 'HSBC Championships');
  assert.equal(cleanEventName('Monte-Carlo Rolex Masters'), 'Monte-Carlo Rolex Masters');
  assert.equal(cleanEventName(''), '');
  assert.equal(cleanEventName(null), '');
});

test('topRivalryPairs applies the sitemap rule: 3+ meetings, ranked, capped', () => {
  const roster = [
    { id: 'a', name: 'Ann A', us_seed: '1' },
    { id: 'b', name: 'Bob B', us_seed: '2' },
    { id: 'c', name: 'Cat C', us_seed: '3' },
    { id: 'd', name: 'Dan D', us_seed: '4' },
  ];
  const h2h = {
    a_b: { winsA: 9, winsB: 7 },   // 16 meetings, top ranks: first
    c_d: { winsA: 2, winsB: 1 },   // 3 meetings: in
    a_c: { winsA: 1, winsB: 1 },   // 2 meetings: out
    a_z: { winsA: 5, winsB: 5 },   // z not on the roster: out
  };
  const pairs = topRivalryPairs(h2h, roster);
  assert.deepEqual(pairs.map((p) => p.slug), ['ann-a-vs-bob-b', 'cat-c-vs-dan-d']);
});

test('rivalry and event titles mirror the pages they stamp', () => {
  assert.equal(rivalryTitle({ name: 'Ann A' }, { name: 'Bob B' }), 'Ann A vs Bob B: H2H Record & Prediction | Smash');
  assert.equal(eventTitle('Wimbledon'), 'Wimbledon Predictions, Graded | Smash');
});
