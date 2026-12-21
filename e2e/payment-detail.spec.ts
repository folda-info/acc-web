import { test, expect, Page, Browser } from '@playwright/test';
import { API, savedToken } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E วิธีชำระ ${Date.now()}`;
const pool = dbPool();
let token = '';
let customerId = '';
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body: unknown = {}, auth = token) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}

async function issuedBN() {
  const bn = (await call('POST', '/documents', {
    type: 'BILLING_NOTE', customerId, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
    subtotal: 1000, vatAmount: 70, total: 1070,
    lines: [{ seq: 1, description: 'E2E วิธีชำระ', quantity: 1, unit: 'งาน', unitPrice: 1000, amount: 1000 }],
  })).body;
  await call('POST', `/documents/${bn.id}/issue`);
  return bn as { id: string; documentNumber: string };
}

async function directorPage(browser: Browser): Promise<Page> {
  const base = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL: base,
    storageState: { cookies: [], origins: [{ origin: base, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

const toast = (p: Page, re: RegExp) => p.locator('mat-snack-bar-container, .mat-mdc-snack-bar-container').filter({ hasText: re }).first();
const PDF_FILE = { name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
const PNG_FILE = { name: '50tawi.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

test('รับชำระด้วยเช็คผ่านหน้าเว็บ: กรอกรายละเอียดเช็ค + แนบรูปเช็ค → อยู่ในใบเสร็จและ PDF', async ({ browser }) => {
  const bn = await issuedBN();
  const p = await directorPage(browser);
  await p.goto('/documents/billing-notes');
  await p.locator('.data-table tbody tr', { hasText: bn.documentNumber }).click();
  await p.locator('.pay-next').getByRole('button', { name: 'รับชำระ' }).click();

  await expect(p.locator('select[name="depositAccount"] option')).toHaveCount(1);
  await expect(p.locator('input[name="depositAccount"]')).toHaveCount(0);
  await p.selectOption('select[name="payMethod"]', 'CHEQUE');
  await expect(p.locator('select[name="depositAccount"]')).toHaveCount(0);
  await p.selectOption('select[name="whtRate"]', '0');
  await p.getByRole('button', { name: 'ยืนยันรับชำระ' }).click();
  await expect(toast(p, /ธนาคารและเลขที่เช็ค/)).toBeVisible();

  await p.fill('input[name="chequeBank"]', 'กรุงไทย');
  await p.fill('input[name="chequeBranch"]', 'สีลม');
  await p.fill('input[name="chequeNumber"]', '12345678');
  await p.selectOption('select[name="payFileKind"]', 'CHEQUE');
  await p.locator('input[name="payFile"]').setInputFiles(PNG_FILE);
  await expect(p.locator('.pay-file')).toContainText('รูปเช็ค');
  await p.getByRole('button', { name: 'ยืนยันรับชำระ' }).click();
  await expect(toast(p, /RC\d+/)).toBeVisible({ timeout: 10000 });

  const { rows: [rc] } = await pool.query(
    `SELECT id, "documentNumber", "paymentMethod", "chequeBank", "chequeBranch", "chequeNumber", "depositAccount"
     FROM "Document" WHERE "sourceDocumentId" = $1 AND "isReceipt"`, [bn.id]);
  expect(rc).toMatchObject({ paymentMethod: 'CHEQUE', chequeBank: 'กรุงไทย', chequeBranch: 'สีลม', chequeNumber: '12345678', depositAccount: null });
  const atts = (await call('GET', `/documents/${rc.id}/attachments`)).body;
  expect(atts).toHaveLength(1);
  expect(atts[0]).toMatchObject({ kind: 'CHEQUE', fileName: '50tawi.png' });

  await p.goto('/documents/receipts');
  await p.locator('.data-table tbody tr', { hasText: rc.documentNumber }).click();
  await expect(p.locator('.payment-info')).toContainText('กรุงไทย สาขา สีลม เลขที่ 12345678');
  await expect(p.locator('.rc-attach .dn-file')).toContainText('รูปเช็ค');

  const pdf = (await call('GET', `/documents/${rc.id}/pdf`)).body as Buffer;
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  await p.close();
});

test('โอนเงิน หัก ณ ที่จ่าย: เข้าบัญชีบริษัทเท่านั้น · เตือนยังไม่แนบ 50 ทวิ จนแนบ · ลบไฟล์ต้องมีเหตุผล', async ({ browser }) => {
  const bn = await issuedBN();
  const { rows: [co] } = await pool.query(`SELECT "bankName", "bankAccountNumber" FROM "Company" LIMIT 1`);
  const companyAccount = [co.bankName, co.bankAccountNumber].filter(Boolean).join(' ');
  const other = await call('POST', `/documents/${bn.id}/pay`, {
    paymentDate: today, paymentMethod: 'TRANSFER', depositAccount: 'บัญชีอื่น 999-9-99999-9',
  });
  expect(other.status).toBe(400);
  const paid = (await call('POST', `/documents/${bn.id}/pay`, {
    paymentDate: today, paymentMethod: 'TRANSFER', whtRate: 3, whtAmount: 30, depositAccount: companyAccount,
    chequeNumber: 'ไม่ควรเก็บ',
  })).body;
  const rcId = paid.autoCreated.receiptTaxInvoice.id;
  const rcNum = paid.autoCreated.receiptTaxInvoice.documentNumber;
  const { rows: [rc] } = await pool.query(`SELECT "depositAccount", "chequeNumber" FROM "Document" WHERE id = $1`, [rcId]);
  expect(rc).toEqual({ depositAccount: companyAccount, chequeNumber: null });

  const p = await directorPage(browser);
  await p.goto('/documents/receipts');
  await p.locator('.data-table tbody tr', { hasText: rcNum }).click();
  await expect(p.locator('.payment-info')).toContainText(companyAccount);
  await expect(p.locator('.rc-wht-missing')).toBeVisible();

  await p.selectOption('select[name="rcAttachKind"]', 'SLIP');
  await p.locator('input[name="rcFile"]').setInputFiles(PDF_FILE);
  await expect(p.locator('.rc-attach .dn-file')).toHaveCount(1);
  await expect(p.locator('.rc-wht-missing')).toBeVisible();
  await p.selectOption('select[name="rcAttachKind"]', 'WHT_CERT');
  await p.locator('input[name="rcFile"]').setInputFiles(PNG_FILE);
  await expect(p.locator('.rc-attach .dn-file')).toHaveCount(2);
  await expect(p.locator('.rc-wht-missing')).toHaveCount(0);
  await expect(p.locator('.history-item', { hasText: 'แนบไฟล์' }).first()).toBeVisible();

  await p.locator('.rc-attach .dn-file', { hasText: 'slip.pdf' }).locator('.dn-file-del').click();
  await p.fill('textarea[name="deleteAttachReason"]', 'แนบผิดไฟล์');
  await p.locator('.cd-box').getByRole('button', { name: 'ลบไฟล์', exact: true }).click();
  await expect(p.locator('.rc-attach .dn-file')).toHaveCount(1);
  await p.close();
});

test('API: กฎการแนบไฟล์ใบเสร็จ และเช็คต้องมีธนาคาร/เลขที่', async () => {
  const bn = await issuedBN();
  expect((await call('POST', `/documents/${bn.id}/pay`, { paymentDate: today, paymentMethod: 'CHEQUE', chequeBank: 'กรุงไทย' })).status).toBe(400);
  expect((await call('POST', `/documents/${bn.id}/pay`, { paymentDate: today, paymentMethod: 'BITCOIN' })).status).toBe(400);
  const file = { fileName: 'a.pdf', mimeType: 'application/pdf', dataBase64: PDF_FILE.buffer.toString('base64') };
  expect((await call('POST', `/documents/${bn.id}/attachments`, { ...file, kind: 'SLIP' })).status).toBe(400);

  const paid = (await call('POST', `/documents/${bn.id}/pay`, {
    paymentDate: today, paymentMethod: 'CHEQUE', chequeBank: 'กรุงไทย', chequeNumber: '999', chequeDate: today, whtRate: 0, whtAmount: 0,
  })).body;
  const rcId = paid.autoCreated.receiptTaxInvoice.id;
  expect((await call('POST', `/documents/${rcId}/attachments`, file)).status).toBe(400);
  expect((await call('POST', `/documents/${rcId}/attachments`, { ...file, kind: 'SLIP' }, savedToken())).status).toBe(200);

  const reissued = await call('POST', `/documents/${rcId}/reissue`, { reason: 'ชื่อลูกค้าผิด' });
  expect(reissued.status).toBe(200);
  const newId = reissued.body.id ?? reissued.body.newId;
  const { rows } = await pool.query(`SELECT "documentId", "chequeNumber" FROM "DocumentAttachment" a JOIN "Document" d ON d.id = a."documentId" WHERE d."sourceDocumentId" = $1`, [bn.id]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({ documentId: newId, chequeNumber: '999' });

  expect((await call('POST', `/documents/${bn.id}/unpay`, { reason: 'เช็คเด้ง' })).status).toBe(200);
  const { rows: [b] } = await pool.query(`SELECT "chequeNumber", "chequeBank" FROM "Document" WHERE id = $1`, [bn.id]);
  expect(b).toEqual({ chequeNumber: null, chequeBank: null });
  expect((await call('POST', `/documents/${newId}/attachments`, { ...file, kind: 'SLIP' })).status).toBe(400);
});
