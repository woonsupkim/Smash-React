/**
 * Collateral series generator - the portfolio pieces from
 * collateral-strategy.md, specced in generator-specs.md (both in
 * ~/workspace/smash-content-rethink/). One series per run:
 *
 *   node data-pipeline/buildIgSeries.js --series <name>
 *        [--date YYYY-MM-DD] [--event NAME] [--tour atp|wta]
 *        [--out DIR] [--label TEXT] [--data DIR] [--notes DIR]
 *        [--takeaway TEXT]   (lab only: replace the closing sentence)
 *
 * Series: risers, path, radar, crowd, title-race, no-call, wml, lab,
 * knockout, plus the kept formats from the Dec 20, 2026 sample picks
 * (selection in lib/igKept.js): bracket, one-number, closest-poll,
 * climb, fortnight, rivalry, explainer, knockout-live.
 * (bracket-compare is not part of this build: it is deferred
 * to site tranche 2 by the Dec 20, 2026 decision.)
 *
 * Like buildIgPackage.js, this stops at a reviewable package: NOTHING
 * is posted by this script, ever, and every post needs the user's
 * approval. Selection and captions are lib/igSeries.js; rendering is
 * the Share Kit's ig* series functions in buildShareAssets.js, required
 * lazily inside main() so tests and CI never load sharp at import time.
 *
 * Fail closed: when the data cannot support a piece, the run exits
 * nonzero or ships the package with the gap named in the manifest
 * `holds` list. It never pads, estimates, or invents a number.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SITE = (process.env.SITE_URL || 'https://smash-react.vercel.app').replace(/\/$/, '');
const { eventDay } = require('./lib/eventDay');
const { loadRanks, runningRecord } = require('./lib/igPackage');
const S = require('./lib/igSeries');
const K = require('./lib/igKept');
const { validateCaption, assertClean } = require('./lib/igGuardrails');

const SERIES = ['risers', 'path', 'radar', 'crowd', 'title-race', 'no-call', 'wml', 'lab', 'knockout',
  'bracket', 'one-number', 'closest-poll', 'climb', 'fortnight', 'rivalry', 'explainer', 'knockout-live'];
const pad = (n) => String(n).padStart(2, '0');
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function parseArgs(argv) {
  const args = {
    series: null, date: null, out: null, event: null, tour: null, label: null, takeaway: null,
    data: path.join(ROOT, 'public', 'data'), notes: path.join(ROOT, 'build', 'wml-notes'), site: SITE,
    pair: null, results: null, bracketFile: null, take: null, winner: null, loser: null,
    score: null, modelPct: null, conceptJson: null, dayLabel: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--series') args.series = argv[++i];
    else if (a === '--date') args.date = argv[++i];
    else if (a === '--event') args.event = argv[++i];
    else if (a === '--tour') args.tour = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--takeaway') args.takeaway = argv[++i];
    else if (a === '--data') args.data = argv[++i];
    else if (a === '--notes') args.notes = argv[++i];
    else if (a === '--site') args.site = argv[++i];
    else if (a === '--pair') args.pair = argv[++i];
    else if (a === '--results') args.results = argv[++i];
    else if (a === '--bracket-file') args.bracketFile = argv[++i];
    else if (a === '--take') args.take = argv[++i];
    else if (a === '--winner') args.winner = argv[++i];
    else if (a === '--loser') args.loser = argv[++i];
    else if (a === '--score') args.score = argv[++i];
    else if (a === '--model-pct') args.modelPct = argv[++i];
    else if (a === '--concept-json') args.conceptJson = argv[++i];
    else if (a === '--day-label') args.dayLabel = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!args.series) throw new Error('--series is required');
  if (args.series === 'bracket-compare') {
    throw new Error(`series "${args.series}" is not part of this build (see the header comment)`);
  }
  if (!SERIES.includes(args.series)) throw new Error(`unknown series: ${args.series} (one of ${SERIES.join(', ')})`);
  if (args.tour && !['atp', 'wta'].includes(args.tour)) throw new Error('--tour must be atp or wta');
  return args;
}

const readJson = (dir, file, fallback) => {
  const p = path.join(dir, file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
};
const tourDir = (dataDir, tour) => (tour === 'wta' ? path.join(dataDir, 'women') : dataDir);
const readTourJson = (dataDir, tour, file, fallback) => readJson(tourDir(dataDir, tour), file, fallback);

/** Latest venue day present in predictions (locked or graded). */
function latestPredDay(preds) {
  return [...new Set((preds?.predictions || []).map((p) => eventDay(p.date)).filter(Boolean))].sort().pop() || null;
}
/** Latest venue day with a graded track-record row. */
function latestTrackDay(track) {
  return [...new Set((track?.matches || []).map((m) => eventDay(m.date)).filter(Boolean))].sort().pop() || null;
}

