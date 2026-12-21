import { test, expect } from '@playwright/test';
import { seedWhtPayment } from './seed';

test.describe('WHT 50 ทวิ รับ — บันทึกเลขที่', () => {
  let seed: Awaited<ReturnType<typeof seedWhtPayment>> | null = null;
  test.beforeAll(async () => { seed = await seedWhtPayment(`E2E WHT หน้า50ทวิ ${Date.now()}`); });
  test.afterAll(async () => { await seed?.cleanup(); });

  test('รับชำระที่ใบแจ้งหนี้พร้อมหัก ณ ที่จ่าย ขึ้นในรายการ (แสดงเลขใบกำกับ)', async ({ page }) => {
    await expect(page.locator('table.data-table tbody tr', { hasText: seed!.taxNumber })).toContainText('300.00');
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/documents/wht');
    await page.waitForLoadState('networkidle');
  });

  test('page header renders', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('50 ทวิ รับ');
  });

  test('year tabs render with BE years', async ({ page }) => {
    await expect(page.locator('h1')).toBeVisible({ timeout: 8000 });
    const tabs = page.locator('.toolbar .year-tabs .tab-btn');
    await expect(tabs.first()).toBeVisible();
    const activeTab = page.locator('.toolbar .year-tabs .tab-btn.active');
    await expect(activeTab).toBeVisible();
    const yearText = await activeTab.innerText();
    const currentBE = new Date().getFullYear() + 543;
    expect(parseInt(yearText)).toBe(currentBE);
  });

  test('when records exist — 4 stat cards shown', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    await expect(page.locator('.summary-cards .stat-card')).toHaveCount(4);
    await expect(page.locator('.stat-label', { hasText: 'ใบกำกับภาษีทั้งหมด' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'มูลค่าฐานภาษีรวม' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'ภาษีถูกหักรวม' })).toBeVisible();
    await expect(page.locator('.stat-label', { hasText: 'รอกรอกเลขที่ 50 ทวิ' })).toBeVisible();
  });

  test('when records exist — filter status tabs render', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    const filterTabs = page.locator('.filter-status-tabs .status-tab');
    await expect(filterTabs.first()).toBeVisible();
  });

  test('when records exist — data table renders with correct columns', async ({ page }) => {
    const hasRecords = await page.locator('.summary-cards').count();
    if (!hasRecords) { test.skip(); return; }
    const headers = page.locator('table.data-table thead th');
    await expect(headers).not.toHaveCount(0);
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
    await expect(page.locator('.empty-title')).toBeVisible();
  });

  test('switching year tab reloads', async ({ page }) => {
    const tabs = page.locator('.toolbar .year-tabs .tab-btn');
    const count = await tabs.count();
    if (count < 2) { test.skip(); return; }
    await tabs.nth(0).click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.toolbar .year-tabs .tab-btn.active')).toBeVisible();
  });
});
