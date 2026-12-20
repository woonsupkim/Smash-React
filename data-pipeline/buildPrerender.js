/**
 * Static pre-rendering for match, player, rivalry and event pages -
 * build/match/<slug>.html, build/player/<tour>/<id>.html,
 * build/rivalry/<tour>/<slug>.html and build/event/<slug>.html,
 * generated from the built SPA shell (build/index.html) plus the
 * committed public/data files. The flat .html layout (not
 * <slug>/index.html) is deliberate: vite preview's static
 * server resolves extensionless URLs to <path>.html but does not do
 * directory-index resolution, and Vercel resolves both - .html is the
 * only layout both serve.
 *
 * Rivalry and event pages joined the set in Dec 2026: the sitemap had
 * listed them for months while crawlers got the bare shell, which is
 * the one dishonest state a sitemap can be in. The sets stamped here
 * are enumerated with the SAME rules buildSitemap.js lists them by
 * (top 25 rivalries per tour; events with 40+ graded matches under the
 * app's cleaned names), so every sitemap URL has a real page behind it.
 *
 * Why: the app is a client-rendered SPA, so a crawler (or a link-preview
 * bot, most of which never run JS) fetching /match/<slug> used to get the
 * generic shell - one title, no content. This script stamps out one real
 * HTML document per match and player page at build time: unique <title>,
 * meta description, Open Graph tags, canonical URL, JSON-LD, and the key
 * facts as visible server-rendered markup inside #root. The bundle script
 * tags are the built app's own, so on load React mounts into #root and
 * replaces the pre-rendered markup with the full interactive page - the
 * same takeover pattern the shell itself has always used.
 *
 * Serving: Vercel (and vite preview) resolve /match/<slug> to the static
 * file when it exists and only fall through to the SPA rewrite in
 * vercel.json when it does not, so no routing change is needed.
 *
 * Runs as the second half of `npm run build` (see package.json). Vite
 * empties build/ on every build, so stale pages from a previous dataset
 * never survive. Degrades like buildSitemap.js: a missing data file just
 * narrows what gets generated. The one hard failure is a missing
 * build/index.html - that means the script ran before `vite build`, and
 * silently emitting nothing would defeat the point.
 *
 * Usage: node data-pipeline/buildPrerender.js   (after `vite build`)
 * Env:   SITE_URL (optional; defaults to https://smash-react.vercel.app)
 */
const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');
const { rowNoCall } = require('./lib/noCall');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const DATA = path.join(ROOT, 'public', 'data');

const SITE = (process.env.SITE_URL || 'https://smash-react.vercel.app').replace(/\/$/, '');

// Exact copy of the slugify in buildSitemap.js / buildShareAssets.js (the
// - range strips combining diacritics after NFD normalization) -
// keep in sync. Match URLs must match what the app and the sitemap use.
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Same rule as src/utils/names.js lastName: the final whitespace token.
const lastName = (name) => String(name || '').trim().split(/\s+/).pop() || '';

const pct = (x) => Math.round(Number(x) * 100);

const fmtDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};
const shortDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
};

// The app's event-name cleaning (src/utils/eventName.js - keep the rule
// and the alias map in sync): the app resolves /event/<slug> against
// cleaned names, so the pre-rendered set must be enumerated by them too.
const EVENT_ALIASES = new Map([
  ['National Bank Open', 'Canada'],
  ['Cincinnati Open', 'Cincinnati'],
]);
function cleanEventName(name) {
  if (!name) return '';
  const cut = String(name).replace(/\s+-\s+.*$/, '').replace(/^The\s+/i, '').trim();
  if (!cut) return '';
  return EVENT_ALIASES.get(cut) || cut;
}

