import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, existsSync } from 'fs';

function savedTokenStillValid(path: string): boolean {
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    const token = state.origins?.[0]?.localStorage?.find((x: any) => x.name === 'acc_token')?.value;
    if (!token) return false;
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return payload.exp * 1000 > Date.now() + 300_000; // valid ≥ 5 more minutes
  } catch {
    return false;
  }
}

export default async function globalSetup() {
  mkdirSync('e2e/.auth', { recursive: true });
  if (existsSync('e2e/.auth/user.json') && savedTokenStillValid('e2e/.auth/user.json')) {
    return; // token still valid — skip login to avoid hitting rate limit
  }
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${process.env['E2E_BASE'] ?? 'http://localhost:4201'}/login`);
  await page.fill('input[name="username"]', 'saksit2013');
  await page.fill('input[type="password"]', 'Admin1234');
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard', { waitUntil: 'networkidle', timeout: 15000 });
  await context.storageState({ path: 'e2e/.auth/user.json' });
  await browser.close();
}
