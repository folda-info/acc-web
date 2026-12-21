import { test, expect } from '@playwright/test';

test.describe('VAT Page (ภ.พ.30 Calendar)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/vat');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders with ภ.พ.30', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ภ.พ.30');
  });

  test('year selector shows current BE year buttons', async ({ page }) => {
    const yearBtns = page.locator('.year-selector .year-btn');
    await expect(yearBtns.first()).toBeVisible();
    const activeYear = page.locator('.year-selector .year-btn.active');
    await expect(activeYear).toBeVisible();
    const yearText = await activeYear.innerText();
    const currentBE = new Date().getFullYear() + 543;
    expect(parseInt(yearText)).toBe(currentBE);
  });

  test('12-month grid renders with 12 cards', async ({ page }) => {
    const cards = page.locator('.month-grid .month-card');
    await expect(cards).toHaveCount(12);
  });

  test('each card shows month label and vat amount', async ({ page }) => {
    const firstCard = page.locator('.month-grid .month-card').first();
    await expect(firstCard).toBeVisible({ timeout: 8000 });
    await expect(firstCard.locator('.mc-month')).toBeVisible();
    await expect(firstCard.locator('.mc-vat')).toBeVisible();
    await expect(firstCard.locator('.mc-docs')).toBeVisible();
  });

  test('each card has a status badge (ปิดแล้ว/รอปิด/ยังไม่ปิด)', async ({ page }) => {
    const firstCard = page.locator('.month-grid .month-card').first();
    await expect(firstCard).toBeVisible({ timeout: 8000 });
    const badge = firstCard.locator('.mc-badge');
    await expect(badge).toBeVisible();
    const badgeText = await badge.innerText();
    expect(['ปิดแล้ว', 'รอปิด', 'ยังไม่ปิด']).toContain(badgeText.trim());
  });

  test('clicking a past card opens detail panel', async ({ page }) => {
    // click first non-future card
    const cards = page.locator('.month-grid .month-card:not(.future)');
    const count = await cards.count();
    if (count === 0) { test.skip(); return; }
    await cards.first().click();
    await expect(page.locator('.detail-panel')).toBeVisible({ timeout: 8000 });
  });

  test('detail panel shows 4 stat cards after selection', async ({ page }) => {
    const cards = page.locator('.month-grid .month-card:not(.future)');
    if (await cards.count() === 0) { test.skip(); return; }
    await cards.first().click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.detail-panel .stat-card')).toHaveCount(4);
  });

  test('detail panel shows correct stat labels', async ({ page }) => {
    const cards = page.locator('.month-grid .month-card:not(.future)');
    if (await cards.count() === 0) { test.skip(); return; }
    await cards.first().click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.detail-panel .stat-card').first()).toBeVisible({ timeout: 8000 });
    const labels = page.locator('.detail-panel .stat-label');
    await expect(labels.nth(0)).toContainText('เอกสาร');
    await expect(labels.nth(1)).toContainText('VAT Output');
    await expect(labels.nth(2)).toContainText('VAT Input');
    await expect(labels.nth(3)).toContainText('ภาษีต้องชำระ');
  });

  test('open period shows close button, cancel via confirm-dialog works', async ({ page }) => {
    const openCard = page.locator('.month-grid .month-card.has-docs, .month-grid .month-card:not(.closed):not(.future)').first();
    if (await openCard.count() === 0) { test.skip(); return; }
    await openCard.click();
    await page.waitForLoadState('networkidle');

    const badge = page.locator('.detail-panel .badge');
    const badgeText = await badge.first().innerText();
    if (!badgeText.includes('เปิดอยู่')) { test.skip(); return; }

    const closeBtn = page.locator('.close-panel .btn-danger');
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();

    await expect(page.locator('.cd-box')).toBeVisible({ timeout: 5000 });
    await page.locator('.cd-cancel').click();
    await expect(page.locator('.cd-box')).not.toBeVisible();
  });

  test('empty period (0 docs) shows no-docs message and close button enabled', async ({ page }) => {
    const emptyCard = page.locator('.month-grid .month-card:not(.closed):not(.future):not(.has-docs)').first();
    if (await emptyCard.count() === 0) { test.skip(); return; }
    await emptyCard.click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.empty-docs')).toBeVisible({ timeout: 5000 });
    const closeBtn = page.locator('.close-panel .btn-danger');
    await expect(closeBtn).toBeVisible();
    await expect(closeBtn).not.toBeDisabled();
  });

  test('period with docs shows export CSV and PDF buttons', async ({ page }) => {
    const closedCard = page.locator('.month-grid .month-card.closed').first();
    if (await closedCard.count() === 0) { test.skip(); return; }
    await closedCard.click();
    await page.waitForLoadState('networkidle');
    const exportSection = page.locator('.export-section');
    if (await exportSection.count() === 0) { test.skip(); return; }
    await expect(page.locator('.export-section button', { hasText: 'Export CSV' })).toBeVisible();
    await expect(page.locator('.export-section button', { hasText: 'PDF' })).toBeVisible();
  });

  test('switching year reloads calendar', async ({ page }) => {
    const yearBtns = page.locator('.year-selector .year-btn');
    const count = await yearBtns.count();
    if (count < 2) { test.skip(); return; }
    await yearBtns.nth(0).click();
    await expect(page.locator('.month-grid .month-card')).toHaveCount(12, { timeout: 8000 });
  });
});