// Mirrors verdictLine in src/pages/MatchPage.js - keep the wording in sync
// so the pre-rendered page and the hydrated page say the same thing.
function verdictLine(favProb, favLast) {
  if (favProb < 0.55) return 'Coin-flip classic. Flip a coin, seriously.';
  if (favProb < 0.6) return 'Too close to call. Somebody leaves heartbroken.';
  if (favProb >= 0.75) return `Statement incoming. The numbers are not shy about ${favLast}.`;
  return `Clear favorite. The stats picked ${favLast}.`;
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const readRoster = (file) => {
  try {
    const parsed = Papa.parse(fs.readFileSync(file, 'utf8'), { header: true, skipEmptyLines: true });
    return parsed.data.filter((r) => r.id && r.name);
  } catch {
    return [];
  }
};

// ── Template stamping ─────────────────────────────────────────────────────

// Replace the content="..." of the first <meta> carrying the given
// name/property. The built shell writes some of these tags across several
// lines, so the match spans newlines but never crosses a tag boundary.
function setMeta(html, attr, key, value) {
  const re = new RegExp(`(<meta[^>]*\\b${attr}="${key}"[^>]*\\bcontent=")[^"]*(")`, 's');
  return html.replace(re, (m, pre, post) => pre + esc(value) + post);
}

// Minimal styling for the pre-rendered block: enough that the page reads
// cleanly in the moment before the bundle mounts (and for no-JS readers,
// who keep this markup for good). The app's own CSS takes over after load.
const SSR_STYLE = `<style>
.ssr{max-width:880px;margin:0 auto;padding:40px 20px 72px;color:#f2f2f2;font-family:Inter,system-ui,-apple-system,sans-serif;line-height:1.55}
.ssr .ssr-eyebrow{font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#9a9a9a;margin-bottom:10px}
.ssr h1{font-family:"Barlow Condensed",Inter,sans-serif;font-size:44px;line-height:1.05;margin:0 0 14px;font-weight:700}
.ssr h2{font-size:19px;margin:30px 0 8px}
.ssr p{margin:8px 0;color:#d8d8d8}
.ssr a{color:#c9f24f}
.ssr .ssr-pick{font-size:22px;color:#fff}
.ssr .ssr-pick strong{font-size:34px}
.ssr table{border-collapse:collapse;margin:10px 0}
.ssr td,.ssr th{padding:4px 14px 4px 0;text-align:left;color:#d8d8d8}
.ssr th{color:#9a9a9a;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.08em}
.ssr ul{margin:8px 0;padding-left:20px;color:#d8d8d8}
.ssr .ssr-note{font-size:13px;color:#9a9a9a;margin-top:28px}
</style>`;

function stampPage(template, { title, description, url, jsonLd, body }) {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = setMeta(html, 'name', 'description', description);
  html = setMeta(html, 'property', 'og:title', title);
  html = setMeta(html, 'property', 'og:description', description);
  html = setMeta(html, 'name', 'twitter:title', title);
  html = setMeta(html, 'name', 'twitter:description', description);
  const headExtra = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : '',
    SSR_STYLE,
  ].filter(Boolean).join('\n  ');
  html = html.replace('</head>', `  ${headExtra}\n</head>`);
  html = html.replace(/<div id="root">\s*<\/div>/, `<div id="root">${body}</div>`);
  return html;
}

// Titles must be unique across the whole generated set (duplicate titles
// split ranking signal the same way duplicate pages do - see the /women
// canonical note in buildSitemap.js). First come keeps the clean title;
// collisions get a disambiguator appended.
function makeTitleRegistry() {
  const seen = new Set();
  return (base, disambiguator) => {
    let title = base;
    if (seen.has(title) && disambiguator) title = `${base} · ${disambiguator}`;
    let n = 2;
    while (seen.has(title)) {
      title = `${base} · ${disambiguator || ''} ${n}`.trim();
      n += 1;
    }
    seen.add(title);
    return title;
  };
}

// ── Match pages ───────────────────────────────────────────────────────────

function matchSlug(p) {
  return `${slugify(p.name1)}-vs-${slugify(p.name2)}-${p.id}`;
}

function matchTitle(p) {
  const year = new Date(p.date).getUTCFullYear();
  const yr = Number.isNaN(year) ? '' : ` ${year}`;
  return `${p.name1} vs ${p.name2} Prediction | ${p.event}${yr} | Smash`;
}

