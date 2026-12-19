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
