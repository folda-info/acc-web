import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E ผู้ส่งของ ${Date.now()}`;
const LAST = `ผู้ส่ง${Date.now()}`;
const pool = dbPool();
let token = '';
let customerId = '';
let empId = '';
let oldEmpId = '';
let qt: { id: string; documentNumber: string };
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const SHOT = process.env.E2E_SHOT_DIR;

async function call(method: string, path: string, body: unknown = {}) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

const bnBody = (senderName: string) => ({
  type: 'BILLING_NOTE', customerId, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
  subtotal: 100, vatAmount: 7, total: 107, senderName,
  lines: [{ seq: 1, description: 'ทดสอบ', quantity: 1, unit: 'งาน', unitPrice: 100, amount: 100 }],
});

async function directorPage(browser: Browser): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL, viewport: { width: 1400, height: 1000 },
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

const senderOf = async (id: string) =>
  (await pool.query(`SELECT "senderName" FROM "Document" WHERE id = $1`, [id])).rows[0].senderName;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
  empId = (await call('POST', '/employees', { prefix: 'นาย', firstName: 'ส่งของ', lastName: LAST, position: 'ผู้ประสานงาน' })).body.id;
  oldEmpId = (await call('POST', '/employees', { prefix: 'นาง', firstName: 'ลาออก', lastName: LAST })).body.id;
  await pool.query(`UPDATE "Employee" SET "isActive" = false WHERE id = $1`, [oldEmpId]);
  qt = (await call('POST', '/documents', {
    type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 100, vatAmount: 7, total: 107,
    lines: [{ seq: 1, description: 'งานทดสอบ', quantity: 1, unit: 'งาน', unitPrice: 100, amount: 100 }],
  })).body;
  await call('POST', `/documents/${qt.id}/issue`);
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-E2E' WHERE id = $1`, [qt.id]);
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.query(`DELETE FROM "Employee" WHERE id = ANY($1::uuid[])`, [[empId, oldEmpId]]);
  await pool.end();
});

test('API: ผู้ส่งของต้องเป็นบุคลากรในระบบที่ยังทำงานอยู่ · เว้นว่างได้', async () => {
  expect((await call('POST', '/documents', bnBody('ใครก็ไม่รู้'))).status).toBe(400);
  expect((await call('POST', '/documents', bnBody(`นางลาออก ${LAST}`))).status).toBe(400);
  expect((await call('POST', '/documents', bnBody(''))).status).toBe(201);
  const ok = await call('POST', '/documents', bnBody(`นายส่งของ ${LAST}`));
  expect(ok.status).toBe(201);
  await pool.query(`UPDATE "Document" SET "senderName" = 'ชื่อพิมพ์เองแบบเก่า' WHERE id = $1`, [ok.body.id]);
  expect((await call('PUT', `/documents/${ok.body.id}`, { senderName: 'ชื่อพิมพ์เองแบบเก่า', notes: 'x' })).status).toBe(200);
  expect((await call('PUT', `/documents/${ok.body.id}`, { senderName: 'ชื่อใหม่มั่ว' })).status).toBe(400);
});

test('หน้าเว็บ: ผู้ส่งของพิมพ์ค้นหาแล้วเลือกจากรายชื่อ', async ({ browser }) => {
  const p = await directorPage(browser);
  await p.goto('/documents/quotations');
  await p.locator('.data-table tbody tr', { hasText: qt.documentNumber }).click();
  await p.getByRole('button', { name: '+ สร้างใบแจ้งหนี้ / วางบิล' }).click();
  const box = p.locator('input[name="senderSearch"]');
  await box.click();
  await box.fill(LAST);
  await expect(p.locator('.ss-opt')).toHaveCount(1);
  await expect(p.locator('.ss-opt')).toContainText('ผู้ประสานงาน');
  if (SHOT) await p.screenshot({ path: `${SHOT}/sender-search.png`, clip: { x: 220, y: 0, width: 1180, height: 600 } });
  await box.fill('ไม่มีชื่อนี้แน่นอน');
  await expect(p.locator('.ss-none')).toBeVisible();
  await box.fill(`ส่งของ ${LAST}`);
  await box.press('Enter');
  await expect(box).toHaveValue(`นายส่งของ ${LAST}`);
  await p.getByRole('button', { name: 'สร้างเอกสาร' }).click();
  await expect.poll(async () => (await pool.query(
    `SELECT "senderName" FROM "Document" WHERE type = 'BILLING_NOTE' AND "sourceDocumentId" = $1`, [qt.id])).rows[0]?.senderName,
  ).toBe(`นายส่งของ ${LAST}`);
  await p.close();
});
