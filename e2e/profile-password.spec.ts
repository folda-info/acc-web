import { test, expect } from '@playwright/test';
import { API } from './helpers';
import { createRequire } from 'module';
import { resolve } from 'path';
import { dbPool, apiEnv } from './seed';

const signer = createRequire(resolve(process.cwd(), '../acc-api/package.json'))('fast-jwt')
  .createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 600_000 });
const pool = dbPool();
const uname = `e2e_pw_${Date.now()}`;
const PW1 = 'Start1234';
const PW2 = 'Changed5678';
let userId = '';

async function post(path: string, body: unknown, token?: string) {
  const r = await fetch(`${API}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

test.beforeAll(async () => {
  const admin = signer({ id: '00000000-0000-0000-0000-000000000000', username: 'e2e_admin', role: 'ADMIN' });
  const r = await post('/auth/users', { username: uname, password: PW1, role: 'STAFF' }, admin);
  expect(r.status).toBe(201);
  userId = r.body.id;
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM "User" WHERE id = $1`, [userId]);
  await pool.end();
});

test('เปลี่ยนรหัสผ่านเองที่หน้าโปรไฟล์ · รหัสเดิมผิดเปลี่ยนไม่ได้', async ({ browser }) => {
  const token = (await post('/auth/login', { username: uname, password: PW1 })).body.token;
  expect((await post('/auth/change-password', { currentPassword: 'wrong', newPassword: PW2 }, token)).status).toBe(400);
  expect((await post('/auth/change-password', { currentPassword: PW1, newPassword: 'short' }, token)).status).toBe(400);

  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({ baseURL,
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] } });
  const p = await ctx.newPage();
  await p.goto('/profile');
  const btn = p.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' });
  await p.fill('input[name="pwCurrent"]', PW1);
  await p.fill('input[name="pwNext"]', PW2);
  await p.fill('input[name="pwConfirm"]', PW2 + 'x');
  await expect(p.locator('.pw-hint')).toHaveText('ยืนยันรหัสผ่านไม่ตรงกัน');
  await expect(btn).toBeDisabled();
  await p.fill('input[name="pwConfirm"]', PW2);
  await btn.click();
  await expect(p.locator('input[name="pwCurrent"]')).toHaveValue('');
  await p.close();

  expect((await post('/auth/login', { username: uname, password: PW1 })).status).toBe(401);
  expect((await post('/auth/login', { username: uname, password: PW2 })).status).toBe(200);
});
