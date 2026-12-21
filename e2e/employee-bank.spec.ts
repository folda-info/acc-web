import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { createRequire } from 'module';
import { resolve } from 'path';
import { dbPool, directorToken, apiEnv } from './seed';

const signer = createRequire(resolve(process.cwd(), '../acc-api/package.json'))('fast-jwt')
  .createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 600_000 });
let staffId = '';
let staffToken = '';

const pool = dbPool();
let token = '';
const LAST = `ทดสอบบัญชี${Date.now()}`;
let empId = '';
let otherId = '';
let bank = '';

async function call(method: string, path: string, body: unknown = {}, auth = token) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

async function pageAs(browser: Browser, t = token): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL, storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: t }] }] },
  });
  return ctx.newPage();
}

const row = (p: Page) => p.locator('tbody tr', { hasText: `สมชาย ${LAST}` });
const field = (p: Page, n: string) => p.locator(`[name="${n}"]`);

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  const { rows: [b] } = await pool.query(`SELECT label FROM "Lookup" WHERE category = 'bank' LIMIT 1`);
  bank = b?.label ?? '';
  const emp = await call('POST', '/employees', { prefix: 'นาย', firstName: 'สมชาย', lastName: LAST, employmentType: 'ประจำ' });
  empId = emp.body.id;
  otherId = (await call('POST', '/employees', {
    prefix: 'นาง', firstName: 'คนอื่น', lastName: LAST, employmentType: 'ประจำ', salary: 45000, nationalId: '1234567890123',
  })).body.id;
  const uname = `e2e_staff_${Date.now()}`;
  staffId = (await pool.query(
    `INSERT INTO "User" (username, "passwordHash", role, "employeeId") VALUES ($1, 'x', 'STAFF', $2) RETURNING id`, [uname, empId])).rows[0].id;
  staffToken = signer({ id: staffId, username: uname, role: 'STAFF' });
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM "User" WHERE id = $1`, [staffId]);
  await pool.query(`DELETE FROM "Employee" WHERE id = ANY($1::uuid[])`, [[empId, otherId]]);
  await pool.end();
});

test('ชื่อบัญชีเว้นว่าง → บันทึกเป็นชื่อพนักงาน · ชื่อไม่ตรงมีป้ายเตือน', async ({ browser }) => {
  test.skip(!bank, 'ไม่มีรายการธนาคารใน Lookup');
  const p = await pageAs(browser);
  await p.goto('/employees');
  await row(p).getByRole('button', { name: 'แก้ไข' }).click();
  await field(p, 'bankName').selectOption(bank);
  await expect(p.locator('.ep-err')).toContainText('เลขบัญชี');
  await field(p, 'bankAccount').fill('123-4-56789-0');
  await expect(p.locator('.ep-err')).toHaveCount(0);
  await expect(field(p, 'bankAccountName')).toHaveAttribute('placeholder', `นายสมชาย ${LAST}`);
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect.poll(async () =>
    (await pool.query(`SELECT "bankAccountName" FROM "Employee" WHERE id = $1`, [empId])).rows[0].bankAccountName,
  ).toBe(`นายสมชาย ${LAST}`);

  await row(p).getByRole('button', { name: 'แก้ไข' }).click();
  await expect(field(p, 'bankAccountName')).toHaveValue(`นายสมชาย ${LAST}`);
  await expect(p.locator('.ep-warn')).toHaveCount(0);
  await field(p, 'bankAccountName').fill(`สมชาย ${LAST}`);
  await expect(p.locator('.ep-warn')).toHaveCount(0);
  await field(p, 'bankAccountName').fill('นางสมศรี ใจดี');
  await expect(p.locator('.ep-warn')).toBeVisible();
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect.poll(async () =>
    (await pool.query(`SELECT "bankAccountName" FROM "Employee" WHERE id = $1`, [empId])).rows[0].bankAccountName,
  ).toBe('นางสมศรี ใจดี');
  await p.close();
});

test('API: มีธนาคารต้องมีเลขบัญชี และกลับกัน', async () => {
  expect((await call('PUT', `/employees/${empId}`, { bankName: 'ธนาคารทดสอบ', bankAccount: '' })).status).toBe(400);
  expect((await call('PUT', `/employees/${empId}`, { bankName: '', bankAccount: '111' })).status).toBe(400);
  expect((await call('POST', '/employees', { firstName: 'x', lastName: LAST, bankAccount: '111' })).status).toBe(400);
  expect((await call('PUT', `/employees/${empId}`, { bankName: '', bankAccount: '', bankAccountName: '' })).status).toBe(200);
});

test('พนักงาน: แก้/เพิ่ม/ลบบุคลากรไม่ได้ · เปลี่ยนลายเซ็นตัวเองได้ · หน้าเว็บเป็นแบบดูอย่างเดียว', async ({ browser }) => {
  expect((await call('PUT', `/employees/${empId}`, { salary: 99999 }, staffToken)).status).toBe(403);
  expect((await call('PUT', `/employees/${empId}`, { signatureImage: 'data:image/png;base64,AA==', salary: 1 }, staffToken)).status).toBe(403);
  expect((await call('POST', '/employees', { firstName: 'x', lastName: LAST }, staffToken)).status).toBe(403);
  expect((await call('DELETE', `/employees/${empId}`, {}, staffToken)).status).toBe(403);
  const { rows: [other] } = await pool.query(`SELECT id FROM "Employee" WHERE id <> $1 LIMIT 1`, [empId]);
  if (other) expect((await call('PUT', `/employees/${other.id}`, { signatureImage: null }, staffToken)).status).toBe(403);
  expect((await call('PUT', `/employees/${empId}`, { signatureImage: null }, staffToken)).status).toBe(200);
  expect((await call('PUT', `/employees/${empId}`, { salary: 30000 })).status).toBe(200);

  const p = await pageAs(browser, staffToken);
  await p.goto('/employees');
  await expect(p.getByRole('button', { name: '+ เพิ่มบุคลากร' })).toHaveCount(0);
  await row(p).getByRole('button', { name: 'ดู' }).click();
  await expect(p.locator('.ep-readonly')).toBeVisible();
  await expect(field(p, 'bankAccountName')).toBeDisabled();
  await expect(p.getByRole('button', { name: 'บันทึก', exact: true })).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'จัดการบัญชี' })).toHaveCount(0);
  await expect(p.locator('.ep-section-title', { hasText: 'ลายเซ็น' })).toBeVisible();
  await p.close();
});

test('พนักงาน: ไม่เห็นเงินเดือน/เลขบัตร/บัญชี/ที่อยู่ของคนอื่น แต่เห็นของตัวเอง', async ({ browser }) => {
  const list = (await call('GET', '/employees', {}, staffToken)).body as any[];
  const other = list.find(e => e.id === otherId);
  const own = list.find(e => e.id === empId);
  for (const k of ['salary', 'nationalId', 'bankAccount', 'addressLine', 'signatureImage']) expect(other).not.toHaveProperty(k);
  expect(other.firstName).toBe('คนอื่น');
  expect(Number(own.salary)).toBe(30000);
  const full = (await call('GET', '/employees')).body as any[];
  expect(Number(full.find(e => e.id === otherId).salary)).toBe(45000);

  const p = await pageAs(browser, staffToken);
  await p.goto('/employees');
  await p.locator('tbody tr', { hasText: `คนอื่น ${LAST}` }).getByRole('button', { name: 'ดู' }).click();
  await expect(field(p, 'firstName')).toHaveValue('คนอื่น');
  await expect(field(p, 'salary')).toHaveCount(0);
  await expect(field(p, 'nationalId')).toHaveCount(0);
  await expect(field(p, 'bankAccount')).toHaveCount(0);
  await expect(field(p, 'addressLine')).toHaveCount(0);
  await p.getByRole('button', { name: 'ปิด' }).click();
  await row(p).getByRole('button', { name: 'ดู' }).click();
  await expect(field(p, 'salary')).toHaveValue('30000');
  await p.close();
});
