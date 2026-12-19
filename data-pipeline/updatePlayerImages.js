/**
 * Updates bundled player headshots from the OFFICIAL tour sites.
 *
 * Sources (both verified live Dec 18, 2026):
 *   ATP: https://www.atptour.com/-/media/alias/player-gladiator-headshot/{code}
 *        (fallback: .../player-headshot/{code}), where {code} is the ATP
 *        player code from the profile URL (Jannik Sinner = s0ag). The code
 *        is Wikidata property P536.
 *   WTA: https://wtafiles.blob.core.windows.net/images/headshots/{id}.jpg,
 *        the exact URL embedded as the profile-header headshot on
 *        wtatennis.com player pages, where {id} is the WTA player id
 *        (Iga Swiatek = 326408), Wikidata property P597. Missing ids 404.
 *
 * Name -> tour id resolution goes through Wikidata with the same care as
 * fetchImages.js: a candidate is accepted only if its label or an alias
 * matches a roster name variant (diacritic-insensitive), it is a tennis
 * player (occupation claim or description), and it carries the tour id
 * claim. Two passing candidates = ambiguous = skip. A photo is never
 * replaced by the site default avatar or by an unverified match.
 *
 * Output format matches the existing assets: PNG, 256 px wide, natural
 * aspect, palette-encoded. Resolutions are cached in
 * data-pipeline/raw/official-ids.json so reruns skip Wikidata.
 *
 * Usage: node updatePlayerImages.js [atp|wta|all] [--dry-run] [--limit N]
 *        [--only id1,id2] [--delay ms]
 *
 * NOTE (Dec 18, 2026): atptour.com sits behind Cloudflare bot protection
 * that 403s scripted clients from datacenter IPs, homepage included. The
 * ATP pass detects the challenge page, stops after 3 consecutive blocks,
 * and reports every remaining player as blocked rather than hammering.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Papa = require('papaparse');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const TOUR_ARG = ['atp', 'wta', 'all'].includes(args[0]) ? args[0] : 'all';
const DRY_RUN = args.includes('--dry-run');
const LIMIT = args.includes('--limit') ? parseInt(args[args.indexOf('--limit') + 1], 10) : Infinity;
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const DELAY = args.includes('--delay') ? parseInt(args[args.indexOf('--delay') + 1], 10) : 1200;

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
// NFD alone misses letters that do not decompose (đ, ł, ø, æ, œ, ß):
// roster "Medjedovic" vs Wikidata "Međedović" is the live example.
const deburr = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/đ/g, 'dj').replace(/Đ/g, 'Dj').replace(/ł/g, 'l').replace(/Ł/g, 'L')
  .replace(/ø/g, 'o').replace(/Ø/g, 'O').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ß/g, 'ss')
  .toLowerCase().replace(/\s+/g, ' ').trim();

// ATP asset files whose players rotated off the current slam CSV rosters
// (retired or inactive names). Every entry still has to pass the full
// Wikidata identity check below before anything is downloaded for it.
const LEGACY_ATP_NAMES = {
  bauti: 'Roberto Bautista Agut', carba: 'Roberto Carballes Baena',
  ceruf: 'Juan Manuel Cerundolo', coric: 'Borna Coric', cress: 'Maxime Cressy',
  david: 'Alejandro Davidovich Fokina', dimit: 'Grigor Dimitrov', drap: 'Jack Draper',
  euban: 'Christopher Eubanks', evans: 'Dan Evans', galan: 'Daniel Elahi Galan',
  gasqu: 'Richard Gasquet', jarry: 'Nicolas Jarry', kyrgi: 'Nick Kyrgios',
  lajov: 'Dusan Lajovic', mcdon: 'Mackenzie McDonald', murra: 'Andy Murray',
  nadal: 'Rafael Nadal', navone: 'Mariano Navone', nishi: 'Kei Nishikori',
  ruusu: 'Emil Ruusuvuori', safiu: 'Roman Safiullin', vande: 'Botic van de Zandschulp',
  ymerm: 'Mikael Ymer', zapat: 'Bernabe Zapata Miralles',
};
// Asset files that are not players at all (parsing artifacts in the bundle).
const SKIP_IDS = new Set(['0a', '0b']);

function loadRoster(tour) {
  const dir = path.join(ROOT, 'public', 'data', tour === 'wta' ? 'women' : '');
  const byId = new Map();
  for (const file of ['smash_us.csv', 'smash_fr.csv', 'smash_wb.csv']) {
    const csvPath = path.join(dir, file);
    if (!fs.existsSync(csvPath)) continue;
    const { data } = Papa.parse(fs.readFileSync(csvPath, 'utf8'), { header: true });
    for (const row of data) if (row.id && row.name) byId.set(row.id, row.name.trim());
  }
  return byId;
}

function loadTargets(tour) {
  const assetsDir = path.join(ROOT, 'src', 'assets', tour === 'wta' ? 'players-women' : 'players');
  const roster = loadRoster(tour);
  const targets = new Map();
  for (const file of fs.readdirSync(assetsDir)) {
    if (!file.endsWith('.png')) continue;
    const id = file.slice(0, -4);
    if (SKIP_IDS.has(id)) continue;
    const name = roster.get(id) || (tour === 'atp' ? LEGACY_ATP_NAMES[id] : null);
    if (name) targets.set(id, { name, isNew: false });
  }
  // Roster players with no bundled file yet get one created (same guards).
  for (const [id, name] of roster) {
    if (!targets.has(id) && !SKIP_IDS.has(id)) targets.set(id, { name, isNew: true });
  }
  return targets;
}

// Same variant logic as fetchImages.js: CJK names are surname-first on
// Wikidata, Spanish double surnames get shortened.
function nameVariants(name) {
  const parts = name.trim().split(/\s+/);
  const v = [name];
  if (name.includes('-')) v.push(name.replace(/-/g, ' ')); // "Carreno-Busta" vs Wikidata "Carreño Busta"
  if (parts.length === 2) v.push(`${parts[1]} ${parts[0]}`);
  if (parts.length >= 3) {
    v.push(parts.slice(0, 2).join(' '));
    v.push(`${parts[0]} ${parts[parts.length - 1]}`);
    v.push(`${parts[parts.length - 1]} ${parts[0]}`);
  }
  if (parts.length >= 4) v.push(parts.slice(-2).join(' ')); // "Chak Lam Coleman Wong" -> "Coleman Wong"
  return [...new Set(v)];
}

let wikidataStopped = false;
async function wmJson(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'smash-react-data-pipeline/1.0 (player image updater)' } });
    const text = await res.text();
    try { return JSON.parse(text); } catch {
      if (attempt >= 2) { wikidataStopped = true; throw new Error(`wikidata rate limited (HTTP ${res.status})`); }
      await sleep(20000);
    }
  }
}

// Transliteration guard: roster "Yuliia Starodubtseva" vs Wikidata label
// "Yulia Starodubtseva". Accept a candidate name when the surname token
// matches exactly and every given-name token is within edit distance 1.
// Still requires the tennis + tour-id checks, and a second passing
// candidate makes the match ambiguous, so this cannot pick a wrong player
// who merely has a similar name.
function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}
function fuzzyNameMatch(candidate, variants) {
  const ct = candidate.split(' ');
  return variants.some((v) => {
    const vt = v.split(' ');
    if (ct.length !== vt.length || ct.length < 2) return false;
    if (ct[ct.length - 1] !== vt[vt.length - 1]) return false; // surname exact
    return ct.slice(0, -1).every((tok, i) => levenshtein(tok, vt[i]) <= 1);
  });
}

const ID_PROP = { atp: 'P536', wta: 'P597' }; // ATP player code / WTA player id
const TENNIS_PLAYER_QID = 'Q10833314';

async function resolveOfficialId(tour, name) {
  const prop = ID_PROP[tour];
  const variants = nameVariants(name).map(deburr);
  const passing = new Map(); // qid -> tour id value
  for (const q of nameVariants(name)) {
    if (wikidataStopped) break;
    const search = await wmJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&format=json&type=item&limit=5`);
    await sleep(DELAY);
    for (const cand of search.search || []) {
      if (passing.has(cand.id)) continue;
      const ent = await wmJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${cand.id}&props=claims|labels|aliases|descriptions&languages=en&format=json`);
      await sleep(DELAY);
      const e = ent.entities && ent.entities[cand.id];
      if (!e) continue;
      // The search result's own label counts as a name source: a few items
      // (Leylah Fernandez, Q50329570) return empty labels via wbgetentities
      // while the search index still carries the label.
      const names = [cand.label, e.labels && e.labels.en && e.labels.en.value, ...((e.aliases && e.aliases.en) || []).map((a) => a.value)].filter(Boolean).map(deburr);
      if (!names.some((n) => variants.includes(n) || fuzzyNameMatch(n, variants))) continue;
      const claims = e.claims || {};
      const occupations = ((claims.P106 || []).map((c) => c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value && c.mainsnak.datavalue.value.id));
      const desc = (e.descriptions && e.descriptions.en && e.descriptions.en.value) || '';
      if (!occupations.includes(TENNIS_PLAYER_QID) && !/tennis/i.test(desc)) continue;
      const idClaim = (claims[prop] || [])[0];
      const value = idClaim && idClaim.mainsnak.datavalue && idClaim.mainsnak.datavalue.value;
      if (value) passing.set(cand.id, String(value));
    }
    if (passing.size) break;
  }
  if (passing.size > 1) return { ambiguous: [...passing.keys()] };
  if (passing.size === 1) { const [qid, value] = [...passing.entries()][0]; return { qid, officialId: value }; }
  return null;
}

async function download(url, headers) {
  const res = await fetch(url, { headers, redirect: 'follow' });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, contentType: res.headers.get('content-type') || '', buf };
}

async function fetchOfficialImage(tour, officialId) {
  if (tour === 'wta') {
    const url = `https://wtafiles.blob.core.windows.net/images/headshots/${officialId}.jpg`;
    const r = await download(url, UA);
    if (r.status === 404) return { miss: 'no headshot on wtatennis.com for this id (404)' };
    if (r.status !== 200 || !/image/.test(r.contentType)) return { miss: `WTA headshot HTTP ${r.status} ${r.contentType}` };
    return { buf: r.buf, sourceUrl: url };
  }
  // ATP: gladiator (full torso, matches the bundled style) first, then the
  // tighter headshot alias.
  for (const kind of ['player-gladiator-headshot', 'player-headshot']) {
    const url = `https://www.atptour.com/-/media/alias/${kind}/${officialId.toLowerCase()}`;
    const r = await download(url, { ...UA, Referer: 'https://www.atptour.com/' });
    if (r.status === 200 && /image/.test(r.contentType)) return { buf: r.buf, sourceUrl: url };
    const head = r.buf.slice(0, 400).toString('utf8');
    if (r.status === 403 && /cloudflare|attention required/i.test(head)) return { blocked: true, sourceUrl: url };
    if (r.status === 404) continue;
    return { miss: `ATP headshot HTTP ${r.status} ${r.contentType}` };
  }
  return { miss: 'no headshot on atptour.com for this code (404)' };
}

async function convertToAsset(buf) {
  // Existing bundle format: PNG, 256 px wide, natural aspect, palette.
  return sharp(buf).resize({ width: 256 }).png({ palette: true, quality: 90 }).toBuffer();
}

async function runTour(tour) {
  const assetsDir = path.join(ROOT, 'src', 'assets', tour === 'wta' ? 'players-women' : 'players');
  const cachePath = path.join(__dirname, 'raw', 'official-ids.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')); } catch { /* first run */ }
  cache[tour] = cache[tour] || {};

  let targets = [...loadTargets(tour).entries()].map(([id, t]) => ({ id, ...t }));
  if (ONLY) targets = targets.filter((t) => ONLY.includes(t.id));
  targets = targets.slice(0, LIMIT);
  console.log(`\n=== ${tour.toUpperCase()}: ${targets.length} target(s) ===`);

  const report = { tour, at: new Date().toISOString(), dryRun: DRY_RUN, updated: [], created: [], missed: [], blocked: false };
  const seenHashes = new Map(); // md5 of source image -> first player id (placeholder guard)
  let consecutiveBlocks = 0;

  for (const { id, name, isNew } of targets) {
    const dest = path.join(assetsDir, `${id}.png`);
    try {
      let resolved = cache[tour][id];
      if (!resolved) {
        if (wikidataStopped) { report.missed.push({ id, name, reason: 'wikidata rate limit reached; resolution not attempted' }); continue; }
        const r = await resolveOfficialId(tour, name);
        if (!r) { report.missed.push({ id, name, reason: 'no verified Wikidata match with an official tour id' }); continue; }
        if (r.ambiguous) { report.missed.push({ id, name, reason: `ambiguous Wikidata match (${r.ambiguous.join(', ')})` }); continue; }
        resolved = { officialId: r.officialId, qid: r.qid };
        cache[tour][id] = resolved;
        try { fs.mkdirSync(path.dirname(cachePath), { recursive: true }); fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2)); } catch { /* cache is best-effort */ }
      }
      if (report.blocked) { report.missed.push({ id, name, reason: 'atptour.com Cloudflare block (tour pass stopped)' }); continue; }

      const got = await fetchOfficialImage(tour, resolved.officialId);
      await sleep(800);
      if (got.blocked) {
        consecutiveBlocks++;
        report.missed.push({ id, name, reason: 'atptour.com returned a Cloudflare challenge (403) to this client' });
        if (consecutiveBlocks >= 3) { report.blocked = true; console.log('  ATP: 3 consecutive Cloudflare blocks - stopping downloads for this tour.'); }
        continue;
      }
      consecutiveBlocks = 0;
      if (got.miss) { report.missed.push({ id, name, reason: got.miss }); continue; }

      // Placeholder guard: identical bytes for two DIFFERENT official ids
      // means a generic silhouette. Identical bytes for the SAME official
      // id is a duplicate roster entry for one person (volyn / volyn1 are
      // both Katie Volynets) and is applied normally.
      const srcHash = md5(got.buf);
      if (seenHashes.has(srcHash) && seenHashes.get(srcHash) !== resolved.officialId) {
        report.missed.push({ id, name, reason: 'source image byte-identical to a different player\'s (likely a generic placeholder); not applied' });
        continue;
      }
      seenHashes.set(srcHash, resolved.officialId);

      let meta;
      try { meta = await sharp(got.buf).metadata(); } catch { report.missed.push({ id, name, reason: 'downloaded bytes are not a decodable image' }); continue; }
      if (!meta.width || meta.width < 100 || meta.height < 100) { report.missed.push({ id, name, reason: `source image implausibly small (${meta.width}x${meta.height})` }); continue; }

      const before = fs.existsSync(dest) ? md5(fs.readFileSync(dest)) : null;
      const outBuf = await convertToAsset(got.buf);
      const entry = { id, name, officialId: resolved.officialId, qid: resolved.qid, sourceUrl: got.sourceUrl, sourceDims: `${meta.width}x${meta.height}`, beforeMd5: before, afterMd5: md5(outBuf), changed: before !== md5(outBuf) };
      if (!DRY_RUN) {
        const tmp = `${dest}.tmp`;
        fs.writeFileSync(tmp, outBuf);
        fs.renameSync(tmp, dest);
      }
      (isNew ? report.created : report.updated).push(entry);
      console.log(`  ${id} (${name}): ${isNew ? 'created' : 'updated'} from ${got.sourceUrl} [${entry.sourceDims}]`);
    } catch (err) {
      report.missed.push({ id, name, reason: `error: ${err.message}` });
      if (wikidataStopped) console.log('  Wikidata rate limit hit; remaining resolutions will be skipped.');
    }
  }

  const outDir = path.join(__dirname, 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, `update-player-images-${tour}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`${tour.toUpperCase()} done: ${report.updated.length} updated, ${report.created.length} created, ${report.missed.length} missed. Report: ${path.relative(ROOT, reportPath)}`);
  return report;
}

(async () => {
  const tours = TOUR_ARG === 'all' ? ['atp', 'wta'] : [TOUR_ARG];
  for (const tour of tours) await runTour(tour);
})().catch((err) => { console.error(err); process.exit(1); });