function matchDescription(p) {
  const favPct = pct(p.favProb);
  const base = `Our locked prediction for ${p.name1} vs ${p.name2} at the ${p.event} (${p.surface} court, ${String(p.tour).toUpperCase()}): we pick ${p.favName} at ${favPct}%. Locked before play and graded in public.`;
  if (p.status === 'won' || p.status === 'lost') {
    const winnerName = p.winner === p.p1 ? p.name1 : p.name2;
    return `${base} Result: ${winnerName} won${p.score ? ` ${p.score}` : ''} - we ${p.correct ? 'called it' : 'missed'}.`;
  }
  if (p.status === 'void') return `${base} The match was never played, so the call was voided, not graded.`;
  return base;
}

function matchBody(p, ctx) {
  const favIsP1 = p.favorite === p.p1;
  const favPct = pct(p.favProb);
  const prob1 = p.probP1 != null ? Number(p.probP1) : (favIsP1 ? Number(p.favProb) : 1 - Number(p.favProb));
  const graded = p.status === 'won' || p.status === 'lost';
  const voided = p.status === 'void';
  const noCall = !!p.noCall;
  const winnerName = p.winner === p.p1 ? p.name1 : p.name2;

  let statusLine;
  if (graded && noCall) {
    statusLine = `No call - our lean ${p.correct ? 'landed' : 'missed'} · ${esc(winnerName)} won${p.score ? ` ${esc(p.score)}` : ''}`;
  } else if (graded) {
    statusLine = `${p.correct ? '✓ Called it' : '✗ Missed'} · ${esc(winnerName)} won${p.score ? ` ${esc(p.score)}` : ''}`;
  } else if (voided) {
    statusLine = 'Never played · this call was voided, not graded';
  } else {
    statusLine = fmtDate(p.date);
  }

  const roster = ctx.rosters[p.tour] || new Map();
  const playerLine = (id, name, prob) => {
    const row = roster.get(id);
    const meta = row
      ? `${row.us_seed ? `World No. ${esc(row.us_seed)}` : ''}${row.recent_w != null && row.recent_w !== '' ? `${row.us_seed ? ' · ' : ''}${esc(row.recent_w)}-${esc(row.recent_l)} recent` : ''}`
      : '';
    return `<p><a href="/player/${esc(p.tour)}/${esc(id)}">${esc(name)}</a> - our model gives ${pct(prob)}%${meta ? ` (${meta})` : ''}</p>`;
  };

  // Head-to-head, same orientation rule as MatchPage (sorted id pair).
  let h2hHtml = '';
  const h2hFile = ctx.h2h[p.tour] || {};
  const key = [p.p1, p.p2].sort().join('_');
  const rec = h2hFile[key];
  if (rec) {
    const firstIsP1 = [p.p1, p.p2].sort()[0] === p.p1;
    const w1 = firstIsP1 ? rec.winsA : rec.winsB;
    const w2 = firstIsP1 ? rec.winsB : rec.winsA;
    if (w1 + w2 > 0) {
      h2hHtml = `<h2>Head-to-head</h2><p>Career head-to-head: ${esc(lastName(p.name1))} ${w1} - ${w2} ${esc(lastName(p.name2))}.`;
      const form1 = firstIsP1 ? rec.recentFormA : rec.recentFormB;
      const form2 = firstIsP1 ? rec.recentFormB : rec.recentFormA;
      if (form1 || form2) h2hHtml += ` Recent form: ${esc(form1 || '-')} vs ${esc(form2 || '-')}.`;
      h2hHtml += '</p>';
    }
  }

  // Our graded record on this exact pairing (track_record.json).
  let pairHtml = '';
  const pair = ctx.pairIndex.get([p.p1, p.p2].sort().join('_')) || [];
  if (pair.length) {
    const called = pair.filter((m) => ctx.pickCorrect(m)).length;
    pairHtml = `<h2>Our record on this matchup</h2><p>${called} of ${pair.length} called right - every meeting, graded in public.</p>`;
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${p.name1} vs ${p.name2}`,
    sport: 'Tennis',
    startDate: p.date,
    location: { '@type': 'Place', name: p.event },
    competitor: [
      { '@type': 'Person', name: p.name1 },
      { '@type': 'Person', name: p.name2 },
    ],
    url: `${SITE}/match/${matchSlug(p)}`,
  };

  const body = `<main class="ssr">
  <div class="ssr-eyebrow">${esc(p.event)} · ${esc(p.surface)} · ${esc(String(p.tour).toUpperCase())}${p.bestOf ? ` · Best of ${esc(p.bestOf)}` : ''}</div>
  <h1>${esc(p.name1)} vs ${esc(p.name2)}</h1>
  <p>${esc(statusLine)}</p>
  <p class="ssr-pick">Our pick: <strong>${esc(p.favName)} ${favPct}%</strong>${noCall ? ' (lean only - inside our coin-flip band, so no official call)' : ''}</p>
  ${playerLine(p.p1, p.name1, prob1)}
  ${playerLine(p.p2, p.name2, 1 - prob1)}
  <p>${esc(verdictLine(Number(p.favProb), lastName(p.favName)))} Locked before play${graded ? ', graded after' : voided ? '' : ''}.</p>
  ${h2hHtml}
  ${pairHtml}
  <p class="ssr-note">Smash locks every ATP and WTA call before play and grades it in public against real results and the betting market. Full record: <a href="/track-record">the Ledger</a>.</p>
</main>`;

  return { slug: matchSlug(p), title: matchTitle(p), description: matchDescription(p), jsonLd, body, disambiguator: shortDate(p.date) };
}

// ── Player pages ──────────────────────────────────────────────────────────

function playerTitle(row) {
  return `${row.name}: Record, Form & Title Odds | Smash`;
}

function playerDescription(row, tour) {
  const bits = [`${row.name}'s season on our record: graded predictions, last-10 form, Elo curve, and surface splits.`];
  const lead = [];
  if (row.country) lead.push(String(row.country));
  if (row.us_seed) lead.push(`World No. ${row.us_seed}`);
  if (row.year_w != null && row.year_w !== '') lead.push(`season ${row.year_w}-${row.year_l}`);
  if (row.recent_w != null && row.recent_w !== '') lead.push(`recent form ${row.recent_w}-${row.recent_l}`);
  return `${lead.length ? `${lead.join(' · ')}. ` : ''}${bits[0]} (${String(tour).toUpperCase()} on Smash.)`;
}

function playerBody(row, tour, ctx) {
  const id = row.id;
  const mine = (ctx.byPlayer.get(`${tour}:${id}`) || []).slice().sort((a, b) => new Date(a.date) - new Date(b.date));
  const won = mine.filter((m) => m.winner === id).length;
  const called = mine.filter((m) => ctx.pickCorrect(m)).length;

  const facts = [];
  if (row.country) facts.push(['Country', row.country]);
  if (row.age) facts.push(['Age', row.age]);
  if (row.us_seed) facts.push(['World No.', row.us_seed]);
  if (row.year_w != null && row.year_w !== '') facts.push(['Season record', `${row.year_w}-${row.year_l}`]);
  if (row.recent_w != null && row.recent_w !== '') facts.push(['Recent form', `${row.recent_w}-${row.recent_l}`]);
  const eloSeries = (ctx.elo[tour] || {})[id];
  if (Array.isArray(eloSeries) && eloSeries.length) {
    facts.push(['Smash Elo', String(Math.round(eloSeries[eloSeries.length - 1][1]))]);
  }
  const factsHtml = facts.length
    ? `<table>${facts.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`
    : '';

  let recordHtml = '';
  if (mine.length) {
    recordHtml = `<h2>On our record</h2><p>Smash has graded ${mine.length} tracked ${mine.length === 1 ? 'match' : 'matches'} involving ${esc(row.name)}: ${won} won, and our pick was right in ${called} of them (${Math.round((called / mine.length) * 100)}%).</p>`;
    const splits = ['hard', 'clay', 'grass'].map((s) => {
      const list = mine.filter((m) => m.surface === s);
      if (!list.length) return null;
      const w = list.filter((m) => m.winner === id).length;
      const c = list.filter((m) => ctx.pickCorrect(m)).length;
      return `<li>${esc(s)}: ${w}-${list.length - w}, our calls right ${Math.round((c / list.length) * 100)}%</li>`;
    }).filter(Boolean);
    if (splits.length) recordHtml += `<ul>${splits.join('')}</ul>`;
    const recent = mine.slice(-5).reverse();
    recordHtml += `<h2>Latest results</h2><ul>${recent.map((m) => {
      const opp = m.p1 === id ? m.name2 : m.name1;
      return `<li>${m.winner === id ? 'Beat' : 'Lost to'} ${esc(opp)}${m.score ? ` ${esc(m.score)}` : ''} - ${esc(String(m.event || '').replace(/\s+-\s+.*$/, ''))}, ${esc(fmtDate(m.date))}</li>`;
    }).join('')}</ul>`;
  }

  let nextHtml = '';
  const next = ctx.nextByPlayer.get(`${tour}:${id}`);
  if (next) {
    const oppName = next.p1 === id ? next.name2 : next.name1;
    nextHtml = `<h2>Next match</h2><p>vs ${esc(oppName)} at the ${esc(next.event)} (${esc(next.surface)}) - our pick: ${esc(next.favName)} at ${pct(next.favProb)}%. <a href="/match/${esc(matchSlug(next))}">Full prediction</a></p>`;
  }

  let oddsHtml = '';
  const ev = (ctx.titleOdds.events || {})[tour];
  if (ev && ev.status === 'live') {
    const entry = (ev.odds || []).find((e) => e.id === id);
    if (entry) oddsHtml = `<h2>Title odds</h2><p>Our model gives ${esc(row.name)} a ${pct(entry.prob)}% chance to win the ${esc(ev.event)}.</p>`;
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: row.name,
    jobTitle: 'Professional tennis player',
    url: `${SITE}/player/${tour}/${id}`,
  };

  const body = `<main class="ssr">
  <div class="ssr-eyebrow">Player · ${esc(String(tour).toUpperCase())}</div>
  <h1>${esc(row.name)}</h1>
  ${factsHtml}
  ${recordHtml}
  ${nextHtml}
  ${oddsHtml}
  <p class="ssr-note">Smash locks every ATP and WTA call before play and grades it in public. Full record: <a href="/track-record">the Ledger</a>.</p>
</main>`;

  return { title: playerTitle(row), description: playerDescription(row, tour), jsonLd, body, disambiguator: String(tour).toUpperCase() };
}

// ── Rivalry pages ─────────────────────────────────────────────────────────

// The sitemap's rivalry rule (buildSitemap.js, TOP_RIVALRIES there): the
// top pairings per tour, 3+ meetings, ranked by meetings and combined
// ranking. Stamping exactly this set is what makes the sitemap honest.
const TOP_RIVALRIES = 25;

function topRivalryPairs(h2h, rosterRows) {
  const byId = new Map((rosterRows || []).map((r) => [r.id, r]));
  const pairs = [];
  for (const [key, rec] of Object.entries(h2h || {})) {
    const [ia, ib] = key.split('_');
    const a = byId.get(ia), b = byId.get(ib);
    if (!a || !b) continue;
    const meetings = (rec.winsA || 0) + (rec.winsB || 0);
    if (meetings < 3) continue;
    const rankSum = (Number(a.us_seed) || 200) + (Number(b.us_seed) || 200);
    pairs.push({ a, b, rec, score: meetings * 10 - rankSum * 0.5, slug: `${slugify(a.name)}-vs-${slugify(b.name)}` });
  }
  return pairs.sort((x, y) => y.score - x.score).slice(0, TOP_RIVALRIES);
}

function rivalryTitle(a, b) {
  return `${a.name} vs ${b.name}: H2H Record & Prediction | Smash`;
}

function rivalryBody({ a, b, rec }, tour, ctx) {
  // The h2h record's A side is the first id of the sorted pair key, which
  // is how topRivalryPairs enumerated the pair - winsA/winsB and the
  // recent-form strings are already oriented to a/b here.
  const winsA = rec?.winsA || 0;
  const winsB = rec?.winsB || 0;
  const meetings = winsA + winsB;

  let recordHtml = '';
  const pair = (ctx.pairIndex.get([a.id, b.id].sort().join('_')) || [])
    .slice().sort((x, y) => new Date(y.date) - new Date(x.date));
  if (pair.length) {
    const called = pair.filter((m) => ctx.pickCorrect(m)).length;
    recordHtml = `<h2>Our record on this matchup</h2><p>Smash has graded ${pair.length} tracked ${pair.length === 1 ? 'meeting' : 'meetings'}: our pick was right in ${called} of them (${Math.round((called / pair.length) * 100)}%).</p>`;
    const recent = pair.slice(0, 5);
    recordHtml += `<h2>Latest meetings</h2><ul>${recent.map((m) => {
      const wName = m.winner === m.p1 ? m.name1 : m.name2;
      const lName = m.winner === m.p1 ? m.name2 : m.name1;
      return `<li>${esc(wName)} beat ${esc(lName)}${m.score ? ` ${esc(m.score)}` : ''} - ${esc(cleanEventName(m.event))}, ${esc(fmtDate(m.date))}</li>`;
    }).join('')}</ul>`;
  }

  const formBits = [];
  if (rec?.recentFormA) formBits.push(`${esc(lastName(a.name))} ${esc(rec.recentFormA)}`);
  if (rec?.recentFormB) formBits.push(`${esc(lastName(b.name))} ${esc(rec.recentFormB)}`);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${a.name} vs ${b.name}: head-to-head`,
    url: `${SITE}/rivalry/${tour}/${slugify(a.name)}-vs-${slugify(b.name)}`,
    about: [
      { '@type': 'Person', name: a.name },
      { '@type': 'Person', name: b.name },
    ],
  };

  const body = `<main class="ssr">
  <div class="ssr-eyebrow">Rivalry · ${esc(String(tour).toUpperCase())}</div>
  <h1>${esc(a.name)} vs ${esc(b.name)}</h1>
  <p class="ssr-pick">Career head-to-head: <strong>${esc(lastName(a.name))} ${winsA} - ${winsB} ${esc(lastName(b.name))}</strong> across ${meetings} meetings.</p>
  ${formBits.length ? `<p>Recent form: ${formBits.join(' · ')}.</p>` : ''}
  ${recordHtml}
  <p>Run the matchup yourself, on any surface, in the <a href="/h2h">H2H Studio</a>.</p>
  <p class="ssr-note">Smash locks every ATP and WTA call before play and grades it in public. Full record: <a href="/track-record">the Ledger</a>.</p>
</main>`;

  return {
    slug: `${slugify(a.name)}-vs-${slugify(b.name)}`,
    title: rivalryTitle(a, b),
    description: `${a.name} vs ${b.name} head-to-head record, form curves, and a win prediction for every surface - from a model graded in public on every call.`,
    jsonLd,
    body,
    disambiguator: String(tour).toUpperCase(),
  };
}

// ── Event pages ───────────────────────────────────────────────────────────

function eventTitle(name) {
  return `${name} Predictions, Graded | Smash`;
}

function eventBody(name, rows, ctx) {
  // "Winners called" grades CALLS only - the same population the app's
  // EventPage headlines (passes are listed, never counted).
  const sorted = rows.slice().sort((x, y) => new Date(y.date) - new Date(x.date));
  const calls = rows.filter((m) => !rowNoCall(m));
  const correct = calls.filter((m) => ctx.pickCorrect(m)).length;
  const acc = calls.length ? Math.round((correct / calls.length) * 100) : 0;

  const byTour = ['atp', 'wta'].map((t) => {
    const ms = calls.filter((m) => m.tour === t);
    if (!ms.length) return null;
    const c = ms.filter((m) => ctx.pickCorrect(m)).length;
    return `<li>${esc(t.toUpperCase())}: ${c} of ${ms.length} called (${Math.round((c / ms.length) * 100)}%)</li>`;
  }).filter(Boolean);

  const favName = (m) => {
    const fav = m.pickFavorite || m.smashFavorite;
    return fav === m.p1 ? m.name1 : m.name2;
  };
  const favProb = (m) => {
    const p = m.pickProbP1 != null ? m.pickProbP1 : m.smashProbP1;
    return typeof p === 'number' ? Math.max(p, 1 - p) : null;
  };
  const recent = sorted.slice(0, 8).map((m) => {
    const wName = m.winner === m.p1 ? m.name1 : m.name2;
    const lName = m.winner === m.p1 ? m.name2 : m.name1;
    const fp = favProb(m);
    const call = rowNoCall(m)
      ? `no call - leaned ${esc(lastName(favName(m)))}${fp != null ? ` ${pct(fp)}%` : ''}`
      : `${ctx.pickCorrect(m) ? '✓ called it' : '✗ missed'} - called ${esc(lastName(favName(m)))}${fp != null ? ` ${pct(fp)}%` : ''}`;
    return `<li>${esc(wName)} beat ${esc(lName)}${m.score ? ` ${esc(m.score)}` : ''} - ${esc(fmtDate(m.date))} · ${call}</li>`;
  });

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${name} predictions, graded`,
    url: `${SITE}/event/${slugify(name)}`,
  };

  const body = `<main class="ssr">
  <div class="ssr-eyebrow">The event file</div>
  <h1>${esc(name)}</h1>
  <p class="ssr-pick">Our record here: <strong>${acc}%</strong> of winners called across ${calls.length} graded calls.</p>
  ${byTour.length ? `<ul>${byTour.join('')}</ul>` : ''}
  <h2>Latest graded matches</h2>
  <ul>${recent.join('')}</ul>
  <p class="ssr-note">Every match at this event, graded in public on <a href="/track-record">the Ledger</a>. Matches under the call bar are passes: listed, graded as leans, never claimed.</p>
</main>`;

  return {
    slug: slugify(name),
    title: eventTitle(name),
    description: `Our full graded record at the ${name}: ${acc}% of winners called across ${calls.length} matches, engine by engine, on the public ledger.`,
    jsonLd,
    body,
    disambiguator: name,
  };
}

