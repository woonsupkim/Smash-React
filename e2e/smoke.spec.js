// Smoke suite: the five key pages render real data and their core
// interactions work. Guards the class of regression the unit tests can't
// see (routing, data fetching, filter wiring). Every page also asserts
// zero uncaught page errors.
const { test, expect } = require('@playwright/test');

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('home renders the board and proof rail', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  // The headline is now a claim about the TOOL, not about the ledger, so it
  // is fixed copy and cannot come untrue on a bad week. The honesty gate did
  // not disappear, it moved to the sub-line, where the market comparison
  // lives - and that is asserted below on the gate's behaviour rather than on
  // which side of it this season happens to be.
  await expect(page.locator('.main-title')).toHaveText(/Know What to Stake/, { timeout: 15000 });
  // The market claim appears ONLY when the ledger supports it AND is known.
  // Whichever way the season is running, the sub-line must never be mid-
  // sentence or assert a comparison with no numbers in it.
  const sub = await page.locator('.sub-title').innerText();
  expect(sub).toMatch(/calls every ATP and WTA match/i);
  if (/split from the betting favorite/i.test(sub)) {
    expect(sub).toMatch(/returned [+-]\d+% while the same money on theirs returned [+-]\d+%/i);
  }
  // The proof rail loads from track_record.json - a number, not a skeleton.
  // Asserted on the rail itself rather than any one caption: the captions
  // change with the season (off-season copy vs a live board), and this test
  // is about the data arriving, not about which phrase is on screen.
  await expect(page.locator('.home-stat-val').first()).toHaveText(/\d/, { timeout: 15000 });
  expect(errors).toEqual([]);
});

test('track record: hero, filters, event dropdown, match log', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/track-record');
  await expect(page.getByRole('heading', { name: /every call, graded/i })).toBeVisible();
  await expect(page.locator('.track-hero-value')).toHaveText(/%/, { timeout: 15000 });

  // Surface filter reaches the surface-scoped copy. Which element carries
  // that copy depends on whether the forward test has earned the hero slot
  // yet, so assert the label lands somewhere in the stats block rather than
  // pinning one selector that moves with the season.
  await page.getByRole('button', { name: 'Grass', exact: true }).click();
  await expect(
    page.locator('.track-hero-sub, .track-benchmark-text').filter({ hasText: /Grass/i }).first()
  ).toBeVisible({ timeout: 5000 });

  // Event dropdown filters the log.
  const select = page.locator('.track-event-select');
  await expect(select).toBeVisible();
  await expect(page.locator('.track-row').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('h2h studio: featured matchup simulates and the engine picker works', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/h2h?surface=hard');
  // The featured matchup auto-simulates a verdict percentage.
  await expect(page.locator('.mh-prob, .verdict-pct').first()).toHaveText(/%/, { timeout: 20000 });

  // Engine picker lives in the Detailed simulation drawer.
  await page.locator('.studio-drawer summary').click();
  const buttons = page.locator('.adv-engine-btn');
  await expect(buttons).toHaveCount(5);
  const verdictBefore = await page.locator('.mh-prob, .verdict-pct').first().textContent();
  await buttons.filter({ hasText: 'Rankings' }).click();
  await expect(buttons.filter({ hasText: 'Rankings' })).toHaveClass(/active/);
  // Verdict re-renders (usually a different number; at minimum still a %).
  await expect(page.locator('.mh-prob, .verdict-pct').first()).toHaveText(/%/);
  expect(errors).toEqual([]);
});

test('model card: engines, scorecard, engine health board', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/model');
  await expect(page.getByText('Five engines compete', { exact: false })).toBeVisible();
  await expect(page.getByText(/graded matches this season/i).first()).toBeVisible({ timeout: 15000 });
  // Engine health board renders when guardrails.json exists (it does in prod data).
  await expect(page.locator('.mc-guard-table')).toBeVisible({ timeout: 15000 });
  expect(errors).toEqual([]);
});