function checkCaption(caption, closer, where) {
  const problems = validateCaption(caption, { mustInclude: closer ? [closer] : [] });
  if (problems.length) throw new Error(`caption for ${where} failed validation: ${problems.join('; ')}`);
  return caption;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // The Lab episodes are dated by the run day (the spec's package path
  // is build/ig-series/lab/<date>), so resolve it before outDir is set.
  if (args.series === 'lab' && !args.date) args.date = new Date().toISOString().slice(0, 10);
  const kit = require('./buildShareAssets');
  const preds = readJson(args.data, 'predictions.json', { predictions: [] });
  const track = readJson(args.data, 'track_record.json', { matches: [] });
  const titleOdds = readJson(args.data, 'title_odds.json', { events: {} });
  const ranks = loadRanks(args.data);
  const names = S.loadPlayerNames(args.data);
  const tours = args.tour ? [args.tour] : ['atp', 'wta'];
  const record = runningRecord(track, latestTrackDay(track) || args.date || '');

  const inputs = {
    'predictions.json': preds.generatedAt || null,
    'track_record.json': track.generatedAt || null,
    'title_odds.json': titleOdds.generatedAt || null,
  };
  const posts = [];
  const holds = [];
  let episode = null;
  let staleOverride = null;
  const outDir = args.out || path.join(ROOT, 'build', 'ig-series', args.series, args.date || 'latest');
  const rel = (abs) => path.relative(outDir, abs).split(path.sep).join('/');
  const staleFor = (day) => {
    if (!day) return false;
    const stamp = inputs['predictions.json'] || inputs['track_record.json'];
    return stamp ? eventDay(stamp) < day : false;
  };

  // ── RISERS ────────────────────────────────────────────────────────────
  if (args.series === 'risers') {
    for (const tour of tours) {
      const history = readTourJson(args.data, tour, 'elo_history.json', {});
      const elo = readTourJson(args.data, tour, 'elo.json', {});
      const sel = S.selectRisers({ history, elo, names: names[tour], ranks: ranks[tour] });
      if (!sel) { holds.push({ code: 'risers-no-data', tour }); continue; }
      episode = sel.asOf;
      const dir = path.join(outDir, tour);
      const files = [];
      if (sel.movers.length) {
        const f = path.join(dir, '01-risers.png');
        await kit.igRisersCard(sel, { out: f, tour, tag: args.label });
        files.push(rel(f));
      }
      if (sel.gaps.length) {
        const f = path.join(dir, '02-risers-gaps.png');
        await kit.igRisersGapsCard(sel, { out: f, tour, tag: args.label });
        files.push(rel(f));
      }
      if (!files.length) { holds.push({ code: 'risers-no-data', tour }); continue; }
      const caption = checkCaption(S.risersCaption({ tour, sel, record }), 'Follow for tomorrow\'s calls.', `risers ${tour}`);
      posts.push({ id: `risers-${tour}`, title: `The Risers - ${tour.toUpperCase()} - Elo through ${sel.asOf}`, files, caption, x: S.risersX({ tour, sel }) });
    }
  }

  // ── THE PATH ──────────────────────────────────────────────────────────
  if (args.series === 'path') {
    for (const tour of tours) {
      const eventObj = titleOdds.events?.[tour];
      const elo = readTourJson(args.data, tour, 'elo.json', {});
      const sel = eventObj ? S.selectPath(eventObj, elo) : null;
      if (!sel) { holds.push({ code: 'path-no-draw', tour }); continue; }
      if (sel.holds.some((h) => h.code === 'featured-seed-unpriced')) {
        throw new Error(`path ${tour}: a featured seed has no title price in the simulation; holding the series rather than printing a gap`);
      }
      holds.push(...sel.holds.map((h) => ({ ...h, tour })));
      episode = sel.event;
      const dir = path.join(outDir, tour);
      let n = 0;
      for (const featured of sel.featured) {
        const f = path.join(dir, `${pad(++n)}-path-seed-${featured.seed}.png`);
        await kit.igPathCard(sel, featured, { out: f, tag: args.label });
        const caption = checkCaption(S.pathCaption({ sel, featured, record }), 'Enter the bracket.', `path ${tour} seed ${featured.seed}`);
        // Projection labeling is a build-time assert (spec section 1):
        // a projection package whose copy drops the word fails here, and
        // the cards print the PROJECTION tag by construction.
        if (sel.status === 'projection' && !caption.includes('projected')) {
          throw new Error(`path ${tour}: status is projection but the caption does not say so`);
        }
        posts.push({ id: `path-${tour}-seed-${featured.seed}`, title: `The Path - ${sel.event} ${tour.toUpperCase()} - ${featured.name}`, files: [rel(f)], caption });
      }
      const vf = path.join(dir, `${pad(++n)}-path-verdict.png`);
      await kit.igPathVerdictCard(sel, { out: vf, tag: args.label });
      const vCaption = checkCaption(S.pathCaption({ sel, featured: sel.hardest, record }), 'Enter the bracket.', `path ${tour} verdict`);
      posts.push({ id: `path-${tour}-verdict`, title: `The Path, verdict - ${sel.event} ${tour.toUpperCase()}`, files: [rel(vf)], caption: vCaption });
    }
  }

  // ── UPSET RADAR ───────────────────────────────────────────────────────
  if (args.series === 'radar') {
    const day = args.date || latestPredDay(preds);
    if (!day) { console.error('No predictions in the data - nothing to scan.'); process.exit(1); }
    episode = day;
    const sel = S.selectRadar(preds, day, { event: args.event, track, ranks });
    if (!sel) { console.error(`Radar: no slate for ${day}.`); process.exit(1); }
    holds.push(...sel.holds);
    const thin = sel.holds.find((h) => h.code === 'radar-thin-slate');
    if (thin) { console.error(`Radar holds for ${day}: fewer than 2 matches qualify (radar-thin-slate). A one-match Radar is a calls post, not a Radar.`); process.exit(1); }
    const started = sel.holds.find((h) => h.code === 'radar-match-already-started');
    if (started && !args.label) {
      console.error(`Radar holds for ${day}: a selected match has already started (radar-match-already-started). Re-run with --label for a labeled dry run on the graded slate.`);
      process.exit(1);
    }
    if (started) holds.push({ code: 'graded-slate-dry-run', note: 'labeled dry run on an already-graded slate; the production card carries no results' });
    const f = path.join(outDir, '01-upset-radar.png');
    await kit.igRadarCard(sel, { out: f, tag: args.label });
    const caption = checkCaption(S.radarCaption({ sel, record: runningRecord(track, day) }), 'Follow for tomorrow\'s calls.', 'radar');
    assertClean('A WATCH LIST, NOT A PICK SHEET', 'radar card line');
    posts.push({ id: 'radar', title: `Upset Radar - ${sel.event} - ${day}`, files: [rel(f)], caption, x: S.radarX({ sel }) });
  }

  // ── CROWD VS THE MODEL ────────────────────────────────────────────────
  if (args.series === 'crowd') {
    const polls = readJson(args.data, 'polls.json', null);
    inputs['polls.json'] = polls?.generatedAt || null;
    const board = S.crowdScoreboard(polls, preds, track, { day: args.date });
    holds.push(...board.holds);
    episode = board.empty ? 'no polls graded yet' : `${board.season.crowd.n} polls graded`;
    const allNames = new Map([...names.atp, ...names.wta]);
    const f = path.join(outDir, '01-crowd-vs-model.png');
    await kit.igCrowdCard(board, { out: f, tag: args.label, names: allNames });
    const pollSel = args.date ? S.selectPollMatch(preds, args.date, { event: args.event, ranks }) : null;
    const post = { id: 'crowd-scoreboard', title: 'Crowd vs The Model - season scoreboard', files: [rel(f)], caption: null };
    if (!board.empty) {
      post.caption = checkCaption(S.crowdCaption({ board, names: allNames }), 'Your call counts too. The poll is in stories.', 'crowd');
    } else {
      post.note = 'No caption: the crowd side has no graded polls yet (hold: no-poll-data). The card prints the model side and labels the crowd side as not running; a caption quoting a crowd record would invent one.';
    }
    if (pollSel) post.pollSelection = { day: args.date, matchId: pollSel.match.id, isSplit: pollSel.isSplit, match: `${pollSel.match.name1} vs ${pollSel.match.name2}` };
    posts.push(post);
  }

  // ── TITLE RACE ────────────────────────────────────────────────────────
  if (args.series === 'title-race') {
    const sels = {};
    for (const tour of tours) {
      const eventObj = titleOdds.events?.[tour];
      const sel = eventObj ? S.selectTitleRace(eventObj) : null;
      if (!sel) { holds.push({ code: 'title-race-no-data', tour }); continue; }
      sels[tour] = sel;
      const f = path.join(outDir, `01-title-race-${tour}.png`);
      await kit.igTitleRaceCard(sel, { out: f, tag: args.label });
      const caption = checkCaption(S.titleRaceCaption({ sel }), 'Follow the race.', `title-race ${tour}`);
      // Imagery audit for the approval pass: each featured player's own
      // headshot by id, or the shared silhouette when they have none.
      // The renderer resolves by the same rule (lib/igSeries).
      const imagery = S.resolveRaceImagery(sel);
      posts.push({ id: `title-race-${tour}`, title: `The Title Race ep. ${sel.episode} - ${sel.event} ${tour.toUpperCase()}`, files: [rel(f)], caption, x: S.titleRaceX({ sel }), imagery });
    }
    const reelTour = S.titleRaceReelTour(sels.atp || null, sels.wta || null);
    if (reelTour && sels[reelTour]) {
      episode = `episode ${sels[reelTour].episode}`;
      const other = reelTour === 'atp' ? sels.wta : sels.atp;
      const framesDir = path.join(outDir, `frames-title-race-${reelTour}`);
      const mp4 = path.join(outDir, `02-title-race-reel-${reelTour}.mp4`);
      const probe = await kit.igTitleRaceReel(sels[reelTour], other || null, { out: mp4, framesDir });
      posts.push({
        id: `title-race-reel-${reelTour}`, title: `The Title Race reel ep. ${sels[reelTour].episode} - ${reelTour.toUpperCase()}`,
        files: [rel(mp4)], caption: posts.find((p) => p.id === `title-race-${reelTour}`)?.caption || null,
        media: probe, imagery: S.resolveRaceImagery(sels[reelTour]),
      });
    }
  }

  // ── THE NO CALL ───────────────────────────────────────────────────────
  if (args.series === 'no-call') {
    const day = args.date || latestPredDay(preds);
    if (!day) { console.error('No predictions in the data - nothing to check.'); process.exit(1); }
    episode = day;
    const sel = S.selectNoCall(preds, day, { event: args.event, ranks });
    if (!sel) {
      console.error(`No Call holds for ${day}: no full-card pass and no named-match pass. Silence is the series working as designed.`);
      process.exit(1);
    }
    const f = path.join(outDir, '01-no-call.png');
    await kit.igNoCallCard(sel, { out: f, tag: args.label });
    const dayRecord = runningRecord(track, day);
    const caption = checkCaption(S.noCallCaption({ sel, record: dayRecord }), 'Follow for tomorrow\'s calls.', 'no-call');
    posts.push({ id: 'no-call', title: `The No Call - ${sel.event} - ${day} (${sel.kind})`, files: [rel(f)], caption, x: S.noCallX({ sel }) });
  }

  // ── WHAT THE MODEL LEARNED ────────────────────────────────────────────
  if (args.series === 'wml') {
    const day = args.date || latestTrackDay(track);
    if (!day) { console.error('No graded rows in the data - nothing to audit.'); process.exit(1); }
    episode = day;
    const cands = S.wmlCandidates(track, day, { event: args.event });
    if (!cands.length) {
      console.error(`WML holds for ${day}: no qualifying miss (a miss at 70 percent or more, or the day's worst at 65 or more).`);
      process.exit(1);
    }
    const chosen = cands[0];
    for (const extra of cands.slice(1)) holds.push({ code: 'wml-backlog', matchId: extra.m.id });
    const srElo = readTourJson(args.data, chosen.m.tour, 'sr-elo.json', null);
    const charting = readJson(path.join(args.data, 'charting'), `${chosen.m.id}.json`, null);
    const ep = S.wmlView(chosen.m, { srElo, track, charting });
    const note = readJson(args.notes, `${ep.id}.json`, null);
    const { cards, holds: wmlHolds } = S.wmlCards(ep, note);
    holds.push(...wmlHolds);
    const dir = path.join(outDir);
    const files = [];
    const kinds = { call: '01-the-call.png', happened: '02-what-happened.png', lesson: '03-the-lesson.png' };
    for (const kind of cards) {
      const f = path.join(dir, kinds[kind]);
      await kit.igWmlCard(ep, kind, { out: f, note, tag: args.label });
      files.push(rel(f));
    }
    const caption = checkCaption(S.wmlCaption({ ep, note: cards.includes('lesson') ? note : null, record: runningRecord(track, day) }), 'Save the receipts.', 'wml');
    const post = {
      id: 'wml', title: `What the Model Learned - ${ep.event} - ${ep.pickName} vs ${ep.winnerName}`,
      files, caption,
    };
    if (note && cards.includes('lesson')) post.analystNote = note;
    if (!cards.includes('lesson')) post.note = 'Card 3 (The Lesson) is held: awaiting-analyst-note. Cards 1 and 2 render from the record; the lesson does not exist until a human writes the note.';
    posts.push(post);
  }

  // ── KNOCKOUT ──────────────────────────────────────────────────────────
  if (args.series === 'knockout') {
    const day = args.date || latestTrackDay(track);
    if (!day) { console.error('No graded rows in the data - nothing to grade.'); process.exit(1); }
    episode = day;
    const h2h = { ...readJson(args.data, 'h2h.json', {}), ...readTourJson(args.data, 'wta', 'h2h.json', {}) };
    const allNames = new Map([...names.atp, ...names.wta]);
    const sel = S.selectKnockout(preds, track, day, { event: args.event, h2h, names: allNames });
    if (!sel) { console.error(`Knockout holds for ${day}: no eligible graded results.`); process.exit(1); }
    const dir = path.join(outDir);
    const storyFiles = [];
    let n = 0;
    const cover = path.join(dir, `${pad(++n)}-story-cover.png`);
    await kit.igKnockoutCover(sel, { out: cover, tag: args.label });
    storyFiles.push(rel(cover));
    for (const v of sel.featured) {
      const f = path.join(dir, `${pad(++n)}-story-${slugify(v.winnerName)}.png`);
      await kit.igKnockoutStory(v, { out: f });
      storyFiles.push(rel(f));
    }
    const recStory = path.join(dir, `${pad(++n)}-story-record.png`);
    await kit.igKnockoutRecordStory(sel, { out: recStory });
    storyFiles.push(rel(recStory));
    if (sel.poll) {
      const pf = path.join(dir, `${pad(++n)}-story-poll.png`);
      await kit.igKnockoutPollStory(sel.poll, { out: pf });
      storyFiles.push(rel(pf));
    }
    posts.push({
      id: 'knockout-stories', title: `Knockout stories - ${sel.event} - ${day} (${sel.dayRecord.correct} of ${sel.dayRecord.n})`,
      files: storyFiles, caption: null,
      note: 'Stories carry no captions; their copy is on the cards and passed the guardrails there. The poll story sticker is added by hand in the app at posting time.',
    });
    if (sel.reelRuns) {
      const framesDir = path.join(outDir, 'frames-knockout');
      const mp4 = path.join(outDir, `${pad(++n)}-knockout-reel.mp4`);
      const probe = await kit.igKnockoutReel(sel, { out: mp4, framesDir });
      const caption = checkCaption(S.knockoutReelCaption({ sel }), 'Save the receipts.', 'knockout reel');
      posts.push({ id: 'knockout-reel', title: `Knockout reel - ${sel.event} - ${day}`, files: [rel(mp4)], caption, media: probe });
    } else {
      holds.push({ code: 'knockout-reel-not-triggered', note: 'no featured underdog won at a model probability of 0.40 or less, and it is not finals day; stories carry the receipts alone' });
    }
  }

  // ── THE LAB ───────────────────────────────────────────────────────────
  if (args.series === 'lab') {
    const date = args.date;
    episode = date;
    const historyPath = path.join(ROOT, 'build', 'lab-history.json');
    const hist = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : { episodes: [] };
    const past = Array.isArray(hist.episodes) ? hist.episodes : [];
    // Once both tours have a serve and return file, episodes alternate
    // tours (spec section 8 gate); an explicit --tour always wins, and
    // the first episode ever is the ATP's, the file that shipped first.
    const tour = args.tour || (past.length ? (past[past.length - 1].tour === 'atp' ? 'wta' : 'atp') : 'atp');
    const sr = readTourJson(args.data, tour, 'sr-elo.json', null);
    inputs[tour === 'wta' ? 'women/sr-elo.json' : 'sr-elo.json'] = sr?.generatedAt || null;
    let eventSurface = null;
    if (args.event) {
      const ev = titleOdds.events?.[tour];
      if (ev && ev.event === args.event && ev.surface) eventSurface = ev.surface;
      else {
        console.error(`Lab holds: --event "${args.event}" is not the current ${tour.toUpperCase()} title-odds event with a surface on file, so no surface basis can be claimed (lab-event-not-found).`);
        process.exit(1);
      }
    }
    const sel = sr ? S.selectLab({ sr, preds, names: names[tour], history: past, tour, today: date, eventSurface }) : null;
    if (!sel) { console.error(`Lab holds: no serve and return file for ${tour.toUpperCase()} (lab-no-data).`); process.exit(1); }
    if (sel.empty) {
      console.error(`Lab holds for ${date}: every candidate was skipped by the no-repeat rule (lab-no-candidate). Skips: ${sel.skips.map((s) => `${s.heroId}/${s.mechanic}`).join(', ') || 'none'}.`);
      process.exit(1);
    }
    holds.push(...sel.skips);
    if (args.takeaway) sel.takeaway = { ...sel.takeaway, headline: args.takeaway };
    staleOverride = sel.generatedAt ? eventDay(sel.generatedAt) < date : false;
    // The script is written before rendering (spec section 8), and the
    // build fails if any rating-range figure in it is not one of the
    // selection's verified ratings. The renderer never reads it back.
    fs.mkdirSync(outDir, { recursive: true });
    const script = S.labScript(sel);
    const scriptProblems = S.verifyLabScript(script, sel);
    if (scriptProblems.length) throw new Error(`lab script failed verification: ${scriptProblems.join('; ')}`);
    // The guardrails bind the words that reach the reel, not the
    // script's markdown headings: assert the beat text itself.
    assertClean([...sel.hookLines.map((l) => l.text), sel.takeaway.blackLine, sel.takeaway.headline, ...sel.takeaway.body, sel.mechanicLine].join('\n'), 'lab beat text');
    fs.writeFileSync(path.join(outDir, 'script.md'), script);
    const framesDir = path.join(outDir, 'frames-lab');
    const mp4 = path.join(outDir, '01-lab-reel.mp4');
    const probe = await kit.igLabReel(sel, { out: mp4, framesDir, tag: args.label });
    const caption = checkCaption(S.labCaption({ sel }), 'Follow for tomorrow\'s calls.', 'lab');
    posts.push({
      id: `lab-${tour}`, title: `The Lab - ${sel.hero.name} (${tour.toUpperCase()}) - ${date}`,
      files: [rel(mp4)], caption, media: probe, scriptText: script,
      qaFrames: probe.qaFrames || [],
      note: `Script: script.md in this package; approve the words with the reel. QA frames: ${(probe.qaFrames || []).join(', ') || 'none extracted'}.`,
    });
    // Episode state for the no-repeat rule and tour alternation. Only a
    // completed build records an episode.
    hist.episodes = [...past, { date, heroId: sel.hero.id, mechanic: sel.mechanic, contrastId: sel.contrast.id, tour }];
    fs.mkdirSync(path.dirname(historyPath), { recursive: true });
    fs.writeFileSync(historyPath, JSON.stringify(hist, null, 2));
  }

  // ── THE BRACKET (kept format 1) ─────────────────────────────────────
  if (args.series === 'bracket') {
    const bracketSpec = args.bracketFile ? JSON.parse(fs.readFileSync(args.bracketFile, 'utf8')) : {};
    const results = args.results ? JSON.parse(fs.readFileSync(args.results, 'utf8')) : (bracketSpec.results || null);
    for (const tour of tours) {
      const eventObj = titleOdds.events?.[tour];
      const elo = readTourJson(args.data, tour, 'elo.json', {});
      const sel = eventObj ? K.selectBracket({ eventObj, elo, pairings: bracketSpec.pairings || null, results }) : null;
      if (!sel) { holds.push({ code: 'bracket-no-data', tour }); continue; }
      episode = sel.event;
      const dir = path.join(outDir, tour);
      const cover = path.join(dir, '01-cover.png');
      await kit.igBracketCover(sel, { out: cover, tag: args.label });
      const predCard = path.join(dir, '02-bracket-prediction.png');
      await kit.igBracketCard(sel, { out: predCard, edition: 'prediction', tag: args.label });
      const caption = checkCaption(K.bracketCaption({ sel, record }), 'Enter the bracket.', `bracket ${tour}`);
      posts.push({ id: `bracket-${tour}-prediction`, title: `The Bracket, prediction - ${sel.event} ${tour.toUpperCase()} - champion call ${sel.champion.name}`, files: [rel(cover), rel(predCard)], caption });
      if (sel.tracked) {
        const trackedCard = path.join(dir, '03-bracket-tracked-update.png');
        await kit.igBracketCard(sel, { out: trackedCard, edition: 'tracked', tag: args.label });
        const closer = path.join(dir, '04-closer.png');
        await kit.igBracketCloser(sel, { out: closer, tag: args.label });
        const tCaption = checkCaption(K.bracketTrackedCaption({ sel, record }), 'Enter the bracket.', `bracket tracked ${tour}`);
        posts.push({ id: `bracket-${tour}-tracked`, title: `The Bracket, tracked - ${sel.event} ${tour.toUpperCase()} - ${sel.tracked.callsCorrect} of ${sel.tracked.callsTotal} QF calls right`, files: [rel(trackedCard), rel(closer)], caption: tCaption });
      }
    }
  }

  // ── ONE NUMBER (kept format 2) ──────────────────────────────────────
  if (args.series === 'one-number') {
    const day = args.date || latestPredDay(preds);
    if (!day) { console.error('No predictions in the data - nothing to scan.'); process.exit(1); }
    episode = day;
    const sel = K.selectOneNumber(preds, day, { event: args.event });
    if (!sel) { console.error(`One Number holds for ${day}: no call on the slate (every match is a no-call or the slate is empty).`); process.exit(1); }
    const link = `${args.site}/match/${slugify(sel.name1)}-vs-${slugify(sel.name2)}-${sel.id}`;
    const f = path.join(outDir, '01-one-number.png');
    await kit.igOneNumberStory(sel, { out: f, tag: args.label, link });
    const caption = checkCaption(K.oneNumberCaption({ sel, record: runningRecord(track, day) }), 'Follow for tomorrow\'s calls.', 'one-number');
    posts.push({ id: 'one-number', title: `One Number - ${sel.event} - ${sel.favName} ${Math.round(sel.favProb * 100)}%`, files: [rel(f)], caption, link });
  }

  // ── CLOSEST MATCH POLL (kept format 3) ──────────────────────────────
  if (args.series === 'closest-poll') {
    const day = args.date || latestPredDay(preds);
    if (!day) { console.error('No predictions in the data - nothing to scan.'); process.exit(1); }
    episode = day;
    const sel = K.selectClosestPoll(preds, day, { event: args.event });
    if (!sel) { console.error(`Closest Poll holds for ${day}: no call on the slate.`); process.exit(1); }
    const pf = path.join(outDir, '01-closest-poll.png');
    await kit.igClosestPollStory(sel.poll, { out: pf, tag: args.label });
    const rf = path.join(outDir, '02-closest-reveal.png');
    await kit.igClosestRevealStory(sel.reveal, { out: rf, tag: args.label });
    const caption = checkCaption(K.closestPollCaption({ sel, record: runningRecord(track, day) }), 'Follow for tomorrow\'s calls.', 'closest-poll');
    posts.push({
      id: 'closest-poll', title: `Closest Match Poll - ${sel.reveal.event} - ${sel.reveal.name1} vs ${sel.reveal.name2}`,
      files: [rel(pf), rel(rf)], caption,
      note: 'Story 1 carries no model number by construction (its view has no probability field). The native poll sticker is added at posting time in the slot shown. Story 2 is the reveal and carries the number.',
    });
  }

  // ── THE CLIMB (kept format 4) ───────────────────────────────────────
  if (args.series === 'climb') {
    for (const tour of tours) {
      const history = readTourJson(args.data, tour, 'elo_history.json', {});
      const elo = readTourJson(args.data, tour, 'elo.json', {});
      const sel = K.selectClimb({ history, elo, names: names[tour], ranks: ranks[tour] });
      if (!sel) { holds.push({ code: 'climb-no-climber', tour, note: `no player gained at least ${K.CLIMB_BAR} Elo over the last ${K.CLIMB_WINDOW} matches` }); continue; }
      episode = sel.asOf;
      const dir = path.join(outDir, tour);
      const mp4 = path.join(dir, '01-the-climb.mp4');
      const probe = await kit.igClimbReel({ ...sel, tour }, { out: mp4, framesDir: path.join(dir, 'frames-climb') });
      const caption = checkCaption(K.climbCaption({ sel, record }), 'Follow for tomorrow\'s calls.', `climb ${tour}`);
      posts.push({ id: `climb-${tour}`, title: `The Climb - ${tour.toUpperCase()} - ${sel.name} +${sel.delta}`, files: [rel(mp4)], caption, media: probe });
    }
  }

  // ── ONE PLAYER, ONE FORTNIGHT (kept format 5, FAST) ─────────────────
  if (args.series === 'fortnight') {
    for (const tour of tours) {
      const eventObj = titleOdds.events?.[tour];
      const sel = eventObj ? K.selectFortnight(eventObj) : null;
      if (!sel) { holds.push({ code: 'fortnight-no-data', tour }); continue; }
      episode = `episode ${sel.race.episode}`;
      const dir = path.join(outDir, tour);
      const mp4 = path.join(dir, '01-one-player-one-fortnight.mp4');
      const probe = await kit.igFortnightReel(sel, { out: mp4, framesDir: path.join(dir, 'frames-fortnight') });
      if (probe.seconds < K.FORTNIGHT_TIMING.minSec || probe.seconds > K.FORTNIGHT_TIMING.maxSec) {
        throw new Error(`fortnight ${tour}: runtime ${probe.seconds}s is outside the FAST spec of ${K.FORTNIGHT_TIMING.minSec} to ${K.FORTNIGHT_TIMING.maxSec} seconds`);
      }
      const caption = checkCaption(K.fortnightCaption({ sel }), 'Follow the race.', `fortnight ${tour}`);
      posts.push({ id: `fortnight-${tour}`, title: `One Player, One Fortnight - ${sel.race.event} ${tour.toUpperCase()} - ${sel.featured.name}`, files: [rel(mp4)], caption, media: probe });
    }
  }

  // ── RIVALRY, BY THE NUMBERS (kept format 6, FAST) ───────────────────
  if (args.series === 'rivalry') {
    const h2h = { ...readJson(args.data, 'h2h.json', {}), ...readTourJson(args.data, 'wta', 'h2h.json', {}) };
    const allNames = new Map([...names.atp, ...names.wta]);
    const pair = args.pair ? args.pair.split(':') : null;
    if (pair && pair.length !== 2) throw new Error('--pair must be two player ids joined by a colon, for example sinne:zvere');
    const sel = K.selectRivalry({ track, h2h, names: allNames, preds }, { pair });
    if (!sel) { console.error('Rivalry holds: no pair with five graded meetings and a head to head entry (hold: rivalry-no-pair).'); process.exit(1); }
    episode = `${sel.meetings[0].winnerName} vs ${sel.meetings[0].loserName}`;
    const mp4 = path.join(outDir, '01-rivalry.mp4');
    const probe = await kit.igRivalryReel(sel, { out: mp4, framesDir: path.join(outDir, 'frames-rivalry') });
    const caption = checkCaption(K.rivalryCaption({ sel, record }), 'Follow for tomorrow\'s calls.', 'rivalry');
    posts.push({ id: 'rivalry', title: `Rivalry, by the Numbers - last ${sel.meetings.length} meetings - ends on ${sel.ending.kind === 'h2h' ? 'the head to head' : 'a current pair price'}`, files: [rel(mp4)], caption, media: probe });
  }

  // ── PLAIN EXPLAINER (kept format 7) ─────────────────────────────────
  if (args.series === 'explainer') {
    const day = args.date || latestPredDay(preds);
    const custom = args.conceptJson ? JSON.parse(fs.readFileSync(args.conceptJson, 'utf8')) : null;
    if (custom && !custom.key) custom.key = 'custom';
    const sel = K.selectExplainer({ custom, preds, day, event: args.event });
    holds.push(...sel.holds);
    if (!sel.explainer) {
      console.error(`Explainer holds: ${JSON.stringify(sel.holds)}`);
      process.exit(1);
    }
    episode = sel.explainer.concept;
    const f = path.join(outDir, '01-explainer.png');
    await kit.igExplainerStory(sel.explainer, { out: f, tag: args.label });
    const caption = checkCaption(K.explainerCaption({ sel }), 'Follow for tomorrow\'s calls.', 'explainer');
    posts.push({ id: 'explainer', title: `Plain Explainer - ${sel.explainer.concept}`, files: [rel(f)], caption });
  }

  // ── KNOCKOUT LIVE (kept format 8, v9 standard) ──────────────────────
  if (args.series === 'knockout-live') {
    const allNames = new Map([...names.atp, ...names.wta]);
    const input = {
      take: args.take, winnerId: args.winner, loserId: args.loser,
      winnerName: allNames.get(args.winner) || args.winner || '',
      loserName: allNames.get(args.loser) || args.loser || '',
      score: args.score || '', modelProb: args.modelPct ? Number(args.modelPct) / 100 : null,
      eventLabel: args.event || '', dayLabel: args.dayLabel || '',
    };
    if (!input.eventLabel) input.eventLabel = preds.predictions?.[0]?.event || '';
    if (!input.dayLabel) input.dayLabel = args.date || '';
    const problems = K.validateKnockoutLiveInput(input);
    if (problems.length) {
      for (const p of problems) holds.push({ code: p === 'no-motion-take' ? 'no-motion-take' : 'knockout-live-invalid-input', note: p });
    } else if (!fs.existsSync(args.take)) {
      holds.push({ code: 'no-motion-take', note: `take file not found: ${args.take}` });
    } else {
      const tour = fs.existsSync(path.join(ROOT, 'src', 'assets', 'players-women', `${args.winner}.png`)) ? 'wta' : 'atp';
      const cutout = path.join(ROOT, 'src', 'assets', tour === 'wta' ? 'players-women' : 'players', `${args.winner}.png`);
      if (!fs.existsSync(cutout)) {
        holds.push({ code: 'knockout-live-no-cutout', note: `no repo cutout for winner ${args.winner}` });
      } else {
        const { spawnSync } = require('child_process');
        const mp4 = path.join(outDir, '01-knockout-live.mp4');
        const workDir = path.join(outDir, 'knockout-live-work');
        const res = spawnSync('python3', [path.join(__dirname, 'knockoutLive.py'),
          '--take', args.take, '--winner-cutout', cutout,
          '--winner-name', input.winnerName, '--loser-name', input.loserName,
          '--score', input.score, '--model-pct', String(args.modelPct),
          '--event-label', input.eventLabel, '--day-label', input.dayLabel,
          '--fonts-dir', path.join(__dirname, 'fonts'), '--work-dir', workDir, '--out', mp4],
        { encoding: 'utf8' });
        if (res.status !== 0) {
          holds.push({ code: 'knockout-live-assembly-failed', note: String(res.stderr || res.stdout || '').slice(-400) });
        } else {
          const info = JSON.parse(String(res.stdout).trim().split('\n').pop());
          episode = `${input.winnerName} def. ${input.loserName}`;
          posts.push({
            id: 'knockout-live', title: `Knockout Live (v9 standard) - ${input.winnerName} def. ${input.loserName} ${input.score}`,
            files: [rel(mp4)], caption: null, media: info.probe,
            note: `Assembled from an existing motion take with NO new video generation. v9 standard: gradual ${K.KNOCKOUT_LIVE.fadeFrames} frame smoothstep crossfade at the measured settle offset ${JSON.stringify(info.settleOffset)}, final motion frame pixel-identical to the still: ${info.lastMotionFrameIsStill}. Generation cap in production use: ${K.KNOCKOUT_LIVE.generationCapPerDay} per day; the motion graphics Knockout is the fallback. Stories carry no captions.`,
            assembly: info,
          });
        }
      }
    }
  }

  if (!posts.length) {
    console.error(`Series "${args.series}" produced no posts. Holds: ${JSON.stringify(holds)}`);
    process.exit(1);
  }

  // ── Package files ─────────────────────────────────────────────────────
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    series: args.series, episode, label: args.label || null, event: args.event || null, tour: args.tour || null,
    inputs, stale: staleOverride !== null ? staleOverride : staleFor(typeof episode === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(episode) ? episode : args.date),
    site: args.site, holds, posts,
    approval: 'PENDING - nothing in this package may be posted without the user\'s approval.',
  };
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(manifest, null, 2));
  const md = [
    `# IG series package - ${args.series}${episode ? ` - ${episode}` : ''}${args.label ? ` - ${args.label}` : ''}`,
    '',
    'Approval: PENDING. Nothing here is posted; every post needs the user\'s approval first.',
    ...(manifest.stale ? ['', 'STALE INPUTS: the data files are older than the targeted day. Say so when presenting this package.'] : []),
    ...(holds.length ? ['', 'Holds:', ...holds.map((h) => `- ${h.code}${h.note ? `: ${h.note}` : ''}`)] : []),
    '',
    ...posts.flatMap((p) => [
      `## ${p.title}`,
      '',
      'Files, in posting order:',
      ...p.files.map((f) => `- ${f}`),
      ...(p.note ? ['', p.note] : []),
      ...(p.analystNote ? ['', 'Analyst note (approved with this post):', '', '```json', JSON.stringify(p.analystNote, null, 2), '```'] : []),
      ...(p.scriptText ? ['', 'Script (approve the words with this post):', '', '```', p.scriptText.trimEnd(), '```'] : []),
      '',
      ...(p.caption ? ['Caption:', '', '```', p.caption, '```', ''] : []),
      ...(p.x ? ['X variant:', '', '```', p.x, '```', ''] : []),
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'captions.md'), md);
  fs.writeFileSync(path.join(outDir, 'README.txt'), [
    `SMASH Instagram series package: ${args.series}${args.label ? ` (${args.label})` : ''}.`,
    'Generated by data-pipeline/buildIgSeries.js from public/data.',
    'Contains cards, stories, or reels in posting order plus one caption draft per post.',
    '',
    'APPROVAL GATE: nothing in this package may be posted without the',
    'user\'s explicit approval of the final post. No exceptions.',
    '',
  ].join('\n'));
  console.log(`Series package "${args.series}": ${posts.map((p) => `${p.id} (${p.files.length} files)`).join(', ')} -> ${outDir}`);
  if (holds.length) console.log(`Holds: ${holds.map((h) => h.code).join(', ')}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { parseArgs, SERIES };
