import { test, expect, APIRequestContext, Browser } from '@playwright/test';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { API, savedToken } from './helpers';

const apiDir = resolve(process.cwd(), '../acc-api');
const req = createRequire(resolve(apiDir, 'package.json'));
const { createSigner } = req('fast-jwt');
const { Pool } = req('pg');

function apiEnv(name: string): string | undefined {
  const line = readFileSync(resolve(apiDir, '.env'), 'utf8').split('\n').find(l => l.startsWith(name + '='));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '');
}

const pool = new Pool({ connectionString: apiEnv('DATABASE_URL') });
let director = '';
let admin = '';
let customerId = '';
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const line = [{ seq: 1, description: 'E2E แก้รับชำระ', quantity: 1, unit: 'งาน', unitPrice: 1000, amount: 1000 }];

async function call(request: APIRequestContext, token: string, method: string, path: string, body: unknown = {}) {
  const res = await request.fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: method === 'GET' ? undefined : body,
  });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status(), json };
}

async function issuedBN(request: APIRequestContext) {
  const bn = await call(request, director, 'POST', '/documents', {
    type: 'BILLING_NOTE', customerId, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
    subtotal: 1000, vatAmount: 70, total: 1070, lines: line,
  });
  expect(bn.status).toBe(201);
  expect((await call(request, director, 'POST', `/documents/${bn.json.id}/issue`)).status).toBe(200);
  return bn.json;
}

async function pay(request: APIRequestContext, id: string, whtAmount = 30) {
  const r = await call(request, director, 'POST', `/documents/${id}/pay`,
    { paymentDate: today, paymentMethod: 'TRANSFER', whtRate: whtAmount ? 3 : 0, whtAmount });
  expect(r.status).toBe(200);
  return r.json.autoCreated as { receiptTaxInvoice?: { id: string; documentNumber: string; isReceipt: boolean }; receipt?: { id: string } };
}

const status = async (request: APIRequestContext, id: string) =>
  (await call(request, director, 'GET', `/documents/${id}`)).json.status;

async function incomeRows(docIds: string[]) {
  const { rows } = await pool.query(
    `SELECT amount::float, "whtAmount"::float AS wht, "netAmount"::float AS net FROM "Transaction"
     WHERE "documentId" = ANY($1::uuid[]) ORDER BY "createdAt"`, [docIds]);
  return rows;
}