// ── Main ──────────────────────────────────────────────────────────────────

function main() {
  const templateFile = path.join(BUILD, 'index.html');
  if (!fs.existsSync(templateFile)) {
    console.error('build/index.html not found - run `vite build` first (npm run build chains both steps).');
    process.exit(1);
  }
  const template = fs.readFileSync(templateFile, 'utf8');
  if (!/<div id="root">\s*<\/div>/.test(template)) {
    console.error('build/index.html has no empty #root to stamp into - the shell changed shape; update buildPrerender.js.');
    process.exit(1);
  }

  // pickCorrect mirrors src/utils/deployedPick.js exactly: the deployed
  // pick's correctness is annotated onto each track row by
  // buildTrackRecord (pickCorrect, falling back to smashCorrect). Kept
  // local so the pipeline stays dependency-free of the ESM src tree
  // (same pattern as buildSitemap).
  const pickCorrect = (m) => (m.pickCorrect != null ? m.pickCorrect : m.smashCorrect);

  const track = readJson(path.join(DATA, 'track_record.json')) || { matches: [] };
  const pairIndex = new Map();
  const byPlayer = new Map();
  for (const m of track.matches || []) {
    if (!m.p1 || !m.p2) continue;
    const pk = [m.p1, m.p2].sort().join('_');
    if (!pairIndex.has(pk)) pairIndex.set(pk, []);
    pairIndex.get(pk).push(m);
    for (const pid of [m.p1, m.p2]) {
      const k = `${m.tour}:${pid}`;
      if (!byPlayer.has(k)) byPlayer.set(k, []);
      byPlayer.get(k).push(m);
    }
  }

  const ctx = {
    rosters: {},
    rosterRows: {},
    h2h: {
      atp: readJson(path.join(DATA, 'h2h.json')) || {},
      wta: readJson(path.join(DATA, 'women', 'h2h.json')) || {},
    },
    pairIndex,
    byPlayer,
    pickCorrect,
    titleOdds: readJson(path.join(DATA, 'title_odds.json')) || {},
    elo: {
      atp: readJson(path.join(DATA, 'elo_history.json')) || {},
      wta: readJson(path.join(DATA, 'women', 'elo_history.json')) || {},
    },
    nextByPlayer: new Map(),
  };

  const rosterFiles = [
    { tour: 'atp', file: path.join(DATA, 'smash_us.csv') },
    { tour: 'wta', file: path.join(DATA, 'women', 'smash_us.csv') },
  ];
  for (const { tour, file } of rosterFiles) {
    const rows = readRoster(file);
    ctx.rosterRows[tour] = rows;
    ctx.rosters[tour] = new Map(rows.map((r) => [r.id, r]));
    if (!rows.length) console.warn(`No roster rows in ${path.relative(ROOT, file)}; ${tour} player pages skipped.`);
  }

  const preds = (readJson(path.join(DATA, 'predictions.json')) || {}).predictions || [];
  for (const p of preds) {
    if (p.status === 'won' || p.status === 'lost' || p.status === 'void') continue;
    for (const pid of [p.p1, p.p2]) {
      const k = `${p.tour}:${pid}`;
      const cur = ctx.nextByPlayer.get(k);
      if (!cur || new Date(p.date) < new Date(cur.date)) ctx.nextByPlayer.set(k, p);
    }
  }

  const uniqueTitle = makeTitleRegistry();
  let matchCount = 0;
  let playerCount = 0;
  let totalBytes = 0;
  const writePage = (relFile, page) => {
    const out = path.join(BUILD, relFile);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const html = stampPage(template, page);
    fs.writeFileSync(out, html);
    totalBytes += Buffer.byteLength(html);
  };

  const seenMatchSlugs = new Set();
  for (const p of preds) {
    if (!p.id || !p.name1 || !p.name2) continue;
    const page = matchBody(p, ctx);
    if (seenMatchSlugs.has(page.slug)) continue;
    seenMatchSlugs.add(page.slug);
    page.title = uniqueTitle(page.title, page.disambiguator);
    page.url = `${SITE}/match/${page.slug}`;
    writePage(path.join('match', `${page.slug}.html`), page);
    matchCount += 1;
  }

  for (const { tour } of rosterFiles) {
    for (const row of ctx.rosterRows[tour] || []) {
      const page = playerBody(row, tour, ctx);
      page.title = uniqueTitle(page.title, page.disambiguator);
      page.url = `${SITE}/player/${tour}/${row.id}`;
      writePage(path.join('player', tour, `${row.id}.html`), page);
      playerCount += 1;
    }
  }

  // Rivalry pages: exactly the set the sitemap lists (same rule, same
  // top 25 per tour), so no sitemap URL serves the bare shell.
  let rivalryCount = 0;
  for (const { tour } of rosterFiles) {
    for (const pair of topRivalryPairs(ctx.h2h[tour] || {}, ctx.rosterRows[tour] || [])) {
      const page = rivalryBody(pair, tour, ctx);
      page.title = uniqueTitle(page.title, page.disambiguator);
      page.url = `${SITE}/rivalry/${tour}/${page.slug}`;
      writePage(path.join('rivalry', tour, `${page.slug}.html`), page);
      rivalryCount += 1;
    }
  }

  // Event pages: the sitemap's set - cleaned event names with 40+
  // graded matches in the ledger.
  let eventCount = 0;
  const byEvent = new Map();
  for (const m of track.matches || []) {
    const ev = cleanEventName(m.event);
    if (!ev) continue;
    if (!byEvent.has(ev)) byEvent.set(ev, []);
    byEvent.get(ev).push(m);
  }
  for (const [name, rows] of byEvent) {
    if (rows.length < 40) continue;
    const page = eventBody(name, rows, ctx);
    page.title = uniqueTitle(page.title, page.disambiguator);
    page.url = `${SITE}/event/${page.slug}`;
    writePage(path.join('event', `${page.slug}.html`), page);
    eventCount += 1;
  }

  console.log(`Pre-rendered ${matchCount} match pages, ${playerCount} player pages, ${rivalryCount} rivalry pages and ${eventCount} event pages (${(totalBytes / 1024).toFixed(0)} KB total) into build/.`);
}

if (require.main === module) main();

module.exports = { slugify, esc, lastName, verdictLine, matchSlug, matchTitle, matchDescription, playerTitle, makeTitleRegistry, stampPage, setMeta, cleanEventName, topRivalryPairs, rivalryTitle, eventTitle };
