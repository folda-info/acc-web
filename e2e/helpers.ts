import { Page } from '@playwright/test';

export const BASE     = 'http://localhost:4201';
export const API      = 'http://localhost:3003/api';
export const USERNAME = 'saksit2013';
export const PASSWORD = 'Admin1234';

export async function login(page: Page) {
  await page.goto('/login');
  await page.fill('input[name="username"]', USERNAME);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard', { timeout: 8000 });
}
