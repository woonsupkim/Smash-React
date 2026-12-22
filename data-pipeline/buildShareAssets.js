/**
 * Shareable social assets - public/data/share/*.png + manifest.json.
 *
 * Categories, regenerated after every data refresh. This list was two layers
 * long and named files that no longer exist for years - it is now the whole
 * set, because the top of this file is where anyone looks for the map.
 *
 * ONE MESSAGE PER CARD is the rule. A card carrying two numbers buries one of
 * them. The money cards that once paired a record with its return (day money,
 * week money, the $10 test, the live plan, the parlay card, week best, and
 * the settled weekly plan) were retired in Dec 2026: the kit states the
 * record, never what a stake on it paid.
 *
 * DAILY - today's data:
 *   title-odds-{tour}.png  championship race / champion card
 *   results.png            yesterday's record, misses included, no-calls out
 *   todays-calls.png       the day's locked calls (absent when we call none)
 *   match-N.png            one card per locked upcoming pick
 *
 * MOMENTS - the disagreement, which is what an upset actually is:
 *   upset-call.png         our pick is NOT the market's favourite
 *   milestone / perfect-day / streak
 *
 * MISSES - owning the ones we got wrong:
 *   autopsy.png            a seed falls, and who saw it coming
 *
 * WEEKLY:
 *   weekly.png             the week's record
 *
 * EDGE - us against the market:
 *   edge-split.png         the split record
 *   edge-forward.png       a pending split (needs a future disagreement)
 *
 * DRAW:
 *   draw-road-{tour}.png   the road to the title
 *   draw-path-{tour}.png   round-by-round survival
 *   pool-promo.png         simulate the whole draw
 *
 * PROMO - evergreen brand:
 *   proof.png (+45/banner) the season receipts vs the bookies
 *   how-it-works-N.png     3-slide explainer carousel (live numbers)
 *   no-call.png            the restraint: the matches we decline
 *   hot-streak-{tour}.png  hottest player on tour right now
 *
 * HYPE - pre-slam build-up:
 *   hype-countdown / hype-surface / hype-favorites-{tour} / hype-story
 *   hype-cutoff.png        the surface where we call the least
 *
 * Photo cards use the "big-league promo" treatment: a darkened stadium shot
 * as the background, player cutouts with offset sticker outlines, stacked
 * left-aligned headlines, and a CTA-style bottom bar.
 *
 * manifest.json lists every asset with format, category, and a ready caption.
 *
 * IG CAROUSELS: the portrait (1080x1350) carousel-native layouts for the
 * three daily pillars (calls / receipts / the edge) live at the bottom of
 * this file (igCallsCover, igMatchCard, igReceiptsCover, igReceiptCard,
 * igRecordCloser, igScoreboardCard, igOddsMovementCard). They are driven
 * by buildIgPackage.js, not by the daily run() - see that script and
 * lib/igPackage.js for selection, captions, and guardrails.
 *
 * Requires sharp (installed on the fly in CI; a local file lock prevents
 * adding it to package.json). Fonts: Barlow Condensed / Arial Narrow /
 * DejaVu Sans Condensed (CI installs fonts-dejavu-extra), else plain
 * DejaVu Sans. Every text element is sized via fitFS against DejaVu Sans
 * metrics (the widest possible fallback), so a missing font can shrink
 * type slightly but can never overflow the canvas or a photo panel.
 *
 * Usage: node buildShareAssets.js
 */
const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');
const { nextSlam } = require('./lib/slamCalendar');
const { rowNoCall, ledgerNoCall, thresholdFor, TABLE: CUTOFFS } = require('./lib/noCall');

let sharp;
try {
  sharp = require('sharp');
} catch {
  console.error('sharp is not installed. Run `npm install --no-save sharp` (CI does this automatically), or set NODE_PATH to a node_modules that has it.');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const OUT = path.join(DATA, 'share');

// Deployed-call accessors for graded track-record rows: the pick made by
// the best engine for that match's tour x surface (annotated by
// buildTrackRecord), with a Smart Blend fallback for rows that predate the
// annotation. Every "we called it" claim on a card grades these.
const pickCorrect = (m) => (m.pickCorrect != null ? m.pickCorrect : m.smashCorrect);
const pickFav = (m) => m.pickFavorite || m.smashFavorite;
const pickProbP1 = (m) => (m.pickProbP1 != null ? m.pickProbP1 : m.smashProbP1);
const pickFavProb = (m) => Math.max(pickProbP1(m), 1 - pickProbP1(m));

// "UPSET PICK" means the model backs a materially worse-ranked player, not
// merely one ranking place back. Same test as buildDailyScorecard.js - the
// cards and the site must never disagree about what an upset is.
const UPSET_RATIO = 2, UPSET_MIN_GAP = 10;
const isUpsetPick = (favRank, oppRank) =>
  !!favRank && !!oppRank && favRank >= oppRank * UPSET_RATIO && favRank - oppRank >= UPSET_MIN_GAP;

// An UPSET is a disagreement with the market, not a gap in the rankings.
//
// Ranking distance says a lower-ranked player is expected to lose, which the
// market already knows and has already priced. It carries no information about
// us. What makes a call an upset in the sense that matters here is that OUR
// pick is not the bookmakers' favourite: we are on the longer ticket, so if we
// are right about the match we get paid more than the risk we actually took.
// That gap is the entire thesis, and it is the only version of "upset" worth
// putting on a card.
//
// Takes a ledger row (lockOdd1/lockOdd2 + favorite) and vig-strips both sides,
// so the comparison is like-for-like rather than against a padded price.
function marketDisagrees(p) {
  if (!(p.lockOdd1 > 1) || !(p.lockOdd2 > 1) || !p.favorite) return false;
  const q1 = 1 / p.lockOdd1, q2 = 1 / p.lockOdd2;
  const ourShare = (p.favorite === p.p1 ? q1 : q2) / (q1 + q2);
  return ourShare < 0.5;
}
// The price we are on, and what the market implies for that same player.
const ourPrice = (p) => Number(p.favorite === p.p1 ? p.lockOdd1 : p.lockOdd2);
function marketProbOfOurPick(p) {
  const q1 = 1 / p.lockOdd1, q2 = 1 / p.lockOdd2;
  return (p.favorite === p.p1 ? q1 : q2) / (q1 + q2);
}
// The reference stake the upset card prices its return against. It is the
// last money figure left in the kit after the Dec 2026 retirement of the
// money cards; it survives only inside that one stat and its caption.
const STAKE = 10;
const SQ = 1080;
const ST_W = 1080, ST_H = 1920;
const MAX_MATCH_CARDS = 8;
const SEASON_YEAR = new Date().getUTCFullYear();

// ════════════════════════════════════════════════════════════════════════════
// SMASH 2.0 design system: vector type (fontkit) + a layered "stage".
//
// Text is shaped by fontkit and emitted as SVG <path> outlines, so cards are
// pixel-identical on any machine (no dependence on which fonts the renderer
// happens to have) and every string has an exact width for layout. The type
// system: Anton (heavy condensed hero), Bebas Neue (kickers), Archivo Black
// (labels/wordmark/chips), Barlow (body/data). All SIL OFL, committed under
// data-pipeline/fonts/.
// ════════════════════════════════════════════════════════════════════════════
const fontkit = require('fontkit');
const FONT_DIR = path.join(__dirname, 'fonts');
const FK = {
  anton: fontkit.openSync(path.join(FONT_DIR, 'Anton-Regular.ttf')),
  bebas: fontkit.openSync(path.join(FONT_DIR, 'BebasNeue-Regular.ttf')),
  black: fontkit.openSync(path.join(FONT_DIR, 'ArchivoBlack-Regular.ttf')),
  body: fontkit.openSync(path.join(FONT_DIR, 'Barlow-SemiBold.ttf')),
  bodyMed: fontkit.openSync(path.join(FONT_DIR, 'Barlow-Medium.ttf')),
};
// Width of a shaped string in px (includes kerning; tracking = extra px/gap).
function measureT(fk, text, size, tracking = 0) {
  const f = FK[fk], run = f.layout(String(text));
  return run.positions.reduce((s, p) => s + p.xAdvance, 0) * size / f.unitsPerEm + tracking * Math.max(0, run.glyphs.length - 1);
}
// Text as one combined vector <path>. anchor start|middle|end; skew deg slant.
function T(fk, text, x, y, size, { anchor = 'start', tracking = 0, fill = '#fff', opacity = 1, skew = 0 } = {}) {
  const f = FK[fk], scale = size / f.unitsPerEm, run = f.layout(String(text));
  const width = run.positions.reduce((s, p) => s + p.xAdvance, 0) * scale + tracking * Math.max(0, run.glyphs.length - 1);
  let penX = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x, d = '';
  run.glyphs.forEach((g, i) => {
    const p = run.positions[i];
    d += g.path.scale(scale, -scale).translate(penX + p.xOffset * scale, y - p.yOffset * scale).toSVG();
    penX += p.xAdvance * scale + tracking;
  });
  // Anchor the italic slant at the baseline (plain skewX shears about y=0, so a
  // slanted word low on the canvas would drift far left of its measured x).
  const sk = skew ? ` transform="translate(${(-Math.tan(skew * Math.PI / 180) * y).toFixed(2)} 0) skewX(${skew})"` : '';
  return { svg: `<path d="${d}" fill="${fill}" fill-opacity="${opacity}"${sk}/>`, width };
}
// Largest size <= size that keeps the string within maxW.
const fitT = (fk, text, size, maxW, tracking = 0) => {
  const w = measureT(fk, text, size, tracking);
  return w <= maxW ? size : Math.max(10, Math.floor(size * maxW / w));
};

// ── Palette: Indigo default, per-slam overrides ─────────────────────────────
const C_WHITE = '#ffffff', C_MUTE = '#93a6c0', C_FAINT = 'rgba(255,255,255,0.5)';
const INK_INDIGO = ['#1a1640', '#0d0a22', '#060413']; // [mid, base, deep]
// Semantic accent swaps on the shared indigo ink (content colour-coding).
const PAL = {
  calls: { key: '#c8ff2e', sub: '#9b7bff', ink: INK_INDIGO, name: 'calls' },       // lime + violet
  receipts: { key: '#ffc24b', sub: '#c8ff2e', ink: INK_INDIGO, name: 'receipts' },  // gold + lime
  edge: { key: '#31e1ff', sub: '#c8ff2e', ink: INK_INDIGO, name: 'edge' },          // cyan + lime
  upset: { key: '#ff2e7e', sub: '#ffc24b', ink: INK_INDIGO, name: 'upset' },        // magenta + gold
};
// Grand slams get their own identity so a card FEELS like that event.
const SLAM_PAL = {
  'Australian Open': { key: '#3d9bff', sub: '#c8ff2e', ink: ['#0d2a5c', '#06152e', '#030a17'], name: 'ao' },
  'Roland Garros': { key: '#ff7a3d', sub: '#ffd98a', ink: ['#3a1c10', '#1d0d06', '#0e0603'], name: 'rg' },
  'French Open': { key: '#ff7a3d', sub: '#ffd98a', ink: ['#3a1c10', '#1d0d06', '#0e0603'], name: 'rg' },
  'Wimbledon': { key: '#3ddc84', sub: '#b06bff', ink: ['#221a3f', '#0e0b1f', '#060411'], name: 'wb' },
  'US Open': { key: '#4a90ff', sub: '#ffd54a', ink: ['#0b2a6b', '#04122e', '#020a17'], name: 'us' },
};
// kind is the semantic role for non-slam cards ('calls' default).
const paletteFor = (eventName, kind = 'calls') => SLAM_PAL[eventName] || PAL[kind] || PAL.calls;

// ── Stage: layered background (defs + fills + geometry + texture) ────────────
function sDefs(a) {
  const [mid, base, deep] = a.ink;
  return `
  <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${mid}"/><stop offset="0.5" stop-color="${base}"/><stop offset="1" stop-color="${deep}"/></linearGradient>
  <radialGradient id="bloom" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${a.key}" stop-opacity="0.18"/><stop offset="1" stop-color="${a.key}" stop-opacity="0"/></radialGradient>
  <radialGradient id="bloom2" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${a.sub}" stop-opacity="0.14"/><stop offset="1" stop-color="${a.sub}" stop-opacity="0"/></radialGradient>
  <radialGradient id="vig" cx="0.5" cy="0.4" r="0.9"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/></radialGradient>
  <linearGradient id="keyGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${a.key}"/><stop offset="1" stop-color="${a.sub}"/></linearGradient>
  <pattern id="halftone" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.2" fill="${a.key}" fill-opacity="0.5"/></pattern>
  <filter id="glow" x="-45%" y="-45%" width="190%" height="190%"><feGaussianBlur stdDeviation="11"/></filter>
  <filter id="pglow" x="-35%" y="-35%" width="170%" height="170%"><feGaussianBlur stdDeviation="26"/></filter>`;
}
function sStage(a, w, h, { ghost = null } = {}) {
  return `
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <ellipse cx="${w * 0.22}" cy="${h * 0.15}" rx="${w * 0.62}" ry="${h * 0.46}" fill="url(#bloom)"/>
  <ellipse cx="${w * 0.9}" cy="${h * 0.92}" rx="${w * 0.52}" ry="${h * 0.4}" fill="url(#bloom2)"/>
  <g stroke="#ffffff" stroke-opacity="0.04" stroke-width="2.5" fill="none"><rect x="${w * 0.52}" y="${h * 0.12}" width="${w * 0.44}" height="${h * 0.74}"/><line x1="${w * 0.52}" y1="${h * 0.49}" x2="${w * 0.96}" y2="${h * 0.49}"/></g>
  <polygon points="${w},0 ${w},${h * 0.28} ${w * 0.66},0" fill="${a.key}" fill-opacity="0.08"/>
  <polygon points="${w},0 ${w},${h * 0.09} ${w * 0.84},0" fill="${a.key}"/>
  <g transform="rotate(-8 0 ${h * 0.72})"><rect x="-20" y="${h * 0.64}" width="${w * 0.32}" height="${h * 0.4}" fill="url(#halftone)" opacity="0.5"/></g>
  ${ghost ? T('anton', ghost, w / 2, h + 46, Math.min(w * 0.52, 560), { anchor: 'middle', fill: '#fff', opacity: 0.035 }).svg : ''}
  <rect width="${w}" height="${h}" fill="url(#vig)"/>`;
}
// Brand tick + wordmark left; context kicker right.
function sMast(w, kicker, a, { tour = null } = {}) {
  const tagW = tour ? 94 : 0;
  // Cap the kicker so it can never run left into the SMASH wordmark (~x230).
  const k = fitT('black', kicker.toUpperCase(), 25, w - 320 - tagW, 3);
  const tourTag = tour ? `<rect x="${w - 60 - 84}" y="52" width="84" height="44" rx="10" fill="${tour === 'wta' ? '#ff2e7e' : '#31e1ff'}"/>${T('black', tour.toUpperCase(), w - 60 - 42, 82, 22, { anchor: 'middle', fill: '#fff', tracking: 1 }).svg}` : '';
  return `
  <circle cx="62" cy="70" r="10" fill="${a.key}"/>${T('black', 'SMASH', 84, 82, 36, { fill: C_WHITE, tracking: 2 }).svg}
  ${T('black', kicker.toUpperCase(), w - 60 - tagW - (tour ? 14 : 0), 80, k, { anchor: 'end', fill: a.key, tracking: 3 }).svg}
  ${tourTag}
  <rect x="60" y="100" width="${w - 120}" height="2" fill="#ffffff" fill-opacity="0.1"/>`;
}
// Bold accent slab at the bottom - the brand signature CTA bar.
function sBar(w, h, text, a, { sub = 'EVERY CALL PUBLIC · GRADED DAILY' } = {}) {
  const barY = h - 150, tw = fitT('anton', text, 62, w - 130);
  // The sub-line is fitted too. It used to render at a fixed 19px with no
  // measurement, so it fitted only because every caller happened to pass
  // something short; the first longer one ("...SETTLED AT THE PRICE STAMPED
  // BEFORE PLAY · NOT BETTING ADVICE") ran off the right edge of the card and
  // cut the disclaimer in half. Tracking is passed as the 5th argument -
  // omitting it under-measures and is how a caption overflowed here before.
  const sw = fitT('black', sub, 19, w - 130, 2);
  return `
  <polygon points="0,${barY + 20} ${w},${barY - 20} ${w},${h} 0,${h}" fill="url(#keyGrad)"/>
  <polygon points="0,${barY + 20} ${w},${barY - 20} ${w},${barY - 8} 0,${barY + 32}" fill="#ffffff" fill-opacity="0.28"/>
  ${T('anton', text, 60, barY + 86, tw, { fill: a.ink[2] }).svg}
  ${T('black', sub, 62, barY + 122, sw, { fill: 'rgba(0,0,0,0.68)', tracking: 2 }).svg}`;
}
// Glass stat chip centered at cx, shrinking to stay within maxW.
function sChip(cx, y, text, a, maxW = 820) {
  const fs = fitT('black', text, 26, maxW - 64, 2), w = measureT('black', text, fs, 2) + 64;
  return `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="58" rx="14" fill="rgba(255,255,255,0.06)" stroke="${a.key}" stroke-width="2"/>${T('black', text, cx, y + 39, fs, { anchor: 'middle', fill: a.key, tracking: 2 }).svg}`;
}
// Name plate pill centered at cx, text baseline at y.
function sPlate(cx, y, text, color, filled, deep) {
  const fs = 26, w = measureT('black', text, fs, 1) + 44;
  return `<rect x="${cx - w / 2}" y="${y - 34}" width="${w}" height="48" rx="24" fill="${filled ? color : 'rgba(6,9,16,0.82)'}" stroke="${color}" stroke-width="3"/>${T('black', text, cx, y, fs, { anchor: 'middle', fill: filled ? deep : color, tracking: 1 }).svg}`;
}
// Label-left / value-right comparison row with an underline (edge + autopsy).
function statRow(y, label, txt, color = C_WHITE) {
  return `
    ${T('black', label, 140, y, 24, { fill: 'rgba(255,255,255,0.55)', tracking: 3 }).svg}
    ${T('anton', txt, SQ - 140, y, fitT('anton', txt, 44, 520), { anchor: 'end', fill: color }).svg}
    <line x1="140" y1="${y + 24}" x2="${SQ - 140}" y2="${y + 24}" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`;
}

// Up/down delta chip drawn as SVG triangles (the display fonts have no ▲/▼).
// Right-anchored at xRight; number sits at the row's y+28.
function deltaTag(xRight, yTop, delta) {
  const col = delta > 0 ? '#3ddc84' : '#ff5c5c';
  const num = String(Math.abs(delta));
  const triR = xRight - measureT('black', num, 30) - 12, triL = triR - 22;
  const tri = delta > 0
    ? `<polygon points="${triL},${yTop + 26} ${triR},${yTop + 26} ${(triL + triR) / 2},${yTop + 4}" fill="${col}"/>`
    : `<polygon points="${triL},${yTop + 4} ${triR},${yTop + 4} ${(triL + triR) / 2},${yTop + 26}" fill="${col}"/>`;
  return `${tri}${T('black', num, xRight, yTop + 28, 30, { anchor: 'end', fill: col }).svg}`;
}

// Photo panel with a "spotlight" treatment that signals the model's pick:
//   'winner' -> graded natural COLOUR (pops)
//   'loser'  -> cool desaturated mono (filtered down)
//   'base'   -> neutral cool duotone (poll / no revealed pick)
// Rounded corners + a bottom shade so the name plate always sits on darkness.
async function duoPanel(file, w, h, mode = 'base', radius = 28) {
  const src = sharp(file).resize(w, h, { fit: 'cover', position: 'top' });
  let body;
  if (mode === 'winner') {
    body = await src.modulate({ brightness: 1.06, saturation: 1.12 }).linear(1.08, -8).png().toBuffer();
  } else {
    const [tint, bg, lin, bright] = mode === 'loser'
      ? ['#c9c9d2', '#0a0a12', [0.95, -18], 0.9]   // desaturated, darker
      : ['#fdf1df', '#0c1524', [1.06, -6], 1];      // neutral duotone
    const gray = await src.grayscale().normalise().linear(lin[0], lin[1]).modulate({ brightness: bright }).toBuffer();
    const hi = await sharp(gray).tint(tint).toBuffer();
    body = await sharp({ create: { width: w, height: h, channels: 3, background: bg } }).composite([{ input: hi, blend: 'screen' }]).png().toBuffer();
  }
  const shade = Buffer.from(`<svg width="${w}" height="${h}"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#04070e" stop-opacity="0.85"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#s)"/></svg>`);
  const mask = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${radius}" fill="#fff"/></svg>`);
  return sharp(body).composite([{ input: shade, blend: 'over' }, { input: mask, blend: 'dest-in' }]).png().toBuffer();
}
// Full-bleed duotone stadium, graded into the indigo ink so the photo cards
// sit in the same world as the typographic ones (highlights lean violet, not
// the neutral blue that reads green under a lime glow).
async function duoStage(surfaceKey, w, h) {
  const f = path.join(ROOT, 'src', 'assets', STADIUMS[surfaceKey] || STADIUMS.brand);
  const gray = await sharp(f).resize(w, h, { fit: 'cover' }).grayscale().normalise().linear(0.9, -4).blur(1.2).toBuffer();
  const hi = await sharp(gray).tint('#d7ccf6').toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: '#0a0818' } }).composite([{ input: hi, blend: 'screen' }]).png().toBuffer();
}

// ── Design tokens ──────────────────────────────────────────────────────────
const D = 'Barlow Condensed, Arial Narrow, DejaVu Sans Condensed, DejaVu Sans, sans-serif';
const U = 'DejaVu Sans, Arial, Helvetica, sans-serif';
const LIME = '#c6ff1c';
const INK = '#0c0f14';
const POS = '#4caf7d';
const NEG = '#ff5c5c';
const AMBER = '#ffb74d';

const THEMES = {
  clay:  { top: '#5b2410', bottom: '#1c0903', accent: '#ff7a52' },
  grass: { top: '#163a22', bottom: '#06140b', accent: '#3ddc84' },
  hard:  { top: '#103061', bottom: '#040c1e', accent: '#6f9dff' },
  brand: { top: '#171c28', bottom: '#07090d', accent: LIME },
};
const theme = (s) => THEMES[s] || THEMES.hard;

// Event identity: the slams get their own palette so a US Open card FEELS
// like the US Open, not just "a hard court". Unknown events (Masters etc.)
// fall back to their surface theme.
const EVENT_THEMES = {
  'Australian Open': { top: '#0e3f8c', bottom: '#04102a', accent: '#6f9dff' },
  'French Open':     { top: '#7a3315', bottom: '#1c0903', accent: '#ff7a52' },
  'Wimbledon':       { top: '#2d1f57', bottom: '#0a1a0d', accent: '#3ddc84' },
  'US Open':         { top: '#0b2a6b', bottom: '#040c1e', accent: '#ffd54a' },
};
const eventTheme = (eventName, surfaceKey) => EVENT_THEMES[eventName] || theme(surfaceKey);

// Metallic gold for champion / milestone moments (lime is for calls; gold
// is for trophies).
const GOLD = '#e9c96b';
const goldGrad = (id = 'gold') => `
  <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#f6e2a2"/><stop offset="0.5" stop-color="${GOLD}"/><stop offset="1" stop-color="#b98f2f"/>
  </linearGradient>`;
// Holographic foil for the trading-card frame.
const foilGrad = (id = 'foil') => `
  <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#7ee8fa"/><stop offset="0.35" stop-color="${LIME}"/>
    <stop offset="0.65" stop-color="#e9c96b"/><stop offset="1" stop-color="#c77dff"/>
  </linearGradient>`;

// Hero numeral: tight tracking plus an offset outlined ghost twin behind it,
// the signature treatment every big stat shares.
const heroNum = (x, y, text, size, fill, anchor = 'middle', maxW = null) => {
  const s = maxW ? fitFS(text, size, maxW) : size;
  return `
  <text x="${x + 9}" y="${y + 9}" text-anchor="${anchor}" font-family="${D}" font-size="${s}" font-weight="800" letter-spacing="-0.02em" fill="none" stroke="rgba(255,255,255,0.13)" stroke-width="2">${esc(text)}</text>
  <text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${D}" font-size="${s}" font-weight="800" letter-spacing="-0.02em" fill="${fill}">${esc(text)}</text>`;
};

// ── Film grain: one deterministic RGBA noise tile, composited over every
// card with 'overlay' - the single cheapest "premium" upgrade there is.
let GRAIN_TILE = null;
async function grainTile() {
  if (GRAIN_TILE) return GRAIN_TILE;
  const S = 256;
  const px = Buffer.alloc(S * S * 4);
  let seed = 987654321;
  for (let i = 0; i < S * S; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const g = seed % 256;
    px[i * 4] = g; px[i * 4 + 1] = g; px[i * 4 + 2] = g; px[i * 4 + 3] = 15;
  }
  GRAIN_TILE = await sharp(px, { raw: { width: S, height: S, channels: 4 } }).png().toBuffer();
  return GRAIN_TILE;
}

const STADIUMS = {
  clay: 'bracket-clay.jpg',
  grass: 'bracket-grass.jpg',
  hard: 'bracket-hard.jpg',
  brand: 'smash1.jpg',
};

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const last = (n) => String(n || '').trim().split(' ').pop();
const pctTxt = (p) => `${Math.round(p * 100)}%`;
// Formatted at the VENUE, not on the build machine. Without a timeZone this
// printed whatever zone the builder ran in, so a 02:30Z night session read
// "Sep 1" for a local rebuild in New York and "Sep 2" for CI in UTC - and the
// story cards were selected on one and captioned with the other.
const fmtDate = (iso) => fmtEventDate(iso, { month: 'short', day: 'numeric' });

// "Yesterday", said only when it is true - see lib/recapDay.js for why the
// three recap cards must not each pick their own last day.
const { recapDay } = require('./lib/recapDay');
const { eventDay, todayEvent, fmtEventDate } = require('./lib/eventDay');
// Winner backing (exp(-logLoss) as a percentage) is the only form of the
// scoreboard metric these audience-facing cards print - see lib/igPackage.
// The Calls match card's digit size comes from the same lib: a card with
// a hook sub line sets its giant number smaller so the digits clear the
// line instead of covering it - see matchDigitSize in lib/igPackage.
const { winnerBackingPct, matchDigitSize } = require('./lib/igPackage');

const SITE = (process.env.SITE_URL || 'https://smash-react.vercel.app').replace(/\/$/, '');
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const matchLink = (p) => `${SITE}/match/${slugify(p.name1)}-vs-${slugify(p.name2)}-${p.id}`;
const todayLink = () => `${SITE}/today`;

// ── Width-safe typography ──────────────────────────────────────────────────
// The font that actually renders these cards is whatever the machine has:
// Barlow Condensed when installed, plain DejaVu Sans when not. DejaVu is by
// far the widest face in the chain, so every layout measures against DejaVu
// metrics: a substituted font can only render NARROWER than planned, never
// spill off the canvas or under a photo panel. Per-glyph advance widths in
// em, rounded up (overestimating shrinks text a little; underestimating
// truncates it).
const CHAR_EM = (ch) => {
  if (ch === ' ') return 0.36;
  if (/[WM@%&]/.test(ch)) return 1.05;
  if (/[mw]/.test(ch)) return 0.98;
  if (/[A-Z0-9$#?]/.test(ch)) return 0.78;
  if (/[a-z]/.test(ch)) return 0.6;
  if (/[.,:;!'’|()[\]]/.test(ch)) return 0.38;
  if (/[·\-–_/]/.test(ch)) return 0.52;
  return 0.85;
};
const emW = (s) => [...String(s ?? '')].reduce((w, ch) => w + CHAR_EM(ch), 0);
// Estimated pixel width at font-size fs (+ letter-spacing in px).
const textWpx = (s, fs, ls = 0) => emW(s) * fs + Math.max(0, String(s ?? '').length - 1) * ls;
// Largest font size <= fs that keeps s inside maxW. Measure the PLAIN text
// (before esc/tspan markup).
const fitFS = (s, fs, maxW, ls = 0) => {
  const em = emW(s);
  if (!em) return fs;
  const spacing = Math.max(0, String(s).length - 1) * ls;
  if (em * fs + spacing <= maxW) return fs;
  return Math.max(12, Math.floor((maxW - spacing) / em));
};

// Split a short headline into two stacked lines at the middle word.
function splitHeadline(s) {
  const words = s.split(' ');
  if (words.length < 2) return [s, null];
  const cut = Math.ceil(words.length / 2);
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
}

// ── Chrome for TYPOGRAPHIC cards (gradient + court + ghost + vignette) ─────
function chrome(w, h, t, { ghost = null, ghostY = null, ghostSize = null } = {}) {
  // Width-aware ghost sizing: the watermark word must live INSIDE the
  // canvas, not bleed off both edges, whichever font actually renders it.
  const gsRaw = ghostSize || Math.min(w * 0.62, 660);
  const gs = ghost ? fitFS(ghost, gsRaw, w * 0.94) : gsRaw;
  const open = `
<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${t.top}"/>
      <stop offset="1" stop-color="${t.bottom}"/>
    </linearGradient>
    <radialGradient id="vig" cx="0.5" cy="0.42" r="0.85">
      <stop offset="0.55" stop-color="#000000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.5"/>
    </radialGradient>
    <radialGradient id="spot" cx="0.5" cy="0.42" r="0.55">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.10"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowL" cx="0.26" cy="0.44" r="0.42">
      <stop offset="0" stop-color="${LIME}" stop-opacity="0.30"/>
      <stop offset="1" stop-color="${LIME}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowR" cx="0.74" cy="0.44" r="0.42">
      <stop offset="0" stop-color="${LIME}" stop-opacity="0.30"/>
      <stop offset="1" stop-color="${LIME}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <g stroke="#ffffff" stroke-opacity="0.05" stroke-width="3" fill="none">
    <rect x="${w * 0.09}" y="${h * 0.16}" width="${w * 0.82}" height="${h * 0.68}"/>
    <line x1="${w * 0.09}" y1="${h * 0.5}" x2="${w * 0.91}" y2="${h * 0.5}"/>
    <line x1="${w / 2}" y1="${h * 0.16}" x2="${w / 2}" y2="${h * 0.84}"/>
  </g>
  <rect width="${w}" height="${h}" fill="url(#spot)"/>
  ${ghost ? `<text x="${w / 2}" y="${ghostY || h * 0.58}" text-anchor="middle" font-family="${D}" font-size="${gs}" font-weight="800" fill="#ffffff" fill-opacity="0.05">${esc(ghost)}</text>` : ''}
  <rect width="${w}" height="${h}" fill="url(#vig)"/>
  <rect width="${w}" height="10" fill="${LIME}"/>
  <polygon points="${w - 170},0 ${w},0 ${w},170" fill="${LIME}" opacity="0.14"/>
  <polygon points="${w - 90},0 ${w},0 ${w},90" fill="${LIME}"/>`;
  const close = `
  <line x1="60" y1="${h - 108}" x2="${w - 60}" y2="${h - 108}" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>
  <circle cx="70" cy="${h - 58}" r="9" fill="${LIME}"/>
  <text x="92" y="${h - 46}" font-family="${D}" font-size="40" font-weight="800" letter-spacing="2" fill="#ffffff">SMASH</text>
  <text x="${w - 60}" y="${h - 46}" text-anchor="end" font-family="${U}" font-size="21" fill="rgba(255,255,255,0.55)">every call public · graded daily</text>
</svg>`;
  return { open, close };
}

function eyebrow(w, y, text, color) {
  const up = text.toUpperCase();
  // Long kickers (event + tagline) shrink to fit; short ones keep 27px.
  const fs2 = fitFS(up, 27, w - 220, 6);
  const approx = textWpx(up, fs2, 6) + 40;
  return `
  <rect x="${w / 2 - approx / 2 - 34}" y="${y - 20}" width="16" height="16" fill="${color}"/>
  <text x="${w / 2 + 12}" y="${y - 5}" text-anchor="middle" font-family="${U}" font-size="${fs2}" font-weight="700" letter-spacing="6" fill="${color}">${esc(up)}</text>`;
}

// maxW (optional) caps the whole pill's width: the text shrinks to keep the
// pill inside its column (photo panels hand their own width here).
function pill(cx, y, text, color, filled = false, maxW = null) {
  const fs2 = maxW ? fitFS(text, 26, maxW - 50, 2) : 26;
  const w = Math.ceil(textWpx(text, fs2, 2)) + 50;
  return `
  <rect x="${cx - w / 2}" y="${y}" width="${w}" height="52" rx="26" fill="${filled ? color : 'rgba(0,0,0,0.45)'}" stroke="${color}" stroke-width="3"/>
  <text x="${cx}" y="${y + 36}" text-anchor="middle" font-family="${U}" font-size="${fs2}" font-weight="800" letter-spacing="2" fill="${filled ? INK : color}">${esc(text)}</text>`;
}

// Small filled tag, left-anchored (photo-card flag style).
function tag(x, y, text, color) {
  const w = Math.ceil(textWpx(text, 23, 2)) + 40;
  return {
    svg: `
  <rect x="${x}" y="${y}" width="${w}" height="46" fill="${color}"/>
  <text x="${x + w / 2}" y="${y + 32}" text-anchor="middle" font-family="${U}" font-size="23" font-weight="800" letter-spacing="2" fill="${INK}">${esc(text)}</text>`,
    w,
  };
}

// Soft ambient glow behind a photo panel (replaces hard offset shadows with
// stage lighting). Unique id per use.
const glowSpot = (id, cx, cy, r, color, op = 0.2) => `
  <defs><radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="${color}" stop-opacity="${op}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
  </radialGradient></defs>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`;

function verdict(favProb, isUpset) {
  if (isUpset) return { headline: 'UPSET ALERT', sub: 'The model defies the rankings' };
  if (favProb < 0.55) return { headline: 'COIN-FLIP CLASSIC', sub: 'Flip a coin. Seriously.' };
  if (favProb < 0.60) return { headline: 'TOO CLOSE TO CALL', sub: 'Somebody leaves heartbroken' };
  if (favProb >= 0.75) return { headline: 'STATEMENT INCOMING', sub: 'The numbers are not shy about this one' };
  return { headline: 'CLEAR FAVORITE', sub: 'The stats picked a side' };
}

// ── Photos + photo-card infrastructure ─────────────────────────────────────
function photoPath(tour, id) {
  const dir = tour === 'wta' ? 'players-women' : 'players';
  const p = path.join(ROOT, 'src', 'assets', dir, `${id}.png`);
  return fs.existsSync(p) ? p : path.join(ROOT, 'src', 'assets', 'player-default.png');
}

async function circlePhoto(file, d) {
  const mask = Buffer.from(`<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="#fff"/></svg>`);
  return sharp(file)
    .resize(d, d, { fit: 'cover', position: 'top' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

// Darkened stadium shot as a full-bleed background.
async function stadiumBg(surfaceKey, w, h) {
  const f = path.join(ROOT, 'src', 'assets', STADIUMS[surfaceKey] || STADIUMS.brand);
  return sharp(f)
    .resize(w, h, { fit: 'cover' })
    .modulate({ brightness: 0.52, saturation: 0.85 })
    .blur(1.4)
    .png()
    .toBuffer();
}

// Sticker-style cutout: the silhouette gets offset colored outline layers
// behind it (the die-cut look from big-league sports promos). Falls back to
// the bare photo when the source has no real transparency.
async function stickerCutout(file, targetW, outlines = [], { dim = 1 } = {}) {
  let ph = sharp(file).resize({ width: targetW });
  if (dim !== 1) ph = ph.modulate({ brightness: dim });
  const photo = await ph.png().toBuffer();
  const meta = await sharp(photo).metadata();
  const alphaStats = await sharp(photo).ensureAlpha().extractChannel('alpha').stats();
  const isCutout = alphaStats.channels[0].mean < 250;
  const layers = [];
  if (isCutout && outlines.length) {
    const grown = await sharp(photo).ensureAlpha().extractChannel('alpha').blur(5).threshold(36).png().toBuffer();
    const bw = await sharp(grown).toColourspace('b-w').raw().toBuffer();
    for (const o of outlines) {
      const colored = await sharp({ create: { width: meta.width, height: meta.height, channels: 3, background: o.color } })
        .joinChannel(bw, { raw: { width: meta.width, height: meta.height, channels: 1 } })
        .png()
        .toBuffer();
      layers.push({ buf: colored, dx: o.dx, dy: o.dy });
    }
  }
  return { photo, layers, w: meta.width, h: meta.height };
}

// Composite a sticker cutout onto a composites list at (x, y): outline layers
// first (offset), then the photo.
function placeCutout(composites, cut, x, y) {
  for (const l of cut.layers) composites.push({ input: l.buf, left: Math.round(x + l.dx), top: Math.round(y + l.dy) });
  composites.push({ input: cut.photo, left: Math.round(x), top: Math.round(y) });
}

// Rounded photo panel: works for every photo in the library (many headshots
// are rectangular crops, not silhouette cutouts, so panels are the treatment
// that never breaks). Cutout PNGs get flattened onto a dark backing.
async function panelPhoto(file, w, h, { dim = 1, radius = 24 } = {}) {
  // Unified treatment: every headshot gets the same slight desaturation and
  // contrast lift, so mixed-quality source photos read as one shoot.
  const ph = sharp(file)
    .flatten({ background: '#11161f' })
    .resize(w, h, { fit: 'cover', position: 'top' })
    .modulate({ brightness: dim, saturation: 0.85 })
    .linear(1.07, -9);
  const buf = await ph.png().toBuffer();
  const mask = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${radius}" fill="#fff"/></svg>`);
  return sharp(buf).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

async function render(file, baseSvg, composites = []) {
  const grain = { input: await grainTile(), tile: true, blend: 'overlay' };
  if (!composites.length) {
    // Pure-SVG cards supersample: rasterize at 2x (density 144 vs the SVG
    // default 72), then downscale - noticeably crisper thin lines and type.
    const m = baseSvg.match(/width="(\d+)" height="(\d+)"/);
    const w = m ? +m[1] : SQ, h = m ? +m[2] : SQ;
    await sharp(Buffer.from(baseSvg), { density: 144 })
      .resize(w, h)
      .composite([grain])
      .png({ compressionLevel: 9 })
      .toFile(path.join(OUT, file));
  } else {
    await sharp(Buffer.from(baseSvg)).composite([...composites, grain]).png({ compressionLevel: 9 }).toFile(path.join(OUT, file));
  }
  console.log('  wrote', file);
}

async function renderOn(file, bgBuf, composites) {
  const grain = { input: await grainTile(), tile: true, blend: 'overlay' };
  await sharp(bgBuf).composite([...composites, grain]).png({ compressionLevel: 9 }).toFile(path.join(OUT, file));
  console.log('  wrote', file);
}

// Path-addressed twins of render/renderOn for the IG package generator
// (buildIgPackage.js), which assembles dated packages outside the share
// folder. Same grain, same supersampling, absolute destination.
async function renderTo(absPath, baseSvg, composites = []) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const grain = { input: await grainTile(), tile: true, blend: 'overlay' };
  if (!composites.length) {
    const m = baseSvg.match(/width="(\d+)" height="(\d+)"/);
    const w = m ? +m[1] : SQ, h = m ? +m[2] : SQ;
    await sharp(Buffer.from(baseSvg), { density: 144 })
      .resize(w, h)
      .composite([grain])
      .png({ compressionLevel: 9 })
      .toFile(absPath);
  } else {
    await sharp(Buffer.from(baseSvg)).composite([...composites, grain]).png({ compressionLevel: 9 }).toFile(absPath);
  }
  console.log('  wrote', absPath);
}

async function renderOnTo(absPath, bgBuf, composites) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const grain = { input: await grainTile(), tile: true, blend: 'overlay' };
  await sharp(bgBuf).composite([...composites, grain]).png({ compressionLevel: 9 }).toFile(absPath);
  console.log('  wrote', absPath);
}

// Shared scrim + brand for photo cards (transparent overlay on the stadium).
function photoScrim(w, h) {
  return `
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${INK}" stop-opacity="0.92"/>
      <stop offset="0.34" stop-color="${INK}" stop-opacity="0.55"/>
      <stop offset="0.7" stop-color="${INK}" stop-opacity="0.35"/>
      <stop offset="1" stop-color="${INK}" stop-opacity="0.88"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#scrim)"/>
  <rect width="${w}" height="10" fill="${LIME}"/>
  <circle cx="70" cy="66" r="10" fill="${LIME}"/>
  <text x="94" y="80" font-family="${D}" font-size="44" font-weight="800" letter-spacing="2" fill="#ffffff">SMASH</text>`;
}

// The CTA-style bar at the bottom of photo cards (lime by default, gold for
// trophy moments).
function bottomBar(w, text, { y = null, filled = true, color = LIME, textColor = INK } = {}) {
  const by = y ?? 956;
  const fs2 = fitFS(text, 44, w - 200, 1);
  const ty = by + 42 + fs2 * 0.34; // keep the (possibly smaller) text centered in the bar
  return `
  <rect x="40" y="${by}" width="${w - 80}" height="84" rx="42" fill="${filled ? color : 'rgba(0,0,0,0.55)'}" ${filled ? '' : `stroke="${color}" stroke-width="3"`}/>
  <text x="${w / 2}" y="${ty.toFixed(0)}" text-anchor="middle" font-family="${D}" font-size="${fs2}" font-weight="800" letter-spacing="1" fill="${filled ? textColor : color}">${esc(text)}</text>`;
}

// ── DAILY: match card (photo treatment) ────────────────────────────────────
// `result` (optional): { winnerName, score } turns the prediction card into
// its receipt twin - same layout, stamped CALLED ✓, final score in the bar.
// `context` (optional): { h2h: {w1,w2}, pair: {n,correct} } adds the rivalry
// strip under the win probability.
async function matchCard(p, flags, file, result = null, context = null) {
  const favIsP1 = p.favorite === p.p1;
  const favPct = Math.round(p.favProb * 100);
  const a = paletteFor(p.event, flags.upset ? 'upset' : 'calls');
  const v = result ? { headline: 'WE CALLED IT' } : verdict(p.favProb, flags.upset);
  const [hl1, hl2] = splitHeadline(v.headline);
  const favName = favIsP1 ? p.name1 : p.name2;
  const dogName = favIsP1 ? p.name2 : p.name1;
  const favRank = favIsP1 ? flags.rank1 : flags.rank2;
  const dogRank = favIsP1 ? flags.rank2 : flags.rank1;
  const flagTxt = flags.upset ? 'UPSET PICK' : (flags.confidence === 'high' ? 'HIGH CONFIDENCE' : (flags.confidence === 'low' ? 'TOSS-UP' : 'OUR CALL'));

  const PW = 402, PH = 452, PY = 456, dogX = 60, favX = SQ - 60 - PW, midY = PY + PH / 2;
  const bg = await duoStage(p.surface, SQ, SQ);
  const [dogImg, favImg] = await Promise.all([
    duoPanel(photoPath(p.tour, favIsP1 ? p.p2 : p.p1), PW, PH, 'loser'),
    duoPanel(photoPath(p.tour, favIsP1 ? p.p1 : p.p2), PW, PH, 'winner'),
  ]);

  // Bottom scrim: darken stadium + brand blooms + shard + panel rim-glows.
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.36"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.24} ${SQ * 0.7},0" fill="${a.key}" fill-opacity="0.1"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${dogX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.sub}" fill-opacity="0.38" filter="url(#pglow)"/>
    <rect x="${favX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.key}" fill-opacity="0.42" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;

  const pctTop = T('anton', `${favPct}%`, SQ - 60, 300, 150, { anchor: 'end', fill: a.key });
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${p.event} · ${p.surface} · ${fmtDate(p.date)}`, a, { tour: p.tour })}
    ${T('bebas', flagTxt, 60, 180, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', hl1, 60, 292, fitT('anton', hl1, 112, 520), { fill: C_WHITE }).svg}
    ${hl2 ? T('anton', hl2, 60, 388, fitT('anton', hl2, 112, 520), { fill: a.key, skew: -7 }).svg : ''}
    <g filter="url(#glow)" opacity="0.5">${pctTop.svg}</g>${pctTop.svg}
    ${T('black', `${last(favName).toUpperCase()} TO WIN`, SQ - 60, 344, 23, { anchor: 'end', fill: 'rgba(255,255,255,0.72)', tracking: 2 }).svg}
    <rect x="${dogX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="3"/>
    <rect x="${favX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${a.key}" stroke-width="4"/>
    <circle cx="${SQ / 2}" cy="${midY}" r="46" fill="${a.ink[2]}" stroke="${a.key}" stroke-width="3"/>
    ${T('anton', 'VS', SQ / 2, midY + 16, 44, { anchor: 'middle', fill: C_WHITE }).svg}
    ${sPlate(dogX + PW / 2, PY + PH - 28, `${last(dogName).toUpperCase()}${dogRank ? ` · NO. ${dogRank}` : ''}`, C_WHITE, false, a.ink[2])}
    ${sPlate(favX + PW / 2, PY + PH - 28, `${last(favName).toUpperCase()}${favRank ? ` · NO. ${favRank}` : ''}`, a.key, true, a.ink[2])}
    ${result ? `<g transform="rotate(-9 ${SQ / 2} 300)"><rect x="330" y="242" width="420" height="104" rx="16" fill="rgba(0,0,0,0.55)" stroke="#3ddc84" stroke-width="8"/>${T('anton', 'CALLED ✓', SQ / 2, 316, 66, { anchor: 'middle', fill: '#3ddc84' }).svg}</g>` : ''}
    ${sBar(SQ, SQ, result
      ? `${last(result.winnerName).toUpperCase()} WON · WE SAID ${favPct}%`
      : `OUR CALL: ${last(favName).toUpperCase()} · ${favPct}%`, a)}
    </svg>`;

  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: dogImg, left: dogX, top: PY },
    { input: favImg, left: favX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
}

// ── DAILY: poll card (photo treatment, no % revealed) ──────────────────────
async function pollCard(p, file) {
  const a = paletteFor(p.event, 'calls');
  const PW = 402, PH = 452, PY = 456, aX = 60, bX = SQ - 60 - PW, midY = PY + PH / 2;
  const bg = await duoStage(p.surface, SQ, SQ);
  const [aImg, bImg] = await Promise.all([
    duoPanel(photoPath(p.tour, p.p1), PW, PH, 'base'),
    duoPanel(photoPath(p.tour, p.p2), PW, PH, 'base'),
  ]);
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.36"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${aX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.sub}" fill-opacity="0.32" filter="url(#pglow)"/>
    <rect x="${bX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.sub}" fill-opacity="0.32" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${p.event} · ${fmtDate(p.date)}`, a, { tour: p.tour })}
    ${T('bebas', 'YOU MAKE THE CALL', 60, 180, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', 'WHO', 60, 300, 118, { fill: C_WHITE }).svg}
    ${T('anton', 'WINS?', 60, 396, 118, { fill: a.key, skew: -7 }).svg}
    <rect x="${aX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="3"/>
    <rect x="${bX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="3"/>
    <circle cx="${SQ / 2}" cy="${midY}" r="46" fill="${a.ink[2]}" stroke="${a.key}" stroke-width="3"/>
    ${T('anton', 'VS', SQ / 2, midY + 16, 44, { anchor: 'middle', fill: C_WHITE }).svg}
    ${sPlate(aX + PW / 2, PY + PH - 28, last(p.name1).toUpperCase(), C_WHITE, false, a.ink[2])}
    ${sPlate(bX + PW / 2, PY + PH - 28, last(p.name2).toUpperCase(), C_WHITE, false, a.ink[2])}
    ${sBar(SQ, SQ, '', a, { sub: 'WE ALREADY PICKED A SIDE · ANSWER TOMORROW' })}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: aImg, left: aX, top: PY },
    { input: bImg, left: bX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
}

// ── DAILY: cover / slate story / results (typographic) ────────────────────
// ── Carousel bookends ───────────────────────────────────────────────────
//
// Every carousel needs a cover that says what it is and a closer that says
// what to do next, and there are now five of them (today, contenders, the
// draw, moments, the week). Drawing each pair by hand would be ten near
// identical files drifting apart one tweak at a time, so both are one
// function with the words passed in.
//
// The shape deliberately matches the original daily cover - same mast, same
// stacked headline, same bottom bar - because a carousel whose first slide
// looks like a different product is a carousel people swipe out of.
async function sectionCoverCard(file, {
  event, kicker, line1, line2, sub, pill = null, palette = 'calls', swipe = 'SWIPE →',
}) {
  const a = paletteFor(event, palette);
  // Both headline words are sized to the NARROWER of the two, so a long word
  // like CONTENDERS cannot run off the canvas and the pair still share a
  // scale. Fixed at 212 it overflowed the right edge by half a letter.
  const hs = Math.min(212, fitT('anton', line1, 212, SQ - 120), fitT('anton', line2, 212, SQ - 120));
  const glow = T('anton', line2, 60, 392 + hs, hs, { fill: a.key });
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: line2 })}
  ${sMast(SQ, kicker, a)}
  ${T('bebas', sub, 62, 190, 42, { fill: a.sub, tracking: 6 }).svg}
  ${T('anton', line1, 60, 392, hs, { fill: C_WHITE }).svg}
  <g filter="url(#glow)" opacity="0.55">${glow.svg}</g>
  ${T('anton', line2, 60, 392 + hs, hs, { fill: a.key, skew: -7 }).svg}
  ${pill ? sChip(SQ / 2, 742, pill.toUpperCase(), a) : ''}
  ${sBar(SQ, SQ, swipe, a)}
  </svg>`;
  await render(file, base);
}

// The closer. One number worth remembering, one line of what it means, and
// where to go - not a second cover.
async function sectionCloserCard(file, {
  event, kicker, hero, heroSub, lines = [], palette = 'calls', cta = 'EVERY CALL GRADED IN PUBLIC',
}) {
  const a = paletteFor(event, palette);
  const rows = lines.slice(0, 3).map((t, i) =>
    T('body', t, SQ / 2, 592 + i * 52, 30, { anchor: 'middle', fill: C_MUTE }).svg).join('');
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ)}
  ${sMast(SQ, kicker, a)}
  ${T('bebas', heroSub.toUpperCase(), SQ / 2, 340, 40, { anchor: 'middle', fill: a.sub, tracking: 6 }).svg}
  ${T('anton', hero, SQ / 2, 500, fitT('anton', hero, 150, SQ - 160), { anchor: 'middle', fill: a.key }).svg}
  ${rows}
  ${sBar(SQ, SQ, cta, a, { sub: SITE.replace(/^https?:\/\//, '').toUpperCase() })}
  </svg>`;
  await render(file, base);
}

async function coverCard(picks, sc, file) {
  const ev = picks[0]?.event || 'The Tour';
  const a = paletteFor(ev, 'calls');
  const upsets = picks.filter((p) => p._flags.upset).length;
  const hs = 212;
  const glowWord = T('anton', 'CALLS', 60, 592, hs, { fill: a.key });
  const subTxt = `${picks.length} match${picks.length > 1 ? 'es' : ''}, locked before a ball was struck${upsets ? ` · ${upsets} upset${upsets > 1 ? 's' : ''}` : ''}`;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'CALLS' })}
  ${sMast(SQ, `${ev} · ${fmtDate(picks[0]?.date || Date.now())}`, a)}
  ${T('bebas', 'THE PICKS ARE IN', 62, 190, 42, { fill: a.sub, tracking: 6 }).svg}
  ${T('anton', "TODAY'S", 60, 392, hs, { fill: C_WHITE }).svg}
  <g filter="url(#glow)" opacity="0.55">${glowWord.svg}</g>
  ${T('anton', 'CALLS', 60, 592, hs, { fill: a.key, skew: -7 }).svg}
  ${T('body', subTxt, 64, 672, 34, { fill: C_MUTE }).svg}
  ${sChip(SQ / 2, 742, sc.proofPill.toUpperCase(), a)}
  ${sBar(SQ, SQ, 'SWIPE FOR EVERY PICK  →', a)}
  </svg>`;
  await render(file, base);
}

async function slateStory(picks, sc, file) {
  const a = paletteFor(picks[0]?.event, 'calls');
  const shown = picks.slice(0, 8);
  const rowH = shown.length <= 4 ? 210 : 148;
  const startY = shown.length <= 4 ? 620 : 500;
  const rows = shown.map((p, i) => {
    const y = startY + i * rowH;
    const favIsP1 = p.favorite === p.p1;
    const flagTxt = p._flags.upset ? 'UPSET PICK' : (p._flags.confidence === 'high' ? 'HIGH CONFIDENCE' : (p._flags.confidence === 'low' ? 'TOSS-UP' : ''));
    const flagColor = p._flags.upset ? '#ff2e7e' : (p._flags.confidence === 'high' ? '#3ddc84' : a.sub);
    return `
    ${T('anton', last(p.name1).toUpperCase(), 90, y, 52, { fill: favIsP1 ? C_WHITE : 'rgba(255,255,255,0.5)' }).svg}
    ${T('anton', last(p.name2).toUpperCase(), 90, y + 58, 52, { fill: favIsP1 ? 'rgba(255,255,255,0.5)' : C_WHITE }).svg}
    ${T('anton', pctTxt(p.favProb), ST_W - 90, y + 26, 78, { anchor: 'end', fill: a.key }).svg}
    ${flagTxt ? T('black', flagTxt, ST_W - 90, y + 70, 22, { anchor: 'end', fill: flagColor, tracking: 2 }).svg : ''}
    <line x1="90" y1="${y + 92}" x2="${ST_W - 90}" y2="${y + 92}" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`;
  }).join('');
  const mult = picks.reduce((m, p) => m * (1 / p.favProb), 1);
  const footY = (shown.length <= 4 ? 620 : 500) + shown.length * rowH + 24;
  const payTxt = `$10 → $${(10 * mult).toFixed(0)} IF EVERY CALL HITS`;
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, ST_W, ST_H, { ghost: 'SMASH' })}
  ${sMast(ST_W, `${picks[0]?.event || ''} · ${fmtDate(picks[0]?.date || Date.now())}`, a)}
  ${T('anton', "TODAY'S CALLS", ST_W / 2, 300, fitT('anton', "TODAY'S CALLS", 150, ST_W - 120), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('body', 'locked before play · the number is our win probability', ST_W / 2, 360, 28, { anchor: 'middle', fill: C_MUTE }).svg}
  ${rows}
  <rect x="90" y="${footY}" width="${ST_W - 180}" height="150" rx="20" fill="url(#keyGrad)"/>
  ${T('anton', payTxt, ST_W / 2, footY + 74, fitT('anton', payTxt, 60, ST_W - 240), { anchor: 'middle', fill: a.ink[2] }).svg}
  ${T('black', `AT FAIR ODDS · ${sc.proofLine.toUpperCase()}`, ST_W / 2, footY + 118, fitT('black', `AT FAIR ODDS · ${sc.proofLine.toUpperCase()}`, 24, ST_W - 240, 1), { anchor: 'middle', fill: 'rgba(0,0,0,0.62)', tracking: 1 }).svg}
  </svg>`;
  await render(file, base);
}

async function resultsCard(sc, file) {
  const y = sc.yesterday;
  const a = PAL.receipts;
  const lines = [];
  if (y?.beatBookies?.length) lines.push({ txt: `Beat the bookies: ${y.beatBookies.map((b) => b.call).join(' · ')}`, color: a.sub });
  if (y?.boldest) lines.push({ txt: `Boldest hit: ${y.boldest.call} at ${y.boldest.prob}%`, color: C_WHITE });
  if (y?.worstMiss) lines.push({ txt: `The one we own: ${y.worstMiss.call} lost`, color: C_FAINT });
  const heroTxt = y ? `${y.correct} OF ${y.n}` : '';
  const hero = T('anton', heroTxt, SQ / 2, 452, fitT('anton', heroTxt, 268, SQ - 150), { anchor: 'middle', fill: a.key });
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'RECEIPTS' })}
  ${sMast(SQ, `Receipts · ${y?.date ? fmtDate(y.date) : ''}`, a)}
  ${T('bebas', `${y?.isYesterday === false ? 'LAST GRADED DAY' : 'YESTERDAY'}, GRADED IN PUBLIC`, SQ / 2, 192, 40, { anchor: 'middle', fill: a.sub, tracking: 5 }).svg}
  ${y ? `<g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}` : ''}
  ${T('body', `winners called on ${y?.isYesterday === false ? `${fmtDate(y.date)}'s` : "yesterday's"} matches`, SQ / 2, 524, 32, { anchor: 'middle', fill: C_MUTE }).svg}
  ${lines.map((l, i) => `<rect x="176" y="${596 + i * 60 - 23}" width="9" height="34" rx="2" fill="${l.color}"/>${T('body', l.txt, 208, 596 + i * 60, fitT('body', l.txt, 31, SQ - 260), { fill: l.color }).svg}`).join('')}
  ${sBar(SQ, SQ, '', a)}
  </svg>`;
  await render(file, base);
}

// ── DAILY: title odds / champion ───────────────────────────────────────────
async function championCard(o, tour, file) {
  const a = PAL.receipts; // trophy gold
  const hist = (o.history || []).map((h) => h.odds?.[o.champion.name]).filter((v) => v != null);
  const start = (hist.length && hist[0] < 0.99) ? `We backed them from ${Math.round(hist[0] * 100)}%` : 'Tracked daily, graded in public';
  const PW = 424, PH = 600, PY = 300, PX = SQ - 60 - PW, colW = PX - 60 - 30;
  const bg = await duoStage(o.surface, SQ, SQ);
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.4"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${PX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.key}" fill-opacity="0.55" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const hlFs = fitT('anton', 'CHAMPION', 100, colW);
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${o.event} ${tour} · Champion`, a, { tour })}
    ${T('bebas', 'THE DRAW IS DECIDED', 60, 232, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', 'YOUR', 60, 360, hlFs, { fill: C_WHITE }).svg}
    ${T('anton', 'CHAMPION', 60, 360 + Math.round(hlFs * 0.92), hlFs, { fill: a.key, skew: -6 }).svg}
    ${T('body', start, 62, 360 + Math.round(hlFs * 0.92) + 64, fitT('body', start, 30, colW), { fill: C_MUTE }).svg}
    <rect x="${PX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${a.key}" stroke-width="5"/>
    ${sPlate(PX + PW / 2, PY + PH + 42, o.champion.name.toUpperCase(), a.key, true, a.ink[2])}
    ${sBar(SQ, SQ, 'THE CALL, GRADED IN PUBLIC', a, { sub: 'EVERY ROUND SIMULATED, EVERY DAY' })}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  const comps = [{ input: await rr(scrim), left: 0, top: 0 }];
  if (o.champion.id) comps.push({ input: await duoPanel(photoPath(tour, o.champion.id), PW, PH, 'winner'), left: PX, top: PY });
  comps.push({ input: await rr(top), left: 0, top: 0 });
  await renderOn(file, bg, comps);
}

async function titleOddsCard(o, tour, file) {
  if (o.status === 'final' && o.champion) { await championCard(o, tour, file); return; }
  const a = paletteFor(o.event, 'calls');
  const prevSnap = o.history?.length > 1 ? o.history[o.history.length - 2].odds : null;
  const top = o.odds.slice(0, 5);
  const maxProb = Math.max(...top.map((p) => p.prob), 0.01);
  const rowH = 122, startY = 348;
  const comps = [];
  let rowsSvg = '';
  for (let i = 0; i < top.length; i++) {
    const p = top[i], y = startY + i * rowH, pct = Math.round(p.prob * 100);
    const w = Math.max(16, (p.prob / maxProb) * 366);
    const prev = prevSnap?.[p.name];
    const delta = prev != null ? Math.round((p.prob - prev) * 100) : null;
    rowsSvg += `
    ${T('black', p.name.toUpperCase(), 214, y, fitT('black', p.name.toUpperCase(), 40, SQ - 214 - 210, 1), { fill: C_WHITE, tracking: 1 }).svg}
    <rect x="214" y="${y + 18}" width="${w.toFixed(0)}" height="24" rx="12" fill="url(#keyGrad)"/>
    ${T('anton', pct < 1 ? '<1%' : `${pct}%`, 214 + w + 18, y + 44, 46, { fill: a.key }).svg}
    ${delta ? deltaTag(SQ - 76, y - 6, delta) : ''}
    <line x1="80" y1="${y + 64}" x2="${SQ - 80}" y2="${y + 64}" stroke="rgba(255,255,255,0.08)" stroke-width="2"/>`;
    if (p.id) comps.push({ input: await circlePhoto(photoPath(tour, p.id), 92), left: 92, top: y - 32 });
  }
  const hlW = measureT('anton', 'TITLE', 96) + 30;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'RACE' })}
  ${sMast(SQ, `${o.event} ${tour.toUpperCase()} · Who Wins It All`, a)}
  ${T('bebas', 'THE DRAW, SIMULATED 2,000× DAILY', 62, 200, 36, { fill: a.sub, tracking: 4 }).svg}
  ${T('anton', 'TITLE', 60, 300, 96, { fill: C_WHITE }).svg}${T('anton', 'RACE', 60 + hlW, 300, 96, { fill: a.key, skew: -6 }).svg}
  ${rowsSvg}
  ${sBar(SQ, SQ, 'SEE THE FULL DRAW  →', a, { sub: 'ARROWS = THE MOVE VS YESTERDAY' })}
  </svg>`;
  await render(file, base, comps);
}

// ── DRAW & BRACKETS: the bracket itself as content ─────────────────────────
const roundLabel = (resulting) =>
  resulting === 1 ? 'TITLE' : resulting === 2 ? 'FINAL' : resulting === 4 ? 'SF' : resulting === 8 ? 'QF' : `R${resulting}`;

// Survival board: the top 8 title contenders with their round-by-round
// chances - the draw page's survival table as a square card.
async function drawRoadCard(o, tour, file) {
  const { field, survival } = o.draw;
  const nRounds = survival[0]?.length || 0;
  if (!nRounds || field.length < 4) return false;
  const a = paletteFor(o.event, 'calls');
  const cols = Math.min(4, nRounds);
  const colStart = nRounds - cols;
  const labels = [];
  for (let r = colStart; r < nRounds; r++) labels.push(roundLabel(field.length / Math.pow(2, r + 1)));
  const rows = field.map((p, i) => ({ ...p, surv: survival[i] || [] }))
    .sort((x, y2) => (y2.surv[nRounds - 1] || 0) - (x.surv[nRounds - 1] || 0))
    .slice(0, 8);
  const colX = (j) => 588 + j * 116;
  const comps = [];
  let grid = '';
  labels.forEach((l, j) => { grid += T('black', l, colX(j) + 48, 372, 22, { anchor: 'middle', fill: 'rgba(255,255,255,0.55)', tracking: 2 }).svg; });
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i];
    const y = 400 + i * 64;
    const ln = (p.name || '').split(' ').pop().toUpperCase();
    grid += T('black', ln, 176, y + 34, fitT('black', ln, 38, colX(0) - 176 - 24), { fill: C_WHITE }).svg;
    for (let j = 0; j < cols; j++) {
      const v = p.surv[colStart + j] ?? 0;
      const pct = v >= 0.995 ? '>99' : v < 0.005 ? '<1' : Math.round(v * 100);
      const alpha = Math.min(0.9, 0.08 + v * 0.82);
      grid += `<rect x="${colX(j)}" y="${y}" width="96" height="48" rx="10" fill="${a.key}" opacity="${alpha.toFixed(2)}"/>${T('black', `${pct}%`, colX(j) + 48, y + 32, 28, { anchor: 'middle', fill: v >= 0.4 ? a.ink[2] : C_WHITE }).svg}`;
    }
    if (p.id) comps.push({ input: await circlePhoto(photoPath(tour, p.id), 52), left: 108, top: y - 2 });
  }
  const foot = o.status === 'projection' ? "projected field · re-priced every refresh"
    : o.status === 'live' ? 'the remaining draw, simulated 2,000× daily'
      : 'our last look before the bracket was decided';
  const hlW = measureT('anton', 'THE ROAD TO', 84) + 28;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'DRAW' })}
  ${sMast(SQ, `${o.event} ${tour.toUpperCase()} · The Draw`, a)}
  ${T('anton', 'THE ROAD TO', 60, 268, fitT('anton', 'THE ROAD TO', 84, SQ - 120), { fill: C_WHITE }).svg}${T('anton', 'THE TITLE', 60 + hlW, 268, fitT('anton', 'THE TITLE', 84, SQ - 60 - hlW - 60), { fill: a.key, skew: -5 }).svg}
  ${grid}
  ${sBar(SQ, SQ, 'THE FULL DRAW  →', a, { sub: foot.toUpperCase() })}
  </svg>`;
  await render(file, base, comps);
  return true;
}

// The favorite's path: their chance at each remaining round, photo-panel
// treatment (championCard's layout family).
async function drawPathCard(o, tour, file) {
  const { field, survival } = o.draw;
  const nRounds = survival[0]?.length || 0;
  if (!nRounds) return false;
  const ranked = field.map((p, i) => ({ p, surv: survival[i] || [] }))
    .filter((x) => x.p.id)
    .sort((a, b) => (b.surv[nRounds - 1] || 0) - (a.surv[nRounds - 1] || 0));
  const fav = ranked[0];
  if (!fav || !(fav.surv[nRounds - 1] > 0.02)) return false;

  const cols = Math.min(4, nRounds);
  const colStart = nRounds - cols;
  const lastName = fav.p.name.split(' ').pop().toUpperCase();
  const a = paletteFor(o.event, 'calls');
  const PW = 420, PH = 558, PY = 300, PX = SQ - 60 - PW, colW = PX - 60 - 20;
  const bg = await duoStage(o.surface, SQ, SQ);
  let steps = '';
  for (let j = 0; j < cols; j++) {
    const v = fav.surv[colStart + j] ?? 0;
    const y = 500 + j * 96;
    const label = roundLabel(field.length / Math.pow(2, colStart + j + 1));
    const w = Math.max(14, v * (colW - 140));
    steps += `${T('black', label, 60, y, 26, { fill: 'rgba(255,255,255,0.65)', tracking: 3 }).svg}
      <rect x="60" y="${y + 14}" width="${w.toFixed(0)}" height="20" rx="10" fill="url(#keyGrad)"/>
      ${T('anton', `${v >= 0.995 ? '>99' : Math.round(v * 100)}%`, 60 + w + 16, y + 34, 44, { fill: C_WHITE }).svg}`;
  }
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.4"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${PX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.key}" fill-opacity="0.55" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${o.event} ${tour} · The Favorite`, a, { tour })}
    ${T('bebas', 'ROAD TO THE TITLE', 60, 232, 38, { fill: a.sub, tracking: 4 }).svg}
    ${T('anton', `${lastName}'S`, 60, 344, fitT('anton', `${lastName}'S`, 92, colW), { fill: C_WHITE }).svg}
    ${T('anton', 'PATH', 60, 432, fitT('anton', 'PATH', 92, colW), { fill: a.key, skew: -6 }).svg}
    ${steps}
    <rect x="${PX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${a.key}" stroke-width="5"/>
    ${sPlate(PX + PW / 2, PY + PH + 40, lastName, a.key, true, a.ink[2])}
    ${sBar(SQ, SQ, 'THE FULL DRAW, ROUND BY ROUND', a)}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: await duoPanel(photoPath(tour, fav.p.id), PW, PH, 'winner'), left: PX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
  return true;
}

// ── PROMO cards ────────────────────────────────────────────────────────────
async function proofCard(track, file) {
  const ms = track.matches || [];
  const n = ms.length;
  const acc = n ? Math.round(ms.filter((m) => pickCorrect(m)).length / n * 100) : 0;
  const odds = ms.filter((m) => m.oddCorrect != null);
  const us = odds.length ? Math.round(odds.filter((m) => pickCorrect(m)).length / odds.length * 100) : null;
  const them = odds.length ? Math.round(odds.filter((m) => m.oddCorrect).length / odds.length * 100) : null;
  const dis = odds.filter((m) => pickFav(m) !== m.oddFav);
  const disWin = dis.length ? Math.round(dis.filter((m) => pickCorrect(m)).length / dis.length * 100) : null;
  const a = PAL.receipts;
  const subTxt = `of winners called correctly · ${n.toLocaleString()} matches, all public`;
  const hero = T('anton', `${acc}%`, SQ / 2, 392, 244, { anchor: 'middle', fill: a.key });
  // Draw order below matters: the eyebrow is painted AFTER the hero. The
  // hero's glow layer is a wide blur at half opacity, and although the digits
  // themselves clear the eyebrow's baseline the blur does not - it washed
  // straight over "GRADED IN PUBLIC, NO TAKE-BACKS" and left it half legible.
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'RECEIPTS' })}
  ${sMast(SQ, `The Receipts · ${SEASON_YEAR} Season`, a)}
  <g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}
  ${T('bebas', 'GRADED IN PUBLIC, NO TAKE-BACKS', SQ / 2, 188, 38, { anchor: 'middle', fill: a.sub, tracking: 4 }).svg}
  ${T('body', subTxt, SQ / 2, 462, fitT('body', subTxt, 31, SQ - 150), { anchor: 'middle', fill: C_MUTE }).svg}
  ${us != null ? `
  <line x1="200" y1="516" x2="${SQ - 200}" y2="516" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  ${T('anton', `${us}%`, SQ / 2 - 196, 632, 104, { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('black', 'US', SQ / 2 - 196, 676, 24, { anchor: 'middle', fill: a.sub, tracking: 2 }).svg}
  ${T('anton', 'vs', SQ / 2, 622, 52, { anchor: 'middle', fill: 'rgba(255,255,255,0.45)' }).svg}
  ${T('anton', `${them}%`, SQ / 2 + 196, 632, 104, { anchor: 'middle', fill: 'rgba(255,255,255,0.62)' }).svg}
  ${T('black', 'THE BOOKIES', SQ / 2 + 196, 676, 24, { anchor: 'middle', fill: 'rgba(255,255,255,0.5)', tracking: 2 }).svg}` : ''}
  ${disWin != null ? T('body', `When we disagree with the book, we're right ${disWin}% of the time`, SQ / 2, 770, fitT('body', `When we disagree with the book, we're right ${disWin}% of the time`, 29, SQ - 150), { anchor: 'middle', fill: a.key }).svg : ''}
  ${sBar(SQ, SQ, 'SEE THE FULL LEDGER  →', a, { sub: 'NO CHERRY-PICKING · MISSES POSTED TOO' })}
  </svg>`;
  await render(file, base);
}

// Season scoreboard: SMASH vs the market on every priced graded match,
// from public/data/market_scoreboard.json (buildMarketScoreboard.js - one
// row per pair per day, lock-time odds de-vigged). The verdict chips carry
// a ±0.002 dead-even band: a gap smaller than that on ~1,200 matches is
// inside the noise, and calling it a win either way would be exactly the
// rounding this card exists not to do.
async function scoreboardCard(sb, file) {
  const a = PAL.edge;
  const verdict = (row) => {
    const d = row.marketLogLoss - row.smashLogLoss;
    if (d > 0.002) return { text: 'SMASH AHEAD', color: a.sub };
    if (d < -0.002) return { text: 'MARKET AHEAD', color: '#ff9f43' };
    return { text: 'DEAD EVEN', color: a.key };
  };
  const rowSvg = (label, row, y, last) => {
    const v = verdict(row);
    const vw = measureT('black', v.text, 25, 2) + 44;
    return `
  ${T('black', label, 60, y, 34, { fill: C_WHITE }).svg}
  ${T('bodyMed', 'SMASH', 300, y - 36, 24, { fill: C_MUTE, tracking: 2 }).svg}
  ${T('anton', winnerBackingPct(row.smashLogLoss), 300, y + 22, 62, { fill: a.sub }).svg}
  ${T('bodyMed', 'MARKET', 560, y - 36, 24, { fill: C_MUTE, tracking: 2 }).svg}
  ${T('anton', winnerBackingPct(row.marketLogLoss), 560, y + 22, 62, { fill: C_WHITE }).svg}
  <rect x="${SQ - 60 - vw}" y="${y - 54}" width="${vw}" height="52" rx="26" fill="none" stroke="${v.color}" stroke-width="2.5"/>
  ${T('black', v.text, SQ - 60 - vw / 2, y - 20, 25, { anchor: 'middle', fill: v.color, tracking: 2 }).svg}
  ${last ? '' : `<rect x="60" y="${y + 46}" width="960" height="1.5" fill="#ffffff" opacity="0.14"/>`}`;
  };
  const dis = sb.disagreement15;
  const svg = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'SCOREBOARD' })}
  ${sMast(SQ, `Model vs Market · ${sb.season} Season`, a)}
  ${T('bebas', `${sb.overall.n.toLocaleString()} MATCHES WITH ODDS · LOCKED BEFORE PLAY`, SQ / 2, 208, 36, { anchor: 'middle', fill: a.key, tracking: 4 }).svg}
  ${T('anton', 'THE SCOREBOARD', SQ / 2, 330, 118, { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('bebas', 'WINNER BACKING · HIGHER WINS', SQ / 2, 376, 30, { anchor: 'middle', fill: a.key, tracking: 4 }).svg}
  ${T('body', 'On every match, how much the model believed in', SQ / 2, 412, fitT('body', 'On every match, how much the model believed in', 27, SQ - 150), { anchor: 'middle', fill: C_MUTE }).svg}
  ${T('body', 'the player who won, on average. Higher is better.', SQ / 2, 442, fitT('body', 'the player who won, on average. Higher is better.', 27, SQ - 150), { anchor: 'middle', fill: C_MUTE }).svg}
  ${rowSvg('OVERALL', sb.overall, 510, false)}
  ${rowSvg('ATP', sb.atp, 638, false)}
  ${rowSvg('WTA', sb.wta, 766, true)}
  ${dis ? `<rect x="60" y="812" width="960" height="86" rx="18" fill="#ffffff" opacity="0.06"/>
  ${T('body', 'WHEN WE DISAGREE WITH THE MARKET BY 15+ POINTS, THE GAP WIDENS:', SQ / 2, 848, 27, { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('body', `${winnerBackingPct(dis.smashLogLoss)} vs ${winnerBackingPct(dis.marketLogLoss)} across ${dis.n} matches`, SQ / 2, 882, 27, { anchor: 'middle', fill: a.sub }).svg}` : ''}
  ${sBar(SQ, SQ, 'SEE THE FULL LEDGER  →', a, { sub: 'LOCK-TIME ODDS, DE-VIGGED · METHOD POSTED' })}
  </svg>`;
  await render(file, svg);
}

async function howItWorks(sc, file1, file2, file3) {
  const a = PAL.calls;
  const slide = (num, ghost, kicker, h1, h2, sub, note, cta) => `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sStage(a, SQ, SQ, { ghost })}
    ${sMast(SQ, `How It Works · ${num} of 3`, a)}
    ${T('bebas', kicker, SQ / 2, 262, 40, { anchor: 'middle', fill: a.sub, tracking: 5 }).svg}
    ${T('anton', h1, SQ / 2, 452, fitT('anton', h1, 108, SQ - 130), { anchor: 'middle', fill: C_WHITE }).svg}
    ${T('anton', h2, SQ / 2, 566, fitT('anton', h2, 108, SQ - 130), { anchor: 'middle', fill: a.key, skew: -6 }).svg}
    ${T('body', sub, SQ / 2, 646, fitT('body', sub, 33, SQ - 150), { anchor: 'middle', fill: C_MUTE }).svg}
    ${T('bodyMed', note, SQ / 2, 700, fitT('bodyMed', note, 27, SQ - 150), { anchor: 'middle', fill: 'rgba(255,255,255,0.42)' }).svg}
    ${sBar(SQ, SQ, cta, a)}
    </svg>`;
  await render(file1, slide(1, 'EXACT', 'STEP ONE', 'WE COMPUTE EVERY MATCH', 'POINT BY POINT', 'every path the match can take, before it happens', 'real serve + return stats, per surface, recency-weighted', 'HOW THE MODEL THINKS'));
  await render(file2, slide(2, 'PICK', 'STEP TWO', 'THEN WE CALL IT,', 'IN PUBLIC', 'win probability · exact score · upset risk', 'locked before play - no edits, no take-backs', 'CALLED BEFORE PLAY'));
  await render(file3, slide(3, `${sc.season.acc}%`, 'STEP THREE', 'THEN THE RESULTS', 'GRADE US', sc.proofLine, 'every hit and every miss on the record, updated daily', 'GRADED IN PUBLIC  →'));
}

async function poolPromoCard(file) {
  const a = PAL.calls;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'POOL' })}
  ${sMast(SQ, 'Dream Brackets · Free to Play', a)}
  ${T('bebas', 'BRACKET POOLS', 62, 200, 42, { fill: a.sub, tracking: 6 }).svg}
  ${T('anton', 'BEAT', 60, 396, 172, { fill: C_WHITE }).svg}
  ${T('anton', 'THE HOUSE', 60, 560, fitT('anton', 'THE HOUSE', 172, SQ - 120), { fill: a.key, skew: -7 }).svg}
  ${T('body', 'Build your bracket. Lock it before the draw plays out.', 64, 648, 32, { fill: C_MUTE }).svg}
  ${T('body', 'Our model enters every pool - beat it if you can.', 64, 692, 32, { fill: C_MUTE }).svg}
  ${sChip(SQ / 2, 752, 'FREE · DREAM BRACKETS', a)}
  ${sBar(SQ, SQ, 'BUILD YOUR BRACKET  →', a)}
  </svg>`;
  await render(file, base);
}

async function hotStreakCard(tour, file) {
  const dir = tour === 'wta' ? path.join(DATA, 'women') : DATA;
  const p = path.join(dir, 'smash_us.csv');
  if (!fs.existsSync(p)) return false;
  const rows = Papa.parse(fs.readFileSync(p, 'utf8'), { header: true }).data
    .filter((r) => r.id && Number(r.us_rd) === 2)
    .map((r) => ({ id: r.id, name: r.name, w: Number(r.recent_w) || 0, l: Number(r.recent_l) || 0, rank: Number(r.us_seed) || null }))
    .filter((r) => r.w + r.l >= 6)
    .sort((a, b) => (b.w / (b.w + b.l)) - (a.w / (a.w + a.l)) || b.w - a.w);
  const hot = rows[0];
  if (!hot) return false;

  const a = PAL.receipts; // collectible gold
  const PW = 420, PH = 600, PY = 300, PX = SQ - 60 - PW, colW = PX - 60 - 30;
  const bg = await duoStage('brand', SQ, SQ);
  const fFs = fitT('anton', 'FIRE', 118, colW);
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.4"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${PX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.key}" fill-opacity="0.55" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, 'Hottest Racket Right Now', a, { tour })}
    ${T('bebas', 'FORM WATCH', 60, 232, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', 'ON', 60, 366, fFs, { fill: C_WHITE }).svg}
    ${T('anton', 'FIRE', 60, 366 + Math.round(fFs * 0.92), fFs, { fill: a.key, skew: -7 }).svg}
    ${T('anton', `${hot.w}-${hot.l}`, 62, 636, 96, { fill: a.key }).svg}
    ${T('body', `recent matches${hot.rank ? ` · World No. ${hot.rank}` : ''}`, 62, 686, fitT('body', `recent matches${hot.rank ? ` · World No. ${hot.rank}` : ''}`, 26, colW), { fill: C_MUTE }).svg}
    <rect x="${PX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${a.key}" stroke-width="5"/>
    ${sPlate(PX + PW / 2, PY + PH + 42, hot.name.toUpperCase(), a.key, true, a.ink[2])}
    ${sBar(SQ, SQ, 'FORM IS LOUD, RECEIPTS ARE LOUDER', a, { sub: `SMASH SERIES · ${SEASON_YEAR}` })}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: await duoPanel(photoPath(tour, hot.id), PW, PH, 'winner'), left: PX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
  return { id: hot.id, name: hot.name, w: hot.w, l: hot.l };
}

// Did the model call the exact set score? (predScore is favorite-perspective)
function scorelineHit(m) {
  if (!m.predScore || !m.score) return null;
  const sets = m.score.trim().split(/\s+/).map((s) => s.match(/^(\d+)-(\d+)/)).filter(Boolean);
  if (!sets.length) return null;
  const w = sets.filter((x) => +x[1] > +x[2]).length;
  const l = sets.length - w;
  const favWon = pickFav(m) === m.winner;
  const actualFav = favWon ? `${w}–${l}` : `${l}–${w}`;
  return m.predScore === actualFav;
}

// A period report card (tournament wrap / weekly recap share the layout).
// `accent` switches the headline metal: lime for calls, gold for trophies.
async function reportCard({ eyebrowText, headline1, headline2, stats, footNote, file, accent = PAL.calls.key, cta }) {
  const a = { key: accent, sub: accent === PAL.calls.key ? PAL.calls.sub : PAL.calls.key, ink: INK_INDIGO };
  const hFs = Math.min(fitT('anton', headline1, 130, SQ - 140), headline2 ? fitT('anton', headline2, 130, SQ - 140) : 130);
  const h2Y = 262 + Math.round(hFs * 0.9);
  const startY = (headline2 ? h2Y : 262) + 118;
  const step = stats.length >= 4 ? 104 : 118;
  const rows = stats.map((s, i) => {
    const y = startY + i * step;
    return `
    ${T('anton', s.value, 120, y, fitT('anton', s.value, 72, 560), { fill: i === 0 ? a.key : C_WHITE }).svg}
    ${T('body', s.label, SQ - 120, y - 6, fitT('body', s.label, 27, 400), { anchor: 'end', fill: 'rgba(255,255,255,0.72)' }).svg}
    <line x1="120" y1="${y + 24}" x2="${SQ - 120}" y2="${y + 24}" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`;
  }).join('');
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: (headline2 || headline1 || '').split(' ')[0] })}
  ${sMast(SQ, eyebrowText, a)}
  ${T('anton', headline1, 60, 262, hFs, { fill: C_WHITE }).svg}
  ${headline2 ? T('anton', headline2, 60, h2Y, hFs, { fill: a.key, skew: -6 }).svg : ''}
  ${rows}
  ${sBar(SQ, SQ, cta == null ? 'SEE EVERY GRADED CALL  →' : cta, a, footNote ? { sub: footNote.toUpperCase() } : {})}
  </svg>`;
  await render(file, base);
}

// DAILY: the day's calls, named. One card, because a follower wants the slate
// in a glance; the per-match cards already exist for depth.
async function todaysCallsCard(calls, file) {
  await reportCard({
    eyebrowText: "On court today · locked before play",
    headline1: `${calls.length} CALL${calls.length === 1 ? '' : 'S'}`,
    headline2: 'LOCKED',
    stats: calls.slice(0, 4).map((p) => ({
      value: `${Math.round(p.favProb * 100)}%`,
      label: `${last(p.favName)} over ${last(p.favorite === p.p1 ? p.name2 : p.name1)}`,
    })),
    footNote: 'timestamped before play · graded automatically after',
    file,
    accent: PAL.calls.key,
    cta: 'EVERY CALL, GRADED  →',
  });
}

// MOMENTS: the upset, on the definition that carries information - our pick is
// not the market's favourite, so the ticket is longer than the risk.
async function upsetCallCard(p, file) {
  const o = ourPrice(p);
  const mkt = marketProbOfOurPick(p);
  await reportCard({
    eyebrowText: 'Upset watch · we disagree with the market',
    headline1: 'WE TAKE THE',
    headline2: 'UNDERDOG',
    stats: [
      { value: `${Math.round(p.favProb * 100)}%`, label: `we say ${last(p.favName)}` },
      // "the market says the same player" described the mechanic and buried
      // the point. The card exists because the two numbers CONFLICT, so the
      // label names the conflict.
      { value: `${Math.round(mkt * 100)}%`, label: 'the market disagrees' },
      { value: `$${(STAKE * o).toFixed(2)}`, label: `what $${STAKE} returns if it lands` },
    ],
    // The stakes of the disagreement, stated. Two numbers this far apart on
    // one match cannot both be right, and saying so is the whole reason the
    // card is worth posting.
    footNote: 'one of us has to be wrong · we publish which, either way',
    file,
    accent: PAL.edge.key,
    cta: 'EVERY DISAGREEMENT  →',
  });
}

// PROMO: the restraint. Nobody else in this space advertises the matches they
// decline, and it is the honest explanation for a card with nothing on it.
async function noCallCard({ passed, total, leanAcc, cuts }, file) {
  await reportCard({
    eyebrowText: 'How it works · sometimes we pass',
    headline1: 'WE DO NOT',
    headline2: 'CALL EVERYTHING',
    stats: [
      { value: `${passed.toLocaleString()}`, label: `matches passed on, of ${total.toLocaleString()} graded` },
      { value: `${leanAcc}%`, label: 'of those leans landed - a coin flip, which is the point' },
      { value: cuts, label: 'confidence cutoff, set per tour and surface' },
    ],
    footNote: 'a model with an opinion about everything has one about nothing',
    file,
    accent: PAL.calls.key,
    cta: 'HOW WE GRADE  →',
  });
}

// HYPE: a build-up card that says we are LESS confident here. Unusual for the
// format and true, which is why it earns attention.
async function surfaceCutoffCard({ surface, cut, tour, calls, acc }, file) {
  await reportCard({
    eyebrowText: `${surface} court · where we call the least`,
    headline1: `${Math.round(cut * 100)}% TO`,
    headline2: 'MAKE A CALL',
    stats: [
      { value: `${Math.round(cut * 100)}%`, label: `our ${tour.toUpperCase()} ${surface} cutoff - the highest we set` },
      { value: calls.toLocaleString(), label: 'matches that cleared it this season' },
      { value: `${acc}%`, label: 'of those we called right' },
    ],
    footNote: 'fewer calls where the model is least reliable',
    file,
    accent: PAL.calls.key,
    cta: 'THE PROJECTED DRAW  →',
  });
}

// Rivalry card: an upcoming pick where the pair has real history.
async function rivalryCard(p, h2hRec, ourRecord, file) {
  const a = paletteFor(p.event, 'calls');
  const favIsP1 = p.favorite === p.p1;
  const PW = 402, PH = 452, PY = 456, aX = 60, bX = SQ - 60 - PW, midY = PY + PH / 2;
  const bg = await duoStage(p.surface, SQ, SQ);
  const [aImg, bImg] = await Promise.all([
    duoPanel(photoPath(p.tour, p.p1), PW, PH, favIsP1 ? 'winner' : 'loser'),
    duoPanel(photoPath(p.tour, p.p2), PW, PH, favIsP1 ? 'loser' : 'winner'),
  ]);
  const meetings = h2hRec.w1 + h2hRec.w2;
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.36"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${aX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${favIsP1 ? a.key : a.sub}" fill-opacity="${favIsP1 ? 0.5 : 0.3}" filter="url(#pglow)"/>
    <rect x="${bX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${favIsP1 ? a.sub : a.key}" fill-opacity="${favIsP1 ? 0.3 : 0.5}" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${p.event} · ${fmtDate(p.date)}`, a, { tour: p.tour })}
    ${T('bebas', 'THEY MEET AGAIN', 60, 180, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', 'THE RIVALRY,', 60, 296, fitT('anton', 'THE RIVALRY,', 92, SQ - 120), { fill: C_WHITE }).svg}
    ${T('anton', `ROUND ${meetings + 1}`, 60, 392, fitT('anton', `ROUND ${meetings + 1}`, 92, SQ - 120), { fill: a.key, skew: -6 }).svg}
    <rect x="${aX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${favIsP1 ? a.key : 'rgba(255,255,255,0.5)'}" stroke-width="${favIsP1 ? 4 : 3}"/>
    <rect x="${bX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${favIsP1 ? 'rgba(255,255,255,0.5)' : a.key}" stroke-width="${favIsP1 ? 3 : 4}"/>
    <circle cx="${SQ / 2}" cy="${midY}" r="54" fill="${a.ink[2]}" stroke="${a.key}" stroke-width="3"/>
    ${T('anton', `${h2hRec.w1}-${h2hRec.w2}`, SQ / 2, midY + 16, 46, { anchor: 'middle', fill: C_WHITE }).svg}
    ${sPlate(aX + PW / 2, PY + PH - 28, last(p.name1).toUpperCase(), favIsP1 ? a.key : C_WHITE, favIsP1, a.ink[2])}
    ${sPlate(bX + PW / 2, PY + PH - 28, last(p.name2).toUpperCase(), favIsP1 ? C_WHITE : a.key, !favIsP1, a.ink[2])}
    ${sBar(SQ, SQ, ourRecord && ourRecord.n > 0
      ? `WE'VE CALLED ${ourRecord.correct} OF ${ourRecord.n} MEETINGS`
      : `OUR CALL: ${last(p.favName).toUpperCase()} · ${pctTxt(p.favProb)}`, a)}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: aImg, left: aX, top: PY },
    { input: bImg, left: bX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
}

// ── HYPE: the next grand slam, promoted ─────────────────────────────────────
// Photo countdown hero: the slam's own stadium, the day count, and the
// promise ("picks live the moment the draw drops").
async function hypeCountdownCard(next, days, file) {
  const a = SLAM_PAL[next.label] || PAL.calls;
  const bg = await duoStage(next.surface, SQ, SQ);
  const dateTxt = new Date(next.startsAt).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const hero = T('anton', String(days), SQ / 2, 700, 300, { anchor: 'middle', fill: a.key });
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.42"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.2}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, 'The Next Major', a)}
    ${T('bebas', 'COUNTDOWN', SQ / 2, 250, 42, { anchor: 'middle', fill: a.sub, tracking: 7 }).svg}
    ${T('anton', next.label.toUpperCase(), SQ / 2, 360, fitT('anton', next.label.toUpperCase(), 120, SQ - 120), { anchor: 'middle', fill: C_WHITE }).svg}
    <g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}
    ${T('black', 'DAYS TO GO', SQ / 2, 770, 34, { anchor: 'middle', fill: C_WHITE, tracking: 6 }).svg}
    ${T('body', `first ball ${dateTxt} · ${next.surface} court`, SQ / 2, 828, fitT('body', `first ball ${dateTxt} · ${next.surface} court`, 27, SQ - 140), { anchor: 'middle', fill: C_MUTE }).svg}
    ${sBar(SQ, SQ, 'PICKS DROP WHEN THE DRAW DOES  →', a)}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [{ input: await rr(scrim), left: 0, top: 0 }, { input: await rr(top), left: 0, top: 0 }]);
}

// Projected favorites for the next slam - only when the off-season
// projection is live in title_odds.json (it replaces the last slam's final
// state once ESPN's event ages out).
async function hypeFavoritesCard(o, tour, file) {
  const top = (o.odds || []).filter((p) => p.prob > 0).slice(0, 5);
  if (top.length < 5) return false;
  const a = paletteFor(o.event, 'calls');
  const maxProb = Math.max(...top.map((p) => p.prob), 0.01);
  const rowH = 122, startY = 348;
  const comps = [];
  let rowsSvg = '';
  for (let i = 0; i < top.length; i++) {
    const p = top[i], y = startY + i * rowH, pct = Math.round(p.prob * 100);
    const w = Math.max(16, (p.prob / maxProb) * 380);
    rowsSvg += `
    ${T('black', p.name.toUpperCase(), 214, y, fitT('black', p.name.toUpperCase(), 40, SQ - 214 - 170, 1), { fill: C_WHITE, tracking: 1 }).svg}
    <rect x="214" y="${y + 18}" width="${w.toFixed(0)}" height="24" rx="12" fill="url(#keyGrad)"/>
    ${T('anton', pct < 1 ? '<1%' : `${pct}%`, 214 + w + 18, y + 44, 46, { fill: a.key }).svg}
    <line x1="80" y1="${y + 64}" x2="${SQ - 80}" y2="${y + 64}" stroke="rgba(255,255,255,0.08)" stroke-width="2"/>`;
    if (p.id) comps.push({ input: await circlePhoto(photoPath(tour, p.id), 92), left: 92, top: y - 32 });
  }
  const hlW = measureT('anton', 'THE', 96) + 30;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'NEXT' })}
  ${sMast(SQ, `${o.event} ${tour.toUpperCase()} · Projected Field`, a)}
  ${T('bebas', 'PRICED FROM DAY ONE', 62, 200, 36, { fill: a.sub, tracking: 4 }).svg}
  ${T('anton', 'THE', 60, 300, 96, { fill: C_WHITE }).svg}${T('anton', 'FAVORITES', 60 + hlW, 300, fitT('anton', 'FAVORITES', 96, SQ - 60 - hlW - 60), { fill: a.key, skew: -6 }).svg}
  ${rowsSvg}
  ${sBar(SQ, SQ, 'RE-PRICED UNTIL THE DRAW DROPS  →', a, { sub: "FROM TODAY'S RANKINGS · SIMULATED 2,000×" })}
  </svg>`;
  await render(file, base, comps);
  return true;
}

// Story-format countdown: day count + the model's record on the slam's
// surface + the promise, sized for an Instagram story.
async function hypeStoryCard(next, days, recs, file) {
  const a = SLAM_PAL[next.label] || PAL.calls;
  const hero = T('anton', String(days), ST_W / 2, 900, 400, { anchor: 'middle', fill: a.key });
  const recRows = recs.map((r, i) => T('body', `${r.tour.toUpperCase()} on ${next.surface} this season: ${r.acc}% of winners called`, ST_W / 2, 1180 + i * 58, fitT('body', `${r.tour.toUpperCase()} on ${next.surface} this season: ${r.acc}% of winners called`, 30, ST_W - 140), { anchor: 'middle', fill: C_MUTE }).svg).join('');
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, ST_W, ST_H, { ghost: 'MAJOR' })}
  ${sMast(ST_W, 'The Next Major', a)}
  ${T('bebas', 'COUNTDOWN', ST_W / 2, 320, 46, { anchor: 'middle', fill: a.sub, tracking: 8 }).svg}
  ${T('anton', next.label.toUpperCase(), ST_W / 2, 440, fitT('anton', next.label.toUpperCase(), 130, ST_W - 120), { anchor: 'middle', fill: C_WHITE }).svg}
  <g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}
  ${T('black', 'DAYS TO GO', ST_W / 2, 1000, 40, { anchor: 'middle', fill: C_WHITE, tracking: 8 }).svg}
  ${recRows}
  ${recs.length ? T('bodyMed', 'season benchmark, re-simulated daily', ST_W / 2, 1180 + recs.length * 58 + 12, 24, { anchor: 'middle', fill: 'rgba(255,255,255,0.42)' }).svg : ''}
  ${sBar(ST_W, ST_H, 'LOCKED BEFORE PLAY, GRADED IN PUBLIC', a, { sub: 'THE DRAW, PRICED FROM DAY ONE' })}
  </svg>`;
  await render(file, base);
}

async function oddsMoversCard(o, tour, file) {
  const hist = o.history || [];
  if (hist.length < 2 || o.status !== 'live') return false;
  const cur = hist[hist.length - 1].odds || {};
  const prev = hist[hist.length - 2].odds || {};
  const deltas = (o.odds || [])
    .map((p) => ({ ...p, delta: prev[p.name] != null ? p.prob - prev[p.name] : 0 }))
    .filter((p) => Math.abs(p.delta) >= 0.02);
  if (!deltas.length) return false;
  const riser = [...deltas].sort((a, b) => b.delta - a.delta)[0];
  const faller = [...deltas].sort((a, b) => a.delta - b.delta)[0];
  if (!riser || riser.delta <= 0) return false;

  const a = paletteFor(o.event, 'calls');
  const spark = (name) => {
    const series = hist.map((h) => h.odds?.[name]).filter((v) => v != null);
    if (series.length < 2) return '';
    const maxV = Math.max(...series, 0.01);
    const pts = series.map((v, i) => `${(i / (series.length - 1)) * 240},${54 - (v / maxV) * 50}`).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${a.key}" stroke-opacity="0.7" stroke-width="4"/>`;
  };
  const comps = [];
  const row = (p, y, up) => {
    const pct = Math.round(p.prob * 100), d = Math.round(Math.abs(p.delta) * 100), col = up ? '#3ddc84' : '#ff5c5c';
    const numW = measureT('anton', String(d), 108), triR = SQ - 96 - numW - 18, triL = triR - 46, triC = (triL + triR) / 2;
    const tri = up
      ? `<polygon points="${triL},${y + 20} ${triR},${y + 20} ${triC},${y - 22}" fill="${col}"/>`
      : `<polygon points="${triL},${y - 22} ${triR},${y - 22} ${triC},${y + 20}" fill="${col}"/>`;
    return `
    ${T('anton', p.name.toUpperCase(), 250, y, fitT('anton', p.name.toUpperCase(), 58, SQ - 250 - 330), { fill: C_WHITE }).svg}
    ${T('body', `title chance today: ${pct < 1 ? '<1' : pct}%`, 250, y + 48, 27, { fill: C_MUTE }).svg}
    <g transform="translate(250 ${y + 72})">${spark(p.name)}</g>
    ${tri}${T('anton', String(d), SQ - 96, y + 16, 108, { anchor: 'end', fill: col }).svg}
    ${T('black', 'PTS OVERNIGHT', SQ - 96, y + 56, 22, { anchor: 'end', fill: 'rgba(255,255,255,0.6)', tracking: 2 }).svg}`;
  };
  if (riser.id) comps.push({ input: await circlePhoto(photoPath(tour, riser.id), 140), left: 84, top: 384 });
  if (faller?.id && faller.delta < 0) comps.push({ input: await circlePhoto(photoPath(tour, faller.id), 140), left: 84, top: 664 });
  const hlW = measureT('anton', 'ODDS', 96) + 30;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'ODDS' })}
  ${sMast(SQ, `${o.event} ${tour.toUpperCase()} · The Market Moved`, a)}
  ${T('anton', 'ODDS', 60, 300, 96, { fill: C_WHITE }).svg}${T('anton', 'MOVERS', 60 + hlW, 300, fitT('anton', 'MOVERS', 96, SQ - 60 - hlW - 60), { fill: a.key, skew: -6 }).svg}
  ${row(riser, 444, true)}
  ${faller && faller.delta < 0 ? row(faller, 724, false) : ''}
  ${sBar(SQ, SQ, 'THE DRAW, RE-PRICED DAILY  →', a, { sub: 'MOVES SINCE YESTERDAY · SIMULATED 2,000×' })}
  </svg>`;
  await render(file, base, comps);
  return true;
}

// ── MOMENTS: streak detector ───────────────────────────────────────────────
// Longest CURRENT run of consecutive correct deployed calls in any tour x
// surface cell. Only posts when it grows past the last posted mark.
function currentStreaks(track) {
  const cells = new Map();
  for (const m of track.matches || []) {
    const k = `${m.tour}|${m.surface}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(m);
  }
  const out = [];
  for (const [k, list] of cells) {
    list.sort((a, b) => new Date(b.date) - new Date(a.date));
    let n = 0;
    for (const m of list) { if (pickCorrect(m)) n++; else break; }
    out.push({ key: k, len: n, tour: k.split('|')[0], surface: k.split('|')[1] });
  }
  return out.sort((a, b) => b.len - a.len);
}

async function streakCard(streak, file) {
  const a = PAL.calls;
  const hero = T('anton', String(streak.len), SQ / 2, 476, 300, { anchor: 'middle', fill: a.key });
  const sub = `${streak.tour.toUpperCase()} ${streak.surface}-court winners called in a row`;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'HOT' })}
  ${sMast(SQ, 'The Model Is Rolling', a)}
  ${T('bebas', 'ON A HEATER', SQ / 2, 200, 40, { anchor: 'middle', fill: a.sub, tracking: 5 }).svg}
  <g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}
  ${T('anton', 'STRAIGHT', SQ / 2, 572, fitT('anton', 'STRAIGHT', 100, SQ - 140), { anchor: 'middle', fill: C_WHITE, skew: -5 }).svg}
  ${T('body', sub, SQ / 2, 644, fitT('body', sub, 32, SQ - 150), { anchor: 'middle', fill: C_MUTE }).svg}
  ${sBar(SQ, SQ, 'STREAKS END, RECEIPTS DON’T  →', a)}
  </svg>`;
  await render(file, base);
}

// ── MOMENTS: when a seed falls ─────────────────────────────────────────────
// What we said, what the market said, side by side.
//
// The card used to shout "UPSET". That is the trade's filing term for any
// result against the odds - a 55/45 going the 45 way is an upset - so on a
// card built around a genuine shock it undersold the thing it was reporting,
// and it read as jargon besides. The headline now says what actually
// happened; "nobody saw it coming" is the claim the three rows underneath
// then substantiate, one source at a time.
async function upsetAutopsyCard(m, wRank, lRank, tour, file) {
  const wName = m.winner === m.p1 ? m.name1 : m.name2;
  const lName = m.winner === m.p1 ? m.name2 : m.name1;
  const weCalled = pickFav(m) === m.winner;
  const wePct = Math.round(pickFavProb(m) * 100);
  const marketCalled = m.oddFav != null ? m.oddFav === m.winner : null;
  const a = PAL.upset;
  const wid = m.winner === m.p1 ? m.p1 : m.p2;
  const comps = [{ input: await circlePhoto(photoPath(tour, wid), 156), left: SQ / 2 - 78, top: 262 }];
  const matchup = `${last(wName).toUpperCase()} D. ${last(lName).toUpperCase()}`;
  // 62 is what the two lines fit in vertically between the masthead rule and
  // the photo; fitT only ever shrinks it further if the type is wider than
  // the canvas.
  const autopsyTitleSize = fitT('anton', 'THIS COMING', 62, SQ - 160);
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'SEED DOWN' })}
  ${sMast(SQ, `${m.event || 'Tour'} · Seed Down`, a)}
  ${/* Two lines, not one. The headline slot was built for a single word at
       116pt; the sentence is the better title but it cannot be set that way,
       so it takes the same block as a stacked pair, sized off the LONGER line
       so the two always match. The block still clears the photo below it. */''}
  ${T('anton', 'NOBODY SAW', SQ / 2, 186, autopsyTitleSize, { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('anton', 'THIS COMING', SQ / 2, 250, autopsyTitleSize, { anchor: 'middle', fill: a.key }).svg}
  ${T('anton', matchup, SQ / 2, 494, fitT('anton', matchup, 58, SQ - 140), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('body', `No. ${wRank} beats No. ${lRank}${m.score ? ` · ${m.score}` : ''}`, SQ / 2, 540, fitT('body', `No. ${wRank} beats No. ${lRank}${m.score ? ` · ${m.score}` : ''}`, 28, SQ - 160), { anchor: 'middle', fill: C_MUTE }).svg}
  ${statRow(632, 'OUR CALL', weCalled ? `CALLED IT · ${wePct}% ${last(wName).toUpperCase()}` : `MISSED · ${wePct}% ${last(lName).toUpperCase()}`, weCalled ? '#3ddc84' : '#ff5c5c')}
  ${statRow(712, 'THE MARKET', marketCalled == null ? 'NO LINE' : marketCalled ? 'SAW IT COMING' : 'FOOLED TOO', marketCalled == null ? C_WHITE : marketCalled ? '#3ddc84' : '#ff5c5c')}
  ${statRow(792, 'THE RANKINGS', 'NEVER SAW IT', '#ff5c5c')}
  ${sBar(SQ, SQ, 'GRADED EITHER WAY  →', a, { sub: "THAT'S THE WHOLE POINT" })}
  </svg>`;
  await render(file, base, comps);
}

// ── EDGE: us vs the betting market, graded ─────────────────────────────────
// Vig-stripped implied probability for p1 from decimal closing odds (same
// math as src/pages/EdgeBoard.js - keep in step).
function impliedP1(od1, od2) {
  const r1 = 1 / od1, r2 = 1 / od2;
  return r1 / (r1 + r2);
}

// The biggest recent SPLIT: a graded match where our pick and the market's
// favorite differed. Both calls on the card, both graded - the honesty is
// the aesthetic.
async function edgeSplitCard(m, tour, file) {
  const ourFavIsP1 = pickFav(m) === m.p1;
  const ourName = ourFavIsP1 ? m.name1 : m.name2;
  const mktName = m.oddFav === m.p1 ? m.name1 : m.name2;
  const ourPct = Math.round(pickFavProb(m) * 100);
  const mktP1 = impliedP1(m.od1, m.od2);
  const mktPct = Math.round((m.oddFav === m.p1 ? mktP1 : 1 - mktP1) * 100);
  const weWon = pickCorrect(m);
  const a = PAL.edge;
  const wName = m.winner === m.p1 ? m.name1 : m.name2;
  const comps = [{ input: await circlePhoto(photoPath(tour, m.winner), 156), left: SQ / 2 - 78, top: 268 }];
  const wonLine = `${last(wName).toUpperCase()} WON`;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'SPLIT' })}
  ${sMast(SQ, `${m.event || 'Tour'} · The Split`, a)}
  ${centerLine(SQ, 236, fitT('anton', 'THE EDGE', 110, SQ - 140), [{ t: 'THE ', c: C_WHITE }, { t: weWon ? 'EDGE' : 'MISS', c: weWon ? a.key : '#ff5c5c', skew: -6 }])}
  ${T('anton', wonLine, SQ / 2, 508, fitT('anton', wonLine, 56, SQ - 140), { anchor: 'middle', fill: C_WHITE }).svg}
  ${m.score ? T('body', m.score, SQ / 2, 550, 30, { anchor: 'middle', fill: C_MUTE }).svg : ''}
  ${statRow(640, 'WE SAID', `${last(ourName).toUpperCase()} · ${ourPct}%`, weWon ? '#3ddc84' : '#ff5c5c')}
  ${statRow(720, 'MARKET SAID', `${last(mktName).toUpperCase()} · ${mktPct}%`, m.oddCorrect ? '#3ddc84' : '#ff5c5c')}
  ${sBar(SQ, SQ, 'EVERY SPLIT, GRADED  →', a, { sub: 'ONE SIDE IS RIGHT · BOTH GET GRADED' })}
  </svg>`;
  await render(file, base, comps);
}

// A FORWARD split: a still-pending pick where we back the market's underdog
// at lock time. The receipt is written before the match - that's the brag.
async function forwardEdgeCard(p, mktPct, file) {
  const a = PAL.edge;
  const oppName = p.favorite === p.p1 ? p.name2 : p.name1;
  const comps = [{ input: await circlePhoto(photoPath(p.tour, p.favorite), 160), left: SQ / 2 - 80, top: 268 }];
  const matchup = `${last(p.favName).toUpperCase()} OVER ${last(oppName).toUpperCase()}`;
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'LOCKED' })}
  ${sMast(SQ, `${p.event || 'Tour'} · Locked, Not Yet Played`, a)}
  ${centerLine(SQ, 234, fitT('anton', 'WE TOOK THE DOG', 92, SQ - 140), [{ t: 'WE TOOK THE ', c: C_WHITE }, { t: 'DOG', c: a.key, skew: -6 }])}
  ${T('anton', matchup, SQ / 2, 516, fitT('anton', matchup, 56, SQ - 140), { anchor: 'middle', fill: C_WHITE }).svg}
  ${statRow(636, 'WE SAY', `${last(p.favName).toUpperCase()} · ${Math.round(p.favProb * 100)}%`, a.key)}
  ${statRow(716, 'MARKET SAYS', `${last(p.favName).toUpperCase()} · ONLY ${mktPct}%`, C_WHITE)}
  ${sBar(SQ, SQ, 'THE FORWARD BOARD  →', a, { sub: 'ODDS CAUGHT AT LOCK · GRADED IN DAYS' })}
  </svg>`;
  await render(file, base, comps);
}

// ── DAILY: tale of the tape for the marquee matchup ────────────────────────
// Five comparisons, not three: rank, the Form rating, recent form, the season
// record on this surface, and career head-to-head - with the market's price
// joining our call on the bottom bar when the match is priced. The stat
// column sits on its own dark plate: the values used to be drawn straight
// over the photo scrim, and between two bright panels they were barely
// legible at feed size.
async function taleOfTheTape(p, ctx, forms, file) {
  const a = paletteFor(p.event, 'calls');
  const favIsP1 = p.favorite === p.p1;
  const PW = 330, PH = 430, PY = 356, aX = 64, bX = SQ - 64 - PW;
  const bg = await duoStage(p.surface, SQ, SQ);
  const [aImg, bImg] = await Promise.all([
    // Both in colour. The tape is a COMPARISON - two players set side by
    // side on equal terms - and greying one of them out announced the verdict
    // before the reader had read a single row. Our pick is already marked by
    // the numbers and the accent; it does not also need the other player
    // drained of colour to make the point.
    duoPanel(photoPath(p.tour, p.p1), PW, PH, 'winner'),
    duoPanel(photoPath(p.tour, p.p2), PW, PH, 'winner'),
  ]);
  const f1 = forms.get(p.p1), f2 = forms.get(p.p2);
  // Row pitch 76 fits five rows inside the panel column; value size drops
  // from 46 to 40 to keep the numerals clear of each other at that pitch.
  const midRow = (y, label, va, vb) => `
    ${T('black', label, SQ / 2, y, Math.min(23, fitT('black', label, 23, 264, 3)), { anchor: 'middle', fill: 'rgba(255,255,255,0.78)', tracking: 3 }).svg}
    ${T('anton', va, SQ / 2 - 94, y + 44, 40, { anchor: 'middle', fill: favIsP1 ? a.key : C_WHITE }).svg}
    ${T('anton', vb, SQ / 2 + 94, y + 44, 40, { anchor: 'middle', fill: favIsP1 ? C_WHITE : a.key }).svg}`;
  const wl = (r) => (r ? `${r.w}-${r.l}` : '–');
  const surfLabel = `${String(p.surface || '').toUpperCase()} THIS SEASON`;
  const barTxt = `OUR CALL: ${last(p.favName).toUpperCase()} · ${Math.round(p.favProb * 100)}%`
    + (ctx?.market != null ? ` · MARKET ${Math.round(ctx.market * 100)}%` : '');
  const hlW = measureT('anton', 'TALE OF', 96) + 50;
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.36"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.16}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${aX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${favIsP1 ? a.key : a.sub}" fill-opacity="${favIsP1 ? 0.5 : 0.3}" filter="url(#pglow)"/>
    <rect x="${bX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${favIsP1 ? a.sub : a.key}" fill-opacity="${favIsP1 ? 0.3 : 0.5}" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${p.event} · ${fmtDate(p.date)} · The Marquee`, a, { tour: p.tour })}
    ${T('anton', 'TALE OF ', 60, 296, 96, { fill: C_WHITE }).svg}
    ${T('anton', 'THE TAPE', 60 + hlW, 296, 96, { fill: a.key, skew: -6 }).svg}
    <rect x="${SQ / 2 - 146}" y="${PY + 34}" width="292" height="${PH - 40}" rx="24" fill="#05070c" fill-opacity="0.72" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
    <rect x="${aX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${favIsP1 ? a.key : 'rgba(255,255,255,0.45)'}" stroke-width="${favIsP1 ? 4 : 3}"/>
    <rect x="${bX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${favIsP1 ? 'rgba(255,255,255,0.45)' : a.key}" stroke-width="${favIsP1 ? 3 : 4}"/>
    ${sPlate(aX + PW / 2, PY + PH + 40, last(p.name1).toUpperCase(), favIsP1 ? a.key : C_WHITE, favIsP1, a.ink[2])}
    ${sPlate(bX + PW / 2, PY + PH + 40, last(p.name2).toUpperCase(), favIsP1 ? C_WHITE : a.key, !favIsP1, a.ink[2])}
    ${midRow(428, 'RANK', p.rank1 ? `#${p.rank1}` : '–', p.rank2 ? `#${p.rank2}` : '–')}
    ${midRow(504, 'FORM RATING', ctx?.elo?.r1 ? String(ctx.elo.r1) : '–', ctx?.elo?.r2 ? String(ctx.elo.r2) : '–')}
    ${midRow(580, 'RECENT FORM', wl(f1), wl(f2))}
    ${midRow(656, surfLabel, wl(ctx?.surf?.a), wl(ctx?.surf?.b))}
    ${midRow(732, 'CAREER H2H', ctx?.h2h ? String(ctx.h2h.w1) : '–', ctx?.h2h ? String(ctx.h2h.w2) : '–')}
    ${sBar(SQ, SQ, barTxt, a)}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: aImg, left: aX, top: PY },
    { input: bImg, left: bX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
}

// ── WEEKLY: upset of the week - the underdog we backed who came through ────
// One photo, two numbers: what we said and what the market said. Only exists
// when we beat the market's favourite, so the caption never has to stretch.
async function upsetOfWeekCard(m, tour, file) {
  const a = paletteFor(m.event, 'edge');
  const pickId = pickFav(m) === m.p1 ? m.p1 : m.p2;
  const pickName = pickFav(m) === m.p1 ? m.name1 : m.name2;
  const otherName = pickFav(m) === m.p1 ? m.name2 : m.name1;
  const wePct = Math.round(pickFavProb(m) * 100);
  const q1 = 1 / m.od1, q2 = 1 / m.od2;
  const mkPick = (pickFav(m) === m.p1 ? q1 : q2) / (q1 + q2);
  const PW = 420, PH = 600, PY = 300, PX = SQ - 60 - PW, colW = PX - 60 - 30;
  const bg = await duoStage(m.surface, SQ, SQ);
  const photo = await duoPanel(photoPath(tour, pickId), PW, PH, 'winner');
  const uFs = fitT('anton', 'UPSET', 118, colW);
  const scrim = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    <rect width="${SQ}" height="${SQ}" fill="#000" fill-opacity="0.42"/>
    <ellipse cx="${SQ * 0.5}" cy="${SQ * 0.18}" rx="${SQ * 0.7}" ry="${SQ * 0.4}" fill="url(#bloom2)"/>
    <polygon points="${SQ},0 ${SQ},${SQ * 0.08} ${SQ * 0.86},0" fill="${a.key}"/>
    <rect x="${PX - 6}" y="${PY - 6}" width="${PW + 12}" height="${PH + 12}" rx="34" fill="${a.key}" fill-opacity="0.55" filter="url(#pglow)"/>
    <rect width="${SQ}" height="${SQ}" fill="url(#vig)"/></svg>`;
  const top = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
    ${sMast(SQ, `${m.event} · The Week in Calls`, a, { tour })}
    ${T('bebas', 'UPSET OF THE WEEK', 60, 232, 38, { fill: a.sub, tracking: 5 }).svg}
    ${T('anton', 'THE', 60, 366, uFs, { fill: C_WHITE }).svg}
    ${T('anton', 'UPSET', 60, 366 + Math.round(uFs * 0.92), uFs, { fill: a.key, skew: -7 }).svg}
    ${T('anton', `${wePct}%`, 62, 620, 96, { fill: a.key }).svg}
    ${T('body', `our call on ${last(pickName)}`, 62, 668, fitT('body', `our call on ${last(pickName)}`, 26, colW), { fill: C_MUTE }).svg}
    ${T('anton', `${Math.round(mkPick * 100)}%`, 62, 790, 72, { fill: 'rgba(255,255,255,0.72)' }).svg}
    ${T('body', 'what the market gave the same result', 62, 836, fitT('body', 'what the market gave the same result', 24, colW), { fill: C_MUTE }).svg}
    <rect x="${PX}" y="${PY}" width="${PW}" height="${PH}" rx="28" fill="none" stroke="${a.key}" stroke-width="5"/>
    ${sPlate(PX + PW / 2, PY + PH + 42, pickName.toUpperCase(), a.key, true, a.ink[2])}
    ${sBar(SQ, SQ, `BEAT ${last(otherName).toUpperCase()}${m.score ? ` · ${m.score.toUpperCase()}` : ''} · LOCKED BEFORE PLAY`, a)}
    </svg>`;
  const rr = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(SQ, SQ).png().toBuffer();
  await renderOn(file, bg, [
    { input: await rr(scrim), left: 0, top: 0 },
    { input: photo, left: PX, top: PY },
    { input: await rr(top), left: 0, top: 0 },
  ]);
}

// ── PROMO: the trust card (monthly calibration receipt) ────────────────────
async function trustCard(track, file) {
  const ms = (track.matches || []);
  const buckets = [
    { label: '50-60%', lo: 0.5, hi: 0.6 },
    { label: '60-70%', lo: 0.6, hi: 0.7 },
    { label: '70-85%', lo: 0.7, hi: 0.85 },
    { label: '85%+', lo: 0.85, hi: 1.01 },
  ].map((b) => {
    const list = ms.filter((m) => pickFavProb(m) >= b.lo && pickFavProb(m) < b.hi);
    const won = list.filter((m) => pickCorrect(m)).length;
    return { ...b, n: list.length, won: list.length ? Math.round((won / list.length) * 100) : null };
  }).filter((b) => b.n >= 30);
  if (buckets.length < 3) return false;
  const a = PAL.receipts;
  const startY = buckets.length >= 4 ? 486 : 512;
  const step = buckets.length >= 4 ? 104 : 118;
  const rows = buckets.map((b, i) => {
    const y = startY + i * step;
    return `
    ${T('body', 'we said', 130, y - 8, 26, { fill: 'rgba(255,255,255,0.7)' }).svg}${T('anton', b.label, 130 + measureT('body', 'we said ', 26), y, 40, { fill: C_WHITE }).svg}
    ${T('anton', `WON ${b.won}%`, SQ - 130, y, 50, { anchor: 'end', fill: a.key }).svg}
    ${T('bodyMed', `${b.n.toLocaleString()} calls`, SQ - 130, y + 32, 22, { anchor: 'end', fill: 'rgba(255,255,255,0.5)' }).svg}
    <line x1="130" y1="${y + 50}" x2="${SQ - 130}" y2="${y + 50}" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`;
  }).join('');
  const base = `<svg width="${SQ}" height="${SQ}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, SQ, SQ, { ghost: 'TRUST' })}
  ${sMast(SQ, 'Calibration Check · Updated Monthly', a)}
  ${T('anton', 'WHEN WE SAY IT,', 60, 268, fitT('anton', 'WHEN WE SAY IT,', 100, SQ - 120), { fill: C_WHITE }).svg}
  ${T('anton', 'WE MEAN IT', 60, 366, fitT('anton', 'WE MEAN IT', 100, SQ - 120), { fill: a.key, skew: -6 }).svg}
  ${rows}
  ${sBar(SQ, SQ, 'DO THE ODDS MEAN IT?  →', a, { sub: 'STATED CONFIDENCE VS WHAT HAPPENED' })}
  </svg>`;
  await render(file, base);
  return true;
}

// ── FORMATS: 4:5 portrait variants + 16:9 banner ───────────────────────────
const PT_W = 1080, PT_H = 1350;

// Centered multi-part line (mixed colours) via exact fontkit widths. Parts are
// trimmed and separated by an explicit gap (fontkit drops trailing spaces, and
// a skewed accent word would otherwise lean into the previous word).
function centerLine(w, y, size, parts) {
  const gap = size * 0.32;
  const widths = parts.map((pp) => measureT('anton', pp.t.trim(), size));
  const total = widths.reduce((s, x) => s + x, 0) + gap * (parts.length - 1);
  let x = w / 2 - total / 2, out = '';
  parts.forEach((pp, i) => { out += T('anton', pp.t.trim(), x, y, size, { fill: pp.c, skew: pp.skew || 0 }).svg; x += widths[i] + gap; });
  return out;
}

async function coverPortrait(picks, sc, file) {
  const ev = picks[0]?.event || 'The Tour';
  const a = paletteFor(ev, 'calls');
  const upsets = picks.filter((p) => p._flags.upset).length;
  const hs = 212;
  const glowWord = T('anton', 'CALLS', 60, 724, hs, { fill: a.key });
  const subTxt = `${picks.length} match${picks.length > 1 ? 'es' : ''}, locked before a ball was struck${upsets ? ` · ${upsets} upset${upsets > 1 ? 's' : ''}` : ''}`;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, PT_W, PT_H, { ghost: 'CALLS' })}
  ${sMast(PT_W, `${ev} · ${fmtDate(picks[0]?.date || Date.now())}`, a)}
  ${T('bebas', 'THE PICKS ARE IN', 62, 320, 44, { fill: a.sub, tracking: 6 }).svg}
  ${T('anton', "TODAY'S", 60, 524, hs, { fill: C_WHITE }).svg}
  <g filter="url(#glow)" opacity="0.55">${glowWord.svg}</g>
  ${T('anton', 'CALLS', 60, 724, hs, { fill: a.key, skew: -7 }).svg}
  ${T('body', subTxt, 64, 806, 34, { fill: C_MUTE }).svg}
  ${sChip(PT_W / 2, 878, sc.proofPill.toUpperCase(), a)}
  ${sBar(PT_W, PT_H, 'SWIPE FOR EVERY PICK  →', a)}
  </svg>`;
  await render(file, base);
}

async function proofPortrait(track, sc, file) {
  const ms = track.matches || [];
  const n = ms.length;
  const acc = n ? Math.round(ms.filter((m) => pickCorrect(m)).length / n * 100) : 0;
  const a = PAL.receipts;
  const hero = T('anton', `${acc}%`, PT_W / 2, 640, 300, { anchor: 'middle', fill: a.key });
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, PT_W, PT_H, { ghost: 'RECEIPTS' })}
  ${sMast(PT_W, `The Receipts · ${SEASON_YEAR} Season`, a)}
  ${T('bebas', 'GRADED IN PUBLIC, ALL SEASON', PT_W / 2, 330, 42, { anchor: 'middle', fill: a.sub, tracking: 5 }).svg}
  <g filter="url(#glow)" opacity="0.5">${hero.svg}</g>${hero.svg}
  ${T('body', 'of winners called correctly', PT_W / 2, 726, 34, { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('bodyMed', `${n.toLocaleString()} matches, every one public`, PT_W / 2, 772, 28, { anchor: 'middle', fill: C_MUTE }).svg}
  ${sChip(PT_W / 2, 836, sc.proofPill.toUpperCase(), a)}
  ${T('bodyMed', 'no cherry-picking · no deletions · misses posted too', PT_W / 2, 968, 27, { anchor: 'middle', fill: C_MUTE }).svg}
  ${sBar(PT_W, PT_H, 'SEE THE FULL LEDGER  →', a)}
  </svg>`;
  await render(file, base);
}

async function bannerWide(sc, file) {
  const W = 1600, H = 900, a = PAL.calls;
  const fs = fitT('anton', 'EVERY CALL PUBLIC.', 150, W - 200);
  const sub = sc.proofLine[0].toUpperCase() + sc.proofLine.slice(1);
  const base = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs>${sDefs(a)}</defs>
  ${sStage(a, W, H, { ghost: 'SMASH' })}
  ${sMast(W, 'Grand Slam Prediction Engine', a)}
  ${centerLine(W, 420, fs, [{ t: 'EVERY CALL ', c: C_WHITE }, { t: 'PUBLIC.', c: a.key }])}
  ${centerLine(W, 560, fs, [{ t: 'EVERY MISS ', c: C_WHITE }, { t: 'TOO.', c: a.sub, skew: -6 }])}
  ${T('body', sub, W / 2, 660, fitT('body', sub, 34, W - 260) || 34, { anchor: 'middle', fill: C_MUTE }).svg}
  </svg>`;
  await render(file, base);
}

// ════════════════════════════════════════════════════════════════════════════
// IG CAROUSELS: carousel-native layouts for the three daily pillars
// (upgrade plan section 3), in DIRECTION B - "BROADCAST", the design the
// user picked on Dec 19, 2026 from the three-direction mock set in
// ~/workspace/smash-design-directions/. The standalone cards above are one
// idea each; a carousel is a SEQUENCE - a hook cover, one idea per card
// with a page marker, and a branded closer carrying the running record
// and the one action the pillar asks for. All portrait 1080x1350 (the 4:5
// feed format).
//
// BROADCAST is one identity for every event (no per-slam palettes here):
// volt yellow on near-black, Anton condensed display type, skewed
// lower-third bars and chips, a score bug on receipts, and ONE giant
// number per card. Archivo Black carries the labels; the display fonts
// have no ★ ✕ ✓ ▸ glyphs, so those marks are drawn as vector shapes
// (bStar / bCross / bCheck), the same trick deltaTag uses for triangles.
//
// These functions are driven by buildIgPackage.js, which assembles a
// dated package (PNGs in posting order + caption drafts) for approval.
// They take absolute output paths and render through renderTo/renderOnTo;
// the daily run() below does not call them. Copy discipline is the
// generator's templates plus lib/igGuardrails: probabilities only, no
// prices, no stake or certainty language anywhere on these cards.
// ════════════════════════════════════════════════════════════════════════════

const B_INK = '#070a12';   // broadcast near-black
const B_VOLT = '#c8f542';  // the one accent
const B_RED = '#ff3b30';   // misses only
const B_PINK = '#ff2e88';  // dry-run tag + upset flag
const B_PANEL = '#1a2130'; // underdog namebar
const B_NAME = '#c9d2e0';  // underdog namebar text
const B_MUT = '#8b98ad';   // quiet data text

// Skewed parallelogram (the broadcast slant, ~8 degrees): top edge shifted
// right by `s` against the bottom edge, like the mock chips and bars.
const bPara = (x, y, w, h, fill, s = 10) =>
  `<polygon points="${x + s},${y} ${x + w},${y} ${x + w - s},${y + h} ${x},${y + h}" fill="${fill}"/>`;

// Drawn marks for the glyphs Anton / Archivo Black do not carry.
function bStar(cx, cy, r, fill) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const ang = -Math.PI / 2 + i * Math.PI / 5;
    pts.push(`${(cx + rad * Math.cos(ang)).toFixed(1)},${(cy + rad * Math.sin(ang)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
}
const bCross = (x, y, s, color, wgt = 7) =>
  `<g stroke="${color}" stroke-width="${wgt}"><line x1="${x}" y1="${y}" x2="${x + s}" y2="${y + s}"/><line x1="${x + s}" y1="${y}" x2="${x}" y2="${y + s}"/></g>`;
const bCheck = (x, y, s, color, wgt = 8) =>
  `<polyline points="${x},${y + s * 0.55} ${x + s * 0.38},${y + s} ${x + s},${y}" fill="none" stroke="${color}" stroke-width="${wgt}"/>`;

// The broadcast top bar: volt dot + SMASH wordmark left, one skewed chip
// right (volt-filled, ghost outline, or red). Replaces igMast - there is
// no stage shard in this system to clip a kicker.
function bTop({ chip = null, chipKind = 'volt' } = {}) {
  let chipSvg = '';
  if (chip) {
    const text = chip.toUpperCase();
    const fs = fitT('black', text, 25, 330, 2);
    const w = measureT('black', text, fs, 2) + 44;
    const x = PT_W - 64 - w, y = 44, h = 48;
    chipSvg = chipKind === 'ghost'
      ? `<polygon points="${x + 7},${y} ${x + w},${y} ${x + w - 7},${y + h} ${x},${y + h}" fill="none" stroke="${B_VOLT}" stroke-width="3"/>${T('black', text, x + w / 2, y + 33, fs, { anchor: 'middle', fill: B_VOLT, tracking: 2 }).svg}`
      : `${bPara(x, y, w, h, chipKind === 'red' ? B_RED : B_VOLT, 7)}${T('black', text, x + w / 2, y + 33, fs, { anchor: 'middle', fill: chipKind === 'red' ? '#ffffff' : B_INK, tracking: 2 }).svg}`;
  }
  return `
  <circle cx="77" cy="69" r="13" fill="${B_VOLT}"/>${T('black', 'SMASH', 102, 83, 40, { fill: C_WHITE, tracking: 2 }).svg}
  ${chipSvg}`;
}

// The dry-run tag: a pink slab under the top bar (was centered pink text).
const bTagSvg = (tag) => (tag
  ? (() => {
    const text = tag.toUpperCase();
    const fs = fitT('black', text, 23, PT_W - 170, 3);
    const w = measureT('black', text, fs, 3) + 36;
    return `<rect x="64" y="116" width="${w}" height="46" fill="${B_PINK}"/>${T('black', text, 82, 147, fs, { fill: C_WHITE, tracking: 3 }).svg}`;
  })()
  : '');

// The lower-third: a full-width volt (or white) slab closing every card.
// Left is the card's one line in Anton; right is up to two quiet lines.
function bLower({ fill = B_VOLT, left, right = [], leftSize = 42 } = {}) {
  const y0 = PT_H - 124;
  const bases = right.length > 1 ? [PT_H - 68, PT_H - 36] : [PT_H - 52];
  const rightSvg = right.slice(0, 2).map((line, i) =>
    T('black', line, PT_W - 64, bases[i], 21, { anchor: 'end', fill: B_INK, tracking: 2 }).svg).join('');
  // The left line fits against the MEASURED right block, not a guessed
  // allowance - "OUR CALL: SABALENKA · 77%" at full size ran under the
  // right lines on the first pass.
  const rightW = Math.max(0, ...right.map((line) => measureT('black', line, 21, 2)));
  return `
  <rect x="0" y="${y0}" width="${PT_W}" height="124" fill="${fill}"/>
  ${T('anton', left, 64, PT_H - 44, fitT('anton', left, leftSize, PT_W - 128 - rightW - 24), { fill: B_INK }).svg}
  ${rightSvg}`;
}

// The covers' bottom ticker: a white slab, Anton both sides.
function bTicker(left, right) {
  const y0 = PT_H - 86;
  return `
  <rect x="0" y="${y0}" width="${PT_W}" height="86" fill="#ffffff"/>
  ${T('anton', left, 64, PT_H - 30, fitT('anton', left, 36, 430), { fill: B_INK }).svg}
  ${T('anton', right, PT_W - 64, PT_H - 30, fitT('anton', right, 36, 470), { anchor: 'end', fill: B_INK }).svg}`;
}

// The running-record row the covers close on (label + count left, the
// giant percentage right). Falls back to the plain pill text when a
// caller passes no record object.
function bRecordRow(record, pill, y) {
  if (!record) {
    return pill ? T('black', pill.toUpperCase(), PT_W / 2, y + 60, fitT('black', pill.toUpperCase(), 25, PT_W - 160, 2), { anchor: 'middle', fill: B_VOLT, tracking: 2 }).svg : '';
  }
  return `
  ${T('black', 'RUNNING RECORD', 64, y, 24, { fill: B_VOLT, tracking: 4 }).svg}
  ${T('anton', `${record.correct.toLocaleString()} / ${record.n.toLocaleString()}`, 64, y + 76, 64, { fill: C_WHITE }).svg}
  ${T('anton', `${record.acc}%`, PT_W - 64, y + 76, fitT('anton', `${record.acc}%`, 190, 470), { anchor: 'end', fill: B_VOLT }).svg}`;
}

// The covers' ghost numeral: the mock draws it as a thin volt OUTLINE, so
// the shaped path's fill is swapped for a stroke - a solid fill at low
// opacity reads as a dark slab and fights the lock bar and record row.
function bGhost(text, x, y, size) {
  const g = T('anton', text, x, y, size, { anchor: 'end', fill: B_VOLT });
  return g.svg.replace(`fill="${B_VOLT}" fill-opacity="1"`, `fill="none" stroke="${B_VOLT}" stroke-opacity="0.30" stroke-width="3"`);
}

// A player cutout at a fixed height; the dog gets the broadcast dim
// (desaturated, darkened), the favourite stays in colour.
async function bCutout(file, height, { dim = false } = {}) {
  let img = sharp(file).resize({ height });
  if (dim) img = img.modulate({ brightness: 0.78, saturation: 0.25 });
  const buf = await img.png().toBuffer();
  const meta = await sharp(buf).metadata();
  return { buf, w: meta.width, h: meta.height };
}
const bRaster = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(PT_W, PT_H).png().toBuffer();
const bInkBuf = () => sharp({ create: { width: PT_W, height: PT_H, channels: 3, background: B_INK } }).png().toBuffer();

// CALLS cover: the hook. TODAY'S / CALLS at poster size, the lock bar,
// the record the day answers to, and the swipe ticker - nothing else
// earns the first slide.
async function igCallsCover({ out, eventLabel, dateLabel, line1 = "TODAY'S", line2 = 'CALLS', nCalls, nSplits = 0, pill, tag = null, record = null }) {
  const s1 = fitT('anton', line1, 250, PT_W - 128);
  const s2 = fitT('anton', line2, 330, PT_W - 128);
  const y1 = tag ? 560 : 500;
  const y2 = y1 + Math.round(s2 * 0.94);
  const lockY = y2 + 48;
  const lockTxt = `${nCalls} MATCH${nCalls === 1 ? '' : 'ES'} · LOCKED BEFORE A BALL WAS STRUCK${nSplits ? ` · ${nSplits} SPLIT${nSplits === 1 ? '' : 'S'} WITH THE MARKET` : ''}`;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(String(nCalls), PT_W + 40, 1090, 720)}
  ${bTop({ chip: eventLabel, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${T('anton', line1, 60, y1, s1, { fill: C_WHITE }).svg}
  ${T('anton', line2, 60, y2, s2, { fill: B_VOLT }).svg}
  ${bPara(64, lockY, PT_W - 128, 78, B_VOLT, 12)}
  ${T('anton', lockTxt, 94, lockY + 54, fitT('anton', lockTxt, 44, PT_W - 190), { fill: B_INK }).svg}
  ${bRecordRow(record, pill, lockY + 180)}
  ${bTicker('SWIPE FOR EVERY PICK >>', 'EVERY CALL PUBLIC · GRADED DAILY')}
  </svg>`;
  await renderTo(out, base);
}

// The hook line on a calls card, keyed to what kind of call it is - the
// old kit stamped one templated verdict headline on every card (two 77%
// calls both read STATEMENT INCOMING). The patterns stay systematic, but
// a split, an upset, and a big favourite no longer wear the same line.
function igHook(p) {
  const favPct = Math.round(p.favProb * 100);
  const favLast = last(p.favorite === p.p1 ? p.name1 : p.name2).toUpperCase();
  if (p._flags.upset) return { flag: 'UPSET PICK', color: B_PINK, star: false, sub: 'THE MODEL DEFIES THE RANKINGS' };
  if (p._split && p._marketProb != null) {
    return { flag: 'SPLIT WITH THE MARKET', color: B_VOLT, star: false, sub: `THE MARKET GIVES ${favLast} ${Math.round(p._marketProb * 100)}% · WE GIVE ${favPct}%` };
  }
  if (p.favProb >= 0.75) return { flag: 'HIGH CONFIDENCE', color: B_VOLT, star: true, sub: null };
  if (p.favProb >= 0.65) return { flag: 'STRONG CALL', color: B_VOLT, star: false, sub: null };
  if (p.favProb >= 0.58) return { flag: 'SLIGHT EDGE', color: B_VOLT, star: false, sub: null };
  return { flag: 'TOSS-UP', color: B_VOLT, star: false, sub: 'NO STRONG LEAN EITHER WAY' };
}

// CALLS match card: one match per card. The giant number IS the headline;
// under it the win bar, the hook line for this kind of call, and the two
// cutouts facing off over their namebars (favourite in colour on volt,
// the dog dimmed on panel grey).
async function igMatchCard(p, { out, idx, total }) {
  const favIsP1 = p.favorite === p.p1;
  const favPct = Math.round(p.favProb * 100);
  const dogPct = 100 - favPct;
  const favName = favIsP1 ? p.name1 : p.name2;
  const dogName = favIsP1 ? p.name2 : p.name1;
  const favRank = favIsP1 ? p._flags.rank1 : p._flags.rank2;
  const dogRank = favIsP1 ? p._flags.rank2 : p._flags.rank1;
  const hook = igHook(p);

  const FACES_TOP = 746, NAMEBAR_Y = 1156, CUT_BASE = 1162;
  const [dogImg, favImg] = await Promise.all([
    bCutout(photoPath(p.tour, favIsP1 ? p.p2 : p.p1), 330, { dim: true }),
    bCutout(photoPath(p.tour, favIsP1 ? p.p1 : p.p2), 400),
  ]);
  const bgSvg = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg"><defs>
    <linearGradient id="dogG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#131a29"/><stop offset="1" stop-color="#0a0e18"/></linearGradient>
    <linearGradient id="favG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${B_VOLT}" stop-opacity="0.22"/><stop offset="1" stop-color="${B_VOLT}" stop-opacity="0.05"/></linearGradient></defs>
    <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
    <rect x="0" y="${FACES_TOP}" width="${PT_W / 2}" height="${NAMEBAR_Y + 70 - FACES_TOP}" fill="url(#dogG)"/>
    <rect x="${PT_W / 2}" y="${FACES_TOP}" width="${PT_W / 2}" height="${NAMEBAR_Y + 70 - FACES_TOP}" fill="url(#favG)"/>
    </svg>`;
  // With a hook sub line above (split, upset, toss-up), the number sets
  // at the reduced size from lib/igPackage so its tops stay clear of the
  // line; without a sub it keeps the full 430.
  const digits = T('anton', String(favPct), 60, 568, matchDigitSize(!!hook.sub), { fill: B_VOLT });
  const winTxt = `${last(favName).toUpperCase()} TO WIN`;
  const winW = measureT('anton', winTxt, 56) + 56;
  const dogLabel = `${last(dogName)}${dogRank ? ` · No. ${dogRank}` : ''}`;
  const favLabel = `${last(favName)}${favRank ? ` · No. ${favRank}` : ''}`;
  const flagX = hook.star ? 106 : 64;
  const top = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
    ${bTop({ chip: p.tour, chipKind: 'ghost' })}
    ${T('black', `${p.event.toUpperCase()} · ${String(p.surface || '').toUpperCase()} · ${fmtDate(p.date).toUpperCase()}`, 64, 182, fitT('black', `${p.event.toUpperCase()} · ${String(p.surface || '').toUpperCase()} · ${fmtDate(p.date).toUpperCase()}`, 26, 700, 3), { fill: C_WHITE, tracking: 3 }).svg}
    ${T('black', 'CALLS', PT_W - 64, 182, 26, { anchor: 'end', fill: B_VOLT, tracking: 3 }).svg}
    ${hook.sub ? T('black', hook.sub, 64, 220, fitT('black', hook.sub, 20, PT_W - 128, 2), { fill: 'rgba(255,255,255,0.85)', tracking: 2 }).svg : ''}
    ${digits.svg}
    ${T('anton', '%', 66 + digits.width, 568, 190, { fill: B_VOLT }).svg}
    ${bPara(64, 592, Math.min(winW, PT_W - 128), 84, '#ffffff', 12)}
    ${T('anton', winTxt, 92, 652, fitT('anton', winTxt, 56, PT_W - 184), { fill: B_INK }).svg}
    ${hook.star ? bStar(78, 711, 15, B_VOLT) : ''}
    ${T('black', hook.flag, flagX, 722, fitT('black', hook.flag, 24, PT_W - flagX - 64, 4), { fill: hook.color, tracking: 4 }).svg}
    <g transform="rotate(-8 540 1000)"><rect x="494" y="954" width="92" height="92" fill="${B_INK}" stroke="${B_VOLT}" stroke-width="4"/>${T('anton', 'VS', 540, 1016, 44, { anchor: 'middle', fill: B_VOLT }).svg}</g>
    <rect x="0" y="${NAMEBAR_Y}" width="${PT_W / 2}" height="70" fill="${B_PANEL}"/>
    <rect x="${PT_W / 2}" y="${NAMEBAR_Y}" width="${PT_W / 2}" height="70" fill="${B_VOLT}"/>
    ${T('anton', dogLabel, 24, NAMEBAR_Y + 46, fitT('anton', dogLabel, 38, 360), { fill: B_NAME }).svg}
    ${T('anton', `${dogPct}%`, PT_W / 2 - 24, NAMEBAR_Y + 48, 44, { anchor: 'end', fill: B_NAME }).svg}
    ${T('anton', favLabel, PT_W / 2 + 24, NAMEBAR_Y + 46, fitT('anton', favLabel, 38, 360), { fill: B_INK }).svg}
    ${T('anton', `${favPct}%`, PT_W - 24, NAMEBAR_Y + 48, 44, { anchor: 'end', fill: B_INK }).svg}
    ${bLower({ left: `OUR CALL: ${last(favName).toUpperCase()} · ${favPct}%`, right: [`CARD ${idx} OF ${total}`, 'EVERY CALL PUBLIC · GRADED DAILY'] })}
    </svg>`;
  await renderOnTo(out, await bInkBuf(), [
    { input: await bRaster(bgSvg), left: 0, top: 0 },
    { input: dogImg.buf, left: 36, top: CUT_BASE - dogImg.h },
    { input: favImg.buf, left: PT_W - 16 - favImg.w, top: CUT_BASE - favImg.h },
    { input: await bRaster(top), left: 0, top: 0 },
  ]);
}

// RECEIPTS cover: the day's grade as the hook, misses promised up front,
// same broadcast frame as the calls cover.
async function igReceiptsCover({ out, dateLabel, eventsLabel, correct, n, pill, tag = null, record = null }) {
  const eyebrowY = tag ? 300 : 250;
  const s1 = fitT('anton', 'RECEIPTS', 200, PT_W - 128);
  const s2 = fitT('anton', `${correct} OF ${n}`, 300, PT_W - 128);
  const y1 = eyebrowY + 190;
  const y2 = y1 + Math.round(s2 * 0.94);
  const lockY = y2 + 48;
  const lockTxt = `${correct} OF ${n} WINNERS CALLED · THE MISSES ARE IN HERE TOO`;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(`${correct}/${n}`, PT_W + 40, 1090, 560)}
  ${bTop({ chip: 'Receipts', chipKind: 'ghost' })}
  ${bTagSvg(tag)}
  ${T('black', eventsLabel.toUpperCase(), 64, 182, fitT('black', eventsLabel.toUpperCase(), 25, PT_W - 128, 2), { fill: C_WHITE, tracking: 2 }).svg}
  ${T('black', `GRADED IN PUBLIC · ${dateLabel.toUpperCase()}`, 64, eyebrowY, 36, { fill: B_VOLT, tracking: 5 }).svg}
  ${T('anton', 'RECEIPTS', 60, y1, s1, { fill: C_WHITE }).svg}
  ${T('anton', `${correct} OF ${n}`, 60, y2, s2, { fill: B_VOLT }).svg}
  ${bPara(64, lockY, PT_W - 128, 78, B_VOLT, 12)}
  ${T('anton', lockTxt, 94, lockY + 54, fitT('anton', lockTxt, 44, PT_W - 190), { fill: B_INK }).svg}
  ${bRecordRow(record, pill, lockY + 180)}
  ${bTicker('SWIPE FOR EVERY RECEIPT >>', 'EVERY CALL PUBLIC · GRADED DAILY')}
  </svg>`;
  await renderTo(out, base);
}

// Parse a track-record score into per-player set games. The record stores
// scores p1-first ("6-7(5) 6-4 6-3"); a tiebreak suffix rides on the
// second number as written, which is where the bug prints it too.
function igScoreSets(v) {
  const toks = String(v.score || '').trim().split(/\s+/).filter(Boolean);
  if (!toks.length || toks.length > 5) return null;
  const sets = [];
  for (const tok of toks) {
    const m = tok.match(/^(\d+)-(\d+)(?:\((\d+)\))?$/);
    if (!m) return null;
    sets.push({ p1: m[1], p2: m[2] + (m[3] ? `(${m[3]})` : '') });
  }
  return sets;
}

// RECEIPTS card: one graded match. The headline owns it (WE CALLED IT /
// WE MISSED IT), the stamp bar grades it, the score bug proves it, and
// the "we said" number carries a strikethrough when we were wrong.
async function igReceiptCard(v, { out, idx, total }) {
  const winnerIsP1 = v.winner === v.p1;
  const pct = v.pickProb != null ? Math.round(v.pickProb * 100) : null;
  const accent = v.correct ? B_VOLT : B_RED;
  const line2a = v.correct ? 'CALLED ' : 'MISSED ';
  const hs = Math.min(168, fitT('anton', 'WE', 168, PT_W - 128), fitT('anton', `${line2a}IT`, 168, PT_W - 128));
  const kindRight = v.kind === 'worst' ? 'THE ONE WE OWN'
    : v.kind === 'boldest' ? 'BOLDEST HIT' : 'GRADED IN PUBLIC';

  const [losImg, winImg] = await Promise.all([
    bCutout(photoPath(v.tour, winnerIsP1 ? v.p2 : v.p1), 198, { dim: true }),
    bCutout(photoPath(v.tour, winnerIsP1 ? v.p1 : v.p2), 262),
  ]);

  // Stamp bar content: mark + verdict left, the kind line right.
  const stampLeft = v.correct ? 'CALLED IT' : 'MISSED';
  const stampFs = 46;
  const stampW = Math.min(PT_W - 128,
    30 + 34 + measureT('anton', stampLeft, stampFs) + 44 + measureT('anton', kindRight, stampFs) + 30);
  const stamp = `<g transform="rotate(-3 540 565)">
    ${bPara(64, 528, stampW, 74, accent, 12)}
    ${v.correct ? bCheck(94, 544, 34, B_INK, 9) : bCross(96, 546, 30, '#ffffff', 8)}
    ${T('anton', stampLeft, 146, 580, stampFs, { fill: v.correct ? B_INK : '#ffffff' }).svg}
    ${T('anton', kindRight, 64 + stampW - 30, 580, fitT('anton', kindRight, stampFs, stampW - 320), { anchor: 'end', fill: v.correct ? B_INK : '#ffffff' }).svg}
    </g>`;

  // Score bug: winner row on top (volt wash + WON tag), loser beneath.
  const sets = igScoreSets(v);
  let bug = '';
  if (sets) {
    const bugY = 648, rowH = 84;
    const cell = (txt, rightEdge, base, fill) => T('anton', txt, rightEdge, base, 42, { anchor: 'end', fill }).svg;
    const rowCells = (isP1Row, base, fill) => sets.map((s, i) =>
      cell(isP1Row ? s.p1 : s.p2, 872 - (sets.length - 1 - i) * 92, base, fill)).join('');
    const winBase = bugY + 56, losBase = bugY + rowH + 56;
    bug = `
    <rect x="64" y="${bugY}" width="${PT_W - 128}" height="${rowH * 2}" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="3"/>
    <rect x="64" y="${bugY}" width="${PT_W - 128}" height="${rowH}" fill="${B_VOLT}" fill-opacity="0.14"/>
    <rect x="64" y="${bugY + rowH}" width="${PT_W - 128}" height="1.5" fill="#ffffff" opacity="0.3"/>
    ${T('anton', last(v.winnerName).toUpperCase(), 90, winBase, fitT('anton', last(v.winnerName).toUpperCase(), 42, 380), { fill: C_WHITE }).svg}
    ${rowCells(winnerIsP1, winBase, C_WHITE)}
    <rect x="892" y="${bugY + 22}" width="92" height="40" fill="${B_VOLT}"/>${T('black', 'WON', 938, bugY + 50, 22, { anchor: 'middle', fill: B_INK }).svg}
    ${T('anton', last(winnerIsP1 ? v.name2 : v.name1).toUpperCase(), 90, losBase, fitT('anton', last(winnerIsP1 ? v.name2 : v.name1).toUpperCase(), 42, 380), { fill: C_WHITE }).svg}
    ${rowCells(!winnerIsP1, losBase, C_WHITE)}`;
  } else if (v.score) {
    bug = `
    ${T('black', 'FINAL SCORE', 64, 700, 22, { fill: B_MUT, tracking: 3 }).svg}
    ${T('anton', v.score, 64, 772, fitT('anton', v.score, 58, PT_W - 128), { fill: C_WHITE }).svg}`;
  }

  // "We said": the number we published, struck through on a miss. The
  // block scales down until the pick's name clears the faces at the right
  // (a long name at full size ran under the loser's cutout).
  let wesaid = '';
  if (pct != null) {
    const facesLeft = PT_W - 218 - losImg.w - 16;
    let num = null, tx = 0, nameFs = 54, numSize = 250;
    for (const [ns, fs] of [[250, 54], [210, 46], [175, 40]]) {
      num = T('anton', `${pct}%`, 60, 1120, ns, { fill: accent });
      tx = 60 + num.width + 44;
      nameFs = fs; numSize = ns;
      if (tx + measureT('anton', last(v.pickName).toUpperCase(), fs) <= facesLeft) break;
    }
    const strikeY = 1120 - Math.round(numSize * 0.43);
    wesaid = `
    ${num.svg}
    ${v.correct ? '' : `<g transform="rotate(-5 ${60 + num.width / 2} ${strikeY})"><rect x="44" y="${strikeY - 7}" width="${num.width + 40}" height="14" fill="${B_RED}"/></g>`}
    ${T('anton', 'WE SAID', tx, 1012, fitT('anton', 'WE SAID', nameFs, PT_W - tx - 64), { fill: C_WHITE }).svg}
    ${T('anton', last(v.pickName).toUpperCase(), tx, 1074, fitT('anton', last(v.pickName).toUpperCase(), nameFs, PT_W - tx - 64), { fill: accent }).svg}`;
  } else {
    wesaid = T('anton', `WE SAID ${last(v.pickName).toUpperCase()}`, 60, 1060, fitT('anton', `WE SAID ${last(v.pickName).toUpperCase()}`, 80, PT_W - 128), { fill: C_WHITE }).svg;
  }

  const line2w = measureT('anton', line2a, hs);
  const top = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
    ${bTop({ chip: `${v.tour} · Receipts`, chipKind: 'ghost' })}
    ${T('black', `${v.event.toUpperCase()} · ${fmtDate(v.date).toUpperCase()}`, 64, 182, fitT('black', `${v.event.toUpperCase()} · ${fmtDate(v.date).toUpperCase()}`, 25, PT_W - 128, 2), { fill: C_WHITE, tracking: 2 }).svg}
    ${T('anton', 'WE', 60, 336, hs, { fill: C_WHITE }).svg}
    ${T('anton', line2a, 60, 336 + Math.round(hs * 0.9), hs, { fill: C_WHITE }).svg}
    ${T('anton', 'IT', 60 + line2w, 336 + Math.round(hs * 0.9), hs, { fill: accent }).svg}
    ${stamp}
    ${bug}
    ${wesaid}
    ${bLower({ fill: '#ffffff', left: `CARD ${idx} OF ${total}`, leftSize: 44, right: [v.correct ? 'ON THE RECORD' : 'IT STAYS ON THE RECORD', 'EVERY CALL PUBLIC · GRADED DAILY'] })}
    </svg>`;
  await renderOnTo(out, await bInkBuf(), [
    { input: losImg.buf, left: PT_W - 218 - losImg.w, top: 1226 - losImg.h },
    { input: winImg.buf, left: PT_W - 24 - winImg.w, top: 1226 - winImg.h },
    { input: await bRaster(top), left: 0, top: 0 },
  ]);
}

// The closer every carousel ends on: the running record as the hero, one
// line of what it means, and the pillar's single action in the bar.
async function igRecordCloser({ out, kicker, record, cta, paletteKind = 'receipts', extraLines = [] }) {
  const extras = extraLines.slice(0, 2).map((t, i) =>
    T('body', t, PT_W / 2, 930 + i * 46, fitT('body', t, 28, PT_W - 160), { anchor: 'middle', fill: B_MUT }).svg).join('');
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: kicker, chipKind: 'ghost' })}
  ${T('black', 'THE RUNNING RECORD', PT_W / 2, 420, 34, { anchor: 'middle', fill: B_VOLT, tracking: 6 }).svg}
  ${T('anton', `${record.acc}%`, PT_W / 2, 740, fitT('anton', `${record.acc}%`, 330, PT_W - 128), { anchor: 'middle', fill: B_VOLT }).svg}
  ${T('anton', `${record.correct.toLocaleString()} OF ${record.n.toLocaleString()} WINNERS CALLED`, PT_W / 2, 830, fitT('anton', `${record.correct.toLocaleString()} OF ${record.n.toLocaleString()} WINNERS CALLED`, 54, PT_W - 128), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('black', 'EVERY CALL PUBLIC · GRADED DAILY', PT_W / 2, 884, 24, { anchor: 'middle', fill: B_MUT, tracking: 3 }).svg}
  ${extras}
  ${bLower({ left: cta, leftSize: 44, right: [SITE.replace(/^https?:\/\//, '').toUpperCase()] })}
  </svg>`;
  await renderTo(out, base);
}

// THE EDGE: the scoreboard in broadcast dress - the season's SMASH log
// loss as the giant number, the market beside it, the tours as rows, and
// the disagreement gap in a volt box.
async function igScoreboardCard(sb, { out }) {
  const verdictOf = (row) => {
    const d = row.marketLogLoss - row.smashLogLoss;
    if (d > 0.002) return { text: 'SMASH AHEAD', color: B_VOLT };
    if (d < -0.002) return { text: 'MARKET AHEAD', color: B_RED };
    return { text: 'DEAD EVEN', color: B_MUT };
  };
  const ov = verdictOf(sb.overall);
  const chipW = measureT('black', ov.text, 24, 2) + 44;
  // Tour rows: the tour at left, then SMASH and MARKET as two labelled
  // columns (mini label over each number), the verdict at the right edge.
  const rowSvg = (label, row, y, lastRow) => {
    const v = verdictOf(row);
    return `
  ${T('anton', label, 64, y, 52, { fill: C_WHITE }).svg}
  ${T('black', 'SMASH', 330, y - 58, 19, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', winnerBackingPct(row.smashLogLoss), 330, y, 52, { fill: B_VOLT }).svg}
  ${T('black', 'MARKET', 640, y - 58, 19, { fill: B_MUT, tracking: 3 }).svg}
  ${T('anton', winnerBackingPct(row.marketLogLoss), 640, y, 52, { fill: C_WHITE }).svg}
  ${T('black', v.text, PT_W - 64, y, 22, { anchor: 'end', fill: v.color, tracking: 2 }).svg}
  ${lastRow ? '' : `<rect x="64" y="${y + 26}" width="${PT_W - 128}" height="1.5" fill="#ffffff" opacity="0.14"/>`}`;
  };
  const dis = sb.disagreement15;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: 'The Edge', chipKind: 'ghost' })}
  ${T('black', `${sb.season} SEASON · ${sb.overall.n.toLocaleString()} MATCHES WITH ODDS · LOCKED BEFORE PLAY`, 64, 182, fitT('black', `${sb.season} SEASON · ${sb.overall.n.toLocaleString()} MATCHES WITH ODDS · LOCKED BEFORE PLAY`, 26, PT_W - 128, 3), { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', 'THE', 60, 330, 150, { fill: C_WHITE }).svg}
  ${T('anton', 'SCOREBOARD', 60, 478, fitT('anton', 'SCOREBOARD', 150, PT_W - 128), { fill: B_VOLT }).svg}
  ${T('black', 'SMASH WINNER BACKING · HIGHER WINS', 64, 566, fitT('black', 'SMASH WINNER BACKING · HIGHER WINS', 24, PT_W - 320, 3), { fill: C_WHITE, tracking: 3 }).svg}
  ${T('black', 'MARKET', PT_W - 64, 566, 24, { anchor: 'end', fill: B_MUT, tracking: 3 }).svg}
  ${T('anton', winnerBackingPct(sb.overall.smashLogLoss), 60, 740, 170, { fill: B_VOLT }).svg}
  ${T('anton', winnerBackingPct(sb.overall.marketLogLoss), PT_W - 64, 720, 96, { anchor: 'end', fill: C_WHITE }).svg}
  ${bPara(PT_W - 64 - chipW, 762, chipW, 46, ov.color === B_MUT ? B_PANEL : ov.color, 7)}
  ${T('black', ov.text, PT_W - 64 - chipW / 2, 793, 24, { anchor: 'middle', fill: ov.color === B_VOLT ? B_INK : '#ffffff', tracking: 2 }).svg}
  ${T('body', 'On every match, how much the model believed in', 64, 800, fitT('body', 'On every match, how much the model believed in', 25, PT_W - 192 - chipW), { fill: B_MUT }).svg}
  ${T('body', 'the player who won, on average. Higher is better.', 64, 836, fitT('body', 'the player who won, on average. Higher is better.', 25, PT_W - 192 - chipW), { fill: B_MUT }).svg}
  ${rowSvg('ATP', sb.atp, 958, false)}
  ${rowSvg('WTA', sb.wta, 1070, true)}
  ${dis ? `<rect x="64" y="1096" width="${PT_W - 128}" height="110" fill="${B_VOLT}" fill-opacity="0.06" stroke="${B_VOLT}" stroke-width="3"/>
  ${T('black', 'WHEN WE DISAGREE WITH THE MARKET BY 15+ POINTS, THE GAP WIDENS', PT_W / 2, 1140, fitT('black', 'WHEN WE DISAGREE WITH THE MARKET BY 15+ POINTS, THE GAP WIDENS', 24, PT_W - 200, 1), { anchor: 'middle', fill: C_WHITE, tracking: 1 }).svg}
  ${T('anton', `${winnerBackingPct(dis.smashLogLoss)} VS ${winnerBackingPct(dis.marketLogLoss)} · ${dis.n} MATCHES`, PT_W / 2, 1190, fitT('anton', `${winnerBackingPct(dis.smashLogLoss)} VS ${winnerBackingPct(dis.marketLogLoss)} · ${dis.n} MATCHES`, 38, PT_W - 200), { anchor: 'middle', fill: B_VOLT }).svg}` : ''}
  ${bLower({ fill: '#ffffff', left: 'SEE THE FULL LEDGER >>', right: ['LOCK-TIME ODDS, DE-VIGGED', 'METHOD POSTED'] })}
  </svg>`;
  await renderTo(out, base);
}

// Broadcast delta tag: triangle + points, volt up / red down (deltaTag's
// green is not in this system).
function bDelta(xRight, yTop, delta) {
  const col = delta > 0 ? B_VOLT : B_RED;
  const num = String(Math.abs(delta));
  const triR = xRight - measureT('black', num, 30) - 12, triL = triR - 22;
  const tri = delta > 0
    ? `<polygon points="${triL},${yTop + 26} ${triR},${yTop + 26} ${(triL + triR) / 2},${yTop + 4}" fill="${col}"/>`
    : `<polygon points="${triL},${yTop + 4} ${triR},${yTop + 4} ${(triL + triR) / 2},${yTop + 26}" fill="${col}"/>`;
  return `${tri}${T('black', num, xRight, yTop + 28, 30, { anchor: 'end', fill: col }).svg}`;
}

// THE EDGE: title-odds movement between the last two snapshots of an
// event - who rose, who slid, and who still leads the race. Data comes
// from lib/igPackage oddsMovement(); null movement never reaches here.
async function igOddsMovementCard(o, movement, { out }) {
  let y = 470;
  const rowSvg = (m) => {
    const pts = Math.round(m.delta * 100);
    const s = `
  ${T('black', m.name.toUpperCase(), 80, y, fitT('black', m.name.toUpperCase(), 33, 470, 1), { fill: C_WHITE, tracking: 1 }).svg}
  ${T('body', `${Math.round(m.from * 100)}% -> ${Math.round(m.to * 100)}%`, 580, y, 31, { fill: B_MUT }).svg}
  ${bDelta(PT_W - 76, y - 28, pts)}`;
    y += 78;
    return s;
  };
  const section = (label, rows, color) => {
    if (!rows.length) return '';
    const head = T('black', label, 80, y, 34, { fill: color, tracking: 5 }).svg;
    y += 62;
    const body = rows.map(rowSvg).join('');
    y += 26;
    return head + body;
  };
  const sections = section('RISERS', movement.risers, B_VOLT) + section('SLIDING', movement.fallers, B_RED);
  const topLine = movement.top.map((t) => `${last(t.name).toUpperCase()} ${Math.round(t.prob * 100)}%`).join(' · ');
  const favTxt = `FAVOURITES: ${topLine}`;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: 'Title Odds', chipKind: 'ghost' })}
  ${T('black', `${o.event.toUpperCase()} ${movement.tour.toUpperCase()} · ${fmtDate(movement.fromDate).toUpperCase()} -> ${fmtDate(movement.toDate).toUpperCase()}`, 64, 182, fitT('black', `${o.event.toUpperCase()} ${movement.tour.toUpperCase()} · ${fmtDate(movement.fromDate).toUpperCase()} -> ${fmtDate(movement.toDate).toUpperCase()}`, 26, PT_W - 128, 3), { fill: C_WHITE, tracking: 3 }).svg}
  ${T('anton', "WHO'S MOVING", 60, 320, fitT('anton', "WHO'S MOVING", 118, PT_W - 128), { fill: C_WHITE }).svg}
  ${T('bodyMed', 'the whole draw, simulated 2,000 times, snapshot against snapshot', 64, 378, fitT('bodyMed', 'the whole draw, simulated 2,000 times, snapshot against snapshot', 29, PT_W - 128), { fill: B_MUT }).svg}
  ${sections}
  ${bPara(64, 1046, PT_W - 128, 66, B_VOLT, 10)}
  ${T('anton', favTxt, PT_W / 2, 1090, fitT('anton', favTxt, 30, PT_W - 190), { anchor: 'middle', fill: B_INK }).svg}
  ${bLower({ left: 'THE FULL RACE >>', right: ['RE-PRICED WITH EVERY', 'DATA REFRESH'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── Main ───────────────────────────────────────────────────────────────────
function loadRanks(tour) {
  const dir = tour === 'wta' ? path.join(DATA, 'women') : DATA;
  const p = path.join(dir, 'smash_us.csv');
  if (!fs.existsSync(p)) return new Map();
  const rows = Papa.parse(fs.readFileSync(p, 'utf8'), { header: true }).data.filter((r) => r.id);
  return new Map(rows.map((r) => [r.id, Number(r.us_seed) || null]));
}

// Recent W-L per player, for the tale-of-the-tape form row.
function loadForms(tour) {
  const dir = tour === 'wta' ? path.join(DATA, 'women') : DATA;
  const p = path.join(dir, 'smash_us.csv');
  if (!fs.existsSync(p)) return new Map();
  const rows = Papa.parse(fs.readFileSync(p, 'utf8'), { header: true }).data.filter((r) => r.id);
  return new Map(rows.map((r) => [r.id, { w: Number(r.recent_w) || 0, l: Number(r.recent_l) || 0 }]));
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true });
  const sc = JSON.parse(fs.readFileSync(path.join(DATA, 'daily_scorecard.json'), 'utf8'));
  const track = JSON.parse(fs.readFileSync(path.join(DATA, 'track_record.json'), 'utf8'));
  // Retrospective no-call rule (mirrors src/utils/deployedPick.pickNoCall,
  // pinned by noCall.test.js): every published claim on a card grades calls.
  //
  // The PASSED rows are kept before filtering, because the restraint card is
  // a claim about them and this is the only place they still exist.
  const trackAll = track.matches || [];
  const passedRows = trackAll.filter((m) => rowNoCall(m));
  track.matches = trackAll.filter((m) => !rowNoCall(m));
  const preds = fs.existsSync(path.join(DATA, 'predictions.json'))
    ? JSON.parse(fs.readFileSync(path.join(DATA, 'predictions.json'), 'utf8'))
    : { predictions: [] };
  const titleOdds = fs.existsSync(path.join(DATA, 'title_odds.json'))
    ? JSON.parse(fs.readFileSync(path.join(DATA, 'title_odds.json'), 'utf8'))
    : { events: {} };
  const scoreboard = fs.existsSync(path.join(DATA, 'market_scoreboard.json'))
    ? JSON.parse(fs.readFileSync(path.join(DATA, 'market_scoreboard.json'), 'utf8'))
    : null;
  const ranks = { atp: loadRanks('atp'), wta: loadRanks('wta') };

  // Honest proof framing, mirroring the app's forward-test hero: once the
  // locked-before-play record has 25+ verified calls it IS the proof line;
  // until then the season number appears, labeled as the resimulated
  // benchmark it is. Cards and captions read these off sc.
  // Calls only: no-call rows grade for audit and never enter the claim.
  const fwdDecided = (preds.predictions || []).filter((p) => (p.status === 'won' || p.status === 'lost') && !ledgerNoCall(p));
  const fwd = { n: fwdDecided.length, correct: fwdDecided.filter((p) => p.correct).length };
  fwd.acc = fwd.n ? Math.round((fwd.correct / fwd.n) * 100) : 0;
  const fwdArmed = fwd.n >= 25;
  sc.proofPill = fwdArmed
    ? `BEFORE PLAY: ${fwd.correct}/${fwd.n} CALLED · ${fwd.acc}%`
    : `SEASON BENCHMARK: ${sc.season.acc}% OF WINNERS`;
  sc.proofLine = fwdArmed
    ? `${fwd.acc}% of winners called before play (${fwd.correct} of ${fwd.n} verified, no take-backs)`
    : `season benchmark: ${sc.season.acc}% of winners called across ${sc.season.n.toLocaleString()} matches, re-simulated daily`;
  sc.proofLabel = fwdArmed ? 'called before play, verified' : 'season benchmark · re-simulated daily';

  const assets = [];
  // alt: accessibility text for the image (defaults to the caption's first
  // sentence so every asset ships with SOMETHING usable).
  // `category` is the SECTION a card belongs to and `order` is its place in
  // that section's carousel, so the admin page can hand over a sequence to
  // post rather than a bag of images to sort by eye. Order defaults to the
  // insertion order, which is already right for everything built in a loop.
  let seq = 0;
  const add = (file, type, format, category, caption, alt = null, order = null) =>
    assets.push({
      file, type, format, category, caption, order: order == null ? (seq += 1) : order,
      alt: alt || `${caption.split('.')[0]}.`,
    });
  const tags = '#tennis #atp #wta #tennisprediction';
  // "US Open quarter-finals" beats a bare date on a caption, and the field
  // size is the only round marker the data actually carries.
  const roundLabel = (rows) => {
    const n = (rows || []).length;
    if (!n) return '';
    const remaining = n * 2;
    if (remaining <= 2) return 'final';
    if (remaining <= 4) return 'semi-finals';
    if (remaining <= 8) return 'quarter-finals';
    if (remaining <= 16) return 'round of 16';
    return '';
  };
  // One caption per SECTION, not one per image. The daily thread used to be
  // eleven posts - an opener, one per match, a closer - which is a thread for
  // a platform that wants threads. A carousel wants one caption, so each
  // section gets a single concise post with the hook, the one number worth
  // quoting, a call to action and the tags.
  const captions = {};

  const decorate = (p) => {
    const favId = p.favorite;
    const oppId = favId === p.p1 ? p.p2 : p.p1;
    const favRank = ranks[p.tour]?.get(favId);
    const oppRank = ranks[p.tour]?.get(oppId);
    return {
      ...p,
      _flags: {
        upset: isUpsetPick(favRank, oppRank),
        confidence: p.favProb >= 0.70 ? 'high' : (p.favProb < 0.60 ? 'low' : null),
        rank1: ranks[p.tour]?.get(p.p1),
        rank2: ranks[p.tour]?.get(p.p2),
      },
    };
  };

  // The daily kit covers everything the forward test covers: the slams AND
  // the six combined 1000s (their weeks get the same daily treatment, and a
  // Cincinnati carousel is US Open marketing). Draws, brackets, and the hype
  // collection stay slam-exclusive by design.
  //
  // Only matches that HAVEN'T STARTED YET are eligible - the daily cards are a
  // "called before play" showcase, so they must feature tonight's marquee
  // slate, not yesterday's straggler that finished but hasn't been graded
  // (result not yet fetched). Without the date gate, the sort-ascending below
  // surfaces the oldest ungraded pending row first, and the flagship cover /
  // match / tape cards end up built around days-old #100-ranked
  // coin-flips instead of the day's real headliners.
  //
  // Anchored to a DAY rather than to an instant. `date >= NOW` has no notion
  // of a card at all: run in the evening it silently rolled onto the next
  // day's matches while every caption still said "today", which is how the
  // story cards ended up built from one day's rows and captioned with
  // another's. The card is now named, and if it has to roll forward the copy
  // rolls with it.
  const NOW = Date.now();
  const eligible = (preds.predictions || [])
    .filter((p) => p.status === 'pending' && !ledgerNoCall(p) && ['slam', '1000'].includes(p.tier || 'slam'));

  const TODAY_EVENT = todayEvent();
  const unstarted = eligible.filter((p) => new Date(p.date).getTime() >= NOW);
  // Today's card while any of it is still to come; otherwise the next day
  // that has one. Nothing older is ever eligible - these cards are a "called
  // before play" showcase, and yesterday's ungraded straggler is neither.
  const CARD_DAY = unstarted.some((p) => eventDay(p.date) === TODAY_EVENT)
    ? TODAY_EVENT
    : [...new Set(unstarted.map((p) => eventDay(p.date)))].sort()[0] || TODAY_EVENT;
  const CARD = {
    day: CARD_DAY,
    isToday: CARD_DAY === TODAY_EVENT,
    // Used wherever the copy would otherwise assert "today" on faith.
    word: CARD_DAY === TODAY_EVENT ? 'today' : 'tomorrow',
  };

  const picks = unstarted
    .filter((p) => eventDay(p.date) === CARD.day)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .slice(0, MAX_MATCH_CARDS)
    .map(decorate);

  // ── DAILY layer ─────────────────────────────────────────────────────────
  if (picks.length) {
    // The day's one caption. It used to be eleven posts; this says the same
    // things in the order they matter - what this is, the one call worth
    // arguing about, the arithmetic on our own confidence, where to go.
    const upsetPicks = picks.filter((p) => p._flags.upset || marketDisagrees(p));
    const mult = picks.reduce((m, x) => m * (1 / x.favProb), 1);
    const evName = picks[0].event;
    captions.today = [
      `${evName}${roundLabel(picks) ? ` ${roundLabel(picks)}` : ''}: here are the ${picks.length} match${picks.length === 1 ? '' : 'es'} we are calling ${CARD.word}, every one locked before a ball is struck.`,
      upsetPicks.length
        ? `One you would not expect: we have ${upsetPicks[0].favName} over ${upsetPicks[0].favorite === upsetPicks[0].p1 ? upsetPicks[0].name2 : upsetPicks[0].name1} at ${pctTxt(upsetPicks[0].favProb)}, against the market.`
        : '',
      picks.length >= 2
        ? `If every call hits, $10 at fair odds returns $${(10 * mult).toFixed(0)}. Not betting advice, just the math on our own confidence.`
        : '',
      `Every call graded in public, wins and misses alike. Today's board: ${todayLink()}`,
      tags,
    ].filter(Boolean).join('\n\n');

    await coverCard(picks, sc, 'cover.png');
    add('cover.png', 'carousel-cover', 'square', 'today', `${CARD.isToday ? "Today's" : "Tomorrow's"} calls at the ${picks[0].event}: ${picks.length} matches, locked before play. Swipe for every pick. ${sc.proofLine[0].toUpperCase()}${sc.proofLine.slice(1)}. All of today: ${todayLink()} ${tags}`,
      `${CARD.isToday ? "Today's" : "Tomorrow's"} Calls cover card: ${picks.length} locked predictions at the ${picks[0].event}.`);
    await coverPortrait(picks, sc, 'cover-45.png');
    add('cover-45.png', 'carousel-cover', 'portrait', 'today', `${CARD.isToday ? "Today's" : "Tomorrow's"} calls at the ${picks[0].event}, 4:5 feed format. ${todayLink()} ${tags}`,
      `${CARD.isToday ? "Today's" : "Tomorrow's"} Calls cover card in portrait format for the ${picks[0].event}.`);

    // Career h2h + our pair record enrich every match card.
    const h2hAll = fs.existsSync(path.join(DATA, 'h2h.json')) ? JSON.parse(fs.readFileSync(path.join(DATA, 'h2h.json'), 'utf8')) : {};
    const track2 = track.matches || [];
    const contextFor = (p) => {
      const key = [p.p1, p.p2].sort().join('_');
      const rec = h2hAll[key];
      const firstIsP1 = [p.p1, p.p2].sort()[0] === p.p1;
      const h2h = rec ? { w1: firstIsP1 ? rec.winsA : rec.winsB, w2: firstIsP1 ? rec.winsB : rec.winsA } : null;
      const pairMs = track2.filter((m) => (m.p1 === p.p1 && m.p2 === p.p2) || (m.p1 === p.p2 && m.p2 === p.p1));
      return { h2h, pair: { n: pairMs.length, correct: pairMs.filter((m) => pickCorrect(m)).length } };
    };

    for (let i = 0; i < picks.length; i++) {
      const p = picks[i];
      const file = `match-${i + 1}.png`;
      await matchCard(p, p._flags, file, null, contextFor(p));
      const flagBit = p._flags.upset ? ' UPSET PICK:' : (p._flags.confidence === 'high' ? ' High confidence:' : '');
      add(file, 'match', 'square', 'today', `${flagBit} ${p.favName} over ${p.favorite === p.p1 ? p.name2 : p.name1} at ${pctTxt(p.favProb)}, ${p.event} (${p.surface}). Full breakdown: ${matchLink(p)} ${tags}`);
    }

    // Rivalry angle: the pick whose pair has the most career history (3+ meetings).
    const withHistory = picks
      .map((p) => {
        const ctx = contextFor(p);
        if (!ctx.h2h) return null;
        return { p, h: ctx.h2h, pair: ctx.pair, meetings: ctx.h2h.w1 + ctx.h2h.w2 };
      })
      .filter((x) => x && x.meetings >= 3)
      .sort((a, b) => b.meetings - a.meetings)[0];
    if (withHistory) {
      const { p, h, pair } = withHistory;
      await rivalryCard(p, h, pair, 'rivalry.png');
      add('rivalry.png', 'rivalry', 'square', 'today', `${last(p.name1)} vs ${last(p.name2)}, meeting number ${withHistory.meetings + 1}. Career: ${h.w1}-${h.w2}.${pair.n ? ` We've called ${pair.correct} of ${pair.n} of their matches right.` : ''} ${matchLink(p)} ${tags}`);
    }

    await slateStory(picks, sc, 'slate-story.png');
    add('slate-story.png', 'slate', 'story', 'story', `The full slate for ${fmtDate(CARD.day)}: every call with win probability and flags. All of today: ${todayLink()} ${tags}`);

    // The poll runs the night before, so it asks about TOMORROW - a story
    // posted today about a match starting in an hour is a poll nobody can
    // answer in time. And it asks about the match worth asking about: best
    // combined ranking, the same test the tale-of-the-tape card uses, rather
    // than whichever call happened to be closest to a coin flip. Falls back
    // to today's card when tomorrow has not locked yet.
    const startOfTomorrow = new Date(NOW);
    startOfTomorrow.setHours(24, 0, 0, 0);
    const endOfTomorrow = new Date(startOfTomorrow.getTime() + 864e5);
    const importance = (p) => (ranks[p.tour]?.get(p.p1) || 999) + (ranks[p.tour]?.get(p.p2) || 999);
    const tomorrow = (preds.predictions || [])
      .filter((p) => p.status === 'pending' && !ledgerNoCall(p) && ['slam', '1000'].includes(p.tier || 'slam'))
      .filter((p) => {
        const t = new Date(p.date).getTime();
        return t >= startOfTomorrow.getTime() && t < endOfTomorrow.getTime();
      })
      .map(decorate);
    // TODAY's card leads. The poll used to prefer tomorrow's matches whenever
    // any existed, so the story section asked readers about a match a day
    // away while the rest of the kit was about today - and on a card built in
    // the evening that is the only poll they got.
    const todayPool = picks.filter((p) => eventDay(p.date) === CARD.day);
    const pollPick = [...(todayPool.length ? todayPool : picks)]
      .sort((a, b) => importance(a) - importance(b))[0];
    if (pollPick) {
      await pollCard(pollPick, 'poll.png');
      add('poll.png', 'poll', 'square', 'story', `${last(pollPick.name1)} or ${last(pollPick.name2)} at the ${pollPick.event}? Our model has already picked a side. ${matchLink(pollPick)} ${tags}`);
    }

    // Tomorrow gets its own card rather than displacing today's, for anyone
    // posting a look-ahead in the evening.
    const aheadPick = [...tomorrow].sort((a, b) => importance(a) - importance(b))[0];
    if (aheadPick && (!pollPick || aheadPick.id !== pollPick.id)) {
      await pollCard(aheadPick, 'poll-tomorrow.png');
      add('poll-tomorrow.png', 'poll-tomorrow', 'square', 'story', `${last(aheadPick.name1)} or ${last(aheadPick.name2)} at the ${aheadPick.event}, tomorrow? Our model has already picked a side. ${matchLink(aheadPick)} ${tags}`);
    }

    // Tale of the tape: the marquee matchup (best combined ranking) gets the
    // full split-screen stat treatment.
    const marquee = [...picks]
      .filter((p) => p._flags.rank1 && p._flags.rank2)
      .sort((a, b) => (a._flags.rank1 + a._flags.rank2) - (b._flags.rank1 + b._flags.rank2))[0];
    if (marquee) {
      const forms = loadForms(marquee.tour);
      // The two extra tape rows and the market line, computed from files the
      // generator already trusts: elo.json for the Form rating (surface value
      // when it exists, overall otherwise), the graded record for each
      // player's season on this surface, and the locked odds for the
      // market's own number - vig stripped, same as everywhere else.
      const eloBook = (() => {
        try {
          const dir = marquee.tour === 'wta' ? path.join(DATA, 'women') : DATA;
          return JSON.parse(fs.readFileSync(path.join(dir, 'elo.json'), 'utf8'));
        } catch { return {}; }
      })();
      const eloOf = (id) => {
        const e = eloBook[id];
        if (!e) return null;
        const v = e[marquee.surface] || e.all;
        return v ? Math.round(v) : null;
      };
      const surfRec = (id) => {
        const ms = (track.matches || []).filter((m) => m.winner && m.surface === marquee.surface
          && (m.p1 === id || m.p2 === id));
        if (!ms.length) return null;
        const w = ms.filter((m) => m.winner === id).length;
        return { w, l: ms.length - w };
      };
      const mkt = (() => {
        if (!(marquee.lockOdd1 > 1) || !(marquee.lockOdd2 > 1)) return null;
        const q1 = 1 / marquee.lockOdd1, q2 = 1 / marquee.lockOdd2;
        return (marquee.favorite === marquee.p1 ? q1 : q2) / (q1 + q2);
      })();
      const ctx = {
        ...contextFor(marquee),
        elo: { r1: eloOf(marquee.p1), r2: eloOf(marquee.p2) },
        surf: { a: surfRec(marquee.p1), b: surfRec(marquee.p2) },
        market: mkt,
      };
      await taleOfTheTape({ ...marquee, rank1: marquee._flags.rank1, rank2: marquee._flags.rank2 }, ctx, forms, 'tape.png');
      add('tape.png', 'tale-of-the-tape', 'square', 'story', `Tale of the tape: ${last(marquee.name1)} vs ${last(marquee.name2)} at the ${marquee.event}. Rank, Form rating, recent form, surface record, career head-to-head, and our call against the market's. ${matchLink(marquee)} ${tags}`,
        `Tale of the tape stat comparison for ${marquee.name1} vs ${marquee.name2}.`);
    }
  }

  // The called-it receipt tickets used to be generated here - three win-only
  // stubs per day. Removed on request: they were the one asset class that
  // only ever showed victories, which sat badly next to a record that prints
  // its misses. The results REEL (buildMotionAssets) stays: it stamps MISSED
  // as loudly as CALLED IT.

  // Whichever event the title odds are describing, for the section bookends
  // built after this loop. Both tours run the same slam, so either wins.
  let titleEventName = null;
  for (const tour of ['atp', 'wta']) {
    const o = titleOdds.events?.[tour];
    if (!o) continue;
    titleEventName = titleEventName || o.event;
    const file = `title-odds-${tour}.png`;
    await titleOddsCard(o, tour, file);
    if (o.status === 'final' && o.champion) {
      add(file, 'champion', 'square', 'contender', `${o.champion.name} wins the ${o.event}. We tracked the title odds every day of the tournament, in public. ${tags}`);
    } else {
      const topTxt = o.odds.slice(0, 3).map((p) => `${last(p.name)} ${pctTxt(p.prob)}`).join(', ');
      add(file, 'title-odds', 'square', 'contender', `${o.event} ${tour.toUpperCase()} title odds today: ${topTxt}. The whole draw, simulated 2,000 times, updated daily. ${tags}`);
    }
    // Overnight risers and fallers, from the same daily snapshots.
    const mv = `odds-movers-${tour}.png`;
    if (await oddsMoversCard(o, tour, mv)) {
      add(mv, 'odds-movers', 'square', 'contender', `${o.event} ${tour.toUpperCase()} odds movers: who rose and who slid overnight in our 2,000-run title simulation. ${SITE}/draw ${tags}`,
        `Title odds movers card: overnight risers and fallers at the ${o.event}.`);
    }
  }

  // ── One day for the whole recap section ────────────────────────────────
  //
  // The record, the settled ledger and the graded picks are three files that
  // can be at three different points, so letting each card fall back to its
  // own last day produced a "recap" carrying an Aug 29 results card beside an
  // Aug 22 money card under one caption. The section picks ONE day - the day
  // before the build when anything covers it, otherwise the most recent day
  // anything does - and a card that cannot speak to that day is left out
  // rather than dragged in from a week earlier.
  const settledLedger = (preds.predictions || [])
    .filter((p) => (p.status === 'won' || p.status === 'lost') && !ledgerNoCall(p));
  const gradedPicks = (preds.predictions || [])
    .filter((p) => (p.status === 'won' || p.status === 'lost'));
  const RECAP = recapDay([
    ...(sc.yesterday?.n > 0 ? [sc.yesterday.date] : []),
    ...settledLedger.map((p) => p.date),
    ...gradedPicks.map((p) => p.date),
  ]);

  if (sc.yesterday?.n > 0 && sc.yesterday.date === RECAP?.day) {
    await resultsCard(sc, 'results.png');
    add('results.png', 'results', 'square', 'recap', `Receipts from ${sc.yesterday.date}: called ${sc.yesterday.correct} of ${sc.yesterday.n} winners. Season benchmark: ${sc.season.acc}%. Wins and misses, all public. ${tags}`);
  }

  // ── DAILY: the day's calls and the disagreements ───────────────────────
    {
    // Today's calls, and the ones where we take the underdog. Both can be
    // legitimately empty - a card with nothing on it is not shipped, and the
    // restraint card in promo is the honest thing to post instead.
    // The same card the cards above are built from, plus anything that has
    // started within the last six hours: a match in progress is still on
    // today's board, and dropping it made the count disagree with the site.
    const todays = (preds.predictions || []).filter((p) => p.status === 'pending'
      && !ledgerNoCall(p) && eventDay(p.date) === CARD.day
      && new Date(p.date).getTime() >= NOW - 6 * 3600e3);
    if (todays.length) {
      const byConf = [...todays].sort((a, b) => b.favProb - a.favProb);
      await todaysCallsCard(byConf, 'todays-calls.png');
      add('todays-calls.png', 'todays-calls', 'square', 'today',
        `${todays.length} call${todays.length === 1 ? '' : 's'} locked before play ${CARD.word}, top of the card ${last(byConf[0].favName)} at ${Math.round(byConf[0].favProb * 100)}%. Every one timestamped now and graded automatically when the result lands. ${SITE}/today ${tags}`,
        `${CARD.isToday ? "Today's" : "Tomorrow's"} ${todays.length} locked calls with their stated probabilities.`);

      const splits = todays.filter(marketDisagrees)
        .sort((a, b) => marketProbOfOurPick(a) - marketProbOfOurPick(b));
      if (splits.length) {
        const u = splits[0];
        await upsetCallCard(u, 'upset-call.png');
        add('upset-call.png', 'upset-call', 'square', 'moments',
          `Upset watch: we have ${last(u.favName)} at ${Math.round(u.favProb * 100)}% where the market has them at ${Math.round(marketProbOfOurPick(u) * 100)}%. Our pick is not the favourite, so we are on the longer ticket - $${STAKE} returns $${(STAKE * ourPrice(u)).toFixed(2)} if it lands. One of us has to be wrong, and you will see which. ${SITE}/edge ${tags}`,
          `Upset call: our pick is the market's underdog at ${ourPrice(u).toFixed(2)}.`);
      }
    }
  }

  // ── WRAP: tournament report card (a few days after a slam ends) ─────────
  for (const tour of ['atp', 'wta']) {
    const o = titleOdds.events?.[tour];
    if (!o || o.status !== 'final' || !o.champion) continue;
    if (Date.now() - new Date(o.updatedAt).getTime() > 4 * 864e5) continue;
    // Same tour + surface within the slam window, EXCLUDING rows labeled as a
    // different event (warm-up finals share the surface; unlabeled rows pass
    // because the names cache backfills labels gradually).
    const evMs = (track.matches || []).filter((m) =>
      m.tour === tour && m.surface === o.surface && (Date.now() - new Date(m.date).getTime()) < 16 * 864e5
      && (!m.event || m.event === o.event));
    if (evMs.length < 8) continue;
    const correct = evMs.filter((m) => pickCorrect(m)).length;
    const beat = evMs.filter((m) => pickCorrect(m) && m.oddCorrect === false).length;
    const exact = evMs.filter((m) => scorelineHit(m) === true).length;
    const file = `wrap-${tour}.png`;
    await reportCard({
      eyebrowText: `${o.event} ${tour} · tournament report card`,
      headline1: 'HOW WE',
      headline2: 'SCORED',
      stats: [
        { value: `${correct} OF ${evMs.length}`, label: 'winners called across the event' },
        ...(beat ? [{ value: `${beat}`, label: 'times we beat the bookies' }] : []),
        { value: `${exact}`, label: 'exact set scores called' },
        { value: last(o.champion.name).toUpperCase(), label: 'your champion' },
      ],
      footNote: 'every match graded in public · wins and misses both',
      themeKey: o.surface,
      file,
    });
    add(file, 'wrap', 'square', 'wrap', `${o.event} ${tour.toUpperCase()} report card: ${correct} of ${evMs.length} winners called${beat ? `, ${beat} wins over the bookies` : ''}, ${exact} exact scorelines. ${o.champion.name} takes the title. ${SITE}/track-record ${tags}`);
  }

  // ── DRAW & BRACKETS: the bracket itself as content ──────────────────────
  for (const tour of ['atp', 'wta']) {
    const o = titleOdds.events?.[tour];
    if (!o?.draw?.field?.length || !o?.draw?.survival?.length) continue;
    const statusBit = o.status === 'projection'
      ? `The projected ${o.event} ${tour.toUpperCase()} field from today's rankings, re-priced with every refresh until the real draw drops.`
      : o.status === 'live'
        ? `The ${o.event} ${tour.toUpperCase()} draw: round-by-round survival odds from 2,000 simulated tournaments, re-priced daily.`
        : `Our last look at the ${o.event} ${tour.toUpperCase()} bracket before it was decided.`;
    const roadFile = `draw-road-${tour}.png`;
    if (await drawRoadCard(o, tour, roadFile)) {
      add(roadFile, 'draw-road', 'square', 'draw', `${statusBit} Every line of the bracket: ${SITE}/draw ${tags}`);
    }
    const pathFile = `draw-path-${tour}.png`;
    if (await drawPathCard(o, tour, pathFile)) {
      const fav = o.odds?.[0];
      add(pathFile, 'draw-path', 'square', 'draw', `${fav ? `${fav.name}'s path` : 'The favorite\'s path'}, round by round. ${statusBit} ${SITE}/draw ${tags}`);
    }
  }

  // Previous run's manifest: the weekly carry-over below and the MOMENTS
  // milestone check both need it. Parse defensively - a corrupt manifest
  // (e.g. committed merge-conflict markers, which happened once) must cost
  // us the carry-overs, not the whole share kit.
  let prevManifest = {};
  try {
    if (fs.existsSync(path.join(OUT, 'manifest.json'))) {
      prevManifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
    }
  } catch {
    console.warn('  ! previous manifest.json is unreadable - rebuilding without carry-overs');
  }

  // ── WEEKLY: the week in calls (fresh on Mondays or FORCE_WEEKLY=1; on
  // other days last Monday's card carries over so it lives in the kit all
  // week instead of vanishing on Tuesday) ──────────────────────────────────
  if (new Date().getUTCDay() !== 1 && process.env.FORCE_WEEKLY !== '1') {
    for (const a of (prevManifest.assets || [])) {
      if (a.category === 'weekly' && fs.existsSync(path.join(OUT, a.file))) assets.push(a);
    }
    // The caption travels with the cards. Carrying the images forward without
    // it left the weekly section on the admin page with a cover, a closer and
    // nothing to paste, six days out of seven.
    if (prevManifest.captions?.weekly && assets.some((a) => a.category === 'weekly')) {
      captions.weekly = prevManifest.captions.weekly;
    }
  }

  // Motion assets (.mp4) are appended by buildMotionAssets AFTER this script
  // runs. Carry the previous run's video entries forward so a standalone
  // share-assets run doesn't delete them in the stale-file cleanup; when
  // buildMotionAssets runs next it replaces these entries file-by-file.
  for (const a of (prevManifest.assets || [])) {
    if (a.format === 'video' && fs.existsSync(path.join(OUT, a.file))) assets.push(a);
  }
  if (new Date().getUTCDay() === 1 || process.env.FORCE_WEEKLY === '1') {
    const weekMs = (track.matches || []).filter((m) => (Date.now() - new Date(m.date).getTime()) < 7 * 864e5);
    if (weekMs.length >= 5) {
      const correct = weekMs.filter((m) => pickCorrect(m)).length;
      const beat = weekMs.filter((m) => pickCorrect(m) && m.oddCorrect === false).length;
      const bold = weekMs.filter((m) => pickCorrect(m))
        .sort((a, b) => pickFavProb(a) - pickFavProb(b))[0];
      const boldName = bold ? last(pickFav(bold) === bold.p1 ? bold.name1 : bold.name2) : null;
      await reportCard({
        eyebrowText: 'the week in calls',
        headline1: 'WEEKLY',
        headline2: 'RECAP',
        stats: [
          { value: `${correct} OF ${weekMs.length}`, label: 'winners called this week' },
          ...(beat ? [{ value: `${beat}`, label: 'wins over the bookies' }] : []),
          ...(bold ? [{ value: `${boldName} · ${Math.round(pickFavProb(bold) * 100)}%`, label: 'boldest call that hit' }] : []),
          { value: `${sc.season.acc}%`, label: 'season benchmark, all public' },
        ],
        footNote: 'new recap every Monday · every call graded',
        themeKey: 'brand',
        file: 'weekly.png',
      });
      add('weekly.png', 'weekly', 'square', 'weekly', `The week in calls: ${correct} of ${weekMs.length} winners called${beat ? `, ${beat} wins over the bookies` : ''}. Season benchmark: ${sc.season.acc}%. ${SITE}/track-record ${tags}`);
    }

    // Upset of the week: the market's underdog we backed who came through.
    // Needs a priced, graded, correct call where the market had our pick
    // UNDER 50 - the market's favourite losing is what makes it an upset.
    {
      const upsets = weekMs
        .filter((m) => pickCorrect(m) && m.od1 > 1 && m.od2 > 1)
        .map((m) => {
          const q1 = 1 / m.od1, q2 = 1 / m.od2;
          const mkPick = (pickFav(m) === m.p1 ? q1 : q2) / (q1 + q2);
          return { m, mkPick };
        })
        .filter((x) => x.mkPick < 0.47)
        .sort((a, b) => a.mkPick - b.mkPick);
      if (upsets.length) {
        const { m, mkPick } = upsets[0];
        await upsetOfWeekCard(m, m.tour, 'weekly-upset.png');
        const pickName = pickFav(m) === m.p1 ? m.name1 : m.name2;
        const otherName = pickFav(m) === m.p1 ? m.name2 : m.name1;
        add('weekly-upset.png', 'weekly-upset', 'square', 'weekly', `Upset of the week: we had ${pickName} at ${Math.round(pickFavProb(m) * 100)}% when the market gave that result ${Math.round(mkPick * 100)}%. ${last(pickName)} beat ${last(otherName)}${m.score ? ` ${m.score}` : ''}. Locked before play, graded in public. ${matchLink(m)} ${tags}`);
      }
    }

    // Us vs the bookmakers, one week, same fixtures. Honest in both
    // directions - a week they win gets published at the same size.
    {
      const priced = weekMs.filter((m) => m.oddCorrect != null);
      if (priced.length >= 10) {
        const us = Math.round((priced.filter((m) => pickCorrect(m)).length / priced.length) * 100);
        const them = Math.round((priced.filter((m) => m.oddCorrect).length / priced.length) * 100);
        await reportCard({
          eyebrowText: 'us vs the bookmakers',
          headline1: `${us}% - ${them}%`,
          headline2: us >= them ? 'OUR WEEK' : 'THEIR WEEK',
          stats: [
            { value: `${us}%`, label: 'our winners called' },
            { value: `${them}%`, label: "the market's favourites landing" },
            { value: `${priced.length}`, label: 'matches, same fixtures for both' },
          ],
          footNote: 'scored on every priced match this week, whichever way it falls',
          themeKey: 'brand',
          file: 'weekly-market.png',
          accent: us >= them ? PAL.calls.key : '#ff9f43',
        });
        add('weekly-market.png', 'weekly-market', 'square', 'weekly', `Us vs the bookmakers this week: ${us}% to ${them}% across ${priced.length} priced matches, same fixtures for both. ${us >= them ? 'Our week.' : 'Their week - and it goes on the record like every other.'} ${SITE}/edge ${tags}`);
      }
    }
  }


  // ── WEEKLY: the bookends ────────────────────────────────────────────────
  // Built after the week's cards so the cover can quote the week's own
  // number, and only when there is a week to wrap: a cover in front of
  // nothing is worse than no cover.
  {
    const weekCards = assets.filter((a) => a.category === 'weekly');
    const hasBookend = weekCards.some((a) => a.type === 'carousel-cover');
    if (weekCards.length && !hasBookend) {
      const weekMs = (track.matches || []).filter((m) => (Date.now() - new Date(m.date).getTime()) < 7 * 864e5);
      const correct = weekMs.filter((m) => pickCorrect(m)).length;
      const pill = weekMs.length
        ? `${correct} OF ${weekMs.length} WINNERS CALLED`
        : 'EVERY CALL GRADED IN PUBLIC';
      await sectionCoverCard('cover-weekly.png', {
        event: null,
        kicker: 'Seven days, graded',
        sub: 'WHAT WE GOT RIGHT, AND WRONG',
        line1: 'THE',
        line2: 'WEEK',
        pill,
        palette: 'receipts',
      });
      add('cover-weekly.png', 'carousel-cover', 'square', 'weekly',
        `The week in calls${weekMs.length ? `: ${correct} of ${weekMs.length} winners` : ''}. The bold ones that hit, the confident ones that did not, and what backing every call would have returned. ${SITE}/track-record ${tags}`,
        'Weekly recap carousel cover.', 0);

      await sectionCloserCard('closer-weekly.png', {
        event: null,
        kicker: 'Seven days, graded',
        heroSub: 'Same time next week',
        hero: 'EVERY CALL',
        lines: [
          'Locked before play. Graded after. Published either way.',
          'The bad weeks go up on the same schedule as the good ones.',
        ],
        palette: 'receipts',
        cta: 'THE WHOLE RECORD  →',
      });
      add('closer-weekly.png', 'carousel-closer', 'square', 'weekly',
        `Every call we make is locked before play and graded after, win or lose. The whole record: ${SITE}/track-record ${tags}`,
        'Weekly recap carousel closer.', 999);

      captions.weekly = [
        `The week in calls${weekMs.length ? `: ${correct} of ${weekMs.length} winners called` : ''}.`,
        'The boldest ones that hit, the confident ones that did not, and what backing every single call would have returned.',
        `A good week proves nothing on its own. The point is that we publish the bad ones too: ${SITE}/track-record`,
        tags,
      ].join('\n\n');
    }
  }


    // ── RECAP: the one nobody saw coming ──────────────────────────────────
    //
    // Yesterday's biggest surprise, measured on OUR own number: the match
    // where the player we rated highest lost anyway. Drawn from every graded
    // match on the day, not just the ones we called - a first-round exit by a
    // former champion is the story whether or not we staked it, and pretending
    // otherwise would make this a highlight reel of our own hits.
    //
    // Gated at 70%. Below that we were not confident, so nothing about the
    // result is unexpected, and a card manufacturing a shock out of a coin
    // flip is exactly the kind of thing this whole product exists not to do.
    // Most days there is no card here, which is correct.
    {
      const graded = gradedPicks;
      const gWhen = RECAP;
      const gDay = gWhen?.day;
      const misses = graded
        .filter((p) => eventDay(p.date) === gDay && p.status === 'lost')
        .sort((a, b) => b.favProb - a.favProb);
      const shock = misses[0];
      if (shock && shock.favProb >= (Number(process.env.SHOCK_MIN) || 0.70)) {
        const loser = last(shock.favName);
        const winnerId = shock.winner;
        const winner = last(winnerId === shock.p1 ? shock.name1 : shock.name2);
        // What the market thought, vig stripped, so we can say whether this
        // was our miss alone or one the whole room got wrong.
        const mkt = marketProbOfOurPick(shock);
        const declined = ledgerNoCall(shock);
        await reportCard({
          eyebrowText: `${gWhen.isYesterday ? 'Yesterday' : gWhen.cap.charAt(0) + gWhen.cap.slice(1).toLowerCase()} · ${gDay}`,
          headline1: loser.toUpperCase(),
          headline2: 'WENT OUT',
          stats: [
            { value: `${Math.round(shock.favProb * 100)}%`, label: `our number on ${loser} before play` },
            ...(mkt ? [{ value: `${Math.round(mkt * 100)}%`, label: mkt >= 0.6 ? 'the market had them there too' : 'the market was less sure' }] : []),
            { value: winner, label: `won it${shock.score ? ` ${shock.score}` : ''}` },
            { value: declined ? 'NO CALL' : 'ON THE RECORD', label: declined ? 'too close for us to claim, graded anyway' : 'our miss, published like every other' },
          ],
          footNote: 'locked before play · graded after · we publish the misses too',
          file: 'unexpected.png',
          accent: PAL.upset.key,
          cta: '',
        });
        add('unexpected.png', 'unexpected', 'square', 'recap',
          `Nobody saw this one coming: we had ${loser} at ${Math.round(shock.favProb * 100)}%${mkt ? ` and the market had them at ${Math.round(mkt * 100)}%` : ''}. ${winner} won it${shock.score ? ` ${shock.score}` : ''}. ${declined ? 'We declined to call this one, and it still goes on the record.' : 'Our miss, and it goes up the same as every hit.'} ${SITE}/track-record ${tags}`,
          `${loser} lost after we rated them ${Math.round(shock.favProb * 100)}%.`);
      }
    }

  // ── MOMENTS: milestone crossings + perfect days ─────────────────────────
  const prevN = prevManifest.seasonN || 0;
  if (Math.floor(sc.season.n / 250) > Math.floor(prevN / 250) && prevN > 0) {
    const mark = Math.floor(sc.season.n / 250) * 250;
    await reportCard({
      eyebrowText: 'milestone',
      headline1: `${mark.toLocaleString()}`,
      headline2: 'MATCHES GRADED',
      stats: [
        { value: `${sc.season.acc}%`, label: sc.proofLabel },
        { value: 'ZERO', label: 'deletions, edits, or excuses' },
      ],
      footNote: 'every prediction on the public record',
      themeKey: 'brand',
      file: 'milestone.png',
      accent: GOLD,
    });
    add('milestone.png', 'milestone', 'square', 'moments', `${mark.toLocaleString()} matches graded in public - season benchmark ${sc.season.acc}%, zero deletions. ${SITE}/track-record ${tags}`);
  }
  if (sc.yesterday && sc.yesterday.n >= 3 && sc.yesterday.correct === sc.yesterday.n) {
    await reportCard({
      eyebrowText: `perfect day · ${sc.yesterday.date}`,
      headline1: `${sc.yesterday.correct}/${sc.yesterday.n}`,
      headline2: 'FLAWLESS',
      stats: [
        { value: `${sc.yesterday.n}`, label: 'matches called, all graded' },
        { value: `${sc.season.acc}%`, label: 'season benchmark' },
      ],
      footNote: 'every match graded in public - wins and misses both',
      themeKey: 'brand',
      file: 'perfect-day.png',
    });
    add('perfect-day.png', 'perfect-day', 'square', 'moments', `Perfect day: ${sc.yesterday.correct}/${sc.yesterday.n} winners called on ${sc.yesterday.date}. ${SITE}/track-record ${tags}`);
  }

  // Streak detector: the longest current run of correct deployed calls in
  // any tour x surface cell. Posts when it reaches 6 and only re-posts when
  // it GROWS (the manifest remembers the last posted mark).
  const bestStreak = currentStreaks(track)[0];
  const prevStreak = prevManifest.lastStreak || null;
  let lastStreak = prevStreak;
  const STREAK_MIN = process.env.FORCE_STREAK === '1' ? 1 : 6;
  if (bestStreak && bestStreak.len >= STREAK_MIN && (process.env.FORCE_STREAK === '1' || !prevStreak || prevStreak.key !== bestStreak.key || bestStreak.len > prevStreak.len)) {
    await streakCard(bestStreak, 'streak.png');
    add('streak.png', 'streak', 'square', 'moments', `${bestStreak.len} straight ${bestStreak.tour.toUpperCase()} ${bestStreak.surface}-court winners called. Deployed calls, graded in public - streaks end, receipts don't. ${SITE}/track-record ${tags}`,
      `Streak card: ${bestStreak.len} consecutive correct calls on ${bestStreak.tour.toUpperCase()} ${bestStreak.surface}.`);
    lastStreak = { key: bestStreak.key, len: bestStreak.len };
  }

  // Upset autopsy: when a top seed fell in the last 3 days, own the result
  // either way - what we said vs what the market said.
  const recentGraded = (track.matches || []).filter((m) => (Date.now() - new Date(m.date).getTime()) < 3 * 864e5);
  let biggestUpset = null;
  for (const m of recentGraded) {
    const loserId = m.winner === m.p1 ? m.p2 : m.p1;
    const wR = ranks[m.tour]?.get(m.winner), lR = ranks[m.tour]?.get(loserId);
    if (!wR || !lR || lR > 12 || wR - lR < 10) continue;
    if (!biggestUpset || (wR - lR) > biggestUpset.gap) biggestUpset = { m, wR, lR, gap: wR - lR };
  }
  if (biggestUpset) {
    await upsetAutopsyCard(biggestUpset.m, biggestUpset.wR, biggestUpset.lR, biggestUpset.m.tour, 'autopsy.png');
    const bu = biggestUpset;
    const wName = bu.m.winner === bu.m.p1 ? bu.m.name1 : bu.m.name2;
    // Category 'misses', not 'moments'. This card is a MISS - a seed we had
    // and lost - and an upset in the sense this account uses the word is a
    // disagreement with the market, which is a different card entirely
    // (upset-call.png). Filing them together made "upset" mean two things.
    add('autopsy.png', 'seed-autopsy', 'square', 'moments', `Nobody saw this coming: No. ${bu.wR} ${last(wName)} takes down No. ${bu.lR}. What we said, what the market said, graded in public either way. ${SITE}/track-record ${tags}`,
      `A seed falls: rank ${bu.wR} beat rank ${bu.lR}, with our call and the market's.`);
  }

  // ── EDGE: us vs the betting market (new collection) ─────────────────────
  // Splits = graded matches where our deployed pick and the market's
  // favorite differed, per the closing odds already on the ledger rows.
  const edgeRows = (track.matches || [])
    .filter((m) => m.od1 > 1 && m.od2 > 1 && m.oddFav && pickFav(m))
    .map((m) => ({ ...m, _mktP1: impliedP1(m.od1, m.od2) }))
    .filter((m) => pickFav(m) !== m.oddFav);
  if (edgeRows.length >= 20) {
    // The freshest big split (last 7 days), else the season's biggest gap -
    // the board always has a story to tell.
    const ourP1 = (m) => m.pickProbP1 ?? m.smashProbP1 ?? m.probP1;
    const gap = (m) => Math.abs(ourP1(m) - m._mktP1);
    const bySize = [...edgeRows].sort((a, b) => gap(b) - gap(a));
    const recent = edgeRows
      .filter((m) => (Date.now() - new Date(m.date).getTime()) < 7 * 864e5)
      .sort((a, b) => new Date(b.date) - new Date(a.date));
    const split = recent[0] || bySize[0];
    if (split) {
      await edgeSplitCard(split, split.tour, 'edge-split.png');
      const weWon = pickCorrect(split);
      add('edge-split.png', 'edge-split', 'square', 'moments',
        `We disagreed with the market on ${last(split.name1)} vs ${last(split.name2)}${split.event ? ` at the ${split.event}` : ''} - ${weWon ? 'and the model was right' : 'and the market took this one'}. Both calls graded in public, like every split this season: ${SITE}/edge ${tags}`,
        `Edge split card: our call versus the market's on ${split.name1} vs ${split.name2}, graded.`);
    }
  }
  // Forward split: a pending pick where we hold the underdog ticket per the
  // lock-time odds (Phase 1 capture). Rendered only when one exists.
  const fwdSplit = (preds.predictions || [])
    .filter((p) => p.status === 'pending' && p.lockOdd1 > 1 && p.lockOdd2 > 1 && new Date(p.date) > new Date())
    .map((p) => {
      const mktP1 = impliedP1(p.lockOdd1, p.lockOdd2);
      return { p, mktOurs: p.favorite === p.p1 ? mktP1 : 1 - mktP1 };
    })
    .filter((x) => x.mktOurs < 0.5)
    .sort((a, b) => a.mktOurs - b.mktOurs)[0];
  if (fwdSplit) {
    await forwardEdgeCard(fwdSplit.p, Math.round(fwdSplit.mktOurs * 100), 'edge-forward.png');
    add('edge-forward.png', 'edge-forward', 'square', 'moments',
      `Locked before play: we're backing ${fwdSplit.p.favName} at ${Math.round(fwdSplit.p.favProb * 100)}% while the market has them at ${Math.round(fwdSplit.mktOurs * 100)}%. Graded within days, no take-backs. ${SITE}/edge ${tags}`,
      `Forward edge card: our underdog call on ${fwdSplit.p.favName}, locked with the market price attached.`);
  }

  // ── PROMO layer ─────────────────────────────────────────────────────────
  if (scoreboard && scoreboard.overall && scoreboard.overall.n >= 100) {
    await scoreboardCard(scoreboard, 'scoreboard.png');
    add('scoreboard.png', 'scoreboard', 'square', 'moments',
      `The scoreboard: SMASH vs the market across ${scoreboard.overall.n.toLocaleString()} priced matches this season. Winner backing ${winnerBackingPct(scoreboard.overall.smashLogLoss)} to ${winnerBackingPct(scoreboard.overall.marketLogLoss)} overall - dead even on the ATP, ahead on the WTA, and the gap widens when we disagree. Winner backing: on every match, how much the model believed in the player who won, on average. Higher is better. Lock-time odds, graded in public. ${SITE}/track-record ${tags}`,
      'Season scoreboard card: SMASH vs market winner backing, overall and by tour.');
  }
  await proofCard(track, 'proof.png');
  await proofPortrait(track, sc, 'proof-45.png');
  await bannerWide(sc, 'banner.png');

  // Monthly trust card: stated confidence vs reality (first week of the
  // month, or force with FORCE_TRUST=1).
  if ((new Date().getUTCDate() <= 7 && new Date().getUTCDay() === 1) || process.env.FORCE_TRUST === '1') {
  }

  await howItWorks(sc, 'how-it-works-1.png', 'how-it-works-2.png', 'how-it-works-3.png');

  // PROMO: the restraint. The strongest brand asset available, because nobody
  // else in this space advertises the matches they decline - and it is the
  // honest thing to post on a day when the card is all coin flips.
  if (passedRows.length >= 100) {
    const leanRight = passedRows.filter((m) => pickCorrect(m)).length;
    const leanAcc = Math.round((leanRight / passedRows.length) * 100);
    const cells = Object.values((CUTOFFS && CUTOFFS.cells) || {});
    const cuts = cells.length
      ? `${Math.round(Math.min(...cells) * 100)}-${Math.round(Math.max(...cells) * 100)}%`
      : `${Math.round((CUTOFFS.fallback || 0.58) * 100)}%`;
    const total = passedRows.length + (track.matches || []).length;
    await noCallCard({ passed: passedRows.length, total, leanAcc, cuts }, 'no-call.png');
  }

  await poolPromoCard('pool-promo.png');
  add('pool-promo.png', 'feature', 'square', 'draw', `Bracket pools are live: build your bracket, lock it, and race your friends - our model enters every pool. Beat the house if you can. ${tags}`);

  for (const tour of ['atp', 'wta']) {
    const hot = await hotStreakCard(tour, `hot-streak-${tour}.png`);
    if (hot) add(`hot-streak-${tour}.png`, 'spotlight', 'square', 'moments', `Hottest racket on the ${tour.toUpperCase()} right now: ${hot.name}, ${hot.w}-${hot.l} in recent matches. Their full page: ${SITE}/player/${tour}/${hot.id} ${tags}`);
  }

  // ── HYPE: the next grand slam, promoted (within 75 days) ────────────────
  const nextMajor = nextSlam(new Date());
  const daysTo = nextMajor ? Math.ceil((new Date(nextMajor.startsAt) - Date.now()) / 864e5) : null;
  if (nextMajor && daysTo >= 1 && daysTo <= 75) {
    await hypeCountdownCard(nextMajor, daysTo, 'hype-countdown.png');
    add('hype-countdown.png', 'countdown', 'square', 'hype', `${daysTo} days until the ${nextMajor.label}. Picks live the moment the draw drops - every one locked before play and graded in public. ${tags}`);

    // The model's record on the slam's own surface (season benchmark).
    const surfRecs = ['atp', 'wta'].map((tour) => {
      const list = (track.matches || []).filter((m) => m.tour === tour && m.surface === nextMajor.surface);
      const correct = list.filter((m) => pickCorrect(m)).length;
      return { tour, n: list.length, acc: list.length ? Math.round((correct / list.length) * 100) : 0 };
    }).filter((r) => r.n >= 30);
    if (surfRecs.length) {
      await reportCard({
        eyebrowText: `${nextMajor.label} · played on ${nextMajor.surface}`,
        headline1: 'WE KNOW',
        headline2: nextMajor.surface.toUpperCase(),
        stats: [
          ...surfRecs.map((r) => ({ value: `${r.acc}%`, label: `${r.tour.toUpperCase()} winners called on ${nextMajor.surface} · ${r.n} matches` })),
          { value: `${daysTo}`, label: 'days until first ball' },
        ],
        footNote: 'season benchmark, re-simulated daily · every call public',
        themeKey: nextMajor.surface,
        file: 'hype-surface.png',
      });
      add('hype-surface.png', 'surface-record', 'square', 'hype', `The ${nextMajor.label} is played on ${nextMajor.surface} - and ${nextMajor.surface} is where we've graded ${surfRecs.reduce((s, r) => s + r.n, 0)} matches this season. ${surfRecs.map((r) => `${r.tour.toUpperCase()} ${r.acc}%`).join(' · ')} (season benchmark). ${SITE}/track-record ${tags}`);

      // A build-up card that says we are LESS confident here. Unusual for the
      // format, and true, which is why it earns the attention it asks for.
      {
        const cells = (CUTOFFS && CUTOFFS.cells) || {};
        const onSurface = Object.entries(cells).filter(([k]) => k.endsWith(`|${nextMajor.surface}`));
        const [topKey, topCut] = onSurface.sort((a, b) => b[1] - a[1])[0] || [];
        if (topKey) {
          const [tourKey] = topKey.split('|');
          const rows = (track.matches || []).filter((m) => m.tour === tourKey && m.surface === nextMajor.surface);
          if (rows.length >= 100) {
            const acc = Math.round((rows.filter((m) => pickCorrect(m)).length / rows.length) * 100);
            await surfaceCutoffCard({ surface: nextMajor.surface, cut: topCut, tour: tourKey, calls: rows.length, acc }, 'hype-cutoff.png');
            add('hype-cutoff.png', 'surface-cutoff', 'square', 'hype',
              `The ${nextMajor.label} is on ${nextMajor.surface}, and ${nextMajor.surface} is where we call the least. Our ${tourKey.toUpperCase()} ${nextMajor.surface} cutoff is ${Math.round(topCut * 100)}% - the highest we set - because that is where the model has been least reliable. ${rows.length.toLocaleString()} matches cleared it this season and we called ${acc}% of them right. Fewer calls, better ones. ${SITE}/methodology ${tags}`,
              `Our ${tourKey.toUpperCase()} ${nextMajor.surface} cutoff is ${Math.round(topCut * 100)}%, the highest of any surface.`);
          }
        }
      }
    }

    // Projected favorites, one card per tour, once the off-season projection
    // has replaced the last slam's final state.
    for (const tour of ['atp', 'wta']) {
      const o = titleOdds.events?.[tour];
      if (o?.status !== 'projection' || o.event !== nextMajor.label) continue;
      const f = `hype-favorites-${tour}.png`;
      if (await hypeFavoritesCard(o, tour, f)) {
        add(f, 'favorites', 'square', 'hype', `Projected ${nextMajor.label} ${tour.toUpperCase()} favorites from today's rankings - re-priced with every refresh until the draw drops. ${SITE}/draw ${tags}`);
      }
    }

    await hypeStoryCard(nextMajor, daysTo, surfRecs, 'hype-story.png');
    add('hype-story.png', 'countdown', 'story', 'hype', `${daysTo} days to the ${nextMajor.label}. The model is warming up - picks the moment the draw drops. ${tags}`);
  }

  // ── Section captions that do not belong to a single card ────────────────
  const storyCards = assets.filter((a) => a.category === 'story');
  if (storyCards.length) {
    captions.story = [
      'Stories for today: the slate, a poll on the biggest match coming up, and the tale of the tape.',
      `Every call locked before play and graded after: ${todayLink()}`,
      tags,
    ].join('\n\n');
  }

  const recapCards = assets.filter((a) => a.category === 'recap');
  if (recapCards.length) {
    const hadShock = assets.some((a) => a.file === 'unexpected.png');
    // Named off the same anchor as the cards it introduces, so the caption
    // and the eyebrows on the images agree about which day this is.
    const rDay = RECAP ? RECAP.long : 'yesterday';
    captions.recap = [
      `How ${rDay} actually went - the calls, the misses, and what backing every one of them would have returned.`,
      hadShock
        ? 'Including the one nobody saw coming.'
        : 'We publish the bad days on the same schedule as the good ones.',
      `The whole record: ${SITE}/track-record`,
      tags,
    ].join('\n\n');
  }

  const momentCards = assets.filter((a) => a.category === 'moments');
  if (momentCards.length) {
    captions.moments = [
      'The moments worth stopping on: where we split from the market, the calls nobody else made, and the streaks.',
      'An upset is a disagreement, not a surprise. We say so before play, not after.',
      `Where we split with the bookmakers: ${SITE}/edge`,
      tags,
    ].join('\n\n');
  }

  // ── Section bookends ────────────────────────────────────────────────────
  // A carousel is a sequence, so each section that ships one gets a cover
  // that says what it is and a closer that says what to do next. Built here,
  // after their contents, so they can quote the numbers they are wrapping.
  const contenderCards = assets.filter((a) => a.category === 'contender');
  if (contenderCards.length) {
    const ev = titleEventName || 'The Slam';
    await sectionCoverCard('cover-contender.png', {
      event: ev,
      kicker: `${ev} · title race`,
      sub: 'WHO ACTUALLY WINS THIS',
      line1: 'THE',
      line2: 'CONTENDERS',
      pill: 'THE WHOLE DRAW, SIMULATED 2,000 TIMES',
    });
    add('cover-contender.png', 'carousel-cover', 'square', 'contender',
      `${ev} title race: who the simulation actually favours, and who moved overnight. Swipe for both tours. ${SITE}/draw ${tags}`,
      `Contenders carousel cover for the ${ev}.`, 0);

    await sectionCloserCard('closer-contender.png', {
      event: ev,
      kicker: `${ev} · title race`,
      heroSub: 'Re-simulated every day',
      hero: '2,000',
      lines: [
        'Every remaining player, every possible path.',
        'Updated after each round, in public.',
      ],
      cta: 'THE FULL RACE  →',
    });
    add('closer-contender.png', 'carousel-closer', 'square', 'contender',
      `The whole bracket, simulated 2,000 times and re-priced every day. ${SITE}/draw ${tags}`,
      'Contenders carousel closer.', 999);

    captions.contender = [
      `${ev}: who actually wins this, according to 2,000 simulations of the whole draw.`,
      'Both tours, plus who rose and who slid overnight.',
      `Re-priced every day of the tournament, in public: ${SITE}/draw`,
      tags,
    ].join('\n\n');
  }

  const drawCards = assets.filter((a) => a.category === 'draw');
  if (drawCards.length) {
    const ev = titleEventName || 'The Slam';
    await sectionCoverCard('cover-draw.png', {
      event: ev,
      kicker: `${ev} · the bracket`,
      sub: 'EVERY LINE OF IT',
      line1: 'THE',
      line2: 'DRAW',
      pill: 'ROUND BY ROUND SURVIVAL ODDS',
    });
    add('cover-draw.png', 'carousel-cover', 'square', 'draw',
      `${ev}: the bracket, and what it takes to get through it. Swipe for both tours. ${SITE}/draw ${tags}`,
      `Draw carousel cover for the ${ev}.`, 0);

    await sectionCloserCard('closer-draw.png', {
      event: ev,
      kicker: `${ev} · the bracket`,
      heroSub: 'Build your own',
      hero: 'YOUR CALL',
      lines: [
        'Seed a draw, simulate it to a champion.',
        'Or fill it from the live bracket in one tap.',
      ],
      cta: 'DREAM BRACKETS  →',
    });
    add('closer-draw.png', 'carousel-closer', 'square', 'draw',
      `Disagree with the bracket? Build your own and simulate it to a champion: ${SITE}/dream-brackets ${tags}`,
      'Draw carousel closer.', 999);

    captions.draw = [
      `${ev}: every line of the bracket, and the round-by-round odds of surviving it.`,
      'Both tours. The favourite\'s path, and the road anyone would have to walk.',
      `Build your own and simulate it: ${SITE}/dream-brackets`,
      tags,
    ].join('\n\n');
  }

  // ── Manifest + stale cleanup ────────────────────────────────────────────
  // One caption per section instead of an eleven-post thread. The old field
  // is gone rather than left empty: a consumer reading `thread` should fail
  // loudly and be pointed at `captions`, not quietly post nothing.
  const manifest = {
    generatedAt: new Date().toISOString(), seasonN: sc.season.n, lastStreak, captions, assets,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const keep = new Set([...assets.map((a) => a.file), 'manifest.json']);
  for (const f of fs.readdirSync(OUT)) {
    if (!keep.has(f)) { fs.unlinkSync(path.join(OUT, f)); console.log('  removed stale', f); }
  }
  const byCat = assets.reduce((acc, a) => { acc[a.category] = (acc[a.category] || 0) + 1; return acc; }, {});
  console.log(`Share kit: ${assets.length} asset(s) (${Object.entries(byCat).map(([c, n]) => `${n} ${c}`).join(', ')}) -> ${OUT}`);
}

if (require.main === module) {
  run().catch((e) => { console.error(e); process.exit(1); });
}

// The IG package generator (buildIgPackage.js) drives the carousel-native
// layouts above and reuses these accessors so its cards can never grade a
// pick differently from the kit's own cards.
// ════════════════════════════════════════════════════════════════════════════
// COLLATERAL SERIES: the portfolio generators' renderers, driven by
// buildIgSeries.js with selections from lib/igSeries.js (specs in
// ~/workspace/smash-content-rethink/generator-specs.md). Same Broadcast
// system as the daily pillars: volt on ink, Anton display, one giant
// number per card. A player with no cutout in the repo renders
// typographically - never a substitute image (photoPath's default
// silhouette is for the site's roster, not for these cards). One
// exception, at the user's direction on Dec 20, 2026: the Title Race
// carries player pictures, and a featured player with no cutout there
// gets the shared silhouette, never another player's photo (see
// raceCutout below).
// ════════════════════════════════════════════════════════════════════════════

function cutoutFile(tour, id) {
  if (!id) return null;
  const p = path.join(ROOT, 'src', 'assets', tour === 'wta' ? 'players-women' : 'players', `${id}.png`);
  return fs.existsSync(p) ? p : null;
}

// Word wrap against the shaped metrics, for the one place a card carries
// prose (the WML lesson slots, whose text is a human's note).
function wrapT(fk, text, size, maxW, tracking = 0) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && measureT(fk, next, size, tracking) > maxW) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

const bHeadline = (text, y, size = 120) => T('anton', text, 60, y, fitT('anton', text, size, PT_W - 128), { fill: C_WHITE }).svg;
const bEyebrow = (text, y, fill = B_VOLT) => T('black', text.toUpperCase(), 64, y, fitT('black', text.toUpperCase(), 25, PT_W - 128, 3), { fill, tracking: 3 }).svg;

// ── THE RISERS ────────────────────────────────────────────────────────────
async function igRisersCard(sel, { out, tour, tag = null }) {
  let y = 560;
  const rows = sel.movers.map((m) => {
    const s = `
  ${T('anton', m.name.toUpperCase(), 64, y, fitT('anton', m.name.toUpperCase(), 46, 560), { fill: C_WHITE }).svg}
  ${T('black', `ELO ${m.current} · MODEL NO. ${m.modelRank}`, 64, y + 36, 21, { fill: B_MUT, tracking: 2 }).svg}
  ${T('anton', `+${m.delta}`, PT_W - 64, y, 64, { anchor: 'end', fill: B_VOLT }).svg}`;
    y += 118;
    return s;
  }).join('');
  const top = sel.movers[0];
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${top ? bGhost(`+${top.delta}`, PT_W + 40, 1020, 640) : ''}
  ${bTop({ chip: tour, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${tour} · last ${sel.window} matches · elo book`, 190)}
  ${bHeadline('THE RISERS', 330, 150)}
  ${T('bodyMed', 'the climbers, recomputed from the same Elo file that prices every call', 64, 392, fitT('bodyMed', 'the climbers, recomputed from the same Elo file that prices every call', 28, PT_W - 128), { fill: B_MUT }).svg}
  ${rows}
  ${bLower({ left: 'THE RISERS', right: ['LAST 10 MATCHES', 'EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

async function igRisersGapsCard(sel, { out, tour, tag = null }) {
  let y = 560;
  const rows = sel.gaps.map((g) => {
    const s = `
  ${T('anton', g.name.toUpperCase(), 64, y, fitT('anton', g.name.toUpperCase(), 46, 520), { fill: C_WHITE }).svg}
  ${T('black', `RANKED NO. ${g.rank} · MODEL NO. ${g.modelRank}`, 64, y + 36, 21, { fill: B_MUT, tracking: 2 }).svg}
  ${T('anton', `${g.gap}`, PT_W - 64, y, 64, { anchor: 'end', fill: B_VOLT }).svg}
  ${T('black', 'PLACES', PT_W - 64, y + 36, 21, { anchor: 'end', fill: B_MUT, tracking: 2 }).svg}`;
    y += 118;
    return s;
  }).join('');
  const top = sel.gaps[0];
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${top ? bGhost(String(top.gap), PT_W + 40, 1020, 640) : ''}
  ${bTop({ chip: tour, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${tour} · the printed ranking vs our book`, 190)}
  ${bHeadline('RANKED VS MODEL', 330, 132)}
  ${T('bodyMed', 'where the official ranking and the model disagree the most', 64, 392, fitT('bodyMed', 'where the official ranking and the model disagree the most', 28, PT_W - 128), { fill: B_MUT }).svg}
  ${rows}
  ${bLower({ left: 'RANKED VS MODEL', right: ['ONE BOOK, PRICED DAILY', 'EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── THE PATH ──────────────────────────────────────────────────────────────
async function igPathCard(sel, featured, { out, tag = null }) {
  const proj = sel.status === 'projection';
  let y = 618;
  const rows = featured.road.map((r) => {
    const lateSeed = r.oppSeed != null && r.oppSeed <= 8 && ['QF', 'SF', 'F'].includes(r.round);
    const s = `
  ${T('black', r.round, 64, y, 26, { fill: lateSeed ? B_VOLT : B_MUT, tracking: 2 }).svg}
  ${T('anton', r.oppName.toUpperCase(), 190, y, fitT('anton', r.oppName.toUpperCase(), 38, 470), { fill: lateSeed ? B_VOLT : C_WHITE }).svg}
  ${T('body', r.oppElo != null ? String(r.oppElo) : '-', 700, y, 30, { fill: B_MUT }).svg}
  ${T('anton', r.heroSurvival != null ? pctTxt(r.heroSurvival) : '-', PT_W - 64, y, 38, { anchor: 'end', fill: C_WHITE }).svg}`;
    y += 66;
    return s;
  }).join('');
  const hero = cutoutFile(sel.tour, featured.id);
  const bg = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(pctTxt(featured.titleProb), PT_W + 40, 1090, 560)}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} · the path · seed ${featured.seed}`, 190)}
  ${T('anton', featured.name.toUpperCase(), 60, 300, fitT('anton', featured.name.toUpperCase(), 84, hero ? 620 : PT_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(featured.titleProb), 60, 470, 190, { fill: B_VOLT }).svg}
  ${T('black', 'FOR THE TITLE, SAYS THE SIMULATION', 64, 512, 22, { fill: C_WHITE, tracking: 2 }).svg}
  ${proj ? T('black', 'PROJECTION, NOT THE OFFICIAL DRAW', 64, 556, 22, { fill: B_PINK, tracking: 2 }).svg : ''}
  </svg>`;
  const top = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  ${rows}
  ${bLower({ left: pathVerdictText(featured), right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  const layers = [{ input: await bRaster(bg), left: 0, top: 0 }];
  if (hero) {
    const img = await bCutout(hero, 430);
    layers.push({ input: img.buf, left: PT_W - 30 - img.w, top: 600 - img.h });
  }
  layers.push({ input: await bRaster(top), left: 0, top: 0 });
  await renderOnTo(out, await bInkBuf(), layers);
}

function pathVerdictText(s) {
  if (s.difficultyRank === 1) return 'HARDEST ROAD OF THE TOP 8';
  if (s.difficultyRank === 8) return 'SOFTEST ROAD OF THE TOP 8';
  const ord = { 2: '2ND', 3: '3RD', 4: '4TH', 5: '5TH', 6: '6TH', 7: '7TH' };
  return `ROAD GRADE: ${ord[s.difficultyRank] || `${s.difficultyRank}TH`} HARDEST OF 8`;
}

async function igPathVerdictCard(sel, { out, tag = null }) {
  const q = sel.quarter;
  let y = 700;
  const qRows = q.top.map((m) => {
    const s = `${T('anton', m.name.toUpperCase(), 64, y, fitT('anton', m.name.toUpperCase(), 40, 640), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(m.prob), PT_W - 64, y, 44, { anchor: 'end', fill: B_VOLT }).svg}`;
    y += 72;
    return s;
  }).join('');
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(pctTxt(q.total), PT_W + 40, 1090, 560)}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} ${sel.tour} · the verdict`, 190)}
  ${bHeadline('THE VERDICT', 320, 140)}
  ${T('black', `HARDEST ROAD: ${sel.hardest.name.toUpperCase()} (SEED ${sel.hardest.seed})`, 64, 420, fitT('black', `HARDEST ROAD: ${sel.hardest.name.toUpperCase()} (SEED ${sel.hardest.seed})`, 30, PT_W - 128, 1), { fill: C_WHITE, tracking: 1 }).svg}
  ${T('black', `SOFTEST ROAD: ${sel.softest.name.toUpperCase()} (SEED ${sel.softest.seed})`, 64, 478, fitT('black', `SOFTEST ROAD: ${sel.softest.name.toUpperCase()} (SEED ${sel.softest.seed})`, 30, PT_W - 128, 1), { fill: B_MUT, tracking: 1 }).svg}
  ${T('black', 'THE QUARTER OF DEATH', 64, 590, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', pctTxt(q.total), 60, 668, 92, { fill: B_VOLT }).svg}
  ${T('black', 'OF THE TITLE, IN ONE QUARTER', PT_W - 380, 668, 24, { anchor: 'end', fill: C_WHITE, tracking: 2 }).svg}
  ${qRows}
  ${sel.status === 'projection' ? T('black', 'PROJECTION, NOT THE OFFICIAL DRAW', 64, 1180, 22, { fill: B_PINK, tracking: 2 }).svg : ''}
  ${bLower({ left: 'THE PATH', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── UPSET RADAR ───────────────────────────────────────────────────────────
async function igRadarCard(sel, { out, tag = null }) {
  let y = 600;
  const rows = sel.rows.map((r) => {
    const fact = r.favRank ? `THE FAVOURITE IS RANKED NO. ${r.favRank}` : `${String(r.surface || '').toUpperCase()} COURT`;
    const s = `
  <rect x="64" y="${y - 52}" width="${PT_W - 128}" height="118" fill="${B_PANEL}"/>
  ${T('anton', r.dogName.toUpperCase(), 88, y + 2, fitT('anton', r.dogName.toUpperCase(), 44, 620), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(r.dogChance), PT_W - 88, y + 2, 52, { anchor: 'end', fill: B_VOLT }).svg}
  ${T('black', `MODEL GIVES ${last(r.dogName).toUpperCase()} ${pctTxt(r.dogChance)} AGAINST ${r.favName.toUpperCase()} · ${fact}`, 88, y + 44, fitT('black', `MODEL GIVES ${last(r.dogName).toUpperCase()} ${pctTxt(r.dogChance)} AGAINST ${r.favName.toUpperCase()} · ${fact}`, 20, PT_W - 176, 1), { fill: B_NAME, tracking: 1 }).svg}`;
    y += 142;
    return s;
  }).join('');
  const top = sel.rows[0];
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${top ? bGhost(pctTxt(top.dogChance), PT_W + 40, 1020, 620) : ''}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} · before the round`, 190)}
  ${bHeadline('UPSET RADAR', 330, 150)}
  ${T('bodyMed', 'where the favourite is most vulnerable today. a watch list, not a pick sheet.', 64, 392, fitT('bodyMed', 'where the favourite is most vulnerable today. a watch list, not a pick sheet.', 28, PT_W - 128), { fill: B_MUT }).svg}
  ${rows}
  ${bLower({ left: 'A WATCH LIST, NOT A PICK SHEET', right: ['GRADED TOMORROW', 'IN THE RECEIPTS'], leftSize: 36 })}
  </svg>`;
  await renderTo(out, base);
}

// ── CROWD VS THE MODEL ────────────────────────────────────────────────────
async function igCrowdCard(board, { out, tag = null, names = new Map() }) {
  const rec = board.record;
  let body;
  if (board.empty) {
    body = `
  ${T('black', 'THE MODEL, SO FAR', 64, 560, 24, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', `${rec.correct.toLocaleString()} / ${rec.n.toLocaleString()}`, 60, 660, 84, { fill: C_WHITE }).svg}
  ${T('anton', `${rec.acc}%`, 60, 830, 170, { fill: B_VOLT }).svg}
  <rect x="64" y="900" width="${PT_W - 128}" height="220" fill="none" stroke="${B_MUT}" stroke-width="3" stroke-dasharray="14 10"/>
  ${T('black', 'THE CROWD SIDE IS NOT RUNNING YET', PT_W / 2, 985, fitT('black', 'THE CROWD SIDE IS NOT RUNNING YET', 30, PT_W - 200, 2), { anchor: 'middle', fill: B_MUT, tracking: 2 }).svg}
  ${T('bodyMed', 'no polls have been graded, so no crowd number exists to print', PT_W / 2, 1035, fitT('bodyMed', 'no polls have been graded, so no crowd number exists to print', 27, PT_W - 220), { anchor: 'middle', fill: B_MUT }).svg}
  ${T('bodyMed', 'the daily poll runs in stories from the Australian Open, Jan 17', PT_W / 2, 1078, fitT('bodyMed', 'the daily poll runs in stories from the Australian Open, Jan 17', 27, PT_W - 220), { anchor: 'middle', fill: B_MUT }).svg}`;
  } else {
    const { crowd, model } = board.season;
    const cAcc = crowd.n ? Math.round((crowd.correct / crowd.n) * 100) : 0;
    const mAcc = model.n ? Math.round((model.correct / model.n) * 100) : 0;
    let y = 760;
    const weekRows = board.week.map((g) => {
      const who = g.crowdCorrect ? 'CROWD' : (g.modelCorrect ? 'MODEL' : 'NEITHER');
      const s = `${T('anton', `${(names.get(g.crowdPick) || g.crowdPick || 'TIE').toUpperCase()} VS ${g.modelPickName ? g.modelPickName.toUpperCase() : 'THE MODEL'}`, 64, y, fitT('anton', `${(names.get(g.crowdPick) || g.crowdPick || 'TIE').toUpperCase()} VS ${g.modelPickName ? g.modelPickName.toUpperCase() : 'THE MODEL'}`, 30, 700), { fill: C_WHITE }).svg}
  ${T('black', who, PT_W - 64, y, 24, { anchor: 'end', fill: who === 'CROWD' ? B_PINK : B_VOLT, tracking: 2 }).svg}`;
      y += 58;
      return s;
    }).join('');
    body = `
  ${T('black', 'ON THE MATCHES YOU VOTED ON', 64, 520, 24, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('black', 'CROWD', 64, 590, 24, { fill: B_PINK, tracking: 3 }).svg}
  ${T('anton', `${cAcc}%`, 60, 720, 150, { fill: B_PINK }).svg}
  ${T('black', `${crowd.correct} OF ${crowd.n}`, 64, 770, 24, { fill: C_WHITE, tracking: 2 }).svg}
  ${T('black', 'MODEL', PT_W - 64, 590, 24, { anchor: 'end', fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', `${mAcc}%`, PT_W - 60, 720, 150, { anchor: 'end', fill: B_VOLT }).svg}
  ${T('black', `${model.correct} OF ${model.n}`, PT_W - 64, 770, 24, { anchor: 'end', fill: C_WHITE, tracking: 2 }).svg}
  ${weekRows}
  ${bRecordRow(rec, null, 1010)}`;
  }
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: 'Crowd vs The Model', chipKind: 'ghost' })}
  ${bTagSvg(tag)}
  ${bEyebrow('the game · season scoreboard', 190)}
  ${bHeadline('CROWD VS', 320, 138)}
  ${bHeadline('THE MODEL', 448, 138)}
  ${body}
  ${bLower({ left: 'YOUR CALL COUNTS TOO', right: ['THE POLL IS IN STORIES'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── TITLE RACE ────────────────────────────────────────────────────────────
// Imagery (the user's direction, Dec 20, 2026: this piece carries the
// players' pictures): each featured player's own cutout by id, or the
// shared silhouette (player-default.png) when they have no id or no
// image on file. A missing photo never borrows another player's. The
// package manifest resolves by the same rule (resolveRaceImagery in
// lib/igSeries), so what the card shows is what the manifest lists.
const RACE_SILHOUETTE_FILE = path.join(ROOT, 'src', 'assets', 'player-default.png');
async function raceCutout(tour, id, height) {
  return bCutout(cutoutFile(tour, id) || RACE_SILHOUETTE_FILE, height);
}

async function igTitleRaceCard(sel, { out, tag = null }) {
  const SLOT_W = 92, NAME_X = 172;
  const rowY = (i) => 600 + i * 96;
  const photos = [];
  for (let i = 0; i < sel.top5.length; i++) {
    const img = await raceCutout(sel.tour, sel.top5[i].id, 84);
    photos.push({ input: img.buf, left: 64 + Math.round((SLOT_W - img.w) / 2), top: rowY(i) + 10 - img.h });
  }
  // The headline movers get a picture beside their line too, when they
  // are not already pictured in the top five.
  const topNames = new Set(sel.top5.map((p) => p.name));
  const moverLayer = async (p, baseline) => {
    if (!p || topNames.has(p.name)) return null;
    const img = await raceCutout(sel.tour, p.id, 46);
    return { layer: { input: img.buf, left: 64, top: baseline - 42 }, textX: 64 + img.w + 18 };
  };
  const r = sel.risers[0], f = sel.fallers[0];
  const rPhoto = await moverLayer(r, 1120);
  const fPhoto = await moverLayer(f, 1162);
  if (rPhoto) photos.push(rPhoto.layer);
  if (fPhoto) photos.push(fPhoto.layer);
  let y = 600;
  const rows = sel.top5.map((p) => {
    let tagSvg = '';
    // Row tags use the displayed-endpoint difference, the same rule
    // oddsMovement filters on: a row that reads 15% -> 16% moved one
    // displayed point even when the unrounded delta rounds to zero.
    const dispDelta = p.prevProb != null ? Math.round(p.prob * 100) - Math.round(p.prevProb * 100) : null;
    if (p.entrant) tagSvg = T('black', 'INTO THE TABLE', PT_W - 64, y, 22, { anchor: 'end', fill: B_VOLT, tracking: 2 }).svg;
    else if (dispDelta != null && dispDelta !== 0) tagSvg = bDelta(PT_W - 64, y - 30, dispDelta);
    else tagSvg = T('black', 'LEVEL', PT_W - 64, y, 22, { anchor: 'end', fill: B_MUT, tracking: 2 }).svg;
    const s = `
  ${T('anton', p.name.toUpperCase(), NAME_X, y, fitT('anton', p.name.toUpperCase(), 44, 470), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(p.prob), 700, y, 52, { anchor: 'end', fill: B_VOLT }).svg}
  ${tagSvg}`;
    y += 96;
    return s;
  }).join('');
  const bg = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(pctTxt(sel.favorite.prob), PT_W + 40, 1020, 600)}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} ${sel.tour} · episode ${sel.episode}${sel.status === 'projection' ? ' · projection' : ''}`, 190)}
  ${bHeadline('THE TITLE RACE', 330, 140)}
  ${T('bodyMed', 'the top five, repriced by the simulation every snapshot', 64, 392, fitT('bodyMed', 'the top five, repriced by the simulation every snapshot', 28, PT_W - 128), { fill: B_MUT }).svg}
  </svg>`;
  const top = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  ${rows}
  ${r ? T('black', `RISER: ${r.name.toUpperCase()} +${Math.round(r.delta * 100)}`, rPhoto ? rPhoto.textX : 64, 1120, fitT('black', `RISER: ${r.name.toUpperCase()} +${Math.round(r.delta * 100)}`, 26, PT_W - (rPhoto ? rPhoto.textX : 64) - 64, 2), { fill: B_VOLT, tracking: 2 }).svg : ''}
  ${f ? T('black', `FALLER: ${f.name.toUpperCase()} -${Math.abs(Math.round(f.delta * 100))}`, fPhoto ? fPhoto.textX : 64, 1162, fitT('black', `FALLER: ${f.name.toUpperCase()} -${Math.abs(Math.round(f.delta * 100))}`, 26, PT_W - (fPhoto ? fPhoto.textX : 64) - 64, 2), { fill: B_RED, tracking: 2 }).svg : ''}
  ${bLower({ left: `EP. ${sel.episode} · ${fmtDate(sel.toDate).toUpperCase()}`, right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  const layers = [{ input: await bRaster(bg), left: 0, top: 0 }, ...photos, { input: await bRaster(top), left: 0, top: 0 }];
  await renderOnTo(out, await bInkBuf(), layers);
}

// ── THE NO CALL ───────────────────────────────────────────────────────────
async function igNoCallCard(sel, { out, tag = null }) {
  let y = 620;
  const rows = sel.rows.map((r) => {
    const s = `
  ${T('anton', `${r.name1.toUpperCase()} VS ${r.name2.toUpperCase()}`, 64, y, fitT('anton', `${r.name1.toUpperCase()} VS ${r.name2.toUpperCase()}`, 40, PT_W - 128), { fill: C_WHITE }).svg}
  ${T('black', `LEAN: ${r.leanName.toUpperCase()} ${pctTxt(r.leanProb)} · BAR: ${pctTxt(r.bar)} · SHORT BY ${r.gapPts} PT${r.gapPts === 1 ? '' : 'S'}`, 64, y + 42, fitT('black', `LEAN: ${r.leanName.toUpperCase()} ${pctTxt(r.leanProb)} · BAR: ${pctTxt(r.bar)} · SHORT BY ${r.gapPts} PT${r.gapPts === 1 ? '' : 'S'}`, 23, PT_W - 128, 1), { fill: B_VOLT, tracking: 1 }).svg}`;
    y += 108;
    return s;
  }).join('');
  const named = sel.kind === 'named' && sel.rows[0]
    ? Math.min(sel.rows[0].leanRank ?? 999, sel.rows[0].oppRank ?? 999) : null;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(pctTxt(sel.best.leanProb), PT_W + 40, 1020, 620)}
  ${bTop({ chip: 'The No Call', chipKind: 'ghost' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} · ${fmtDate(sel.day)}`, 174)}
  ${bHeadline('WE PASS', 342, 170)}
  ${T('bodyMed', sel.kind === 'full'
    ? `every match on the card sat under its bar. the lean, the bar, and the gap, in the open.`
    : `one match was worth naming. the lean, the bar, and the gap, in the open.`, 64, 392, fitT('bodyMed', 'every match on the card sat under its bar. the lean, the bar, and the gap, in the open.', 28, PT_W - 128), { fill: B_MUT }).svg}
  ${named != null && named < 999 ? T('black', `NAMED MATCH: A TOP ${named <= 8 ? '8 SEED' : '20'} PLAYER IS IN IT (RANK NO. ${named})`, 64, 540, fitT('black', `NAMED MATCH: RANK NO. ${named} IS IN IT`, 23, PT_W - 128, 2), { fill: B_PINK, tracking: 2 }).svg : ''}
  ${rows}
  ${bLower({ left: 'A PASS IS A POSITION', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── WHAT THE MODEL LEARNED ────────────────────────────────────────────────
async function igWmlCard(ep, kind, { out, note = null, tag = null }) {
  const head = `
  ${bTop({ chip: 'What The Model Learned', chipKind: 'ghost' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${ep.event} · ${fmtDate(ep.date)}`, 190)}`;
  let base;
  if (kind === 'call') {
    let y = 640;
    const compRows = ep.components.map((c) => {
      const s = `${T('black', c.label, 64, y, 25, { fill: B_MUT, tracking: 3 }).svg}
  ${T('anton', c.prob != null ? pctTxt(c.prob) : 'NOT IN THE MODEL THAT DAY', PT_W - 64, y, c.prob != null ? 44 : 26, { anchor: 'end', fill: c.prob != null ? C_WHITE : B_PINK }).svg}`;
      y += 66;
      return s;
    }).join('');
    base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bGhost(pctTxt(ep.pickProb), PT_W + 40, 1020, 600)}
  ${head}
  ${bHeadline('THE CALL', 320, 140)}
  ${T('anton', ep.pickName.toUpperCase(), 60, 440, fitT('anton', ep.pickName.toUpperCase(), 72, PT_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(ep.pickProb), 60, 580, 130, { fill: B_VOLT }).svg}
  ${compRows}
  ${ep.dissent.map((d) => T('black', `THE ${d.label} SAID ${d.oppName.toUpperCase()} ${pctTxt(d.oppProb)}`, 64, y + 10, fitT('black', `THE ${d.label} SAID ${d.oppName.toUpperCase()} ${pctTxt(d.oppProb)}`, 24, PT_W - 128, 1), { fill: B_PINK, tracking: 1 }).svg).join('')}
  ${ep.predScore ? T('black', `PREDICTED SCORELINE: ${ep.pickName.toUpperCase()} ${ep.predScore.replace(/–/g, '-')}`, 64, 1150, fitT('black', `PREDICTED SCORELINE: ${ep.pickName.toUpperCase()} ${ep.predScore.replace(/–/g, '-')}`, 24, PT_W - 128, 1), { fill: C_WHITE, tracking: 1 }).svg : ''}
  ${bLower({ left: 'THE CALL', right: ['CARD 1 OF 3'] })}
  </svg>`;
  } else if (kind === 'happened') {
    const winnerFile = cutoutFile(ep.tour, ep.winner);
    const pickFile = cutoutFile(ep.tour, ep.pickId);
    const comps = [];
    if (pickFile) { const img = await bCutout(pickFile, 380, { dim: true }); comps.push({ input: img.buf, left: 40, top: 1210 - img.h }); }
    if (winnerFile) { const img = await bCutout(winnerFile, 460); comps.push({ input: img.buf, left: PT_W - 20 - img.w, top: 1210 - img.h }); }
    const sets = ep.score.split(/\s+/).filter(Boolean);
    const bug = sets.map((s, i) => `<rect x="${64 + i * 118}" y="470" width="104" height="86" fill="${B_PANEL}"/>${T('anton', s, 64 + i * 118 + 52, 532, fitT('anton', s, 40, 92), { anchor: 'middle', fill: C_WHITE }).svg}`).join('');
    base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${head}
  ${bHeadline('WHAT HAPPENED', 320, 130)}
  ${T('anton', `${ep.winnerName.toUpperCase()} DEF. ${ep.pickName.toUpperCase()}`, 60, 420, fitT('anton', `${ep.winnerName.toUpperCase()} DEF. ${ep.pickName.toUpperCase()}`, 54, PT_W - 128), { fill: C_WHITE }).svg}
  ${bug}
  ${bPara(64, 600, 300, 56, B_VOLT, 8)}${T('black', 'ADVANCES', 84, 640, 30, { fill: B_INK, tracking: 3 }).svg}
  ${ep.predScore ? T('black', `WE SAID ${ep.predScore.replace(/–/g, '-')}. IT WENT ${ep.setsWon.winner}-${ep.setsWon.pick} THE OTHER WAY.`, 64, 716, fitT('black', `WE SAID ${ep.predScore.replace(/–/g, '-')}. IT WENT ${ep.setsWon.winner}-${ep.setsWon.pick} THE OTHER WAY.`, 26, PT_W - 128, 1), { fill: C_WHITE, tracking: 1 }).svg : ''}
  ${ep.marketMissed ? T('black', 'THE MARKET MISSED IT TOO', 64, 760, 24, { fill: B_MUT, tracking: 2 }).svg : ''}
  ${bLower({ left: 'WHAT HAPPENED', right: ['CARD 2 OF 3'] })}
  </svg>`;
    await renderOnTo(out, await bInkBuf(), [{ input: await bRaster(base), left: 0, top: 0 }, ...comps]);
    return;
  } else {
    const slot = (title, textLines, y, size = 30) => `
  ${T('black', title, 64, y, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${textLines.map((ln, i) => T('body', ln, 64, y + 44 + i * (size + 10), size, { fill: C_WHITE }).svg).join('')}`;
    // Flow layout: positions are computed from the wrapped line counts,
    // and the body size steps down until the whole lesson fits above
    // the footer. If it still does not fit, the build fails rather
    // than printing overlapping text.
    const buildLesson = (size) => {
      const sigLines = wrapT('body', note.signalFailed, size, PT_W - 128);
      const featLines = [
        ...wrapT('body', note.featureCheck, size, PT_W - 128),
        ...ep.srLines.map((l) => l.toLowerCase()),
        ep.chartingLine.toLowerCase(),
      ];
      const reasonLines = wrapT('body', note.reason, size, PT_W - 128);
      const slotEnd = (lines, y) => y + 44 + lines.length * (size + 10);
      const ySig = 492;
      const yFeat = slotEnd(sigLines, ySig) + 22;
      const yVerdict = slotEnd(featLines, yFeat) + 22;
      const yWord = yVerdict + 104;
      const yReason = yWord + 48;
      const yBase = yReason + (reasonLines.length - 1) * (size + 10) + 42;
      return { sigLines, featLines, reasonLines, ySig, yFeat, yVerdict, yWord, yReason, yBase, size };
    };
    let L = null;
    for (const size of [28, 26, 25, 24]) {
      const cand = buildLesson(size);
      if (cand.yBase <= 1220) { L = cand; break; }
    }
    if (!L) throw new Error('igWmlCard lesson: the analyst note is too long for the card; shorten the note rather than printing overlapping text');
    const verdictWord = note.verdict === 'change' ? 'CHANGE' : 'NO CHANGE';
    base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${head}
  ${bHeadline('THE LESSON', 320, 140)}
  ${slot('THE SIGNAL THAT FAILED', L.sigLines, L.ySig, L.size)}
  ${slot('THE FEATURE CHECK', L.featLines, L.yFeat, L.size)}
  ${T('black', 'THE VERDICT', 64, L.yVerdict, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', verdictWord, 60, L.yWord, fitT('anton', verdictWord, 100, 560), { fill: note.verdict === 'change' ? B_PINK : B_VOLT }).svg}
  ${L.reasonLines.map((ln, i) => T('body', ln, 64, L.yReason + i * (L.size + 10), L.size, { fill: C_WHITE }).svg).join('')}
  ${ep.baseRate ? T('black', `${ep.tour.toUpperCase()} RECORD: ${ep.baseRate.n.toLocaleString()} GRADED MATCHES, WINNER BACKING ${winnerBackingPct(ep.baseRate.model)}`, 64, L.yBase, fitT('black', `${ep.tour.toUpperCase()} RECORD: ${ep.baseRate.n.toLocaleString()} GRADED MATCHES, WINNER BACKING ${winnerBackingPct(ep.baseRate.model)}`, 22, PT_W - 128, 1), { fill: B_MUT, tracking: 1 }).svg : ''}
  ${bLower({ left: 'THE LESSON', right: ['CARD 3 OF 3'] })}
  </svg>`;
  }
  await renderTo(out, base);
}

// ── KNOCKOUT STORIES (1080x1920) ──────────────────────────────────────────
// Story canvas chrome: bTop and bRecordRow are width-based and carry
// over (PT_W === ST_W); the lower third and the ink buffer need the
// story height, so they get story twins here.
const bStoryRaster = async (svg) => sharp(Buffer.from(svg), { density: 144 }).resize(ST_W, ST_H).png().toBuffer();
const bStoryInkBuf = () => sharp({ create: { width: ST_W, height: ST_H, channels: 3, background: B_INK } }).png().toBuffer();
function bStoryLower({ fill = B_VOLT, left, right = [] } = {}) {
  const y0 = ST_H - 124;
  const bases = right.length > 1 ? [ST_H - 68, ST_H - 36] : [ST_H - 52];
  const rightSvg = right.slice(0, 2).map((line, i) =>
    T('black', line, ST_W - 64, bases[i], 21, { anchor: 'end', fill: B_INK, tracking: 2 }).svg).join('');
  const rightW = Math.max(0, ...right.map((line) => measureT('black', line, 21, 2)));
  return `
  <rect x="0" y="${y0}" width="${ST_W}" height="124" fill="${fill}"/>
  ${T('anton', left, 64, ST_H - 44, fitT('anton', left, 42, ST_W - 128 - rightW - 24), { fill: B_INK }).svg}
  ${rightSvg}`;
}
const verdictTag = (v, x, y) => v.correct
  ? `${bPara(x, y, 216, 50, B_VOLT, 7)}${T('black', 'CALLED IT', x + 108, y + 35, 24, { anchor: 'middle', fill: B_INK, tracking: 2 }).svg}`
  : `${bPara(x, y, 216, 50, B_RED, 7)}${T('black', 'WE MISSED', x + 108, y + 35, 24, { anchor: 'middle', fill: '#ffffff', tracking: 2 }).svg}`;

async function igKnockoutCover(sel, { out, tag = null }) {
  let y = 700;
  const rows = sel.eligible.map((v) => {
    const s = `
  ${T('anton', `${v.winnerName.toUpperCase()} DEF. ${v.loserName.toUpperCase()}`, 64, y, fitT('anton', `${v.winnerName.toUpperCase()} DEF. ${v.loserName.toUpperCase()}`, 38, 640), { fill: C_WHITE }).svg}
  ${T('black', v.score.toUpperCase(), 64, y + 38, 22, { fill: B_MUT, tracking: 2 }).svg}
  ${verdictTag(v, ST_W - 64 - 216, y - 38)}
  ${T('black', `SAID ${v.favName.toUpperCase()} ${pctTxt(v.favProb)}`, ST_W - 64, y + 38, 20, { anchor: 'end', fill: B_MUT, tracking: 1 }).svg}`;
    y += 120;
    return s;
  }).join('');
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bGhost(`${sel.dayRecord.correct} OF ${sel.dayRecord.n}`, ST_W + 40, 1560, 620)}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`yesterday at ${sel.event}`, 200)}
  ${T('anton', 'YESTERDAY', 60, 420, fitT('anton', 'YESTERDAY', 170, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `AT ${sel.event.toUpperCase()}`, 60, 560, fitT('anton', `AT ${sel.event.toUpperCase()}`, 120, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('anton', `${sel.dayRecord.correct} OF ${sel.dayRecord.n}`, 60, 680, 110, { fill: C_WHITE }).svg}
  ${rows}
  ${bStoryLower({ left: 'THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

async function igKnockoutStory(v, { out }) {
  const winnerFile = cutoutFile(v.tour, v.winner);
  const loserFile = cutoutFile(v.tour, v.loserId);
  const comps = [];
  if (loserFile) { const img = await bCutout(loserFile, 560, { dim: true }); comps.push({ input: img.buf, left: 30, top: 1330 - img.h }); }
  if (winnerFile) { const img = await bCutout(winnerFile, 760); comps.push({ input: img.buf, left: ST_W - 10 - img.w, top: 1330 - img.h }); }
  const sets = v.score.split(/\s+/).filter(Boolean);
  const bug = sets.map((s, i) => `<rect x="${64 + i * 118}" y="700" width="104" height="86" fill="${B_PANEL}"/>${T('anton', s, 64 + i * 118 + 52, 762, fitT('anton', s, 40, 92), { anchor: 'middle', fill: C_WHITE }).svg}`).join('');
  const stamp = v.correct ? `CALLED IT · SAID ${last(v.favName).toUpperCase()} ${pctTxt(v.favProb)}` : `WE MISSED · SAID ${last(v.favName).toUpperCase()} ${pctTxt(v.favProb)}`;
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: v.event, chipKind: 'volt' })}
  ${bEyebrow(`yesterday at ${v.event}`, 200)}
  ${T('anton', v.winnerName.toUpperCase(), 60, 400, fitT('anton', v.winnerName.toUpperCase(), 96, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `DEF. ${v.loserName.toUpperCase()}`, 60, 500, fitT('anton', `DEF. ${v.loserName.toUpperCase()}`, 56, ST_W - 128), { fill: B_MUT }).svg}
  ${bug}
  </svg>`;
  const top = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  ${bPara(64, 830, 260, 58, B_VOLT, 8)}${T('black', 'ADVANCES', 90, 870, 32, { fill: B_INK, tracking: 3 }).svg}
  ${bPara(ST_W - 64 - 190, 830, 190, 58, B_PANEL, 8)}${T('black', 'OUT', ST_W - 64 - 95, 870, 32, { anchor: 'middle', fill: B_NAME, tracking: 3 }).svg}
  <g transform="rotate(-6 540 1500)"><rect x="140" y="1452" width="800" height="96" fill="${v.correct ? B_VOLT : B_RED}"/>${T('anton', stamp, 540, 1518, fitT('anton', stamp, 44, 760), { anchor: 'middle', fill: v.correct ? B_INK : '#ffffff' }).svg}</g>
  ${bStoryLower({ left: 'THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderOnTo(out, await bStoryInkBuf(), [
    { input: await bStoryRaster(base), left: 0, top: 0 },
    ...comps,
    { input: await bStoryRaster(top), left: 0, top: 0 },
  ]);
}

async function igKnockoutRecordStory(sel, { out }) {
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bGhost(`${sel.running.acc}%`, ST_W + 40, 1500, 700)}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bEyebrow('the running record', 200)}
  ${T('anton', 'THE RECORD', 60, 430, fitT('anton', 'THE RECORD', 160, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', 'SO FAR', 60, 580, 160, { fill: B_VOLT }).svg}
  ${bRecordRow(sel.running, null, 760)}
  ${T('bodyMed', `yesterday: ${sel.dayRecord.correct} of ${sel.dayRecord.n} calls landed`, 64, 1060, fitT('bodyMed', `yesterday: ${sel.dayRecord.correct} of ${sel.dayRecord.n} calls landed`, 32, ST_W - 128), { fill: B_MUT }).svg}
  ${T('black', 'FULL LEDGER: SMASH-REACT.VERCEL.APP/TRACK-RECORD', 64, 1180, fitT('black', 'FULL LEDGER: SMASH-REACT.VERCEL.APP/TRACK-RECORD', 24, ST_W - 128, 2), { fill: C_WHITE, tracking: 2 }).svg}
  ${bStoryLower({ left: 'SAVE THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}
  </svg>`;
  await renderTo(out, base);
}

async function igKnockoutPollStory(poll, { out }) {
  const zone = (x, name) => `
  <rect x="${x}" y="1180" width="440" height="300" fill="none" stroke="${B_VOLT}" stroke-width="4" stroke-dasharray="18 12"/>
  ${T('anton', last(name).toUpperCase(), x + 220, 1260, fitT('anton', last(name).toUpperCase(), 44, 400), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('black', 'POLL STICKER GOES HERE', x + 220, 1420, 20, { anchor: 'middle', fill: B_MUT, tracking: 2 }).svg}`;
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: 'Crowd vs The Model', chipKind: 'ghost' })}
  ${bEyebrow('the daily poll', 200)}
  ${T('anton', 'WHO TAKES', 60, 430, fitT('anton', 'WHO TAKES', 160, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', 'THE NEXT ONE?', 60, 580, fitT('anton', 'THE NEXT ONE?', 160, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('anton', `${poll.name1.toUpperCase()} VS ${poll.name2.toUpperCase()}`, 60, 760, fitT('anton', `${poll.name1.toUpperCase()} VS ${poll.name2.toUpperCase()}`, 62, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('black', poll.line.toUpperCase(), 64, 850, fitT('black', poll.line.toUpperCase(), 26, ST_W - 128, 2), { fill: B_VOLT, tracking: 2 }).svg}
  ${poll.form ? T('black', poll.form.toUpperCase(), 64, 900, fitT('black', poll.form.toUpperCase(), 24, ST_W - 128, 2), { fill: B_MUT, tracking: 2 }).svg : ''}
  ${zone(64, poll.name1)}
  ${zone(ST_W - 64 - 440, poll.name2)}
  ${bStoryLower({ left: 'YOUR CALL COUNTS TOO', right: ['GRADED TOMORROW'] })}
  </svg>`;
  await renderTo(out, base);
}

// ── REELS ─────────────────────────────────────────────────────────────────
// Frame sequences in the buildMotionAssets pattern: SVG frames shaped
// with fontkit, rasterized with sharp, stitched with ffmpeg, verified
// with ffprobe (dimensions, codec, pix_fmt, duration, no audio stream).
const { spawnSync } = require('child_process');

async function stitchReel(framesDir, out, fps = 24) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const res = spawnSync('ffmpeg', ['-y', '-framerate', String(fps), '-i', path.join(framesDir, 'f%04d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg failed for ${out}: ${String(res.stderr || '').slice(-400)}`);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,codec_name,pix_fmt,duration', '-of', 'json', out], { encoding: 'utf8' });
  const info = JSON.parse(probe.stdout || '{}').streams?.[0] || {};
  const audio = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv', out], { encoding: 'utf8' });
  return { ...info, hasAudio: /index/.test(audio.stdout || '') };
}

async function writeFrames(framesDir, count, drawFrame) {
  fs.mkdirSync(framesDir, { recursive: true });
  for (let i = 0; i < count; i++) {
    const buf = await drawFrame(i);
    await sharp(buf).png({ compressionLevel: 6 }).toFile(path.join(framesDir, `f${String(i).padStart(4, '0')}.png`));
  }
}

const reelSvgWrap = (inner) => `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg"><rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>${inner}</svg>`;

// Title Race reel (spec section 4): title card, the final top 5 racing
// across every snapshot (interpolation between snapshots is display
// only; the first and last frames hold exact snapshot values), then a
// held end panel with exact values and the other tour as a text line.
async function igTitleRaceReel(sel, otherSel, { out, framesDir }) {
  const FPS = 24, TOTAL = FPS * 20, B1 = FPS * 3, B2 = FPS * 16;
  const snaps = sel.snapshots;
  const names = sel.top5.map((p) => p.name);
  // Pictures, resolved like the card's (raceCutout): each leader's own
  // cutout by id, or the shared silhouette. Bar frames and the end panel
  // composite them over the raster in the slot left of each bar or row.
  const barPhotos = new Map(), endPhotos = new Map(), moverPhotos = new Map();
  for (const p of sel.top5) {
    barPhotos.set(p.name, await raceCutout(sel.tour, p.id, 116));
    endPhotos.set(p.name, await raceCutout(sel.tour, p.id, 84));
  }
  const topNames = new Set(names);
  for (const m of [sel.risers[0], sel.fallers[0]]) {
    if (m && !topNames.has(m.name)) moverPhotos.set(m.name, await raceCutout(sel.tour, m.id, 46));
  }
  const maxProb = Math.max(...snaps.flatMap((s) => names.map((n) => s.odds?.[n] || 0)), 0.01);
  const biggestStep = (() => {
    let best = null;
    for (let i = 1; i < snaps.length; i++) {
      for (const n of names) {
        const a = snaps[i - 1].odds?.[n], b = snaps[i].odds?.[n];
        if (a != null && b != null && (!best || Math.abs(b - a) > Math.abs(best.delta))) best = { i, name: n, delta: b - a };
      }
    }
    return best;
  })();
  const barFrame = (pos) => {
    const i0 = Math.min(snaps.length - 1, Math.floor(pos));
    const i1 = Math.min(snaps.length - 1, i0 + 1);
    const frac = pos - i0;
    const vals = names.map((n) => {
      const a = snaps[i0].odds?.[n], b = snaps[i1].odds?.[n];
      if (a == null && b == null) return { name: n, v: null };
      if (a == null) return { name: n, v: frac > 0 ? b : null };
      if (b == null) return { name: n, v: a };
      return { name: n, v: a + (b - a) * frac };
    }).filter((r) => r.v != null).sort((x, y) => y.v - x.v);
    let y = 620;
    const photoRows = [];
    const bars = vals.map((r, rank) => {
      const w = Math.max(30, (r.v / maxProb) * (ST_W - 432));
      photoRows.push({ name: r.name, barTop: y });
      const s = `
  <rect x="176" y="${y}" width="${w}" height="92" fill="${rank === 0 ? B_VOLT : B_PANEL}"/>
  ${T('anton', r.name.toUpperCase(), 200, y + 60, fitT('anton', r.name.toUpperCase(), 40, 500), { fill: rank === 0 ? B_INK : C_WHITE }).svg}
  ${T('anton', pctTxt(r.v), ST_W - 64, y + 62, 46, { anchor: 'end', fill: C_WHITE }).svg}`;
      y += 128;
      return s;
    }).join('');
    const dateLabel = fmtDate(snaps[Math.round(pos)].date).toUpperCase();
    const callout = biggestStep && Math.round(pos) === biggestStep.i
      ? T('black', `BIGGEST MOVE: ${biggestStep.name.toUpperCase()} ${biggestStep.delta > 0 ? '+' : '-'}${Math.abs(Math.round(biggestStep.delta * 100))} PTS`, 64, 420, fitT('black', `BIGGEST MOVE: ${biggestStep.name.toUpperCase()} ${biggestStep.delta > 0 ? '+' : '-'}${Math.abs(Math.round(biggestStep.delta * 100))} PTS`, 26, ST_W - 128, 2), { fill: B_PINK, tracking: 2 }).svg : '';
    return {
      svg: reelSvgWrap(`
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${T('black', `THE TITLE RACE · EP. ${sel.episode} · ${sel.tour.toUpperCase()}`, 64, 200, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', dateLabel, 60, 330, 84, { fill: C_WHITE }).svg}
  ${callout}
  ${bars}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`),
      photoRows,
    };
  };
  const endPanel = () => {
    let y = 640;
    const photoRows = [];
    const rows = sel.top5.map((p) => {
      photoRows.push({ name: p.name, baseline: y });
      const s = `${T('anton', p.name.toUpperCase(), 172, y, fitT('anton', p.name.toUpperCase(), 44, 470), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(p.prob), ST_W - 64, y, 52, { anchor: 'end', fill: B_VOLT }).svg}`;
      y += 92;
      return s;
    }).join('');
    const r = sel.risers[0], f = sel.fallers[0];
    const moverTextX = (m) => (m && moverPhotos.has(m.name) ? 64 + moverPhotos.get(m.name).w + 18 : 64);
    const other = otherSel ? `${otherSel.tour.toUpperCase()}: ${otherSel.top5.slice(0, 2).map((p) => `${p.name.toUpperCase()} ${pctTxt(p.prob)}`).join(' · ')}` : '';
    return {
      svg: reelSvgWrap(`
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${T('black', `THE TITLE RACE · EP. ${sel.episode} · ${sel.tour.toUpperCase()}${sel.status === 'projection' ? ' · PROJECTION' : ''}`, 64, 200, fitT('black', `THE TITLE RACE · EP. ${sel.episode} · ${sel.tour.toUpperCase()}${sel.status === 'projection' ? ' · PROJECTION' : ''}`, 26, ST_W - 128, 3), { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', 'THE TABLE NOW', 60, 360, fitT('anton', 'THE TABLE NOW', 110, ST_W - 128), { fill: C_WHITE }).svg}
  ${rows}
  ${r ? T('black', `RISER: ${r.name.toUpperCase()} +${Math.round(r.delta * 100)}`, moverTextX(r), 1180, fitT('black', `RISER: ${r.name.toUpperCase()} +${Math.round(r.delta * 100)}`, 26, ST_W - moverTextX(r) - 64, 2), { fill: B_VOLT, tracking: 2 }).svg : ''}
  ${f ? T('black', `FALLER: ${f.name.toUpperCase()} -${Math.abs(Math.round(f.delta * 100))}`, moverTextX(f), 1224, fitT('black', `FALLER: ${f.name.toUpperCase()} -${Math.abs(Math.round(f.delta * 100))}`, 26, ST_W - moverTextX(f) - 64, 2), { fill: B_RED, tracking: 2 }).svg : ''}
  ${other ? T('black', other, 64, 1300, fitT('black', other, 24, ST_W - 128, 2), { fill: B_MUT, tracking: 2 }).svg : ''}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`),
      photoRows,
      movers: [r && { name: r.name, baseline: 1180 }, f && { name: f.name, baseline: 1224 }].filter(Boolean),
    };
  };
  const titleCard = () => reelSvgWrap(`
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${T('anton', 'THE TITLE', 60, 700, fitT('anton', 'THE TITLE', 190, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', 'RACE', 60, 880, 190, { fill: B_VOLT }).svg}
  ${T('black', `${sel.event.toUpperCase()} ${sel.tour.toUpperCase()} · EPISODE ${sel.episode}${sel.status === 'projection' ? ' · PROJECTION' : ''}`, 64, 980, fitT('black', `${sel.event.toUpperCase()} ${sel.tour.toUpperCase()} · EPISODE ${sel.episode}${sel.status === 'projection' ? ' · PROJECTION' : ''}`, 27, ST_W - 128, 3), { fill: C_WHITE, tracking: 3 }).svg}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`);
  await writeFrames(framesDir, TOTAL, async (i) => {
    if (i < B1) return bStoryRaster(titleCard());
    if (i < B2) {
      const pos = ((i - B1) / (B2 - B1)) * (snaps.length - 1);
      const { svg, photoRows } = barFrame(pos);
      const raster = await bStoryRaster(svg);
      const layers = photoRows.map((r) => {
        const img = barPhotos.get(r.name);
        return { input: img.buf, left: 56 + Math.round((112 - img.w) / 2), top: r.barTop + 92 - img.h };
      });
      return sharp(raster).composite(layers).png().toBuffer();
    }
    const { svg, photoRows, movers } = endPanel();
    const raster = await bStoryRaster(svg);
    const layers = photoRows.map((r) => {
      const img = endPhotos.get(r.name);
      return { input: img.buf, left: 64 + Math.round((92 - img.w) / 2), top: r.baseline + 10 - img.h };
    });
    for (const m of movers) {
      const img = moverPhotos.get(m.name);
      if (img) layers.push({ input: img.buf, left: 64, top: m.baseline - 42 });
    }
    return sharp(raster).composite(layers).png().toBuffer();
  });
  return stitchReel(framesDir, out, FPS);
}

// Knockout reel (spec section 9): cut from the same selection as the
// stories. Title beat, one beat per featured result (winner enters,
// loser dims, score bug slides up, verdict stamp pops), held end beat.
async function igKnockoutReel(sel, { out, framesDir }) {
  const FPS = 24, TITLE = FPS * 3, PER = FPS * 4, END = FPS * 3;
  const total = TITLE + PER * sel.featured.length + END;
  const assets = new Map();
  for (const v of sel.featured) {
    const wf = cutoutFile(v.tour, v.winner), lf = cutoutFile(v.tour, v.loserId);
    assets.set(v.id, {
      winner: wf ? await bCutout(wf, 760) : null,
      loser: lf ? await bCutout(lf, 560, { dim: true }) : null,
    });
  }
  const beatFrame = (v, t) => {
    const a = assets.get(v.id);
    const slide = Math.min(1, t / 0.8);
    const bugT = Math.max(0, Math.min(1, (t - 1.2) / 0.6));
    const stampT = t >= 2.5 ? 1 : 0;
    const sets = v.score.split(/\s+/).filter(Boolean);
    const bug = sets.map((s, i) => `<rect x="${64 + i * 118}" y="${700 + (1 - bugT) * 60}" width="104" height="86" fill="${B_PANEL}" opacity="${bugT}"/>${T('anton', s, 64 + i * 118 + 52, 762 + (1 - bugT) * 60, fitT('anton', s, 40, 92), { anchor: 'middle', fill: C_WHITE, opacity: bugT }).svg}`).join('');
    const stamp = v.correct ? `CALLED IT · SAID ${last(v.favName).toUpperCase()} ${pctTxt(v.favProb)}` : `WE MISSED · SAID ${last(v.favName).toUpperCase()} ${pctTxt(v.favProb)}`;
    const svg = reelSvgWrap(`
  ${bTop({ chip: v.event, chipKind: 'volt' })}
  ${T('black', `YESTERDAY AT ${v.event.toUpperCase()}`, 64, 200, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', v.winnerName.toUpperCase(), 60, 400, fitT('anton', v.winnerName.toUpperCase(), 96, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `DEF. ${v.loserName.toUpperCase()}`, 60, 500, fitT('anton', `DEF. ${v.loserName.toUpperCase()}`, 56, ST_W - 128), { fill: B_MUT }).svg}
  ${bug}
  ${stampT ? `<g transform="rotate(-6 540 1500)"><rect x="140" y="1452" width="800" height="96" fill="${v.correct ? B_VOLT : B_RED}"/>${T('anton', stamp, 540, 1518, fitT('anton', stamp, 44, 760), { anchor: 'middle', fill: v.correct ? B_INK : '#ffffff' }).svg}</g>` : ''}
  ${bStoryLower({ left: 'THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`);
    return { svg, a, slide };
  };
  const titleFrame = () => reelSvgWrap(`
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${T('anton', 'YESTERDAY', 60, 700, fitT('anton', 'YESTERDAY', 170, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `AT ${sel.event.toUpperCase()}`, 60, 850, fitT('anton', `AT ${sel.event.toUpperCase()}`, 110, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('anton', `${sel.dayRecord.correct} OF ${sel.dayRecord.n} CALLS LANDED`, 60, 980, fitT('anton', `${sel.dayRecord.correct} OF ${sel.dayRecord.n} CALLS LANDED`, 44, ST_W - 128), { fill: C_WHITE }).svg}
  ${bStoryLower({ left: 'THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`);
  const endFrame = () => reelSvgWrap(`
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${T('black', 'THE RUNNING RECORD', 64, 700, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', `${sel.running.correct.toLocaleString()} / ${sel.running.n.toLocaleString()}`, 60, 830, fitT('anton', `${sel.running.correct.toLocaleString()} / ${sel.running.n.toLocaleString()}`, 110, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `${sel.running.acc}%`, 60, 1010, 170, { fill: B_VOLT }).svg}
  ${T('bodyMed', `yesterday: ${sel.dayRecord.correct} of ${sel.dayRecord.n}`, 64, 1120, 32, { fill: B_MUT }).svg}
  ${bStoryLower({ left: 'SAVE THE RECEIPTS', right: ['EVERY CALL PUBLIC · GRADED DAILY'] })}`);
  await writeFrames(framesDir, total, async (i) => {
    if (i < TITLE) return bStoryRaster(titleFrame());
    const bi = Math.floor((i - TITLE) / PER);
    if (bi < sel.featured.length) {
      const v = sel.featured[bi];
      const t = ((i - TITLE) % PER) / FPS;
      const { svg, a, slide } = beatFrame(v, t);
      const comps = [{ input: await bStoryRaster(svg), left: 0, top: 0 }];
      const layers = [];
      if (a.loser) layers.push({ input: a.loser.buf, left: Math.round(30 - (1 - slide) * 60), top: 1330 - a.loser.h });
      if (a.winner) layers.push({ input: a.winner.buf, left: Math.round(ST_W - 10 - a.winner.w + (1 - slide) * 80), top: 1330 - a.winner.h });
      return sharp(await bStoryInkBuf()).composite([...layers, ...comps]).png().toBuffer();
    }
    return bStoryRaster(endFrame());
  });
  return stitchReel(framesDir, out, FPS);
}

// ── THE LAB REEL (spec section 8) ─────────────────────────────────────────
// The Dec 19 hand-built sample (build-lab-reel.js in the samples folder)
// moved into the kit: three beats, 24 s at 24 fps, silent. Every number
// comes from the lib/igSeries selection (verified figures only); the
// script text is never read here. Beat 2's bars run on the file's own
// min-to-max scale per split, with the tour medians computed from the
// same file as tick marks; the count-up starts at the median and lands
// exactly on the rating, where it holds.
const labClamp01 = (v) => Math.max(0, Math.min(1, v));
const labSeg = (t, a, b) => labClamp01((t - a) / (b - a));
const labEaseOut = (t) => 1 - Math.pow(1 - t, 3);
const labEaseInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const LAB_TONES = { white: C_WHITE, volt: B_VOLT, pink: B_PINK };

function labChipPop(text, x, y, p, fill) {
  if (p <= 0) return '';
  const sc = 0.7 + 0.3 * labEaseOut(p);
  const fs = 30 * sc;
  const w = measureT('black', text, fs, 2) + 40 * sc, h = 54 * sc;
  return `${bPara(x, y, w, h, fill, 7)}${T('black', text, x + w / 2, y + h / 2 + fs * 0.36, fs, { anchor: 'middle', fill: B_INK, tracking: 2 }).svg}`;
}

function labRatingBar({ y, label, target, p, color, median, min, max }) {
  const x0 = 64, wMax = ST_W - 128;
  const frac = (v) => (v - min) / Math.max(1, max - min);
  const val = Math.round(median + (target - median) * p);
  const by = y + 34;
  const mx = x0 + wMax * frac(median);
  return `
  ${T('anton', label, x0, y, 58, { fill: C_WHITE }).svg}
  ${T('anton', String(val), ST_W - 64, y + 6, 96, { anchor: 'end', fill: color }).svg}
  <rect x="${x0}" y="${by}" width="${wMax}" height="86" fill="${B_PANEL}"/>
  <rect x="${x0}" y="${by}" width="${Math.max(2, wMax * frac(val))}" height="86" fill="${color}"/>
  <rect x="${mx - 2}" y="${by - 14}" width="4" height="114" fill="${C_WHITE}"/>
  ${T('black', `TOUR MEDIAN ${Math.round(median)}`, mx, by + 148, 24, { anchor: 'middle', fill: B_MUT, tracking: 2 }).svg}`;
}

function labBeat1(sel, t, tag) {
  const kickP = labSeg(t, 0.2, 0.6);
  const lines = sel.hookLines.map((l, i) => {
    const p = labEaseOut(labSeg(t, 0.4 + i * 0.85, 0.9 + i * 0.85));
    return T('anton', l.text, 64, 560 + i * 168, fitT('anton', l.text, 148, ST_W - 128), { fill: LAB_TONES[l.tone], opacity: p, dy: (1 - p) * 44 }).svg;
  }).join('');
  const np = labEaseOut(labSeg(t, 4.5, 5.0));
  const plate = np > 0 ? `
  ${bPara(64 - (1 - np) * 700, 1690, 640, 92, B_VOLT, 9)}
  ${T('anton', sel.hero.name.toUpperCase(), 64 - (1 - np) * 700 + 34, 1754, 56, { fill: B_INK }).svg}
  ${T('black', `${sel.hero.n} MATCHES ON FILE · ${sel.tour.toUpperCase()}`, 64 - (1 - np) * 700, 1830, 26, { fill: B_MUT, tracking: 3 }).svg}` : '';
  return `
  ${bTop({ chip: 'THE LAB', chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${T('bebas', 'THE LAB · SERVE + RETURN', 64, 300, 34, { fill: B_VOLT, tracking: 7, opacity: kickP }).svg}
  ${sel.basis !== 'all' ? T('black', `${sel.basis.toUpperCase()} COURT BASIS`, 64, 348, 24, { fill: B_MUT, tracking: 3, opacity: kickP }).svg : ''}
  ${lines}
  ${plate}`;
}

function labBeat2(sel, u) {
  const h = sel.hero;
  const serveStrong = h.serveRank <= h.retRank;
  const pServe = labEaseInOut(labSeg(u, 0.5, 3.0));
  const pRet = labEaseInOut(labSeg(u, 4.0, 6.5));
  const gp = labEaseOut(labSeg(u, 8.6, 9.6));
  const basisLine = sel.basis === 'all'
    ? 'overall serve and return ratings · all surfaces · SMASH sr-elo'
    : `${sel.basis} serve and return ratings · ${sel.basis} court · SMASH sr-elo`;
  return `
  ${bTop({ chip: 'THE LAB', chipKind: 'volt' })}
  ${T('bebas', 'THE LAB · THE NUMBERS', 64, 300, 34, { fill: B_VOLT, tracking: 7 }).svg}
  ${T('anton', `${last(h.name).toUpperCase()} VS ${last(h.name).toUpperCase()}`, 64, 452, fitT('anton', `${last(h.name).toUpperCase()} VS ${last(h.name).toUpperCase()}`, 104, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('bodyMed', basisLine, 64, 506, 28, { fill: B_MUT }).svg}
  ${labRatingBar({ y: 640, label: 'SERVE', target: h.serve, p: pServe, color: B_VOLT, median: sel.medians.serve, min: sel.scale.serveMin, max: sel.scale.serveMax })}
  ${labChipPop(`NO. ${h.serveRank} OF ${sel.field}`, 64, 830, labSeg(u, 3.2, 3.6), serveStrong ? B_VOLT : B_PINK)}
  ${labRatingBar({ y: 1010, label: 'RETURN', target: h.ret, p: pRet, color: B_PINK, median: sel.medians.ret, min: sel.scale.retMin, max: sel.scale.retMax })}
  ${labChipPop(`NO. ${h.retRank} OF ${sel.field}`, 64, 1200, labSeg(u, 6.7, 7.1), serveStrong ? B_PINK : B_VOLT)}
  ${gp > 0 ? `
  ${T('anton', String(sel.ratingGap), 64, 1560, 240 * gp + 60, { fill: B_VOLT, opacity: gp }).svg}
  ${T('black', `POINTS BETWEEN ${sel.tour === 'wta' ? 'HER' : 'HIS'} TWO RATINGS`, 68, 1628, 32, { fill: C_WHITE, tracking: 2, opacity: gp }).svg}
  ${T('bodyMed', sel.kind === 'extremes' ? 'the widest serve and return split on file' : 'the split this match turns on', 68, 1674, 28, { fill: B_MUT, opacity: gp }).svg}` : ''}
  ${T('bodyMed', `ratings: SMASH sr-elo · generated ${sel.generatedAt ? fmtDate(eventDay(sel.generatedAt)) : ''} · ${sel.field} players rated`, 64, 1810, 25, { fill: B_MUT }).svg}`;
}

function labBeat3(sel, u) {
  const c = sel.contrast;
  const py = 540;
  const pm = labEaseInOut(labSeg(u, 0.4, 2.4));
  const mini = (label, val, rank, yy, min, max) => `
  ${T('anton', label, 92, yy + 30, 32, { fill: B_MUT }).svg}
  <rect x="330" y="${yy}" width="430" height="34" fill="${B_INK}"/>
  <rect x="330" y="${yy}" width="${Math.max(2, 430 * ((val - min) / Math.max(1, max - min)) * pm)}" height="34" fill="${B_VOLT}"/>
  ${T('anton', `${val} · NO. ${rank}`, 788, yy + 30, 34, { fill: B_VOLT }).svg}`;
  const g = labEaseOut(labSeg(u, 2.8, 3.6));
  const big = sel.takeaway.bigLines.map((l, i) =>
    T('anton', l.text, 64, 1080 + i * 172, fitT('anton', l.text, 170, ST_W - 128), { fill: LAB_TONES[l.tone], opacity: g, dy: (1 - g) * 40 }).svg).join('');
  const tw = labSeg(u, 4.2, 5.2);
  const lp = labEaseOut(labSeg(u, 5.4, 6.0));
  return `
  ${bTop({ chip: 'THE LAB', chipKind: 'volt' })}
  ${T('bebas', 'THE LAB · THE TAKEAWAY', 64, 300, 34, { fill: B_VOLT, tracking: 7 }).svg}
  ${T('black', sel.takeaway.blackLine, 64, 470, fitT('black', sel.takeaway.blackLine, 56, ST_W - 128, 1), { fill: C_WHITE, tracking: 1 }).svg}
  <rect x="64" y="${py}" width="${ST_W - 128}" height="300" fill="${B_PANEL}"/>
  ${T('anton', c.name.toUpperCase(), 92, py + 74, 48, { fill: C_WHITE }).svg}
  ${mini('SERVE', c.serve, c.serveRank, py + 118, sel.scale.serveMin, sel.scale.serveMax)}
  ${mini('RETURN', c.ret, c.retRank, py + 190, sel.scale.retMin, sel.scale.retMax)}
  ${big}
  ${tw > 0 ? `
  ${T('black', sel.takeaway.headline, 64, 1420, fitT('black', sel.takeaway.headline, 52, ST_W - 128, 1), { fill: C_WHITE, tracking: 1, opacity: tw }).svg}
  ${T('body', sel.takeaway.body[0], 64, 1484, 34, { fill: B_NAME, opacity: tw }).svg}
  ${T('body', sel.takeaway.body[1], 64, 1536, 34, { fill: B_NAME, opacity: tw }).svg}` : ''}
  ${lp > 0 ? `<g transform="translate(0, ${(1 - lp) * 160})">${bStoryLower({ left: 'THE LAB · ONE MECHANIC PER REEL', right: ['SMASH'] })}</g>` : ''}`;
}

async function igLabReel(sel, { out, framesDir, tag = null }) {
  const FPS = 24, TOTAL = FPS * 24;
  const heroFile = cutoutFile(sel.tour, sel.hero.id);
  const heroCut = heroFile ? await bCutout(heroFile, 700) : null;
  await writeFrames(framesDir, TOTAL, async (i) => {
    const t = i / FPS;
    const svg = reelSvgWrap(t < 6 ? labBeat1(sel, t, tag) : t < 17 ? labBeat2(sel, t - 6) : labBeat3(sel, t - 17));
    const raster = await bStoryRaster(svg);
    if (heroCut && t < 6) {
      const cp = labEaseOut(labSeg(t, 0.9, 1.9));
      const left = Math.round(760 + (1 - cp) * 420 - heroCut.w / 2);
      const top = Math.round(1130 + (1 - cp) * 260);
      return sharp(raster).composite([{ input: heroCut.buf, left, top }]).png().toBuffer();
    }
    return raster;
  });
  const probe = await stitchReel(framesDir, out, FPS);
  // QA stills at held moments (spec 0.2): the name plate in beat 1, the
  // completed numbers in beat 2, the contrast panel and the settled
  // takeaway in beat 3. The manifest lists them for the approval pass.
  const qaFrames = [];
  for (const [idx, ts] of [5, 16, 20, 23].entries()) {
    const f = path.join(path.dirname(out), `qa-frame-${idx + 1}.png`);
    const r = spawnSync('ffmpeg', ['-y', '-ss', String(ts), '-i', out, '-frames:v', '1', f], { encoding: 'utf8' });
    if (r.status === 0) qaFrames.push(path.basename(f));
  }
  return { ...probe, qaFrames };
}

// ── KEPT FORMATS (Dec 20, 2026 picks, built Dec 22, 2026) ───────────────
// Renderers for lib/igKept.js selections, driven by buildIgSeries.js
// series bracket, one-number, closest-poll, climb, fortnight, rivalry
// and explainer. Same Broadcast system as the series above: volt
// #c8f542 on #070a12, Anton, photos resolved by player id through
// cutoutFile with a typographic fallback only (no substitute image).

function keptPlayerLayers(tour, placements) {
  // placements: [{id, x, y, h, dim}] -> composite layers at fixed height.
  return Promise.all(placements.map(async (pl) => {
    const f = cutoutFile(tour, pl.id);
    if (!f) return null;
    const img = await bCutout(f, pl.h, { dim: !!pl.dim });
    return { input: img.buf, left: Math.round(pl.x), top: Math.round(pl.y) };
  })).then((ls) => ls.filter(Boolean));
}

// THE BRACKET (feed, 1080x1350): one bracket card per edition.
async function igBracketCard(sel, { out, edition = 'prediction', tag = null }) {
  const tracked = edition === 'tracked' && sel.tracked;
  const COLS = [{ x: 48, w: 400 }, { x: 480, w: 300 }, { x: 812, w: 220 }];
  const QF_Y = [322, 548, 774, 1000], BOX_H = 214;
  const SF_Y = [435, 887];
  const photos = [];
  const nameLayer = [];
  const box = (c, y, h, label, voltEdge = false) => `
  <rect x="${c.x}" y="${y}" width="${c.w}" height="${h}" rx="16" fill="${B_PANEL}" fill-opacity="0.55" stroke="${voltEdge ? B_VOLT : '#232c42'}" stroke-width="${voltEdge ? 3 : 2}"/>
  ${T('black', label, c.x + 20, y + 36, 21, { fill: B_MUT, tracking: 2 }).svg}`;
  const row = (c, y, player, { state = 'plain', showPct = true } = {}) => {
    const outState = state === 'lose' || state === 'miss';
    photos.push({ id: player.id, x: c.x + 12, y, h: 74, dim: outState });
    const name = player.name.toUpperCase();
    const pctStr = showPct ? pctTxt(player.prob) : '';
    const pctW = pctStr ? measureT('anton', pctStr, 40) : 0;
    const nameSize = fitT('anton', name, 32, c.w - 96 - pctW - 44);
    nameLayer.push(T('anton', name, c.x + 92, y + 48, nameSize, { fill: outState ? '#5d6580' : C_WHITE }).svg);
    if (state === 'miss') {
      const w = measureT('anton', name, nameSize);
      nameLayer.push(`<line x1="${c.x + 88}" y1="${y + 36}" x2="${c.x + 96 + w}" y2="${y + 36}" stroke="${B_RED}" stroke-width="5"/>`);
    }
    return pctStr ? T('anton', pctStr, c.x + c.w - 16, y + 50, 40, { anchor: 'end', fill: state === 'win' ? B_VOLT : outState ? '#5d6580' : C_WHITE }).svg : '';
  };
  // Narrow final column: name and percentage stack, as the sample's
  // final box does, instead of squeezing onto one line.
  const rowNarrow = (c, y, player, { state = 'plain' } = {}) => {
    photos.push({ id: player.id, x: c.x + 12, y, h: 64, dim: state === 'lose' });
    const name = player.name.toUpperCase();
    nameLayer.push(T('anton', name, c.x + 84, y + 30, fitT('anton', name, 26, c.w - 96), { fill: state === 'lose' ? '#5d6580' : C_WHITE }).svg);
    nameLayer.push(T('anton', pctTxt(player.prob), c.x + 84, y + 62, 26, { fill: state === 'win' ? B_VOLT : '#5d6580' }).svg);
    return '';
  };
  let boxes = '', rowsSvg = '';
  const qfMatches = tracked ? sel.tracked.qf : sel.qf;
  qfMatches.forEach((m, i) => {
    const c = COLS[0], y = QF_Y[i];
    boxes += box(c, y, BOX_H, m.slot);
    if (tracked && !m.correct) boxes += T('black', 'THE MISS', c.x + c.w - 20, y + 36, 21, { anchor: 'end', fill: B_RED, tracking: 2 }).svg;
    [m.a, m.b].forEach((p, k) => {
      const state = tracked
        ? (p.id === m.winnerId ? 'win' : (p.id === m.callId ? 'miss' : 'lose'))
        : (p.id === m.callId ? 'win' : 'plain');
      rowsSvg += row(c, y + 44 + k * 84, p, { state });
    });
  });
  // Connector lines QF to SF to F.
  let lines = '';
  QF_Y.forEach((y, i) => {
    const mid = y + BOX_H / 2, sfMid = SF_Y[Math.floor(i / 2)] + BOX_H / 2;
    const xm = (COLS[0].x + COLS[0].w + COLS[1].x) / 2;
    lines += `<polyline points="${COLS[0].x + COLS[0].w},${mid} ${xm},${mid} ${xm},${sfMid} ${COLS[1].x},${sfMid}" fill="none" stroke="#232c42" stroke-width="4"/>`;
  });
  SF_Y.forEach((y) => {
    const mid = y + BOX_H / 2, fMid = 628 + 140;
    const xm = (COLS[1].x + COLS[1].w + COLS[2].x) / 2;
    lines += `<polyline points="${COLS[1].x + COLS[1].w},${mid} ${xm},${mid} ${xm},${fMid} ${COLS[2].x},${fMid}" fill="none" stroke="#232c42" stroke-width="4"/>`;
  });
  if (!tracked) {
    sel.sf.forEach((m, i) => {
      const c = COLS[1], y = SF_Y[i];
      boxes += box(c, y, BOX_H, `SEMIFINAL ${i + 1}`);
      [m.a, m.b].forEach((p, k) => { rowsSvg += row(c, y + 44 + k * 84, p, { state: p.id === m.callId ? 'win' : 'plain' }); });
    });
    const c = COLS[2], y = 628;
    boxes += box(c, y, 280, 'FINAL', true);
    [sel.final.a, sel.final.b].forEach((p, k) => { rowsSvg += rowNarrow(c, y + 44 + k * 72, p, { state: p.id === sel.final.callId ? 'win' : 'plain' }); });
    boxes += `${bPara(c.x + 14, y + 280 - 52, c.w - 28, 40, B_VOLT, 6)}${T('black', `CHAMPION: ${last(sel.champion.name).toUpperCase()}`, c.x + c.w / 2, y + 280 - 24, fitT('black', `CHAMPION: ${last(sel.champion.name).toUpperCase()}`, 19, c.w - 44, 1), { anchor: 'middle', fill: B_INK, tracking: 1 }).svg}`;
  } else {
    sel.tracked.sfNext.forEach((m, i) => {
      const c = COLS[1], y = SF_Y[i];
      boxes += box(c, y, BOX_H, `SEMIFINAL ${i + 1}`);
      boxes += T('black', 'NEXT MATCH DAY', c.x + 20, y + 66, 18, { fill: B_VOLT, tracking: 2 }).svg;
      [m.a, m.b].forEach((p, k) => { rowsSvg += row(c, y + 62 + k * 80, p, { state: 'plain', showPct: false }); });
    });
    const c = COLS[2], y = 628;
    boxes += box(c, y, 280, 'FINAL', true);
    boxes += `${T('anton', 'SET BY THE', c.x + 20, y + 96, 30, { fill: B_MUT }).svg}${T('anton', 'SEMIFINALS', c.x + 20, y + 132, 30, { fill: B_MUT }).svg}`;
    boxes += `${T('black', 'CHAMPION CALL', c.x + 20, y + 216, fitT('black', 'CHAMPION CALL', 19, c.w - 40, 2), { fill: B_MUT, tracking: 2 }).svg}${T('anton', sel.tracked.championAlive ? last(sel.champion.name).toUpperCase() : 'OUT', c.x + 20, y + 252, 30, { fill: sel.tracked.championAlive ? B_VOLT : B_RED }).svg}`;
  }
  const headRight = tracked
    ? `${T('black', 'QUARTERFINALS DONE', PT_W - 64, 138, 22, { anchor: 'end', fill: B_VOLT, tracking: 2 }).svg}${T('black', `${sel.tracked.callsCorrect} OF ${sel.tracked.callsTotal} CALLS RIGHT`, PT_W - 64, 170, 22, { anchor: 'end', fill: C_WHITE, tracking: 2 }).svg}`
    : T('black', 'THE MODEL\'S ROAD TO THE FINAL', PT_W - 64, 150, 22, { anchor: 'end', fill: B_MUT, tracking: 2 }).svg;
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${lines}
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} ${sel.tour}${tracked ? ' - tracked update' : ''}`, 204)}
  ${bHeadline('THE BRACKET', 312, 108)}
  ${headRight}
  ${boxes}
  ${rowsSvg}
  ${bLower({ left: tracked ? `${sel.tracked.callsCorrect} OF ${sel.tracked.callsTotal} CALLS RIGHT` : `CHAMPION CALL: ${sel.champion.name.toUpperCase()}`, right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}
  </svg>`;
  const topSvg = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">${nameLayer.join('')}</svg>`;
  const layers = [{ input: await bRaster(base), left: 0, top: 0 },
    ...(await keptPlayerLayers(sel.tour, photos)),
    { input: await bRaster(topSvg), left: 0, top: 0 }];
  await renderOnTo(out, await bInkBuf(), layers);
}

async function igBracketCover(sel, { out, tag = null }) {
  const champFile = cutoutFile(sel.tour, sel.champion.id);
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow(`${sel.event} ${sel.tour} - from the quarterfinals`, 190)}
  ${T('anton', 'THE', 60, 420, 150, { fill: C_WHITE }).svg}
  ${T('anton', 'BRACKET', 60, 568, 150, { fill: B_VOLT }).svg}
  ${T('bodyMed', 'from the quarterfinals. every call on the record, tracked as the day goes.', 64, 640, fitT('bodyMed', 'from the quarterfinals. every call on the record, tracked as the day goes.', 30, 560), { fill: B_MUT }).svg}
  <rect x="48" y="1020" width="640" height="118" rx="14" fill="${B_PANEL}"/>
  ${T('black', 'THE MODEL\'S CHAMPION', 72, 1058, 22, { fill: B_MUT, tracking: 2 }).svg}
  ${T('anton', sel.champion.name.toUpperCase(), 72, 1112, fitT('anton', sel.champion.name.toUpperCase(), 44, 590), { fill: B_VOLT }).svg}
  ${T('bodyMed', '8 players. 7 matches. called today, graded as it happens.', 64, 1190, 28, { fill: B_MUT }).svg}
  ${bLower({ left: 'THE BRACKET', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}
  </svg>`;
  const layers = [{ input: await bRaster(base), left: 0, top: 0 }];
  if (champFile) {
    const img = await bCutout(champFile, 560);
    layers.splice(1, 0, { input: img.buf, left: PT_W - 30 - img.w, top: 1130 - img.h });
  }
  await renderOnTo(out, await bInkBuf(), layers);
}

async function igBracketCloser(sel, { out, tag = null }) {
  const t = sel.tracked;
  const miss = t.qf.find((m) => !m.correct);
  const champFile = cutoutFile(sel.tour, sel.champion.id);
  const base = `<svg width="${PT_W}" height="${PT_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${PT_W}" height="${PT_H}" fill="${B_INK}"/>
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow('the bracket - tracked', 190)}
  ${T('anton', `${t.callsCorrect} OF ${t.callsTotal}`, 60, 400, fitT('anton', `${t.callsCorrect} OF ${t.callsTotal}`, 190, PT_W - 128), { fill: B_VOLT }).svg}
  ${T('anton', 'QUARTERFINAL CALLS RIGHT.', 60, 500, fitT('anton', 'QUARTERFINAL CALLS RIGHT.', 62, PT_W - 128), { fill: C_WHITE }).svg}
  ${T('bodyMed', miss ? `the miss: ${miss.callName}, beaten by ${miss.winnerName}. it stays on the bracket.` : 'no misses in the quarterfinals.', 64, 580, fitT('bodyMed', miss ? `the miss: ${miss.callName}, beaten by ${miss.winnerName}. it stays on the bracket.` : 'no misses.', 32, PT_W - 128), { fill: C_WHITE }).svg}
  <line x1="64" y1="660" x2="${PT_W - 64}" y2="660" stroke="#232c42" stroke-width="3"/>
  ${T('black', 'NEXT: THE SEMIFINALS', 64, 724, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${t.sfNext.map((m, i) => T('anton', `${m.a.name.toUpperCase()} VS ${m.b.name.toUpperCase()}`, 60, 800 + i * 76, fitT('anton', `${m.a.name.toUpperCase()} VS ${m.b.name.toUpperCase()}`, 54, PT_W - 128), { fill: C_WHITE }).svg).join('')}
  ${T('bodyMed', `the champion call is ${t.championAlive ? 'still standing' : 'out'}: ${sel.champion.name}.`, 64, 1000, 30, { fill: B_MUT }).svg}
  ${bLower({ left: 'THE BRACKET - TRACKED', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}
  </svg>`;
  const layers = [{ input: await bRaster(base), left: 0, top: 0 }];
  if (champFile && t.championAlive) {
    const img = await bCutout(champFile, 280);
    layers.splice(1, 0, { input: img.buf, left: PT_W - 20 - img.w, top: 1210 - img.h });
  }
  await renderOnTo(out, await bInkBuf(), layers);
}

// ONE NUMBER (story): one giant percentage, link sticker slot.
async function igOneNumberStory(sel, { out, tag = null, link = null }) {
  const favFile = cutoutFile(sel.tour, sel.favId);
  const oppFile = cutoutFile(sel.tour, sel.oppId);
  const comps = [];
  if (oppFile) { const img = await bCutout(oppFile, 430, { dim: true }); comps.push({ input: img.buf, left: 20, top: 1560 - img.h }); }
  if (favFile) { const img = await bCutout(favFile, 560); comps.push({ input: img.buf, left: ST_W - 10 - img.w, top: 1560 - img.h }); }
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: sel.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow('one number - the most one-sided call today', 200)}
  ${T('anton', pctTxt(sel.favProb), ST_W / 2, 700, fitT('anton', pctTxt(sel.favProb), 430, ST_W - 96), { anchor: 'middle', fill: B_VOLT }).svg}
  ${T('anton', `${sel.favName.toUpperCase()} TO BEAT ${sel.oppName.toUpperCase()}`, ST_W / 2, 830, fitT('anton', `${sel.favName.toUpperCase()} TO BEAT ${sel.oppName.toUpperCase()}`, 54, ST_W - 128), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('black', sel.backingLine, ST_W / 2, 892, fitT('black', sel.backingLine, 24, ST_W - 160, 2), { anchor: 'middle', fill: B_MUT, tracking: 2 }).svg}
  <rect x="240" y="1000" width="600" height="140" fill="none" stroke="${B_VOLT}" stroke-width="4" stroke-dasharray="18 12"/>
  ${T('black', 'LINK STICKER - THE MATCH PAGE', ST_W / 2, 1062, 24, { anchor: 'middle', fill: C_WHITE, tracking: 2 }).svg}
  ${T('black', 'ADDED AT POSTING - FULL LINK IN THE PACKAGE', ST_W / 2, 1102, fitT('black', 'ADDED AT POSTING - FULL LINK IN THE PACKAGE', 19, 560, 1), { anchor: 'middle', fill: B_MUT, tracking: 1 }).svg}
  ${bStoryLower({ left: 'ONE NUMBER', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}
  </svg>`;
  await renderOnTo(out, await bStoryInkBuf(), [
    { input: await bStoryRaster(base), left: 0, top: 0 }, ...comps]);
}

// CLOSEST MATCH POLL (story pair): the poll frame carries no model
// number by construction - its view has no probability field.
async function igClosestPollStory(poll, { out, tag = null }) {
  const f1 = cutoutFile(poll.tour, poll.p1);
  const f2 = cutoutFile(poll.tour, poll.p2);
  const comps = [];
  if (f1) { const img = await bCutout(f1, 620); comps.push({ input: img.buf, left: 30, top: 1330 - img.h }); }
  if (f2) { const img = await bCutout(f2, 620); comps.push({ input: img.buf, left: ST_W - 30 - img.w, top: 1330 - img.h }); }
  const zone = (x, name) => `
  <rect x="${x}" y="1420" width="440" height="280" fill="none" stroke="${B_VOLT}" stroke-width="4" stroke-dasharray="18 12"/>
  ${T('anton', last(name).toUpperCase(), x + 220, 1500, fitT('anton', last(name).toUpperCase(), 44, 400), { anchor: 'middle', fill: C_WHITE }).svg}
  ${T('black', 'POLL STICKER GOES HERE', x + 220, 1640, 20, { anchor: 'middle', fill: B_MUT, tracking: 2 }).svg}`;
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: poll.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow('closest match poll - the tightest call today', 200)}
  ${T('anton', 'WHO WINS?', 60, 430, fitT('anton', 'WHO WINS?', 170, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `${poll.name1.toUpperCase()} VS ${poll.name2.toUpperCase()}`, 60, 560, fitT('anton', `${poll.name1.toUpperCase()} VS ${poll.name2.toUpperCase()}`, 58, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('bodyMed', 'the model number lands in the next story. vote first.', 64, 640, 32, { fill: B_MUT }).svg}
  ${zone(64, poll.name1)}
  ${zone(ST_W - 64 - 440, poll.name2)}
  ${bStoryLower({ left: 'YOUR CALL COUNTS TOO', right: ['THE REVEAL IS NEXT'] })}
  </svg>`;
  await renderOnTo(out, await bStoryInkBuf(), [
    { input: await bStoryRaster(base), left: 0, top: 0 }, ...comps]);
}

async function igClosestRevealStory(reveal, { out, tag = null }) {
  const favFile = cutoutFile(reveal.tour, reveal.favId);
  const comps = [];
  if (favFile) { const img = await bCutout(favFile, 540); comps.push({ input: img.buf, left: ST_W - 10 - img.w, top: 1520 - img.h }); }
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: reveal.event, chipKind: 'volt' })}
  ${bTagSvg(tag)}
  ${bEyebrow('closest match poll - the reveal', 200)}
  ${T('anton', 'THE MODEL SAYS', 60, 420, fitT('anton', 'THE MODEL SAYS', 120, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', reveal.favName.toUpperCase(), 60, 556, fitT('anton', reveal.favName.toUpperCase(), 96, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', pctTxt(reveal.favProb), 60, 856, fitT('anton', pctTxt(reveal.favProb), 280, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('black', reveal.backingLine, 64, 946, fitT('black', reveal.backingLine, 24, 580, 2), { fill: B_MUT, tracking: 2 }).svg}
  ${T('bodyMed', 'as close to a coin flip as a call gets. it grades like every other call.', 64, 1010, fitT('bodyMed', 'as close to a coin flip as a call gets. it grades like every other call.', 30, 560), { fill: B_MUT }).svg}
  ${bStoryLower({ left: 'THE REVEAL', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}
  </svg>`;
  await renderOnTo(out, await bStoryInkBuf(), [
    { input: await bStoryRaster(base), left: 0, top: 0 }, ...comps]);
}

// PLAIN EXPLAINER (story): concept, two plain lines, one live example.
async function igExplainerStory(exp, { out, tag = null }) {
  const words = exp.concept.split(' ');
  const mid = Math.ceil(words.length / 2);
  const line1 = words.slice(0, mid).join(' '), line2 = words.slice(mid).join(' ');
  const exLines = exp.lines.flatMap((ln) => wrapT('body', ln, 40, ST_W - 160));
  let y = 700;
  const bodySvg = exLines.map((ln) => { const s = T('body', ln, 64, y, 40, { fill: C_WHITE }).svg; y += 54; return s; }).join('');
  const base = `<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${ST_W}" height="${ST_H}" fill="${B_INK}"/>
  ${bTop({ chip: 'Plain Explainer', chipKind: 'ghost' })}
  ${bTagSvg(tag)}
  ${bEyebrow('one idea, in plain english', 200)}
  ${T('anton', line1.toUpperCase(), 60, 420, fitT('anton', line1.toUpperCase(), 130, ST_W - 128), { fill: C_WHITE }).svg}
  ${line2 ? T('anton', line2.toUpperCase(), 60, 550, fitT('anton', line2.toUpperCase(), 130, ST_W - 128), { fill: B_VOLT }).svg : ''}
  ${bodySvg}
  <rect x="64" y="1080" width="${ST_W - 128}" height="300" fill="${B_PANEL}"/>
  ${T('black', 'ONE LIVE EXAMPLE', 88, 1140, 24, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', `${exp.example.name1.toUpperCase()} VS ${exp.example.name2.toUpperCase()}`, 88, 1210, fitT('anton', `${exp.example.name1.toUpperCase()} VS ${exp.example.name2.toUpperCase()}`, 44, ST_W - 176), { fill: C_WHITE }).svg}
  ${wrapT('black', exp.example.line, 25, ST_W - 200, 1).map((ln, i) => T('black', ln, 88, 1268 + i * 36, 25, { fill: B_NAME, tracking: 1 }).svg).join('')}
  ${T('black', 'THE CALL WE ARE GRADED HARDEST ON', 88, 1340, 22, { fill: B_VOLT, tracking: 2 }).svg}
  ${bStoryLower({ left: 'PLAIN ENGLISH', right: ['ONE IDEA - ONE EXAMPLE'] })}
  </svg>`;
  await renderTo(out, base);
}

// THE CLIMB (reel): the rating line drawn match by match.
async function igClimbReel(sel, { out, framesDir }) {
  const FPS = 24, TITLE = 30, DRAW = 110, END = 66, TOTAL = TITLE + DRAW + END;
  const series = sel.series;
  const vals = series.map((s) => s[1]);
  const min = Math.min(...vals), max = Math.max(...vals);
  const X0 = 84, X1 = ST_W - 84, Y0 = 560, Y1 = 1300;
  const px = (i) => X0 + (i / Math.max(1, series.length - 1)) * (X1 - X0);
  const py = (v) => Y1 - ((v - min) / Math.max(1, max - min)) * (Y1 - Y0);
  const photoFile = cutoutFile(sel.tour || 'atp', sel.id);
  const photo = photoFile ? await bCutout(photoFile, 560) : null;
  const chartFrame = (upto) => {
    const pts = series.slice(0, upto + 1).map((s, i) => `${px(i).toFixed(1)},${py(s[1]).toFixed(1)}`).join(' ');
    const cur = series[upto];
    const lx = Math.min(px(upto), ST_W - 300), ly = Math.max(py(cur[1]) - 90, Y0 - 40);
    return reelSvgWrap(`
  ${bTop({ chip: 'The Climb', chipKind: 'ghost' })}
  ${T('black', `${sel.name.toUpperCase()} - ELO, MATCH BY MATCH`, 64, 200, fitT('black', `${sel.name.toUpperCase()} - ELO, MATCH BY MATCH`, 26, ST_W - 128, 3), { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', sel.name.toUpperCase(), 60, 330, fitT('anton', sel.name.toUpperCase(), 84, ST_W - 128), { fill: C_WHITE }).svg}
  <line x1="${X0}" y1="${Y1}" x2="${X1}" y2="${Y1}" stroke="#232c42" stroke-width="3"/>
  <polyline points="${pts}" fill="none" stroke="${B_VOLT}" stroke-width="6"/>
  <circle cx="${px(upto)}" cy="${py(cur[1])}" r="13" fill="${B_VOLT}"/>
  <rect x="${lx - 14}" y="${ly - 52}" width="270" height="72" fill="${B_PANEL}"/>
  ${T('anton', String(cur[1]), lx, ly, 44, { fill: C_WHITE }).svg}
  ${T('black', String(cur[0]), 64, 1420, 24, { fill: B_MUT, tracking: 2 }).svg}
  ${T('black', String(series[series.length - 1][0]), ST_W - 64, 1420, 24, { anchor: 'end', fill: B_MUT, tracking: 2 }).svg}
  ${bStoryLower({ left: 'THE CLIMB', right: ['REAL DATA ONLY'] })}`);
  };
  const titleFrame = () => reelSvgWrap(`
  ${bTop({ chip: 'The Climb', chipKind: 'ghost' })}
  ${T('anton', 'THE', 60, 700, 170, { fill: C_WHITE }).svg}
  ${T('anton', 'CLIMB', 60, 880, 170, { fill: B_VOLT }).svg}
  ${T('black', `LAST ${sel.window} MATCHES - BAR: +${sel.bar} ELO`, 64, 990, 26, { fill: C_WHITE, tracking: 3 }).svg}
  ${bStoryLower({ left: 'THE CLIMB', right: ['REAL DATA ONLY'] })}`);
  const endText = `
  ${bTop({ chip: 'The Climb', chipKind: 'ghost' })}
  ${T('anton', sel.name.toUpperCase(), 60, 380, fitT('anton', sel.name.toUpperCase(), 96, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `+${sel.delta}`, 60, 580, 190, { fill: B_VOLT }).svg}
  ${T('black', `OVER THE LAST ${sel.window} MATCHES - NOW AT ${sel.current}`, 64, 650, fitT('black', `OVER THE LAST ${sel.window} MATCHES - NOW AT ${sel.current}`, 26, ST_W - 128, 2), { fill: C_WHITE, tracking: 2 }).svg}
  ${T('black', `MODEL NO. ${sel.modelRank}${sel.rank != null ? ` - PRINTED RANK NO. ${sel.rank}` : ''}`, 64, 710, fitT('black', `MODEL NO. ${sel.modelRank}${sel.rank != null ? ` - PRINTED RANK NO. ${sel.rank}` : ''}`, 26, ST_W - 128, 2), { fill: B_VOLT, tracking: 2 }).svg}
  ${T('anton', 'THE PRINTED RANKINGS HAVE NOT CAUGHT UP.', 60, 1560, fitT('anton', 'THE PRINTED RANKINGS HAVE NOT CAUGHT UP.', 44, ST_W - 128), { fill: C_WHITE }).svg}
  ${bStoryLower({ left: 'THE CLIMB', right: ['REAL DATA ONLY'] })}`;
  const endFrame = () => reelSvgWrap(endText);
  const endTextRaster = async () => sharp(Buffer.from(`<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">${endText}</svg>`), { density: 144 }).resize(ST_W, ST_H).png().toBuffer();
  await writeFrames(framesDir, TOTAL, async (i) => {
    if (i < TITLE) return bStoryRaster(titleFrame());
    if (i < TITLE + DRAW) {
      const upto = Math.max(1, Math.floor(((i - TITLE) / DRAW) * (series.length - 1)));
      return bStoryRaster(chartFrame(upto));
    }
    if (!photo) return bStoryRaster(endFrame());
    return sharp(await bStoryInkBuf()).composite([
      { input: photo.buf, left: ST_W - 20 - photo.w, top: 1380 - photo.h },
      { input: await endTextRaster(), left: 0, top: 0 },
    ]).png().toBuffer();
  });
  return stitchReel(framesDir, out, FPS);
}

// ONE PLAYER, ONE FORTNIGHT (reel, FAST): the title race bar race cut
// to 10 to 12 seconds. Frame budget: title 36, end 60, the rest split
// evenly across snapshot steps, so the total lands on the target for
// any snapshot count and no step lingers.
async function igFortnightReel(sel, { out, framesDir }) {
  const FPS = sel.timing.fps;
  const TITLE = 36, END = 60;
  const steps = sel.snapshots.length - 1;
  const perStep = Math.max(8, Math.min(20, Math.round((sel.timing.targetSec * FPS - TITLE - END) / steps)));
  const TOTAL = TITLE + perStep * steps + END;
  const snaps = sel.snapshots;
  const names = sel.race.top5.map((p) => p.name);
  const maxProb = Math.max(...snaps.flatMap((s) => names.map((n) => s.odds?.[n] || 0)), 0.01);
  const barFrame = (pos) => {
    const i0 = Math.min(snaps.length - 1, Math.floor(pos));
    const i1 = Math.min(snaps.length - 1, i0 + 1);
    const frac = pos - i0;
    const vals = names.map((n) => {
      const a = snaps[i0].odds?.[n], b = snaps[i1].odds?.[n];
      if (a == null && b == null) return null;
      if (a == null) return { name: n, v: frac > 0 ? b : null };
      if (b == null) return { name: n, v: a };
      return { name: n, v: a + (b - a) * frac };
    }).filter((r) => r && r.v != null).sort((x, y) => y.v - x.v);
    let y = 620;
    const bars = vals.map((r, rank) => {
      const w = Math.max(30, (r.v / maxProb) * (ST_W - 320));
      const s = `
  <rect x="64" y="${y}" width="${w}" height="92" fill="${rank === 0 ? B_VOLT : B_PANEL}"/>
  ${T('anton', r.name.toUpperCase(), 88, y + 60, fitT('anton', r.name.toUpperCase(), 40, 560), { fill: rank === 0 ? B_INK : C_WHITE }).svg}
  ${T('anton', pctTxt(r.v), ST_W - 64, y + 62, 46, { anchor: 'end', fill: r.name === sel.featured.name ? B_VOLT : C_WHITE }).svg}`;
      y += 128;
      return s;
    }).join('');
    return reelSvgWrap(`
  ${bTop({ chip: sel.race.event, chipKind: 'volt' })}
  ${T('black', `ONE PLAYER, ONE FORTNIGHT - ${sel.race.tour.toUpperCase()}`, 64, 200, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', fmtDate(snaps[Math.round(pos)].date).toUpperCase(), 60, 330, 84, { fill: C_WHITE }).svg}
  ${bars}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`);
  };
  const f = sel.featured;
  const photoFile = cutoutFile(sel.race.tour, f.id);
  const photo = photoFile ? await bCutout(photoFile, 520) : null;
  const endText = `
  ${bTop({ chip: sel.race.event, chipKind: 'volt' })}
  ${T('black', 'ONE PLAYER, ONE FORTNIGHT', 64, 200, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', f.name.toUpperCase(), 60, 360, fitT('anton', f.name.toUpperCase(), 100, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `${pctTxt(f.from)} TO ${pctTxt(f.to)}`, 60, 520, fitT('anton', `${pctTxt(f.from)} TO ${pctTxt(f.to)}`, 110, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('black', `+${Math.round(f.delta * 100)} POINTS IN ${snaps.length} SNAPSHOTS - THE BIGGEST MOVE IN THE RACE`, 64, 600, fitT('black', `+${Math.round(f.delta * 100)} POINTS IN ${snaps.length} SNAPSHOTS - THE BIGGEST MOVE IN THE RACE`, 25, ST_W - 128, 1), { fill: C_WHITE, tracking: 1 }).svg}
  ${sel.race.top5.map((p, i) => `${T('anton', p.name.toUpperCase(), 64, 720 + i * 84, fitT('anton', p.name.toUpperCase(), 40, 600), { fill: C_WHITE }).svg}${T('anton', pctTxt(p.prob), ST_W - 64, 720 + i * 84, 46, { anchor: 'end', fill: B_VOLT }).svg}`).join('')}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`;
  const endFrame = () => reelSvgWrap(endText);
  const endTextRaster = async () => sharp(Buffer.from(`<svg width="${ST_W}" height="${ST_H}" xmlns="http://www.w3.org/2000/svg">${endText}</svg>`), { density: 144 }).resize(ST_W, ST_H).png().toBuffer();
  const titleFrame = () => reelSvgWrap(`
  ${bTop({ chip: sel.race.event, chipKind: 'volt' })}
  ${T('anton', 'ONE PLAYER,', 60, 700, fitT('anton', 'ONE PLAYER,', 150, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', 'ONE FORTNIGHT', 60, 860, fitT('anton', 'ONE FORTNIGHT', 150, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('black', `${sel.race.event.toUpperCase()} ${sel.race.tour.toUpperCase()} - ${snaps.length} SNAPSHOTS, FAST`, 64, 960, fitT('black', `${sel.race.event.toUpperCase()} ${sel.race.tour.toUpperCase()} - ${snaps.length} SNAPSHOTS, FAST`, 26, ST_W - 128, 2), { fill: C_WHITE, tracking: 2 }).svg}
  ${bStoryLower({ left: 'FOLLOW THE RACE', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`);
  await writeFrames(framesDir, TOTAL, async (i) => {
    if (i < TITLE) return bStoryRaster(titleFrame());
    if (i < TITLE + perStep * steps) {
      const pos = ((i - TITLE) / (perStep * steps)) * steps;
      return bStoryRaster(barFrame(pos));
    }
    if (!photo) return bStoryRaster(endFrame());
    return sharp(await bStoryInkBuf()).composite([
      { input: photo.buf, left: ST_W - 20 - photo.w, top: 1420 - photo.h },
      { input: await endTextRaster(), left: 0, top: 0 },
    ]).png().toBuffer();
  });
  const probe = await stitchReel(framesDir, out, FPS);
  return { ...probe, frames: TOTAL, seconds: TOTAL / FPS };
}

// RIVALRY, BY THE NUMBERS (reel, FAST): about 12 seconds, the last
// five graded meetings stepping through quickly, ending on the head
// to head line when no current pair price exists.
async function igRivalryReel(sel, { out, framesDir }) {
  const FPS = sel.timing.fps, TITLE = 36, PER = 40, END = 52;
  const TOTAL = TITLE + PER * sel.meetings.length + END;
  const titleFrame = () => reelSvgWrap(`
  ${bTop({ chip: 'Rivalry', chipKind: 'ghost' })}
  ${T('anton', 'RIVALRY,', 60, 700, fitT('anton', 'RIVALRY,', 160, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', 'BY THE NUMBERS', 60, 870, fitT('anton', 'BY THE NUMBERS', 160, ST_W - 128), { fill: B_VOLT }).svg}
  ${T('anton', `${sel.meetings[0].winnerName.toUpperCase()} VS ${sel.meetings[0].loserName.toUpperCase()}`, 60, 990, fitT('anton', `${sel.meetings[0].winnerName.toUpperCase()} VS ${sel.meetings[0].loserName.toUpperCase()}`, 48, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('black', `THE LAST ${sel.meetings.length} GRADED MEETINGS, FAST`, 64, 1060, 26, { fill: B_MUT, tracking: 3 }).svg}
  ${bStoryLower({ left: 'RIVALRY', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`);
  const meetingFrame = (m, idx) => {
    const sets = m.score.split(/\s+/).filter(Boolean);
    const bug = sets.map((s, i) => `<rect x="${64 + i * 118}" y="880" width="104" height="86" fill="${B_PANEL}"/>${T('anton', s, 64 + i * 118 + 52, 942, fitT('anton', s, 38, 92), { anchor: 'middle', fill: C_WHITE }).svg}`).join('');
    return reelSvgWrap(`
  ${bTop({ chip: m.event, chipKind: 'volt' })}
  ${T('black', `MEETING ${idx + 1} OF ${sel.meetings.length} - ${fmtDate(m.date).toUpperCase()} - ${String(m.surface).toUpperCase()}`, 64, 200, fitT('black', `MEETING ${idx + 1} OF ${sel.meetings.length} - ${fmtDate(m.date).toUpperCase()} - ${String(m.surface).toUpperCase()}`, 26, ST_W - 128, 2), { fill: B_VOLT, tracking: 2 }).svg}
  ${T('anton', m.winnerName.toUpperCase(), 60, 400, fitT('anton', m.winnerName.toUpperCase(), 92, ST_W - 128), { fill: C_WHITE }).svg}
  ${T('anton', `DEF. ${m.loserName.toUpperCase()}`, 60, 500, fitT('anton', `DEF. ${m.loserName.toUpperCase()}`, 54, ST_W - 128), { fill: B_MUT }).svg}
  ${T('black', m.event.toUpperCase(), 64, 580, 26, { fill: B_MUT, tracking: 3 }).svg}
  ${bug}
  ${T('black', `THE MODEL BACKED ${m.pickName.toUpperCase()} AT ${pctTxt(m.pickProb)}`, 64, 1080, fitT('black', `THE MODEL BACKED ${m.pickName.toUpperCase()} AT ${pctTxt(m.pickProb)}`, 27, ST_W - 128, 1), { fill: B_VOLT, tracking: 1 }).svg}
  ${bStoryLower({ left: 'RIVALRY', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`);
  };
  const endFrame = () => reelSvgWrap(`
  ${bTop({ chip: 'Rivalry', chipKind: 'ghost' })}
  ${T('black', sel.ending.kind === 'h2h' ? 'NO CURRENT PRICE FOR THE NEXT MEETING' : 'THE NEXT MEETING IS PRICED', 64, 400, 26, { fill: B_VOLT, tracking: 3 }).svg}
  ${T('anton', sel.ending.line, 60, 560, fitT('anton', sel.ending.line, 84, ST_W - 128), { fill: C_WHITE }).svg}
  ${sel.ending.form ? T('black', sel.ending.form, 64, 660, fitT('black', sel.ending.form, 26, ST_W - 128, 2), { fill: B_MUT, tracking: 2 }).svg : ''}
  ${bStoryLower({ left: 'RIVALRY', right: ['EVERY CALL PUBLIC - GRADED DAILY'] })}`);
  await writeFrames(framesDir, TOTAL, async (i) => {
    if (i < TITLE) return bStoryRaster(titleFrame());
    const bi = Math.floor((i - TITLE) / PER);
    if (bi < sel.meetings.length) return bStoryRaster(meetingFrame(sel.meetings[bi], bi));
    return bStoryRaster(endFrame());
  });
  const probe = await stitchReel(framesDir, out, FPS);
  return { ...probe, frames: TOTAL, seconds: TOTAL / FPS };
}

module.exports = {
  igCallsCover, igMatchCard, igReceiptsCover, igReceiptCard, igRecordCloser,
  igScoreboardCard, igOddsMovementCard,
  igRisersCard, igRisersGapsCard, igPathCard, igPathVerdictCard, igRadarCard,
  igCrowdCard, igTitleRaceCard, igNoCallCard, igWmlCard,
  igKnockoutCover, igKnockoutStory, igKnockoutRecordStory, igKnockoutPollStory,
  igTitleRaceReel, igKnockoutReel, igLabReel,
  igBracketCard, igBracketCover, igBracketCloser,
  igOneNumberStory, igClosestPollStory, igClosestRevealStory, igExplainerStory,
  igClimbReel, igFortnightReel, igRivalryReel,
  pickCorrect, pickFav, pickProbP1, pickFavProb, isUpsetPick,
  marketDisagrees, marketProbOfOurPick, paletteFor,
  fmtDate, last, pctTxt, SITE, PT_W, PT_H, SQ, ST_W, ST_H,
};
