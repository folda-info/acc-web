import { test, expect } from '@playwright/test';
import { login } from './helpers';

test.describe('Dashboard', () => {
  test.beforeEach(async ({ page }) => { await login(page); });

  test('shows 4 stat cards', async ({ page }) => {
    const cards = page.locator('.stat-card');
    await expect(cards).toHaveCount(4);
  });

  test('stat card labels are correct', async ({ page }) => {
    const labels = page.locator('.stat-label');
    await expect(labels.nth(0)).toContainText('ลูกค้า');
    await expect(labels.nth(1)).toContainText('เอกสาร');
    await expect(labels.nth(2)).toContainText('VAT');
    await expect(labels.nth(3)).toContainText('ค้างรับ');
  });

  test('recent docs section renders', async ({ page }) => {
    const section = page.locator('.section-card');
    await expect(section).toBeVisible();
    await expect(section).toContainText('เอกสารล่าสุด');
  });

  test('sidebar nav links visible', async ({ page }) => {
    await expect(page.locator('.nav-item', { hasText: 'ภาพรวม' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'ใบกำกับภาษี' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'ลูกค้า' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'VAT' })).toBeVisible();
  });

  test('user name shown in top bar', async ({ page }) => {
    await expect(page.locator('.user-name')).toBeVisible();
  });

  test('ดูทั้งหมด link navigates to documents', async ({ page }) => {
    await page.locator('a', { hasText: 'ดูทั้งหมด' }).click();
    await expect(page).toHaveURL(/\/documents/);
  });
});