test('player page: profile, record, and elo form curve', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/player/atp/sinne');
  await expect(page.getByText(/sinner/i).first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.player-elo .elo-chart')).toBeVisible({ timeout: 15000 });

  // Form-strip tooltip: hovering a result dot shows the opponent bubble
  // (a CSS ::after, so assert its computed opacity, not visibility).
  const dot = page.locator('.player-form-dot').first();
  await expect(dot).toBeVisible({ timeout: 15000 });
  await expect(dot).toHaveAttribute('data-tip', /def\.|lost to/);
  await dot.hover();
  await expect
    .poll(() => dot.evaluate((el) => getComputedStyle(el, '::after').opacity))
    .toBe('1');
  expect(errors).toEqual([]);
});

test('h2h why panel shows the form-curve overlay', async ({ page }) => {
  const errors = collectErrors(page);
  // Deep link a known pair: the daily featured matchup rotates and a player
  // freshly renamed in the roster can lack seed history until the next
  // data refresh.
  await page.goto('/h2h?surface=hard&a=sinne&b=zvere');
  await expect(page.locator('.why-form-curves .elo-chart')).toBeVisible({ timeout: 20000 });
  expect(errors).toEqual([]);
});

test('rivalry page renders h2h, verdict reads, and form curves', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/rivalry/atp/jannik-sinner-vs-alexander-zverev');
  await expect(page.getByRole('heading', { name: /sinner.*zverev/i })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.rivalry-h2h-score')).toBeVisible();
  await expect(page.locator('.rivalry-read-pct').first()).toHaveText(/%/, { timeout: 15000 });
  expect(errors).toEqual([]);
});

test('nav pillars open and navigate', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'The Receipts' }).click();
  await page.locator('.nav-pillar-menu').getByRole('link', { name: /the ledger/i }).click();
  await expect(page.getByRole('heading', { name: /every call, graded/i })).toBeVisible({ timeout: 15000 });
  expect(errors).toEqual([]);
});

