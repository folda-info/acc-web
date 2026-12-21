import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken } from './seed';

const pool = dbPool();
let token = '';
let original: Record<string, any> = {};
const startedAt = new Date();
const SHOT = process.env.E2E_SHOT_DIR;

async function pageAs(browser: Browser, t: string, width = 1400): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL, viewport: { width, height: 900 },
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: t }] }] },
  });
  return ctx.newPage();
}

async function put(body: unknown, t = token) {
  const r = await fetch(`${API}/company`, {
    method: 'PUT', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.status;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  original = (await pool.query(`SELECT * FROM "Company" LIMIT 1`)).rows[0];
});

test.afterAll(async () => {
  const cols = ['updatedById', 'name', 'nameEn', 'address', 'addressLine', 'subDistrict', 'district', 'province', 'zipCode', 'addressEn',
    'taxId', 'vatId', 'branch', 'phone', 'email', 'website', 'bankName', 'bankBranch', 'bankAccountNumber', 'bankAccountName'];
  await pool.query(`DELETE FROM "AuditLog" WHERE "tableName" = 'Company' AND timestamp >= $1`, [startedAt]);
  await pool.query(`UPDATE "Company" SET ${cols.map((c, i) => `"${c}" = $${i + 2}`).join(', ')} WHERE id = $1`,
    [original.id, ...cols.map(c => original[c])]);
  await pool.end();
});

test('โหลดข้อมูลครบทุกช่อง รวมบัญชีรับเงิน · ตัวอย่างหัวเอกสารตรงกับฟอร์ม', async ({ browser }) => {
  const p = await pageAs(browser, token);
  await p.goto('/settings/company');
  await expect(p.locator('input[name="name"]')).toHaveValue(original.name);
  await expect(p.locator('input[name="taxId"]')).toHaveValue(original.taxId);
  await expect(p.locator('input[name="bankName"]')).toHaveValue(original.bankName ?? '');
  await expect(p.locator('input[name="bankAccountNumber"]')).toHaveValue(original.bankAccountNumber ?? '');
  await expect(p.locator('.co-paper').first()).toContainText(original.name);
  await expect(p.locator('.co-paper').first()).toContainText(`(${original.branch?.trim() || 'สำนักงานใหญ่'})`);
  await expect(p.locator('.co-savebar')).toHaveCount(0);
  if (SHOT) await p.screenshot({ path: `${SHOT}/co-after.png` });
  await p.close();
  const m = await pageAs(browser, token, 400);
  await m.goto('/settings/company');
  await expect(m.locator('.co-preview')).toBeHidden();
  expect(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (SHOT) await m.screenshot({ path: `${SHOT}/co-mobile.png` });
  await m.close();
});

test('แก้แล้วมีแถบบันทึก · ยกเลิกการแก้ไขคืนค่าเดิม · บันทึกแล้วบัญชีไม่หาย', async ({ browser }) => {
  const p = await pageAs(browser, token);
  await p.goto('/settings/company');
  await p.fill('input[name="phone"]', '02-000-0000');
  await expect(p.locator('.co-savebar')).toBeVisible();
  await expect(p.locator('.co-paper').first()).toContainText('02-000-0000');
  await p.getByRole('button', { name: 'ยกเลิกการแก้ไข' }).click();
  await expect(p.locator('input[name="phone"]')).toHaveValue(original.phone ?? '');
  await expect(p.locator('.co-savebar')).toHaveCount(0);

  await p.fill('input[name="website"]', 'https://example.co.th');
  if (SHOT) await p.screenshot({ path: `${SHOT}/co-dirty.png` });
  await p.locator('.co-savebar').getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(p.locator('.co-savebar')).toHaveCount(0);
  const { rows: [c] } = await pool.query(`SELECT website, "bankName", "bankAccountNumber", address FROM "Company" LIMIT 1`);
  expect(c).toMatchObject({ website: 'https://example.co.th', bankName: original.bankName, bankAccountNumber: original.bankAccountNumber });
  expect(c.address).toBe(original.address);
  const { rows: [who] } = await pool.query(
    `SELECT u.id, u.username FROM "Company" c JOIN "User" u ON u.id = c."updatedById" LIMIT 1`);
  await expect(p.locator('.co-last')).toContainText(`โดย ${who.username}`);
  const { rows: [log] } = await pool.query(
    `SELECT "userId", "beforeData", "afterData" FROM "AuditLog" WHERE "tableName" = 'Company' ORDER BY timestamp DESC LIMIT 1`);
  expect(log.userId).toBe(who.id);
  expect(JSON.stringify(log.afterData)).toContain('https://example.co.th');
  expect(Object.keys(typeof log.afterData === 'string' ? JSON.parse(log.afterData) : log.afterData)).toEqual(['website']);
  await p.close();
});

test('Tax ID ไม่ครบ 13 หลัก · มีธนาคารแต่ไม่มีเลขบัญชี → บันทึกไม่ได้', async ({ browser }) => {
  const p = await pageAs(browser, token);
  await p.goto('/settings/company');
  await p.fill('input[name="taxId"]', '12345');
  await expect(p.locator('.co-err', { hasText: '13 หลัก' })).toBeVisible();
  await expect(p.locator('.co-savebar').getByRole('button', { name: 'บันทึก', exact: true })).toBeDisabled();
  await p.fill('input[name="taxId"]', original.taxId);
  await p.fill('input[name="bankAccountNumber"]', '');
  await expect(p.locator('.co-err', { hasText: 'เลขบัญชี' })).toBeVisible();
  await expect(p.locator('.co-deposit')).toContainText('ยังไม่มีบัญชีรับเงิน');
  await expect(p.locator('.co-savebar').getByRole('button', { name: 'บันทึก', exact: true })).toBeDisabled();
  await p.close();
});

test('API: ตรวจข้อมูล · พนักงานแก้ไม่ได้ · ฟิลด์แปลกถูกตัดทิ้ง', async () => {
  expect(await put({ taxId: '123' })).toBe(400);
  expect(await put({ name: '' })).toBe(400);
  expect(await put({ email: 'not-an-email' })).toBe(400);
  expect(await put({ bankName: 'ธนาคาร', bankAccountNumber: '' })).toBe(400);
  expect(await put({ id: '00000000-0000-0000-0000-000000000000', phone: original.phone ?? '' })).toBe(200);
  const { rows: [c] } = await pool.query(`SELECT id FROM "Company" LIMIT 1`);
  expect(c.id).toBe(original.id);

  const { rows: [staff] } = await pool.query(`SELECT id, username FROM "User" LIMIT 1`);
  const { createRequire } = await import('module');
  const { resolve } = await import('path');
  const req = createRequire(resolve(process.cwd(), '../acc-api/package.json'));
  const { createSigner } = req('fast-jwt');
  const { apiEnv } = await import('./seed');
  const sign = createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 600_000 });
  expect(await put({ phone: '1' }, sign({ id: staff.id, username: staff.username, role: 'STAFF' }))).toBe(403);
});
