import { test, expect } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E แก้จากเดินระบบ ${Date.now()}`;
const pool = dbPool();
let token = '';
let customerId = '';
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

const lines = [{ seq: 1, description: 'งาน', quantity: 1, unit: 'งาน', unitPrice: 1000, amount: 1000 }];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-', whtRate: null })).body.id;
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

test('ลูกค้า: ตรวจเลขภาษี/ชื่อ · ลบไม่ได้เมื่อมีเอกสาร', async () => {
  expect((await call('POST', '/customers', { name: '' })).status).toBe(400);
  const bad = await call('POST', '/customers', { name: 'x', taxId: '123' });
  expect(bad.status).toBe(400);
  expect(bad.body.error).toContain('13 หลัก');
  await call('POST', '/documents', { type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines });
  const del = await call('DELETE', `/customers/${customerId}`);
  expect(del.status).toBe(409);
  expect(del.body.error).toContain('มีเอกสาร');
});

test('ใบเสนอที่วางบิลแล้ว ยกเลิกการอนุมัติไม่ได้ · มีลิงก์เอกสารที่ออกต่อ', async () => {
  const qt = (await call('POST', '/documents', { type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines })).body;
  await call('POST', `/documents/${qt.id}/issue`, {});
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-1' WHERE id = $1`, [qt.id]);
  const bn = (await call('POST', '/documents', { type: 'BILLING_NOTE', customerId, sourceDocumentId: qt.id, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines })).body;
  const un = await call('POST', `/documents/${qt.id}/unissue`, {});
  expect(un.status).toBe(400);
  expect(un.body.error).toContain(bn.documentNumber);
  const { body: full } = await call('GET', `/documents/${qt.id}`);
  expect(full.relatedDocs.map((d: any) => d.documentNumber)).toContain(bn.documentNumber);

  await call('POST', `/documents/${bn.id}/issue`, {});
  const paid = await call('POST', `/documents/${bn.id}/pay`, { paymentDate: today, paymentMethod: 'CASH', whtRate: 0, whtAmount: 0 });
  expect(paid.status).toBe(200);
  const { rows: [tx] } = await pool.query(`SELECT id FROM "Transaction" WHERE "documentId" = $1 AND type = 'INCOME'`, [bn.id]);
  expect((await call('DELETE', `/transactions/${tx.id}`)).status).toBe(400);
  expect((await call('PUT', `/transactions/${tx.id}`, { amount: 1 })).status).toBe(400);
});

test('รายรับ-รายจ่าย: ยอดรวมมาจากทุกหน้า · P&L รายได้ไม่รวม VAT', async () => {
  const list = await call('GET', '/transactions?limit=1');
  const { rows: [s] } = await pool.query(`SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'INCOME'), 0) AS inc FROM "Transaction"`);
  expect(list.body.totals.income).toBeCloseTo(Number(s.inc), 2);

  const year = +today.slice(0, 4);
  const before = (await call('GET', `/transactions/pnl?year=${year}`)).body.totalIncome;
  const { rows: [doc] } = await pool.query(
    `SELECT d.subtotal, d.total FROM "Transaction" t JOIN "Document" d ON d.id = t."documentId" JOIN "Customer" c ON c.id = d."customerId"
     WHERE c.name = $1 AND t.type = 'INCOME'`, [CUSTOMER]);
  expect(Number(doc.subtotal)).toBe(1000);
  expect(before).toBeGreaterThanOrEqual(1000);
  const { rows } = await pool.query(
    `SELECT SUM(t.amount * d.subtotal / NULLIF(d.total, 0)) AS rev FROM "Transaction" t JOIN "Document" d ON d.id = t."documentId"
     WHERE t.type = 'INCOME' AND t.date >= $1 AND t.date < $2`, [`${year}-01-01`, `${year + 1}-01-01`]);
  const { rows: [manual] } = await pool.query(
    `SELECT COALESCE(SUM(amount - COALESCE("vatAmount", 0)), 0) AS rev FROM "Transaction"
     WHERE type = 'INCOME' AND "documentId" IS NULL AND date >= $1 AND date < $2`, [`${year}-01-01`, `${year + 1}-01-01`]);
  expect(before).toBeCloseTo(Number(rows[0].rev ?? 0) + Number(manual.rev), 1);
});

test('หน้าเว็บ: รับชำระใช้อัตรา WHT ของลูกค้า (ไม่หัก = 0) · ภาพรวมกดเปิดเอกสารได้', async ({ browser }) => {
  const qt = (await call('POST', '/documents', { type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines })).body;
  await call('POST', `/documents/${qt.id}/issue`, {});
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-2' WHERE id = $1`, [qt.id]);
  const bn = (await call('POST', '/documents', { type: 'BILLING_NOTE', customerId, sourceDocumentId: qt.id, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines })).body;
  await call('POST', `/documents/${bn.id}/issue`, {});

  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1400, height: 1000 },
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] } });
  const p = await ctx.newPage();
  await p.goto(`/documents/billing-notes?open=${bn.id}`);
  await expect(p.locator('aside').last()).toContainText(bn.documentNumber);
  await p.getByRole('button', { name: 'รับชำระ', exact: true }).first().click();
  await expect(p.locator('select[name="whtRate"]')).toHaveValue('0');
  await p.getByRole('button', { name: 'ยกเลิก', exact: true }).last().click();

  await p.goto('/dashboard');
  await p.locator('.row-link', { hasText: bn.documentNumber }).click();
  await expect(p).toHaveURL(/billing-notes\?open=/);
  await expect(p.locator('aside').last()).toContainText(bn.documentNumber);
  await p.close();
});