test('risk lab: the plan prices today\'s card and dropping a leg re-prices it', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/risk');
  // Retitled when the page became a staking plan you follow rather than a
  // parlay you assemble (changelog 4.2.3).
  await expect(page.getByRole('heading', { name: /today's staking plan/i })).toBeVisible();

  // Either there are calls today (the plan renders) or the honest empty state.
  // There is no separate selection list any more: every call arrives already
  // in the plan, which is the single table for both picking and pricing.
  //
  // WAIT for one of the two before branching. Counting straight after goto()
  // raced the predictions fetch: on a slow load neither had rendered yet, the
  // test took the empty branch and then failed looking for an empty state
  // that was also still on its way. That is what made this flaky.
  await page.waitForSelector('.stake-plan, .parlay-empty', { timeout: 20000 });
  const plan = page.locator('.stake-plan');
  if (await plan.count() === 0) {
    await expect(page.locator('.parlay-empty')).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }

  // Priced on arrival, with no clicks: budget mode is the default. The
  // headline is the plan's chance of finishing ahead. This used to assert on
  // .stake-value-pct, the combined "chance all N land" accumulator, which is
  // gone: across a full card it priced a bet nobody could place.
  // On a card where every remaining price is against us the plan correctly
  // funds nothing and prints no headline, which is a state this page reaches
  // most evenings once the good matches have started.
  const headline = page.locator('.stake-best-v').first();
  if (await headline.count() === 0) {
    await expect(page.locator('.stake-noplan, .stake-note.muted').first()).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }
  // A money figure or a percentage: the grid now leads with the typical day
  // in dollars, with the return per dollar beside it. Both are real numbers
  // rather than the em-dash placeholder, which is what this guards.
  await expect(headline).toHaveText(/(\$|%)/, { timeout: 15000 });
  await expect(page.locator('.stake-best-grid').getByText('expected return', { exact: false }).first())
    .toBeVisible();

  const rows = page.locator('.stake-row:not(.stake-row-head):not(.stake-row-parlay)');
  const startCount = await rows.count();
  expect(startCount).toBeGreaterThan(0);

  // Dropping a leg re-prices the plan. The direction of the chance of
  // finishing ahead is deliberately NOT asserted: unlike the old accumulator,
  // removing a match can move it either way depending on that match's price,
  // so pinning a direction would be pinning a coincidence. What must hold is
  // that the card shrinks and the plan re-states itself over what is left.
  if (startCount > 1) {
    // Assert on the PICKS count, not the subhead. The subhead names the size
    // of the whole card ("from today's N matches") and a dropped pick does
    // not change the card. The staked total is no good either: unpriced
    // matches are never staked, so on a card the provider has not priced yet
    // dropping one changes nothing about the money.
    const picksBefore = await page.locator('.stake-filter-count').first().textContent();
    await page.locator('.stake-drop button').first().click();
    await expect(rows).toHaveCount(startCount - 1);
    // Money or percentage: the grid leads with the typical day in dollars
    // since the two metric blocks were merged. What matters is that it still
    // states a real figure rather than the em-dash placeholder.
    await expect(headline).toHaveText(/(\$|%)/);
    await expect(page.locator('.stake-filter-count').first()).not.toHaveText(picksBefore);
  }
  expect(errors).toEqual([]);
});

test('edge board: disagreement hero and graded split rows', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/edge');
  // The Edge leads with what disagreements RETURN, not who guesses better
  // (changelog 4.2.4).
  await expect(page.getByRole('heading', { name: /what our disagreements are worth/i })).toBeVisible();
  await expect(page.locator('.edge-hero-val').first()).toHaveText(/%/, { timeout: 15000 });
  await expect(page.locator('.edge-row').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('compare: hub renders and a deep link compares three players', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/compare');
  await expect(page.getByRole('heading', { name: /compare any players/i })).toBeVisible();
  await page.goto('/compare/atp/jannik-sinner-vs-alexander-zverev-vs-carlos-alcaraz');
  await expect(page.getByRole('heading', { name: /sinner vs zverev vs alcaraz/i })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.compare-tr').first()).toBeVisible();
  await expect(page.locator('.compare-pair')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('season rewind: headline, bold calls, engines', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/season');
  await expect(page.getByRole('heading', { name: /season, graded/i })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.rewind-hero-val').first()).toHaveText(/%/);
  await expect(page.locator('.rewind-call').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('bracket challenge: renders the whole draw, whatever size it is', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/challenge');
  await expect(page.getByRole('heading', { name: /beat the model's bracket/i })).toBeVisible();
  // Asserting on "one of these is visible" is what let a real regression
  // through: the page used to require a field of exactly 16, so when the
  // projection grew to a full 128 draw it silently fell back to the empty
  // state and this test still passed. Now the draw on file decides the
  // rounds, so when there IS a field the bracket must actually render.
  const rounds = page.locator('.challenge-round');
  const empty = page.locator('.challenge-empty');
  await expect(rounds.first().or(empty.first())).toBeVisible({ timeout: 15000 });
  if (await rounds.count() > 0) {
    // Rounds must halve down to a single champion pick, so the count is
    // log2(field) and the last round has exactly one match.
    const n = await rounds.count();
    expect(n).toBeGreaterThanOrEqual(2);
    await expect(rounds.last().locator('.challenge-match')).toHaveCount(1);
    // First round must be the biggest; a fixed table would flatten this.
    const first = await rounds.first().locator('.challenge-match').count();
    expect(first).toBe(2 ** (n - 1));
  }
  expect(errors).toEqual([]);
});

test('form chart: elo table with movers and tour toggle', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/form');
  await expect(page.getByRole('heading', { name: /actually hot right now/i })).toBeVisible();
  await expect(page.locator('.form-tr:not(.head)').first()).toBeVisible({ timeout: 15000 });
  const firstName = await page.locator('.form-player').first().textContent();
  await page.getByRole('button', { name: 'WTA', exact: true }).click();
  await expect(page.locator('.form-player').first()).not.toHaveText(firstName, { timeout: 15000 });
  expect(errors).toEqual([]);
});

test('event page: graded record, engines, results', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/event/wimbledon');
  await expect(page.getByRole('heading', { name: /wimbledon, graded/i })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.event-hero-val').first()).toHaveText(/%/);
  await expect(page.locator('.event-row').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('today page renders calls or the honest empty state', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/today');
  await expect(page.getByRole('heading', { name: /locked before play/i })).toBeVisible();
  await expect(page.locator('.today-list, .today-empty').first()).toBeVisible({ timeout: 15000 });
  expect(errors).toEqual([]);
});

test('dream brackets: a full draw renders a quarter at a time', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/dream-brackets');

  await expect(page.locator('.bracket-col h6').first()).toBeVisible({ timeout: 20000 });

  // The stage control, found by its options rather than by position, so
  // reordering the list cannot silently retarget this (an index-based
  // assumption already moved the page's default once).
  const selects = page.locator('select.dark-select');
  let stage = null;
  for (let i = 0; i < await selects.count(); i++) {
    const values = await selects.nth(i).locator('option').evaluateAll((os) => os.map((o) => o.value));
    if (values.includes('r64')) { stage = selects.nth(i); break; }
  }
  expect(stage).not.toBeNull();

  // The page lands on the full draw, so that a slam in progress fills the
  // whole bracket rather than throwing away three rounds of the real one.
  await expect(stage).toHaveValue('r64');

  // Small draws must be untouched by segmentation: no tabs, and the columns
  // run straight from the starting round to the champion. Asserted on a stage
  // this test SELECTS rather than on whatever the page happens to open with -
  // that assumption is exactly what broke when the default moved.
  await stage.selectOption('qf');
  await expect(page.locator('.bracket-col h6').first()).toBeVisible({ timeout: 20000 });
  expect(await page.locator('.bracket-view-tab').count()).toBe(0);

  await stage.selectOption('r64');

  // Four quarters and a finals view, not one 4,200px column.
  await expect(page.locator('.bracket-view-tab')).toHaveCount(5);
  // A quarter is a 16-slot bracket: 8 opening matches, five columns ending on
  // the semi-finalist rather than a champion (only one view may crown anyone).
  await expect(page.locator('.bracket-col').first().locator('.bracket-match')).toHaveCount(8);
  await expect(page.locator('.bracket-col h6').last()).toHaveText(/INTO THE SEMIS/i);

  // The closing view is the last EIGHT: four quarter-final matches resolving
  // into the semis, the final and the champion, so it stands as a bracket on
  // its own rather than starting from four names with no visible source.
  await page.locator('.bracket-view-tab').last().click();
  await expect(page.locator('.bracket-col h6').first()).toHaveText(/QUARTER-FINALS/i);
  await expect(page.locator('.bracket-col h6').last()).toHaveText(/CHAMPION/i);
  await expect(page.locator('.bracket-col h6')).toHaveCount(4);
  await expect(page.locator('.bracket-col').first().locator('.bracket-match')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('today: every row carries its start time, and the page says which day it is', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/today');
  await page.waitForSelector('.today-row, .today-empty', { timeout: 20000 });

  // The card is rebuilt through the day and served from a cache, so the page
  // has to name the day it is describing.
  const date = page.locator('.today-date');
  await expect(date).toBeVisible();
  await expect(date).toHaveText(/\w+day, \w+ \d{1,2}, \d{4}/);

  const rows = page.locator('.today-row');
  const n = await rows.count();
  for (let i = 0; i < Math.min(n, 8); i++) {
    // A real clock time, or an honest "time TBD" where the order of play has
    // not been published. Never an invented midnight.
    await expect(rows.nth(i).locator('.today-start')).toHaveText(/^(\d{1,2}:\d{2} (AM|PM)|time TBD)$/);
  }
  expect(errors).toEqual([]);
});

test('today splits the tours into two columns, and every call survives the split', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto('/today');
  await page.waitForSelector('.today-row, .today-empty', { timeout: 20000 });

  // Scoped to the MAIN card. The in-play section below splits the same way, so
  // an unscoped .today-col now matches both and counts four.
  const cols = page.locator('.today-page > .today-cols .today-col');
  const nCols = await cols.count();
  if (nCols === 0) {
    // A one-tour day, or an empty one. The single list is the correct render.
    expect(errors).toEqual([]);
    return;
  }

  expect(nCols).toBe(2);
  await expect(cols.nth(0).locator('.today-col-tour')).toHaveText(/^(ATP|WTA)$/);
  await expect(cols.nth(1).locator('.today-col-tour')).toHaveText(/^(ATP|WTA)$/);

  // Side by side, not stacked: the whole point of the layout.
  const a = await cols.nth(0).boundingBox();
  const b = await cols.nth(1).boundingBox();
  expect(b.x).toBeGreaterThan(a.x + a.width / 2);

  // The heading count and the rows under it agree, and nothing was dropped on
  // the way from the single list into the two columns.
  let total = 0;
  for (let i = 0; i < 2; i++) {
    const claimed = Number((await cols.nth(i).locator('.today-col-n').innerText()).replace(/\D+/g, ''));
    const actual = await cols.nth(i).locator('.today-row').count();
    expect(actual).toBe(claimed);
    total += actual;
  }
  const shown = Number((await page.locator('.today-count').innerText()).replace(/^\D*(\d+).*$/s, '$1'));
  expect(total).toBe(shown);
  // The count above the card describes the card, not the in-play list below.
  expect(total).toBe(await page.locator('.today-page > .today-cols .today-row').count());

  // The tour is the column heading, so it is not repeated on every row.
  await expect(cols.nth(0).locator('.today-meta').first()).not.toHaveText(/^(ATP|WTA)/);

  // The in-play section gets the same treatment: a reader should not meet two
  // different shapes for the same kind of list on one page.
  const inplay = page.locator('.today-inplay');
  if (await inplay.count() > 0) {
    const icols = inplay.locator('.today-col');
    const n = await icols.count();
    // Zero is legitimate: a single-tour set of in-play calls renders as a list.
    if (n > 0) {
      expect(n).toBe(2);
      let iTotal = 0;
      for (let i = 0; i < 2; i++) {
        const claimed = Number((await icols.nth(i).locator('.today-col-n').innerText()).replace(/\D+/g, ''));
        const actual = await icols.nth(i).locator('.today-row').count();
        expect(actual).toBe(claimed);
        iTotal += actual;
      }
      expect(iTotal).toBe(await inplay.locator('.today-row').count());
      const ia = await icols.nth(0).boundingBox();
      const ib = await icols.nth(1).boundingBox();
      expect(ib.x).toBeGreaterThan(ia.x + ia.width / 2);
    }
    // Started calls stay marked as started wherever they are rendered.
    await expect(inplay.locator('.today-row').first()).toHaveClass(/started/);
  }

  // Narrow: one column, headings kept.
  await page.setViewportSize({ width: 700, height: 1000 });
  const na = await cols.nth(0).boundingBox();
  const nb = await cols.nth(1).boundingBox();
  expect(Math.round(nb.x)).toBe(Math.round(na.x));
  expect(errors).toEqual([]);
});

test('a started call stays visible instead of vanishing, on every surface', async ({ page }) => {
  const errors = collectErrors(page);

  // Today's Calls: matches that have begun move to their own section rather
  // than being filtered off the page. From about half past four each
  // afternoon they used to disappear one by one and sit nowhere on the site
  // until overnight grading put them on the Ledger.
  await page.goto('/today');
  await page.waitForSelector('.today-row, .today-empty', { timeout: 20000 });
  const inPlay = page.locator('.today-inplay');
  if (await inPlay.count() > 0) {
    await expect(inPlay.locator('.today-inplay-cap')).toHaveText(/in play, awaiting result/i);
    expect(await inPlay.locator('.today-row').count()).toBeGreaterThan(0);
    // Marked as started, and never carrying a countdown to a match that has
    // already begun. Compared in lower case: the meta line is uppercased in
    // CSS, so innerText comes back "STARTED" - the positive check failed for
    // the wrong reason and the negative one was passing vacuously.
    for (const t of await inPlay.locator('.today-meta').allInnerTexts()) {
      expect(t.toLowerCase()).toContain('started');
      expect(t.toLowerCase()).not.toMatch(/\bin \d/);
    }
  }

  // The home board is today only. It used to filter on "today or later", so a
  // quiet evening filled it with tomorrow's matches under a live heading.
  await page.goto('/');
  await page.waitForSelector('.home-board-card, .home-offseason, .home-board-skel', { timeout: 20000 });
  // Scoped to the board section: the first title on the page belongs to
  // whichever section renders first, and the title-odds section drops out
  // entirely when neither tour has a field projected, which left this
  // reading the edge section's heading in the off-season.
  const title = page.locator('.home-board .home-section-title');
  await expect(title).toHaveText(/happening today|awaiting results|tournament watch/i);
  await expect(title).not.toHaveText(/happening now/i);

  expect(errors).toEqual([]);
});

test('the home plan says why it has nothing, rather than disappearing', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await page.waitForSelector('.home-board-card, .home-offseason, .home-board-skel', { timeout: 20000 });
  await page.waitForTimeout(1200);

  // Three honest states, and the card has to be in one of them or absent for
  // a reason. It used to return null the moment the card thinned below two
  // priced calls, which on any evening dropped the whole block off the page
  // without a word - indistinguishable from a bug.
  const plan = page.locator('.home-plan');
  if (await plan.count() > 0) {
    // Either it explains why it has nothing, or it shows a real figure.
    // Deliberately not pinned to a phrase: this asserted "of $100" and broke
    // the moment the copy read "a $100 budget" instead, which is a test
    // failing on wording rather than on behaviour.
    await expect(plan).toContainText(/card is done|stake nothing|\$\d|\d+%/i);
  }
  expect(errors).toEqual([]);
});

test('every page names one authoritative URL', async ({ page }) => {
  const errors = collectErrors(page);
  // The app shipped with no <link rel="canonical"> at all, while serving
  // several pages under two URLs: /women/track-record was byte-identical to
  // /track-record, title and all, and both were in the sitemap.
  const cases = [
    ['/', '/'],
    ['/women', '/'],
    ['/track-record', '/track-record'],
    ['/women/track-record', '/track-record'],
    ['/women/methodology', '/methodology'],
    ['/women/draw', '/draw'],
    ['/parlay', '/risk'],
    ['/risk', '/risk'],
    // Genuinely a different page: it takes a tour prop and renders WTA.
    ['/women/h2h', '/women/h2h'],
    // A view of a page, not a page. Every utm-tagged share link would
    // otherwise declare itself canonical.
    ['/h2h?surface=clay', '/h2h'],
  ];
  for (const [route, want] of cases) {
    await page.goto(route);
    await page.waitForTimeout(300);
    const tags = page.locator('link[rel="canonical"]');
    // eslint-disable-next-line jest/valid-expect
    expect(await tags.count(), `${route} canonical tag count`).toBe(1);
    const href = await tags.getAttribute('href');
    // eslint-disable-next-line jest/valid-expect
    expect(new URL(href).pathname, `${route} canonical`).toBe(want);
  }

  // And it has to follow client-side navigation, or every page after the
  // first claims the first one's URL.
  await page.goto('/');
  await page.waitForTimeout(300);
  await page.goto('/track-record');
  await page.waitForTimeout(500);
  expect(new URL(await page.locator('link[rel="canonical"]').getAttribute('href')).pathname)
    .toBe('/track-record');

  expect(errors).toEqual([]);
});

test('the Instagram follow appears where it should, and nowhere it should not', async ({ page }) => {
  const errors = collectErrors(page);
  const URL = 'https://www.instagram.com/smash.tennis.simulator/';

  // Site-wide in the footer, so it is always findable without ever being in
  // the way. Every page gets exactly one.
  for (const route of ['/', '/track-record', '/edge', '/model']) {
    await page.goto(route);
    await page.waitForTimeout(400);
    const inline = page.locator('.site-footer a.follow-cta');
    // eslint-disable-next-line jest/valid-expect
    expect(await inline.count(), `${route} footer follow`).toBe(1);
    await expect(inline).toHaveAttribute('href', URL);
    // A new tab that cannot reach back through window.opener, and no referrer.
    await expect(inline).toHaveAttribute('rel', /noopener/);
    await expect(inline).toHaveAttribute('rel', /noreferrer/);
    // And never a free-floating banner. A band is allowed, but only inside a
    // surface that earns it: the combined subscribe highlight, or Today's own
    // placement under the record. Anything else means the follow has started
    // interrupting the page rather than sitting at the end of it.
    const bands = page.locator('a.follow-cta.band');
    for (let i = 0; i < await bands.count(); i++) {
      const housed = await bands.nth(i).evaluate(
        (el) => !!el.closest('.digest-band, .today-follow')
      );
      // eslint-disable-next-line jest/valid-expect
      expect(housed, `${route} has a loose follow band`).toBe(true);
    }
  }

  // The two pages that HAVE just delivered something get the band as well.
  for (const route of ['/today', '/risk']) {
    await page.goto(route);
    await page.waitForSelector('.today-row, .stake-plan, .today-empty, .parlay-empty', { timeout: 20000 });
    await page.waitForTimeout(600);
    const band = page.locator('a.follow-cta.band');
    if (await band.count() > 0) {
      await expect(band.first()).toHaveAttribute('href', URL);
      await expect(band.first()).toContainText(/instagram/i);
    }
  }

  expect(errors).toEqual([]);
});
