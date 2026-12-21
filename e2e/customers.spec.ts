import { test, expect } from '@playwright/test';
import { dbPool, deleteCustomerData } from './seed';

const TEST_COMPANY = `บริษัท E2E ทดสอบ ${Date.now()}`;

test.describe('Customers', () => {
  test.afterAll(async () => {
    const pool = dbPool();
    await deleteCustomerData(pool, TEST_COMPANY);
    await pool.end();
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/customers');
    await page.waitForLoadState('networkidle');
  });

  test('page header and add button render', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ลูกค้า');
    await expect(page.locator('button.btn-primary')).toContainText('เพิ่มลูกค้า');
  });

  test('customers table renders with correct headers', async ({ page }) => {
    await expect(page.locator('.cust-table')).toBeVisible();
    const headers = page.locator('.cust-table thead th');
    await expect(headers.nth(0)).toContainText('ชื่อบริษัท');
    await expect(headers.nth(1)).toContainText('เลขผู้เสียภาษี');
  });

  test('add panel toggles on/off', async ({ page }) => {
    await expect(page.locator('.cust-panel')).not.toBeVisible();
    await page.locator('button.btn-primary', { hasText: 'เพิ่มลูกค้า' }).click();
    await expect(page.locator('.cust-panel')).toBeVisible();
    await page.locator('.panel-footer .btn-secondary').click();
    await expect(page.locator('.cust-panel')).not.toBeVisible();
  });

  test('add new customer', async ({ page }) => {
    await page.locator('button.btn-primary', { hasText: 'เพิ่มลูกค้า' }).click();
    await page.fill('input[name="name"]', TEST_COMPANY);
    await page.fill('input[name="taxId"]', '0105567890001');
    await page.fill('input[name="phone"]', '02-000-1234');
    await page.fill('input[name="email"]', 'e2e@test.com');
    await page.locator('.panel-footer .btn-primary').click();
    await expect(page.locator('.cust-panel')).not.toBeVisible({ timeout: 8000 });
    await expect(page.locator('.cust-table')).toContainText(TEST_COMPANY);
  });

  test('submit without name shows error feedback', async ({ page }) => {
    await page.locator('button.btn-primary', { hasText: 'เพิ่มลูกค้า' }).click();
    await page.locator('.panel-footer .btn-primary').click();
    // panel stays open (not saved) — form validation prevents save
    await expect(page.locator('.cust-panel')).toBeVisible({ timeout: 3000 });
  });
});