test.describe('แก้ไขหลังรับชำระ', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ request }) => {
    const { rows } = await pool.query(`SELECT id, username FROM "User" WHERE role = 'DIRECTOR' LIMIT 1`);
    test.skip(!rows.length, 'ไม่มีบัญชีกรรมการใน DB');
    const sign = createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 3_600_000 });
    director = sign({ id: rows[0].id, username: rows[0].username, role: 'DIRECTOR' });
    admin = savedToken();
    const c = await call(request, director, 'POST', '/customers', { name: `E2E แก้รับชำระ ${Date.now()}`, address: '-' });
    expect(c.status).toBe(201);
    customerId = c.json.id;
  });

  test.afterAll(async () => {
    if (customerId) {
      const { rows } = await pool.query(`SELECT id FROM "Document" WHERE "customerId" = $1`, [customerId]);
      const ids = rows.map((r: any) => r.id);
      await pool.query(`DELETE FROM "Transaction" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM "DocumentLine" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM "Document" WHERE id = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM "Customer" WHERE id = $1`, [customerId]);
    }
    await pool.end();
  });

  test('ADMIN ทำไม่ได้: ยกเลิกการรับชำระ / ออกใหม่ / ยกเลิกเอกสาร', async ({ request }) => {
    const bn = await issuedBN(request);
    const { receiptTaxInvoice: rc } = await pay(request, bn.id);
    expect((await call(request, admin, 'POST', `/documents/${bn.id}/unpay`, { reason: 'x' })).status).toBe(403);
    expect((await call(request, admin, 'POST', `/documents/${rc!.id}/reissue`, { reason: 'x' })).status).toBe(403);
    expect((await call(request, admin, 'POST', `/documents/${rc!.id}/void`)).status).toBe(403);
  });

  test('ล็อกการยกเลิก: BN ชำระแล้ว / ใบเสร็จ / ใบกำกับจากการรับชำระ ยกเลิกตรงไม่ได้', async ({ request }) => {
    const bn = await issuedBN(request);
    expect((await call(request, director, 'POST', `/documents/${bn.id}/void`)).status).toBe(400);
    const { receiptTaxInvoice: rc } = await pay(request, bn.id);
    expect((await call(request, director, 'POST', `/documents/${bn.id}/void`)).status).toBe(400);
    expect((await call(request, director, 'POST', `/documents/${rc!.id}/void`)).status).toBe(400);
  });

  test('ยกเลิกการรับชำระ: ต้องมีเหตุผล', async ({ request }) => {
    const bn = await issuedBN(request);
    await pay(request, bn.id);
    expect((await call(request, director, 'POST', `/documents/${bn.id}/unpay`, { reason: ' ' })).status).toBe(400);
  });

  test('ยกเลิกการรับชำระ: ใบกลับเป็นอนุมัติแล้ว ใบเสร็จ/ใบกำกับถูกยกเลิก รายรับมีรายการกลับยอด', async ({ request }) => {
    const bn = await issuedBN(request);
    const { receiptTaxInvoice: rc } = await pay(request, bn.id, 30);
    const r = await call(request, director, 'POST', `/documents/${bn.id}/unpay`, { reason: 'กดผิด' });
    expect(r.status).toBe(200);

    const doc = (await call(request, director, 'GET', `/documents/${bn.id}`)).json;
    expect(doc.status).toBe('ISSUED');
    expect(doc.paymentDate).toBeNull();
    expect(doc.whtAmount).toBeNull();
    expect(await status(request, rc!.id)).toBe('VOID');

    const tx = await incomeRows([bn.id]);
    expect(tx).toEqual([
      { amount: 1070, wht: 30, net: 1040 },
      { amount: -1070, wht: -30, net: -1040 },
    ]);
  });

  test('ยกเลิกการรับชำระแล้ว รับชำระใหม่ได้ ยอดรวมรายรับถูกต้อง', async ({ request }) => {
    const bn = await issuedBN(request);
    await pay(request, bn.id, 0);
    await call(request, director, 'POST', `/documents/${bn.id}/unpay`, { reason: 'กดผิด' });
    const again = await pay(request, bn.id, 0);
    expect(again.receiptTaxInvoice).toBeTruthy();
    expect(await status(request, bn.id)).toBe('PAID');
    const sum = (await incomeRows([bn.id])).reduce((s, t) => s + t.amount, 0);
    expect(sum).toBe(1070);
  });

  test('ออกใหม่แทน: ใบเดิมยกเลิก ใบใหม่เลขใหม่ ยอดเท่าเดิม มีหมายเหตุอ้างเลขเดิม', async ({ request }) => {
    const bn = await issuedBN(request);
    const { receiptTaxInvoice: rc } = await pay(request, bn.id);
    const old = (await call(request, director, 'GET', `/documents/${rc!.id}`)).json;

    expect((await call(request, director, 'POST', `/documents/${old.id}/reissue`, {})).status).toBe(400);
    const r = await call(request, director, 'POST', `/documents/${old.id}/reissue`,
      { reason: 'ชื่อลูกค้าผิด', serviceDate: today, total: 1, subtotal: 1 });
    expect(r.status).toBe(200);
    const nu = r.json;
    expect(nu.documentNumber).not.toBe(old.documentNumber);
    expect(nu.type).toBe('TAX_INVOICE');
    expect(nu.isReceipt).toBe(true);
    expect(nu.documentNumber).toMatch(/^RC\d{7}$/);
    expect(nu.status).toBe(old.status);
    expect(+nu.total).toBe(+old.total);
    expect(+nu.subtotal).toBe(+old.subtotal);
    expect(nu.lines).toHaveLength(old.lines.length);
    expect(nu.sourceDocumentId).toBe(bn.id);
    expect(nu.notes).toContain(`ออกแทนเลขที่ ${old.documentNumber}`);
    expect(await status(request, old.id)).toBe('VOID');
  });

  test('ออกใหม่แทน แล้วยกเลิกการรับชำระ: ใบที่ออกแทนถูกยกเลิกด้วย', async ({ request }) => {
    const bn = await issuedBN(request);
    const { receiptTaxInvoice: rc } = await pay(request, bn.id);
    const rc2 = (await call(request, director, 'POST', `/documents/${rc!.id}/reissue`, { reason: 'วันที่ผิด' })).json;
    const rc3 = (await call(request, director, 'POST', `/documents/${rc2.id}/reissue`, { reason: 'ชื่อผิด' })).json;
    expect((await call(request, director, 'POST', `/documents/${bn.id}/unpay`, { reason: 'กดผิด' })).status).toBe(200);
    expect(await status(request, rc2.id)).toBe('VOID');
    expect(await status(request, rc3.id)).toBe('VOID');
  });

  test('Flow B: ยกเลิกการรับชำระไม่แตะใบกำกับที่ออกก่อน และยกเลิกใบนั้นตรงได้', async ({ request }) => {
    const bn = await issuedBN(request);
    const tb = await call(request, director, 'POST', '/documents', {
      type: 'TAX_INVOICE', sourceDocumentId: bn.id, customerId, issueDate: today, serviceDate: today,
      pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines: line,
    });
    expect(tb.status).toBe(201);
    expect((await call(request, director, 'POST', `/documents/${tb.json.id}/issue`)).status).toBe(200);

    const auto = await pay(request, bn.id, 0);
    expect(auto.receiptTaxInvoice).toBeUndefined();
    expect(auto.receipt).toBeTruthy();
    expect((await call(request, director, 'POST', `/documents/${tb.json.id}/void`)).status).toBe(400);

    expect((await call(request, director, 'POST', `/documents/${bn.id}/unpay`, { reason: 'กดผิด' })).status).toBe(200);
    expect(await status(request, tb.json.id)).toBe('ISSUED');
    expect(await status(request, auto.receipt!.id)).toBe('VOID');

    expect((await call(request, director, 'POST', `/documents/${tb.json.id}/void`, { reason: 'งานยกเลิก' })).status).toBe(200);
  });

  test('รับชำระที่ใบแจ้งหนี้: ได้ใบเสร็จ/ใบกำกับใบเดียว เลข RC อยู่ในรายงาน VAT และรับชำระซ้ำไม่ได้', async ({ request }) => {
    const bn = await issuedBN(request);
    const auto = await pay(request, bn.id, 30);
    expect(auto.receipt).toBeUndefined();
    const rc = (await call(request, director, 'GET', `/documents/${auto.receiptTaxInvoice!.id}`)).json;
    expect(rc.type).toBe('TAX_INVOICE');
    expect(rc.isReceipt).toBe(true);
    expect(rc.documentNumber).toMatch(/^RC\d{7}$/);
    expect(rc.paymentMethod).toBe('TRANSFER');
    expect(+rc.whtAmount).toBe(30);
    expect(rc.vatPeriod).toBe(today.slice(0, 7));
    const vat = (await call(request, director, 'GET', `/vat/${today.slice(0, 7)}`)).json;
    expect(vat.documents.map((d: any) => d.documentNumber)).toContain(rc.documentNumber);
    expect((await call(request, director, 'POST', `/documents/${rc.id}/pay`, {})).status).toBe(400);
    const pdf = await request.get(`${API}/documents/${rc.id}/pdf`, { headers: { Authorization: `Bearer ${director}` } });
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
  });

  test('Flow B: จ่ายที่ใบกำกับแล้ว จ่ายซ้ำที่ใบแจ้งหนี้ไม่ได้ / จ่ายที่ใบแจ้งหนี้แล้ว จ่ายซ้ำที่ใบกำกับไม่ได้', async ({ request }) => {
    const mkFlowB = async () => {
      const bn = await issuedBN(request);
      const tb = (await call(request, director, 'POST', '/documents', {
        type: 'TAX_INVOICE', sourceDocumentId: bn.id, customerId, issueDate: today, serviceDate: today,
        pricingType: 'EXCLUSIVE', subtotal: 1000, vatAmount: 70, total: 1070, lines: line,
      })).json;
      await call(request, director, 'POST', `/documents/${tb.id}/issue`);
      return { bn, tb };
    };
    const a = await mkFlowB();
    const viaTax = await pay(request, a.tb.id, 0);
    expect(viaTax.receipt).toBeTruthy();
    expect((await call(request, director, 'POST', `/documents/${a.bn.id}/pay`, {})).status).toBe(400);
    const b = await mkFlowB();
    await pay(request, b.bn.id, 0);
    expect((await call(request, director, 'POST', `/documents/${b.tb.id}/pay`, {})).status).toBe(400);
  });

  test('หน้าจอ: ADMIN ไม่เห็นปุ่มยกเลิกการรับชำระ', async ({ page }) => {
    await page.goto('/documents/billing-notes');
    await page.locator('.data-table tbody tr', { hasText: 'ชำระแล้ว' }).first().click();
    await expect(page.locator('.doc-detail-panel')).toBeVisible();
    await expect(page.locator('.panel-footer button', { hasText: 'ยกเลิกการรับชำระ' })).toHaveCount(0);
  });

  test('หน้าจอ: กรรมการกดยกเลิกการรับชำระผ่าน popup ได้', async ({ browser, request }) => {
    const bn = await issuedBN(request);
    await pay(request, bn.id, 0);
    const page = await directorPage(browser);
    await page.goto('/documents/billing-notes');
    await page.locator('.data-table tbody tr', { hasText: bn.documentNumber }).click();
    await page.locator('.panel-footer button', { hasText: 'ยกเลิกการรับชำระ' }).click();
    await page.locator('textarea[name="unpayReason"]').fill('ทดสอบหน้าจอ');
    await page.locator('button', { hasText: 'ยืนยันยกเลิกการรับชำระ' }).click();
    await expect(page.locator('.doc-detail-panel .badge').first()).toHaveText('อนุมัติแล้ว', { timeout: 8000 });
    await expect(page.locator('.history-note', { hasText: 'ทดสอบหน้าจอ' })).toBeVisible();
    await page.context().close();
  });

  test('หน้าจอ: ไอคอน ? เปิดวิธีใช้', async ({ page }) => {
    await page.goto('/documents/billing-notes');
    await page.locator('.help-icon').click();
    await expect(page.locator('.help-modal')).toContainText('ยกเลิกการรับชำระ');
    await page.locator('.help-modal .btn-icon').click();
    await expect(page.locator('.help-modal')).toHaveCount(0);
  });
});

async function directorPage(browser: Browser) {
  const base = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL: base,
    storageState: { cookies: [], origins: [{ origin: base, localStorage: [{ name: 'acc_token', value: director }] }] },
  });
  return ctx.newPage();
}
