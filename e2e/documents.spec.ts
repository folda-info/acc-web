import { test, expect, Page, APIRequestContext } from '@playwright/test';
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
const CUSTOMER = `ลูกค้า E2E เอกสาร ${Date.now()}`;
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function lineInput(page: Page, row: number, col: 'desc' | 'qty' | 'price') {
  const tr = page.locator('.lines-table tbody tr').nth(row);
  if (col === 'desc')  return tr.locator('input.line-input').nth(0);
  if (col === 'qty')   return tr.locator('input.line-input.num').nth(0);
  return                      tr.locator('input.line-input.num').nth(1);
}

const footerBtn = (p: Page, name: string) =>
  p.locator('.doc-detail-panel .panel-footer').getByRole('button', { name, exact: true });
const detailStatus = (p: Page) => p.locator('.doc-detail-panel .panel-header-right .badge');

async function createDraftQuotation(page: Page): Promise<string> {
  await page.goto('/documents/quotations');
  await page.waitForLoadState('networkidle');
  await page.locator('.page-header button.btn-primary').click();
  await expect(page.locator('.doc-form-panel')).toBeVisible();
  await expect(page.locator('select[name="customer"] option', { hasText: CUSTOMER })).toBeAttached({ timeout: 8000 });
  await page.selectOption('select[name="customer"]', { label: CUSTOMER });
  await lineInput(page, 0, 'desc').fill('บริการ E2E Quotation');
  await lineInput(page, 0, 'qty').fill('1');
  await lineInput(page, 0, 'price').fill('5000');
  await page.locator('.doc-form-panel .panel-footer .btn-primary').click();
  await expect(page.locator('.doc-form-panel')).not.toBeVisible({ timeout: 10000 });
  await expect(detailStatus(page)).toHaveText('ร่าง');
  return (await page.locator('.doc-detail-panel .panel-docnum').innerText()).trim();
}

