import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E แบ่งงวด ${Date.now()}`;
const pool = dbPool();
let token = '';
let customerId = '';
let qt: { id: string; documentNumber: string };
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const SHOT = process.env.E2E_SHOT_DIR;

async function call(method: string, path: string, body: unknown = {}) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}

const bnBody = (amount: number, extra: any = {}) => ({
  type: 'BILLING_NOTE', customerId, sourceDocumentId: qt.id, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
  subtotal: amount, vatAmount: +(amount * 0.07).toFixed(2), total: +(amount * 1.07).toFixed(2),
  lines: [{ seq: 1, description: 'งวด', quantity: 1, unit: 'งวด', unitPrice: amount, amount }], ...extra,
});

async function directorPage(browser: Browser): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL, viewport: { width: 1400, height: 1000 },
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

async function openNewBnFromQt(p: Page) {
  await p.goto('/documents/quotations');
  await p.locator('.data-table tbody tr', { hasText: qt.documentNumber }).click();
  await p.getByRole('button', { name: '+ สร้างใบแจ้งหนี้ / วางบิล' }).click();
  await expect(p.locator('.inst-box')).toBeVisible();
}

const bns = async () => (await pool.query(
  `SELECT id, "documentNumber", total, "installmentNo", "installmentOf" FROM "Document"
   WHERE type = 'BILLING_NOTE' AND "sourceDocumentId" = $1 ORDER BY "installmentNo"`, [qt.id])).rows;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
  qt = (await call('POST', '/documents', {
    type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 10000, vatAmount: 700, total: 10700,
    lines: [{ seq: 1, description: 'พัฒนาระบบตัวอย่าง', quantity: 1, unit: 'งาน', unitPrice: 10000, amount: 10000 }],
  })).body;
  await call('POST', `/documents/${qt.id}/issue`);
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-E2E', "poDate" = now() WHERE id = $1`, [qt.id]);
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

test('งวดแรก 30% ผ่านหน้าเว็บ: ระบบสร้างรายการค่างวดให้ ยอดถูก', async ({ browser }) => {
  const p = await directorPage(browser);
  await openNewBnFromQt(p);
  await expect(p.locator('input[name="instMode"][value="FULL"]')).toBeChecked();
  await p.locator('input[name="instMode"][value="SPLIT"]').check();
  await p.fill('input[name="instNo"]', '1');
  await p.fill('input[name="instOf"]', '3');
  await p.selectOption('select[name="instBy"]', 'PCT');
  await p.fill('input[name="instPct"]', '30');
  await expect(p.locator('.inst-foot')).toContainText('3,210.00');
  await expect(p.locator('.inst-foot')).toContainText('7,490.00');
  if (SHOT) await p.locator('.inst-box').screenshot({ path: `${SHOT}/inst-form.png` });
  await p.getByRole('button', { name: 'สร้างเอกสาร' }).click();
  await expect.poll(async () => (await bns()).length).toBe(1);
  const [b1] = await bns();
  expect(b1).toMatchObject({ installmentNo: 1, installmentOf: 3 });
  expect(+b1.total).toBe(3210);
  await expect(p.locator('.inst-label')).toHaveText('งวดที่ 1/3 (30%)');
  await p.close();
});

test('API: กันวางบิลเกินคงเหลือ และกันเลขงวดซ้ำ', async () => {
  expect((await call('POST', '/documents', bnBody(5000, { installmentNo: 1, installmentOf: 3 }))).status).toBe(400);
  expect((await call('POST', '/documents', bnBody(8000, { installmentNo: 2, installmentOf: 3 }))).status).toBe(400);
  expect((await call('POST', '/documents', bnBody(5000, { installmentNo: 4, installmentOf: 3 }))).status).toBe(400);
  const b2 = await call('POST', '/documents', bnBody(5000, { installmentNo: 2, installmentOf: 3 }));
  expect(b2.status).toBe(201);
  expect((await call('PUT', `/documents/${b2.body.id}`, { subtotal: 8000, vatAmount: 560, total: 8560 })).status).toBe(400);
});

test('งวดสุดท้ายหน้าเว็บ: ค่าเริ่มต้นเป็นงวดถัดไป ยอดคงเหลือทั้งหมด · วางบิลครบแล้วออกเพิ่มไม่ได้', async ({ browser }) => {
  const p = await directorPage(browser);
  await openNewBnFromQt(p);
  await expect(p.locator('input[name="instMode"][value="SPLIT"]')).toBeChecked();
  await expect(p.locator('input[name="instMode"][value="FULL"]')).toBeDisabled();
  await expect(p.locator('input[name="instNo"]')).toHaveValue('3');
  await expect(p.locator('input[name="instOf"]')).toHaveValue('3');
  await expect(p.locator('select[name="instBy"]')).toHaveValue('REST');
  await expect(p.locator('.inst-foot')).toContainText('2,140.00');
  await expect(p.locator('.inst-foot')).toContainText('คงเหลือหลังงวดนี้ 0.00');
  await p.selectOption('select[name="instBy"]', 'AMT');
  await p.fill('input[name="instAmount"]', '3000');
  await expect(p.locator('.inst-foot')).toHaveClass(/is-error/);
  await p.selectOption('select[name="instBy"]', 'REST');
  await p.getByRole('button', { name: 'สร้างเอกสาร' }).click();
  await expect.poll(async () => (await bns()).length).toBe(3);
  await p.close();
  expect((await call('POST', '/documents', bnBody(1))).status).toBe(400);
  const { body: q } = await call('GET', `/documents/${qt.id}`);
  expect(q.remainingAmount).toBeCloseTo(0, 2);
});

test('รับชำระงวด: ใบเสร็จ RC มีป้ายงวด และ PDF ออกได้', async () => {
  const b3 = (await bns()).find(b => b.installmentNo === 3)!;
  expect((await call('POST', `/documents/${b3.id}/issue`)).status).toBe(200);
  const paid = await call('POST', `/documents/${b3.id}/pay`, { paymentDate: today, paymentMethod: 'CASH', whtRate: 0, whtAmount: 0 });
  expect(paid.status).toBe(200);
  const rcId = paid.body.autoCreated.receiptTaxInvoice.id;
  const { body: rc } = await call('GET', `/documents/${rcId}`);
  expect(rc.installmentLabel).toBe('งวดที่ 3/3 (20%)');
  const { body: bn } = await call('GET', `/documents/${b3.id}`);
  expect(bn.installmentLabel).toBe('งวดที่ 3/3 (20%)');
  for (const id of [rcId, b3.id]) {
    const pdf = (await call('GET', `/documents/${id}/pdf`)).body as Buffer;
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    if (SHOT) require('fs').writeFileSync(`${SHOT}/inst-${id === rcId ? 'rc' : 'bn'}.pdf`, pdf);
  }
});
