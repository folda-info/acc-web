import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E เลขที่เอกสาร ${Date.now()}`;
const pool = dbPool();
let token = '';
let customerId = '';
const bkk = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().split('T')[0];
const today = bkk(Date.now());
const shift = (days: number) => bkk(Date.now() + days * 86_400_000);
const firstOfMonth = today.endsWith('-01');

async function call(method: string, path: string, body: unknown = {}) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

const base = () => ({
  customerId, pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070,
  lines: [{ seq: 1, description: 'E2E เลขที่', quantity: 1, unit: 'งาน', unitPrice: 1000, amount: 1000 }],
});

async function issuedBN() {
  const bn = (await call('POST', '/documents', { ...base(), type: 'BILLING_NOTE', issueDate: today, dueDate: today })).body;
  await call('POST', `/documents/${bn.id}/issue`);
  return bn as { id: string; documentNumber: string };
}

const taxDraft = async (issueDate = today, extra: any = {}) =>
  call('POST', '/documents', { ...base(), type: 'TAX_INVOICE', issueDate, serviceDate: issueDate,
    sourceDocumentId: extra.sourceDocumentId ?? (await issuedBN()).id });

async function directorPage(browser: Browser): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

test('ร่างใบกำกับภาษีได้เลข TAX ทันที · ลบไม่ได้ · ยกเลิกต้องมีเหตุผล · เลขยังอยู่ในรายงานภาษีขายเป็นยกเลิก', async () => {
  const draft = (await taxDraft()).body;
  expect(draft.documentNumber).toMatch(/^TAX\d{7}$/);
  expect((await call('DELETE', `/documents/${draft.id}`)).status).toBe(400);
  expect((await call('POST', `/documents/${draft.id}/void`, {})).status).toBe(400);
  expect((await call('POST', `/documents/${draft.id}/void`, { reason: 'ลูกค้ายกเลิกงาน' })).status).toBe(200);

  const { rows: [row] } = await pool.query(`SELECT status FROM "Document" WHERE id = $1`, [draft.id]);
  expect(row.status).toBe('VOID');
  const { rows: [audit] } = await pool.query(
    `SELECT "afterData" AS after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'VOID'`, [draft.id]);
  expect(JSON.stringify(audit.after)).toContain('ลูกค้ายกเลิกงาน');

  const before = (await call('GET', `/vat/${today.slice(0, 7)}`)).body;
  const listed = before.documents.find((d: any) => d.id === draft.id);
  expect(listed).toMatchObject({ status: 'VOID', vatAmount: '0', subtotal: '0' });
  const active = before.documents.filter((d: any) => d.status !== 'VOID');
  expect(before.documentCount).toBe(active.length);
  expect(before.voidCount).toBeGreaterThanOrEqual(1);
  expect(before.vatOutput).toBeCloseTo(active.reduce((s: number, d: any) => s + Number(d.vatAmount), 0), 2);
});

test('วันที่ใบกำกับภาษี: ห้ามล่วงหน้า · ห้ามก่อนใบที่ออกแล้ว · แก้ร่างข้ามเดือนของเลขไม่ได้', async () => {
  expect((await taxDraft(shift(1))).status).toBe(400);

  const issued = (await taxDraft()).body;
  expect((await call('POST', `/documents/${issued.id}/issue`)).status).toBe(200);

  const draft = (await taxDraft()).body;
  expect((await call('PUT', `/documents/${draft.id}`, { issueDate: shift(-40) })).status).toBe(400);
  if (!firstOfMonth) {
    const early = await taxDraft(shift(-1));
    expect(early.status).toBe(400);
    expect(early.body.error).toContain(issued.documentNumber.slice(0, -3));
  }
  await call('POST', `/documents/${draft.id}/void`, { reason: 'ทดสอบ' });
  await call('POST', `/documents/${issued.id}/void`, { reason: 'ทดสอบ' });
});

test('รับชำระ: ห้ามลงวันที่ล่วงหน้า/ก่อนใบ RC ล่าสุด · ใบรวมได้เลข RC · ใบเสร็จ Flow B ได้เลข RCV', async () => {
  const bn = await issuedBN();
  const pay = (paymentDate: string) => call('POST', `/documents/${bn.id}/pay`, { paymentDate, paymentMethod: 'TRANSFER', whtRate: 0, whtAmount: 0 });
  expect((await pay(shift(1))).status).toBe(400);

  const paid = await pay(today);
  expect(paid.status).toBe(200);
  expect(paid.body.autoCreated.receiptTaxInvoice.documentNumber).toMatch(/^RC\d{7}$/);

  if (!firstOfMonth) {
    const bn2 = await issuedBN();
    const late = await call('POST', `/documents/${bn2.id}/pay`, { paymentDate: shift(-1), paymentMethod: 'CASH' });
    expect(late.status).toBe(400);
    expect(late.body.error).toContain('วันที่รับเงิน');
  }

  const bn3 = await issuedBN();
  const tax = (await taxDraft(today, { sourceDocumentId: bn3.id })).body;
  expect((await call('POST', `/documents/${tax.id}/issue`)).status).toBe(200);
  const flowB = await call('POST', `/documents/${tax.id}/pay`, { paymentDate: today, paymentMethod: 'CASH' });
  expect(flowB.status).toBe(200);
  expect(flowB.body.autoCreated.receipt.documentNumber).toMatch(/^RCV\d{7}$/);
});

test('หน้าเว็บ: ร่างใบกำกับภาษีไม่มีปุ่มลบ มีปุ่มยกเลิกพร้อมช่องเหตุผล', async ({ browser }) => {
  const draft = (await taxDraft()).body;
  const p = await directorPage(browser);
  await p.goto('/documents/tax-invoices');
  await p.locator('.data-table tbody tr', { hasText: draft.documentNumber }).click();
  const footer = p.locator('.panel-footer');
  await expect(footer.getByRole('button', { name: 'ลบ', exact: true })).toHaveCount(0);
  await footer.getByRole('button', { name: 'ยกเลิกใบกำกับภาษี' }).click();
  await expect(p.locator('textarea[name="voidReason"]')).toBeVisible();
  await p.fill('textarea[name="voidReason"]', 'ออกผิด');
  await p.locator('.cd-box').getByRole('button', { name: 'ยกเลิกเอกสาร' }).click();
  await expect.poll(async () =>
    (await pool.query(`SELECT status FROM "Document" WHERE id = $1`, [draft.id])).rows[0].status).toBe('VOID');
  await p.close();
});
