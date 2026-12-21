import { test, expect } from '@playwright/test';
import { USERNAME, PASSWORD } from './helpers';

test('login สำเร็จ → ไปหน้า dashboard', async ({ page }) => {
  await page.goto('/login');
  await page.fill('input[name="username"]', USERNAME);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard', { timeout: 15000 });
  const token = await page.evaluate(() => localStorage.getItem('acc_token'));
  expect(token).toBeTruthy();
});

test('รหัสผิด → อยู่หน้า login และไม่ได้ token', async ({ page }) => {
  await page.goto('/login');
  await page.fill('input[name="username"]', USERNAME);
  await page.fill('input[type="password"]', 'wrong-password');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem('acc_token'))).toBeNull();
});

test('ยังไม่ login เข้าหน้าในระบบ → ถูกส่งไปหน้า login', async ({ page }) => {
  await page.goto('/documents/billing-notes');
  await expect(page).toHaveURL(/\/login/, { timeout: 8000 });
});
