// The Dec 2026 tranche: the staking page is retired, the record strip
// is permanent, the title race has its own page, and every graded day
// has a stable URL. These tests pin the shape of that settlement
// against the real bundle.
const { test, expect } = require('@playwright/test');

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('the retired staking URLs land on the ledger', async ({ page }) => {
  const errors = collectErrors(page);
  for (const path of ['/risk', '/parlay']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/track-record$/);
    await expect(page.getByRole('heading', { name: /every call, graded/i })).toBeVisible({ timeout: 15000 });
  }
  expect(errors).toEqual([]);
});

test('Title Odds sits in the Today nav, once, and the Risk Lab is gone', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  // Scoped to the desktop nav: "Today" also names a mobile tab-bar item.
  await page.locator('.nav-pillar-btn', { hasText: 'Today' }).first().click();
  const items = await page.locator('.nav-pillar-menu').first().locator('a').allInnerTexts();
  const names = items.map((t) => t.trim());
  expect(names.filter((t) => /title odds/i.test(t))).toHaveLength(1);
  expect(names).not.toContain('Risk Lab');
  expect(names.findIndex((t) => /title odds/i.test(t))).toBeGreaterThan(names.findIndex((t) => /today/i.test(t)));

  await page.locator('.nav-pillar-menu').getByRole('link', { name: /title odds/i }).click();
  await expect(page).toHaveURL(/\/title-odds$/);
  await expect(page.getByRole('heading', { name: /australian open/i })).toBeVisible({ timeout: 15000 });
  expect(errors).toEqual([]);
});

test('the record strip rides on the home page and the ledger', async ({ page }) => {
  const errors = collectErrors(page);
  for (const path of ['/', '/track-record']) {
    await page.goto(path);
    const strip = page.locator('.record-strip');
    await expect(strip).toBeVisible({ timeout: 15000 });
    await expect(strip).toContainText(/of [\d,]+ calls/i);
    await expect(strip).toContainText(/log loss/i);
    await expect(strip.getByRole('link', { name: /full ledger/i })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('a graded day answers at its stable URL', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/track-record/day/2026-11-28');
  await expect(page.getByRole('heading', { name: /nov 28, 2026/i })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.td-stamp').first()).toHaveText(/called it/i);
  await expect(page.locator('.td-sub')).toContainText(/running record after this day/i);
  expect(errors).toEqual([]);
});
