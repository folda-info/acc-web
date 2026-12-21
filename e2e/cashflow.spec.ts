import { test, expect } from '@playwright/test';
import { seedWhtPayment } from './seed';

test.describe('Cashflow — P&L', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/cashflow/pnl');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders กำไร-ขาดทุน', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('กำไร-ขาดทุน');
  });

  test('year select shows current BE year', async ({ page }) => {
    const select = page.locator('select.year-select');
    await expect(select).toBeVisible();
    const selected = await select.inputValue();
    expect(parseInt(selected)).toBe(new Date().getFullYear());
  });

  test('4 summary cards render', async ({ page }) => {
    await expect(page.locator('.sum-grid .sum-card')).toHaveCount(4);
    await expect(page.locator('.sum-label', { hasText: 'รายได้รวม' })).toBeVisible();
    await expect(page.locator('.sum-label', { hasText: 'รายจ่ายรวม' })).toBeVisible();
    await expect(page.locator('.sum-label').filter({ hasText: /กำไร|ขาดทุน/ }).first()).toBeVisible();
    await expect(page.locator('.sum-label', { hasText: 'ภ.ง.ด.50' })).toBeVisible();
  });

  test('expense breakdown section renders', async ({ page }) => {
    await expect(page.locator('.section-card h2', { hasText: 'รายจ่ายแยกตามหมวด' })).toBeVisible();
  });

  test('tax calendar section renders', async ({ page }) => {
    await expect(page.locator('.section-card h2').filter({ hasText: 'กำหนดยื่นภาษี' })).toBeVisible();
    await expect(page.locator('.tax-badge', { hasText: 'ภ.พ.30' })).toBeVisible();
    await expect(page.locator('.tax-badge', { hasText: 'ภ.ง.ด.50' })).toBeVisible();
  });

  test('changing year select reloads data', async ({ page }) => {
    const select = page.locator('select.year-select');
    const currentYear = new Date().getFullYear();
    await select.selectOption(String(currentYear - 1));
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.sum-grid .sum-card')).toHaveCount(4);
  });
});

test.describe('Cashflow — WHT Received (50 ทวิ รับ)', () => {
  let seed: Awaited<ReturnType<typeof seedWhtPayment>> | null = null;
  test.beforeAll(async () => { seed = await seedWhtPayment(`E2E WHT cashflow ${Date.now()}`); });
  test.afterAll(async () => { await seed?.cleanup(); });

  test('รับชำระที่ใบแจ้งหนี้พร้อมหัก ณ ที่จ่าย ขึ้นในรายงาน', async ({ page }) => {
    await expect(page.locator('table.data-table tbody tr', { hasText: seed!.taxNumber })).toContainText('300');
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/cashflow/wht-received');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders 50 ทวิ รับ', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('50 ทวิ รับ');
  });

  test('year tabs render', async ({ page }) => {
    const tabs = page.locator('.toolbar .year-tabs .tab-btn');
    await expect(tabs.first()).toBeVisible();
    await expect(page.locator('.toolbar .year-tabs .tab-btn.active')).toBeVisible();
  });

  test('when records exist — 3 stat cards shown', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    await expect(page.locator('.summary-cards .stat-card')).toHaveCount(3);
    await expect(page.locator('.stat-label', { hasText: 'ใบกำกับภาษีทั้งหมด' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'มูลค่าฐานภาษีรวม' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'ภาษีถูกหักรวม' })).toBeVisible();
  });

  test('when records exist — table headers correct', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    const headers = page.locator('table.data-table thead th');
    await expect(headers).not.toHaveCount(0);
    await expect(page.locator('th', { hasText: 'เลขที่ใบกำกับภาษี' })).toBeVisible();
    await expect(page.locator('th', { hasText: 'WHT %' })).toBeVisible();
  });

  test('when records exist — Export CSV button visible', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    await expect(page.locator('button', { hasText: 'Export CSV' })).toBeVisible();
  });

  test('when no records — empty state shown', async ({ page }) => {
    const isEmpty = await page.locator('.empty-state').count();
    if (!isEmpty) { test.skip(); return; }
    await expect(page.locator('.empty-state')).toBeVisible();
  });
});

test.describe('Cashflow — WHT Report (ภ.ง.ด. จ่าย)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/cashflow/wht');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders ภ.ง.ด.', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ภ.ง.ด.');
  });

  test('when periods exist — period card renders', async ({ page }) => {
    const hasPeriods = await page.locator('.period-card').count();
    if (!hasPeriods) { test.skip(); return; }
    await expect(page.locator('.period-label').first()).toBeVisible();
    await expect(page.locator('.period-count').first()).toBeVisible();
    await expect(page.locator('.period-total').first()).toBeVisible();
  });

  test('when periods exist — badge shows ยื่นแล้ว or รอยื่น', async ({ page }) => {
    const hasPeriods = await page.locator('.period-card').count();
    if (!hasPeriods) { test.skip(); return; }
    const badge = page.locator('.period-card .badge').first();
    await expect(badge).toBeVisible();
    const badgeText = await badge.innerText();
    expect(badgeText).toMatch(/ยื่นแล้ว|รอยื่น/);
  });

  test('when pending period exists — filing form opens and cancels', async ({ page }) => {
    const pendingBtn = page.locator('button', { hasText: 'บันทึกยื่น ภ.ง.ด.' }).first();
    if (await pendingBtn.count() === 0) { test.skip(); return; }
    await pendingBtn.click();
    await expect(page.locator('.filing-form')).toBeVisible({ timeout: 5000 });
    await page.locator('.filing-form button', { hasText: 'ยกเลิก' }).click();
    await expect(page.locator('.filing-form')).not.toBeVisible();
  });

  test('when periods exist — CSV button visible per period', async ({ page }) => {
    const hasPeriods = await page.locator('.period-card').count();
    if (!hasPeriods) { test.skip(); return; }
    await expect(page.locator('button', { hasText: 'CSV' }).first()).toBeVisible();
  });

  test('when no periods — empty state shown', async ({ page }) => {
    const isEmpty = await page.locator('.empty-row').count();
    if (!isEmpty) { test.skip(); return; }
    await expect(page.locator('.empty-row')).toContainText('ไม่มีรายการหัก ณ ที่จ่าย');
  });
});