test.describe('Documents', () => {
  test.describe.configure({ mode: 'serial' });
  let customerId = '';
  let director: Page;
  let directorToken = '';

  async function api(request: APIRequestContext, method: string, path: string, body: unknown = {}) {
    const res = await request.fetch(`${API}${path}`, {
      method, data: body,
      headers: { Authorization: `Bearer ${directorToken}`, 'Content-Type': 'application/json' },
    });
    expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  }

  async function draftTaxInvoice(request: APIRequestContext): Promise<string> {
    const lines = [{ seq: 1, description: 'บริการพัฒนาซอฟต์แวร์ E2E', quantity: 1, unit: 'งาน', unitPrice: 10000, amount: 10000 }];
    const base = { customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 10000, vatAmount: 700, total: 10700, lines };
    const bn = await api(request, 'POST', '/documents', { ...base, type: 'BILLING_NOTE', dueDate: today });
    await api(request, 'POST', `/documents/${bn.id}/issue`);
    const tax = await api(request, 'POST', '/documents', { ...base, type: 'TAX_INVOICE', serviceDate: today, sourceDocumentId: bn.id });
    return tax.documentNumber;
  }

  async function openTax(p: Page, docNum: string) {
    await p.goto('/documents/tax-invoices');
    await p.locator('.data-table tbody tr', { hasText: docNum }).click();
    await expect(p.locator('.doc-detail-panel .panel-docnum')).toHaveText(docNum);
  }

  test.beforeAll(async ({ request, browser }) => {
    const res = await request.post(`${API}/customers`, {
      headers: { Authorization: `Bearer ${savedToken()}` },
      data: { name: CUSTOMER, address: '123 ถนนทดสอบ', taxId: '', branch: 'สำนักงานใหญ่', phone: '', email: '' },
    });
    customerId = (await res.json()).id ?? '';

    const { rows } = await pool.query(`SELECT id, username FROM "User" WHERE role = 'DIRECTOR' LIMIT 1`);
    const sign = createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 3_600_000 });
    directorToken = sign({ id: rows[0].id, username: rows[0].username, role: 'DIRECTOR' });
    const base = test.info().project.use.baseURL!;
    const ctx = await browser.newContext({
      baseURL: base,
      storageState: { cookies: [], origins: [{ origin: base, localStorage: [{ name: 'acc_token', value: directorToken }] }] },
    });
    director = await ctx.newPage();
  });

  test.afterAll(async () => {
    const { rows } = await pool.query(`SELECT id FROM "Document" WHERE "customerId" = $1`, [customerId]);
    const ids = rows.map((r: any) => r.id);
    await pool.query(`DELETE FROM "Transaction" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "DocumentLine" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "Document" WHERE id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "Customer" WHERE id = $1`, [customerId]);
    await pool.end();
    await director?.context().close();
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/documents/tax-invoices');
    await page.waitForLoadState('networkidle');
  });

  test('tax-invoices page: header, no create button (ออกจากการรับชำระเท่านั้น)', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ใบกำกับภาษี');
    await expect(page.locator('.page-header button.btn-primary')).toHaveCount(0);
  });

  test('each document type has its own page', async ({ page }) => {
    await page.goto('/documents/quotations');
    await expect(page.locator('h1')).toContainText('ใบเสนอราคา');
    await expect(page.locator('.page-header button.btn-primary')).toContainText('สร้าง');

    await page.goto('/documents/receipts');
    await expect(page.locator('h1')).toContainText('ใบเสร็จรับเงิน');
    await expect(page.locator('.page-header button.btn-primary')).toHaveCount(0);

    await page.goto('/documents/billing-notes');
    await expect(page.locator('h1')).toContainText('ใบแจ้งหนี้ / วางบิล');
    await expect(page.locator('.page-header button.btn-primary')).toContainText('สร้าง');
  });

  test('form opens/closes', async ({ page }) => {
    await page.goto('/documents/quotations');
    await expect(page.locator('.doc-form-panel')).not.toBeVisible();
    await page.locator('.page-header button.btn-primary').click();
    await expect(page.locator('.doc-form-panel')).toBeVisible();
    await page.locator('.doc-form-panel button', { hasText: 'ยกเลิก' }).click();
    await expect(page.locator('.doc-form-panel')).not.toBeVisible();
  });

  test('service date field: ไม่มีในใบเสนอ / ใบแจ้งหนี้', async ({ page }) => {
    for (const path of ['/documents/quotations', '/documents/billing-notes']) {
      await page.goto(path);
      await page.locator('.page-header button.btn-primary').click();
      await expect(page.locator('.doc-form-panel')).toBeVisible();
      await expect(page.locator('.doc-form-panel .field', { hasText: 'วันที่บริการ' })).toHaveCount(0);
      await page.locator('.doc-form-panel button', { hasText: 'ยกเลิก' }).click();
    }
  });

  test('add line / remove line', async ({ page }) => {
    await page.goto('/documents/quotations');
    await page.locator('.page-header button.btn-primary').click();
    await expect(page.locator('.doc-form-panel')).toBeVisible();
    await page.locator('button', { hasText: '+ แถวว่าง' }).click();
    const rows = page.locator('.lines-table tbody tr');
    await expect(rows).toHaveCount(2);
    await rows.nth(0).locator('.btn-icon.danger').click();
    await expect(rows).toHaveCount(1);
  });

  test('totals auto-calculate', async ({ page }) => {
    await page.goto('/documents/quotations');
    await page.locator('.page-header button.btn-primary').click();
    await expect(page.locator('.doc-form-panel')).toBeVisible();
    await lineInput(page, 0, 'qty').fill('2');
    await lineInput(page, 0, 'price').fill('1000');
    await lineInput(page, 0, 'desc').click();
    await expect(page.locator('.total-row.grand span').last()).toContainText('2,140.00');
  });

  test('TAX_INVOICE draft (Flow B) appears in list', async () => {
    const docNum = await draftTaxInvoice(director.request);
    expect(docNum).toMatch(/TAX\d{7}/);
    await director.goto('/documents/tax-invoices');
    await expect(director.locator('.data-table')).toContainText(docNum);
  });

  test('ADMIN ออกใบกำกับภาษีไม่ได้ (ไม่มีปุ่ม)', async ({ page }) => {
    const docNum = await draftTaxInvoice(director.request);
    await page.goto('/documents/tax-invoices');
    await page.locator('.data-table tbody tr', { hasText: docNum }).click();
    await expect(page.locator('.doc-detail-panel')).toBeVisible();
    await expect(footerBtn(page, 'ออกเอกสาร')).toHaveCount(0);
  });

  test('issue document changes status to ออกเอกสารแล้ว', async () => {
    const docNum = await draftTaxInvoice(director.request);
    await openTax(director, docNum);
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });
    await expect(director.locator('.data-table tbody tr', { hasText: docNum }).locator('.badge')).toHaveText('ออกเอกสารแล้ว');
  });

  test('pay document changes status to ชำระแล้ว', async () => {
    const docNum = await draftTaxInvoice(director.request);
    await openTax(director, docNum);
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });
    await footerBtn(director, 'รับชำระ').click();
    await expect(director.locator('.pay-modal')).toBeVisible();
    await director.locator('.pay-modal button', { hasText: 'ยืนยันรับชำระ' }).click();
    await expect(detailStatus(director)).toHaveText('ชำระแล้ว', { timeout: 8000 });
  });

  test('void issued document (Flow B ยังไม่รับเงิน) changes status to ยกเลิก', async () => {
    const docNum = await draftTaxInvoice(director.request);
    await openTax(director, docNum);
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });
    await footerBtn(director, 'ยกเลิกเอกสาร').click();
    await expect(director.locator('.cd-box')).toBeVisible({ timeout: 5000 });
    await director.fill('textarea[name="voidReason"]', 'งานยกเลิก');
    await director.locator('.cd-box button:not(.cd-cancel)').click();
    await expect(detailStatus(director)).toHaveText('ยกเลิก', { timeout: 8000 });
  });

  test('PDF button visible after issue, API returns valid PDF', async ({ request }) => {
    const docNum = await draftTaxInvoice(director.request);
    await openTax(director, docNum);
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });
    await expect(footerBtn(director, 'ดู PDF')).toBeVisible();

    const docs = await (await request.get(`${API}/documents`, { headers: { Authorization: `Bearer ${savedToken()}` } })).json() as Array<{ id: string; documentNumber: string }>;
    const doc = docs.find(d => d.documentNumber === docNum);
    expect(doc).toBeTruthy();
    const pdfRes = await request.get(`${API}/documents/${doc!.id}/pdf`, { headers: { Authorization: `Bearer ${savedToken()}` } });
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()['content-type']).toContain('application/pdf');
    expect((await pdfRes.body()).length).toBeGreaterThan(5000);
  });

  test('audit log shows history after issue', async () => {
    const docNum = await draftTaxInvoice(director.request);
    await openTax(director, docNum);
    await expect(director.locator('.history-section')).toContainText('สร้างเอกสาร', { timeout: 5000 });
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });
    await expect(director.locator('.history-section')).toContainText('ออกเอกสาร', { timeout: 5000 });
  });

  test('QUOTATION draft: ADMIN ไม่มีปุ่มอนุมัติ และไม่มีรับชำระ', async ({ page }) => {
    await createDraftQuotation(page);
    await expect(footerBtn(page, 'อนุมัติ')).toHaveCount(0);
    await expect(footerBtn(page, 'รับชำระ')).toHaveCount(0);
    await expect(footerBtn(page, 'ยกเลิกใบเสนอ')).toBeVisible();
  });

  test('QUOTATION: กรรมการอนุมัติ → อนุมัติแล้ว + PO section + PDF', async ({ request }) => {
    const docNum = await createDraftQuotation(director);
    await footerBtn(director, 'อนุมัติ').click();
    await expect(detailStatus(director)).toHaveText('อนุมัติแล้ว', { timeout: 8000 });
    await expect(director.locator('.doc-detail-panel .po-section')).toBeVisible({ timeout: 5000 });
    await expect(footerBtn(director, 'รับชำระ')).toHaveCount(0);
    await expect(footerBtn(director, 'ยกเลิกการอนุมัติ')).toBeVisible();

    const docs = await (await request.get(`${API}/documents?type=QUOTATION`, { headers: { Authorization: `Bearer ${savedToken()}` } })).json() as Array<{ id: string; documentNumber: string }>;
    const doc = docs.find(d => d.documentNumber === docNum)!;
    const pdfRes = await request.get(`${API}/documents/${doc.id}/pdf`, { headers: { Authorization: `Bearer ${savedToken()}` } });
    expect(pdfRes.status()).toBe(200);
    expect((await pdfRes.body()).length).toBeGreaterThan(5000);
  });

  test('tax-invoices page shows only TAX_INVOICE documents', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ใบกำกับภาษี');
    const nums = await page.locator('.data-table tbody td.doc-num').allInnerTexts();
    expect(nums.every(n => /^TAX\d/.test(n.trim()))).toBeTruthy();
  });
});
