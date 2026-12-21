import { Page } from '@playwright/test';
import { readFileSync } from 'fs';

export const BASE     = 'http://localhost:4201';
export const API      = 'http://localhost:3003/api';
export const USERNAME = 'saksit2013';
export const PASSWORD = 'Admin1234';

export async function login(page: Page) {
  await page.goto('/login');
  await page.fill('input[name="username"]', USERNAME);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard', { waitUntil: 'networkidle', timeout: 15000 });
}

export function savedToken(): string {
  const state = JSON.parse(readFileSync('e2e/.auth/user.json', 'utf8'));
  return state.origins?.[0]?.localStorage?.find((x: any) => x.name === 'acc_token')?.value ?? '';
}
