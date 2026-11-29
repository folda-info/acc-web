import { test, expect } from '@playwright/test';
import { login } from './helpers';

const TEST_COMPANY = `บริษัท E2E ทดสอบ ${Date.now()}`;

test.describe('Customers', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await page.goto('/customers');
    await page.waitForLoadState('networkidle');
  });

  test('page header and add button render', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ลูกค้า');
    await expect(page.locator('button.btn-primary')).toContainText('เพิ่มลูกค้า');
  });

  test('customers table renders', async ({ page }) => {
    await expect(page.locator('.data-table')).toBeVisible();
    const headers = page.locator('.data-table thead th');
    await expect(headers.nth(0)).toContainText('ชื่อบริษัท');
    await expect(headers.nth(1)).toContainText('เลขผู้เสียภาษี');
  });

  test('add form toggles on/off', async ({ page }) => {
    await expect(page.locator('.form-panel')).not.toBeVisible();
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    await page.locator('button', { hasText: 'ยกเลิก' }).first().click();
    await expect(page.locator('.form-panel')).not.toBeVisible();
  });

  test('add new customer', async ({ page }) => {
    await page.locator('button.btn-primary').click();
    await page.fill('input[name="name"]', TEST_COMPANY);
    await page.fill('input[name="taxId"]', '0105567890001');
    await page.fill('input[name="phone"]', '02-000-1234');
    await page.fill('input[name="email"]', 'e2e@test.com');
    await page.locator('.form-actions .btn-primary').click();
    // form closes after save
    await expect(page.locator('.form-panel')).not.toBeVisible({ timeout: 8000 });
    // new customer appears in table
    await expect(page.locator('.data-table')).toContainText(TEST_COMPANY);
  });

  test('submit without name shows snackbar error', async ({ page }) => {
    await page.locator('button.btn-primary').click();
    await page.locator('.form-actions .btn-primary').click();
    // snackbar should appear
    await expect(page.locator('snack-bar-container, .mat-mdc-snack-bar-container')).toBeVisible({ timeout: 5000 });
  });
});
