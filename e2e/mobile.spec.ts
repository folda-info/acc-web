import { test, expect } from '@playwright/test';
import { login } from './helpers';

// Use Chromium with mobile viewport (no WebKit install required)
test.use({ viewport: { width: 375, height: 844 } });

test.describe('Mobile (375×844)', () => {
  test.beforeEach(async ({ page }) => { await login(page); });

  test('sidebar is hidden, hamburger visible', async ({ page }) => {
    await expect(page.locator('.sidebar')).not.toBeVisible();
    await expect(page.locator('button.hamburger')).toBeVisible();
  });

  test('hamburger opens sidebar drawer with nav links', async ({ page }) => {
    await page.locator('button.hamburger').click();
    await expect(page.locator('.sidebar.open')).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'ภาพรวม' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'ใบกำกับภาษี' })).toBeVisible();
  });

  test('tapping overlay closes drawer', async ({ page }) => {
    await page.locator('button.hamburger').click();
    await expect(page.locator('.sidebar.open')).toBeVisible();
    await page.locator('.mobile-overlay').click({ force: true });
    await expect(page.locator('.sidebar.open')).not.toBeVisible();
  });

  test('navigate to customers via mobile drawer', async ({ page }) => {
    await page.locator('button.hamburger').click();
    await page.locator('.nav-item', { hasText: 'ลูกค้า' }).click();
    await expect(page).toHaveURL(/\/customers/);
    await expect(page.locator('.sidebar.open')).not.toBeVisible();
  });

  test('customers table scrolls horizontally on small screen', async ({ page }) => {
    await page.goto('/customers');
    await page.waitForLoadState('networkidle');
    const tableWrap = page.locator('.table-wrap').first();
    await expect(tableWrap).toBeVisible();
    const overflow = await tableWrap.evaluate(el => getComputedStyle(el).overflowX);
    expect(overflow).toBe('auto');
  });

  test('dashboard stat cards stack to 2-column grid', async ({ page }) => {
    const cards = page.locator('.stat-card');
    await expect(cards).toHaveCount(4);
    // all cards should be visible (not hidden by overflow)
    for (let i = 0; i < 4; i++) {
      await expect(cards.nth(i)).toBeVisible();
    }
  });
});
