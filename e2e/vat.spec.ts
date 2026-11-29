import { test, expect } from '@playwright/test';
import { login } from './helpers';

test.describe('VAT Page', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await page.goto('/vat');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ภ.พ.30');
  });

  test('month input shows current period', async ({ page }) => {
    const input = page.locator('input[type="month"]');
    await expect(input).toBeVisible();
    const val = await input.inputValue();
    const currentPeriod = new Date().toISOString().slice(0, 7);
    expect(val).toBe(currentPeriod);
  });

  test('4 stat cards load for current period', async ({ page }) => {
    await expect(page.locator('.stat-card')).toHaveCount(4);
    await expect(page.locator('.stat-label', { hasText: 'VAT Output' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'VAT Input' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'ภาษีต้องชำระ' })).toBeVisible();
  });

  test('period status badge visible', async ({ page }) => {
    // should show either เปิดอยู่ or ปิดแล้ว
    const badge = page.locator('.close-panel .badge');
    await expect(badge).toBeVisible();
    const text = await badge.innerText();
    expect(['เปิดอยู่', 'ปิดแล้ว']).toContain(text.trim());
  });

  test('changing period reloads data', async ({ page }) => {
    const input = page.locator('input[type="month"]');
    // go to previous month
    const prev = new Date();
    prev.setMonth(prev.getMonth() - 1);
    const prevPeriod = prev.toISOString().slice(0, 7);
    await input.fill(prevPeriod);
    await input.dispatchEvent('change');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.stat-card')).toHaveCount(4);
  });

  test('close period shows inline confirm, cancel works', async ({ page }) => {
    // only test if period is OPEN
    const badge = page.locator('.close-panel .badge');
    const badgeText = await badge.innerText();
    if (badgeText.trim() !== 'เปิดอยู่') {
      test.skip();
      return;
    }
    const closeBtn = page.locator('button.btn-danger').first();
    await closeBtn.click();
    // confirm row should appear
    await expect(page.locator('.confirm-text')).toBeVisible();
    // click cancel
    await page.locator('button', { hasText: 'ยกเลิก' }).last().click();
    await expect(page.locator('.confirm-text')).not.toBeVisible();
  });

  test('reload button works', async ({ page }) => {
    const reloadBtn = page.locator('button', { hasText: 'โหลดใหม่' });
    await reloadBtn.click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.stat-card')).toHaveCount(4);
  });

  test('export CSV button visible when period has documents', async ({ page }) => {
    const countText = await page.locator('.stat-card').first().locator('.stat-value').innerText();
    if (parseInt(countText) === 0) {
      test.skip(); // no docs in current period
      return;
    }
    await expect(page.locator('.export-section')).toBeVisible();
    await expect(page.locator('button', { hasText: 'Export CSV' })).toBeVisible();
    // table should have as many rows as documentCount
    const rows = page.locator('.vat-table tbody tr');
    await expect(rows).toHaveCount(parseInt(countText));
  });
});
