import { test, expect } from '@playwright/test';
import { login, USERNAME, PASSWORD } from './helpers';

test.describe('Auth', () => {
  test('redirect to /login when not authenticated', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('login page renders form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('input[name="username"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });

  test('wrong password shows error', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[name="username"]', USERNAME);
    await page.fill('input[type="password"]', 'wrongpass');
    await page.click('button[type="submit"]');
    await expect(page.locator('.error-msg, [class*="error"]')).toBeVisible({ timeout: 5000 });
    await expect(page).toHaveURL(/\/login/);
  });

  test('successful login redirects to dashboard', async ({ page }) => {
    await login(page);
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.locator('.stat-card').first()).toBeVisible();
  });

  test('logout returns to login page', async ({ page }) => {
    await login(page);
    const logoutBtn = page.locator('button', { hasText: /ออกจากระบบ|logout/i });
    await logoutBtn.click();
    await expect(page).toHaveURL(/\/login/, { timeout: 5000 });
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('password eye-toggle reveals password', async ({ page }) => {
    await page.goto('/login');
    const pwInput = page.locator('input[name="password"]');
    await pwInput.fill('secret123');
    await expect(pwInput).toHaveAttribute('type', 'password');
    await page.locator('.eye-btn').click();
    await expect(pwInput).toHaveAttribute('type', 'text');
  });
});
