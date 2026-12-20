/**
 * Instagram package generator - one day of @smash.tennis.simulator,
 * assembled for approval. NOTHING is posted by this script, ever: the
 * upgrade plan's posting rule is that the user approves every post, so
 * this stops at a reviewable package.
 *
 *   node data-pipeline/buildIgPackage.js [--date YYYY-MM-DD] [--out DIR]
 *                                        [--event NAME] [--label TEXT]
 *
 * With no --date it uses the latest venue day that has graded rows or
 * locked calls in the current data. Output (default build/ig-package/
 * <date>, which is gitignored):
 *
 *   package.json    the manifest: posts, files in posting order, captions
 *   captions.md     the same captions as a readable review sheet
 *   README.txt      what this is and the approval gate
 *   01-calls/       cover, one card per call, closer (when the day has calls)
 *   02-receipts/    cover, boldest hit, worst miss, the rest, closer
 *   03-edge/        scoreboard, title-odds movement per tour, closer
 *
 * Cards are the Share Kit's carousel-native portrait layouts
 * (buildShareAssets.js, ig* functions); selection, the running record,
 * movement, and captions are lib/igPackage.js; every caption and card
 * string passes lib/igGuardrails.js - a violation fails the build.
 *
 * --label stamps a tag on the covers (e.g. "MACHINE TEST · NOV 11 2026
 * DATA") and into package.json, for dry runs on stale data.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// The Share Kit is required lazily inside main(), not here: loading it
// pulls in sharp, which is deliberately not in package.json (the refresh
// workflow installs it --no-save), and buildShareAssets exits the process
// when sharp is missing. A top-level require therefore kills any test
// that imports this file in CI, where sharp is absent. Same SITE default
// as buildShareAssets, inlined so parseArgs needs no kit either.
const SITE = (process.env.SITE_URL || 'https://smash-react.vercel.app').replace(/\/$/, '');
const { eventDay } = require('./lib/eventDay');
const { rowNoCall, ledgerNoCall } = require('./lib/noCall');
const { loadRanks, buildPackageModel } = require('./lib/igPackage');
const { assertClean } = require('./lib/igGuardrails');

const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const pad = (n) => String(n).padStart(2, '0');

function parseArgs(argv) {
  const args = { date: null, out: null, event: null, label: null, data: path.join(ROOT, 'public', 'data'), site: SITE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--date') args.date = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--event') args.event = argv[++i];
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--data') args.data = argv[++i];
    else if (a === '--site') args.site = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

const readJson = (dir, file, fallback) => {
  const p = path.join(dir, file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
};

/** Latest venue day carrying a graded row or a locked call. */
function latestDataDay(preds, track) {
  const days = new Set();
  for (const m of track?.matches || []) if (!rowNoCall(m)) days.add(eventDay(m.date));
  for (const p of preds?.predictions || []) if (p.status !== 'void' && !ledgerNoCall(p)) days.add(eventDay(p.date));
  return [...days].filter(Boolean).sort().pop() || null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const preds = readJson(args.data, 'predictions.json', { predictions: [] });
  const track = readJson(args.data, 'track_record.json', { matches: [] });
  const scoreboard = readJson(args.data, 'market_scoreboard.json', null);
  const titleOdds = readJson(args.data, 'title_odds.json', { events: {} });

  const day = args.date || latestDataDay(preds, track);
  if (!day) { console.error('No graded rows or locked calls in the data - nothing to package.'); process.exit(1); }
  const outDir = args.out || path.join(ROOT, 'build', 'ig-package', day);
  const ranks = loadRanks(args.data);
  const model = buildPackageModel({ preds, track, scoreboard, titleOdds }, day, { event: args.event, ranks, site: args.site });
  if (!model.calls && !model.receipts && !model.edge) {
    console.error(`No posts can be built for ${day}${args.event ? ` at ${args.event}` : ''}.`);
    process.exit(1);
  }

  // Rendering starts here, so this is where sharp (via the Share Kit)
  // is first needed. See the lazy-require note at the top of the file.
  const kit = require('./buildShareAssets');
  const recordPill = `RUNNING RECORD: ${model.record.correct.toLocaleString()} OF ${model.record.n.toLocaleString()} · ${model.record.acc}%`;
  assertClean(recordPill, 'record pill');
  const posts = [];
  const rel = (abs) => path.relative(outDir, abs).split(path.sep).join('/');

  // ── 01 · CALLS ──────────────────────────────────────────────────────────
  if (model.calls) {
    const dir = path.join(outDir, '01-calls');
    const files = [];
    const cover = path.join(dir, '01-cover.png');
    await kit.igCallsCover({
      out: cover, eventLabel: model.calls.events[0] || 'The Tour', dateLabel: kit.fmtDate(day),
      nCalls: model.calls.calls.length, nSplits: model.calls.splits.length, pill: recordPill, tag: args.label,
      record: model.record,
    });
    files.push(rel(cover));
    for (let i = 0; i < model.calls.calls.length; i++) {
      const p = model.calls.calls[i];
      const f = path.join(dir, `${pad(i + 2)}-match-${slugify(p.name1)}-vs-${slugify(p.name2)}.png`);
      await kit.igMatchCard(p, { out: f, idx: i + 1, total: model.calls.calls.length });
      files.push(rel(f));
    }
    const closer = path.join(dir, `${pad(model.calls.calls.length + 2)}-closer.png`);
    await kit.igRecordCloser({
      out: closer, kicker: 'The Calls', record: model.record,
      cta: "FOLLOW FOR TOMORROW'S CALLS", paletteKind: 'calls',
    });
    files.push(rel(closer));
    posts.push({ id: 'calls', title: `Calls - ${model.calls.events.join(' + ')} - ${day}`, files, caption: model.captions.calls });
  }

  // ── 02 · RECEIPTS ───────────────────────────────────────────────────────
  if (model.receipts) {
    const dir = path.join(outDir, '02-receipts');
    const files = [];
    const cover = path.join(dir, '01-cover.png');
    await kit.igReceiptsCover({
      out: cover, dateLabel: kit.fmtDate(day), eventsLabel: model.receipts.events.join(' + '),
      correct: model.receipts.correct, n: model.receipts.n, pill: recordPill, tag: args.label,
      record: model.record,
    });
    files.push(rel(cover));
    for (let i = 0; i < model.receipts.rows.length; i++) {
      const v = model.receipts.rows[i];
      const f = path.join(dir, `${pad(i + 2)}-${v.kind}-${slugify(v.name1)}-vs-${slugify(v.name2)}.png`);
      await kit.igReceiptCard(v, { out: f, idx: i + 1, total: model.receipts.rows.length });
      files.push(rel(f));
    }
    const closer = path.join(dir, `${pad(model.receipts.rows.length + 2)}-closer.png`);
    await kit.igRecordCloser({
      out: closer, kicker: 'The Receipts', record: model.record,
      cta: 'SAVE THE RECEIPTS', paletteKind: 'receipts',
      extraLines: model.receipts.overflow > 0 ? [`plus ${model.receipts.overflow} more graded on the site`] : [],
    });
    files.push(rel(closer));
    posts.push({ id: 'receipts', title: `Receipts - ${model.receipts.events.join(' + ')} - ${day}`, files, caption: model.captions.receipts });
  }

  // ── 03 · THE EDGE ───────────────────────────────────────────────────────
  if (model.edge) {
    const dir = path.join(outDir, '03-edge');
    const files = [];
    const sbCard = path.join(dir, '01-scoreboard.png');
    await kit.igScoreboardCard(model.edge.scoreboard, { out: sbCard });
    files.push(rel(sbCard));
    let n = 2;
    for (const tour of ['atp', 'wta']) {
      const mv = model.edge.movements[tour === 'atp' ? 0 : 1];
      const o = titleOdds.events?.[tour];
      if (!mv || !o) continue;
      const f = path.join(dir, `${pad(n++)}-movement-${tour}.png`);
      await kit.igOddsMovementCard(o, mv, { out: f });
      files.push(rel(f));
    }
    const closer = path.join(dir, `${pad(n)}-closer.png`);
    await kit.igRecordCloser({
      out: closer, kicker: 'The Edge', record: model.record,
      cta: 'ENTER THE BRACKET  →', paletteKind: 'edge',
    });
    files.push(rel(closer));
    posts.push({ id: 'edge', title: `The Edge - ${model.edge.scoreboard.season} season scoreboard + title-odds movement`, files, caption: model.captions.edge });
  }

  // ── Package files ───────────────────────────────────────────────────────
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    day, label: args.label || null, event: args.event || null,
    record: model.record, posts,
    approval: 'PENDING - nothing in this package may be posted without the user\'s approval.',
  };
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(manifest, null, 2));
  const md = [
    `# IG package - ${day}${args.label ? ` - ${args.label}` : ''}`,
    '',
    `Running record: ${model.record.correct.toLocaleString()} of ${model.record.n.toLocaleString()} (${model.record.acc}%).`,
    'Approval: PENDING. Nothing here is posted; every post needs the user\'s approval first.',
    '',
    ...posts.flatMap((p) => [
      `## ${p.title}`,
      '',
      'Files, in posting order:',
      ...p.files.map((f) => `- ${f}`),
      '',
      'Caption:',
      '',
      '```',
      p.caption,
      '```',
      '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'captions.md'), md);
  fs.writeFileSync(path.join(outDir, 'README.txt'), [
    `SMASH Instagram package for ${day}${args.label ? ` (${args.label})` : ''}.`,
    'Generated by data-pipeline/buildIgPackage.js from public/data.',
    'Contains carousel PNGs in posting order plus one caption draft per post.',
    '',
    'APPROVAL GATE: nothing in this package may be posted without the',
    'user\'s explicit approval of the final post. No exceptions.',
    '',
  ].join('\n'));

  console.log(`IG package for ${day}: ${posts.map((p) => `${p.id} (${p.files.length} cards)`).join(', ')} -> ${outDir}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { parseArgs, latestDataDay };
