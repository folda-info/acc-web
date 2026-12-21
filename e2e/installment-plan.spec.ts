import { test, expect, Browser, Page } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken, deleteCustomerData } from './seed';

const CUSTOMER = `E2E ตารางงวด ${Date.now()}`;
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

const qtBody = (extra: any = {}) => ({
  type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE', subtotal: 10000, vatAmount: 700, total: 10700,
  lines: [{ seq: 1, description: 'ระบบตัวอย่าง', quantity: 1, unit: 'งาน', unitPrice: 10000, amount: 10000 }], ...extra,
});

async function directorPage(browser: Browser): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL, viewport: { width: 1400, height: 1000 },
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

async function openQt(p: Page) {
  await p.goto('/documents/quotations');
  await p.locator('.data-table tbody tr', { hasText: qt.documentNumber }).click();
}

const bns = async () => (await pool.query(
  `SELECT "documentNumber", total, "installmentNo", "installmentOf" FROM "Document"
   WHERE type = 'BILLING_NOTE' AND "sourceDocumentId" = $1 ORDER BY "installmentNo"`, [qt.id])).rows;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
  qt = (await call('POST', '/documents', qtBody())).body;
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

test('API: ตารางงวดต้องรวม 100% และมีชื่อทุกงวด', async () => {
  const bad1 = await call('POST', '/documents', qtBody({ installmentPlan: JSON.stringify([{ name: 'ก', pct: 30 }, { name: 'ข', pct: 60 }]) }));
  expect(bad1.status).toBe(400);
  expect(bad1.body.error).toContain('100%');
  expect((await call('POST', '/documents', qtBody({ installmentPlan: [{ name: '', pct: 100 }] }))).status).toBe(400);
  expect((await call('PUT', `/documents/${qt.id}`, { installmentPlan: [{ name: 'ก', pct: 120 }] })).status).toBe(400);
});

test('แก้ใบเสนอราคา: ใช้แม่แบบ 3 งวด · แก้ % ให้ไม่ครบ 100 บันทึกไม่ได้ · แก้จำนวนเงินแล้ว % ตาม', async ({ browser }) => {
  const p = await directorPage(browser);
  await openQt(p);
  await p.locator('.panel-footer').getByRole('button', { name: 'แก้ไข', exact: true }).click();
  await p.locator('.plan-box').getByRole('button', { name: '3 งวด 30/50/20' }).click();
  await expect(p.locator('input[name="planAmt0"]')).toHaveValue('3210');
  await expect(p.locator('input[name="planAmt2"]')).toHaveValue('2140');
  await p.fill('input[name="planPct2"]', '10');
  await expect(p.locator('.plan-err')).toContainText('90%');
  await p.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
  await expect(p.locator('mat-snack-bar-container, .mat-mdc-snack-bar-container').filter({ hasText: 'ตารางงวด' }).first()).toBeVisible();
  await p.fill('input[name="planPct2"]', '20');
  await p.fill('input[name="planAmt1"]', '5350');
  await expect(p.locator('input[name="planPct1"]')).toHaveValue('50');
  await p.fill('input[name="planName2"]', 'ตรวจรับงานงวดสุดท้าย');
  if (SHOT) await p.locator('.plan-box').screenshot({ path: `${SHOT}/plan-edit.png` });
  await p.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
  await expect.poll(async () =>
    JSON.parse((await pool.query(`SELECT "installmentPlan" FROM "Document" WHERE id = $1`, [qt.id])).rows[0].installmentPlan ?? '[]').length,
  ).toBe(3);
  const { rows: [r] } = await pool.query(`SELECT "installmentPlan" FROM "Document" WHERE id = $1`, [qt.id]);
  expect(JSON.parse(r.installmentPlan).map((x: any) => x.pct)).toEqual([30, 50, 20]);
  expect(JSON.parse(r.installmentPlan)[2].name).toBe('ตรวจรับงานงวดสุดท้าย');
  await p.close();
});

test('วางบิลตามตาราง: เลือกงวดถัดไปให้เอง ครบ 3 งวด · หน้าใบเสนอแสดงสถานะทุกงวด', async ({ browser }) => {
  expect((await call('POST', `/documents/${qt.id}/issue`)).status).toBe(200);
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-E2E', "poDate" = now() WHERE id = $1`, [qt.id]);
  const pdf = (await call('GET', `/documents/${qt.id}/pdf`)).body as Buffer;
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  if (SHOT) require('fs').writeFileSync(`${SHOT}/plan-qt.pdf`, pdf);

  const p = await directorPage(browser);
  await openQt(p);
  await expect(p.locator('.plan-status-tag.pending')).toHaveCount(3);
  const expected = [['มัดจำ', '3,210.00'], ['ส่งมอบงาน', '5,350.00'], ['ตรวจรับงานงวดสุดท้าย', '2,140.00']];
  for (const [i, [name, amt]] of expected.entries()) {
    await openQt(p);
    await p.getByRole('button', { name: '+ สร้างใบแจ้งหนี้ / วางบิล' }).click();
    await expect(p.locator('.inst-plan-item.active')).toContainText(`งวด ${i + 1}`);
    await expect(p.locator('.inst-plan-item:disabled')).toHaveCount(i);
    await expect(p.locator('.inst-foot')).toContainText(amt);
    await expect(p.locator('input[name="instOf"]')).toHaveValue('3');
    if (SHOT && i === 1) await p.locator('.inst-box').screenshot({ path: `${SHOT}/plan-bn.png` });
    await p.getByRole('button', { name: 'สร้างเอกสาร' }).click();
    await expect.poll(async () => (await bns()).length).toBe(i + 1);
    const b = (await bns())[i];
    expect(b).toMatchObject({ installmentNo: i + 1, installmentOf: 3 });
    const { rows: [line] } = await pool.query(
      `SELECT l.description FROM "DocumentLine" l JOIN "Document" d ON d.id = l."documentId" WHERE d."documentNumber" = $1`, [b.documentNumber]);
    expect(line.description).toContain(name);
  }
  expect((await bns()).reduce((t: number, b: any) => t + +b.total, 0)).toBeCloseTo(10700, 2);

  await openQt(p);
  await expect(p.locator('.plan-status-tag.pending')).toHaveCount(0);
  await expect(p.locator('.plan-status-tag')).toHaveCount(3);
  await expect(p.getByRole('button', { name: '+ สร้างใบแจ้งหนี้ / วางบิล' })).toHaveCount(0);
  if (SHOT) await p.locator('.plan-status').screenshot({ path: `${SHOT}/plan-status.png` });
  await p.close();
});

test('หลังอนุมัติ: กรรมการแก้ตารางงวดได้ แต่งวดที่วางบิลแล้วแก้/ลบไม่ได้', async ({ browser }) => {
  const q2 = (await call('POST', '/documents', qtBody())).body;
  expect((await call('PATCH', `/documents/${q2.id}/installment-plan`, { installmentPlan: [{ name: 'ก', pct: 100 }] })).status).toBe(400);
  await call('POST', `/documents/${q2.id}/issue`);
  await pool.query(`UPDATE "Document" SET "poNumber" = 'PO-2' WHERE id = $1`, [q2.id]);

  const p = await directorPage(browser);
  await p.goto('/documents/quotations');
  await p.locator('.data-table tbody tr', { hasText: q2.documentNumber }).click();
  await p.getByRole('button', { name: '+ ตั้งตารางงวดการชำระ' }).click();
  await p.locator('.plan-modal').getByRole('button', { name: '2 งวด 50/50' }).click();
  await p.fill('.plan-modal input[name="planNote"]', 'ตามสัญญาเลขที่ 12/2569');
  await p.getByRole('button', { name: 'บันทึกตารางงวด' }).click();
  await expect(p.locator('.plan-status-tag.pending')).toHaveCount(2);

  const b1 = await call('POST', '/documents', {
    type: 'BILLING_NOTE', customerId, sourceDocumentId: q2.id, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
    subtotal: 5000, vatAmount: 350, total: 5350, installmentNo: 1, installmentOf: 2,
    lines: [{ seq: 1, description: 'งวด 1', quantity: 1, unit: 'งวด', unitPrice: 5000, amount: 5000 }],
  });
  expect(b1.status).toBe(201);

  const patch = (plan: any[]) => call('PATCH', `/documents/${q2.id}/installment-plan`, { installmentPlan: plan });
  expect((await patch([{ name: 'มัดจำ', pct: 40 }, { name: 'ส่งมอบงาน', pct: 60 }])).status).toBe(400);
  expect((await patch([{ name: 'อื่น', pct: 100 }])).status).toBe(400);
  const ok = await patch([{ name: 'มัดจำ', pct: 50, condition: 'เมื่อลงนามสัญญา / ได้รับใบสั่งซื้อ' }, { name: 'ส่งมอบงาน', pct: 30 }, { name: 'ตรวจรับ', pct: 20 }]);
  expect(ok.status).toBe(200);

  await p.reload();
  await p.locator('.data-table tbody tr', { hasText: q2.documentNumber }).click();
  await expect(p.locator('.plan-status-row')).toHaveCount(3);
  await p.getByRole('button', { name: 'แก้ตารางงวด' }).click();
  await expect(p.locator('.plan-modal input[name="planPct0"]')).toBeDisabled();
  await expect(p.locator('.plan-modal .plan-lock')).toHaveCount(1);
  await expect(p.locator('.plan-modal input[name="planPct1"]')).toBeEnabled();
  if (SHOT) await p.locator('.plan-modal').screenshot({ path: `${SHOT}/plan-modal.png` });
  await p.locator('.plan-modal').getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(p.locator('.history-item', { hasText: 'แก้ตารางงวด' }).first()).toBeVisible();

  const { rows: [log] } = await pool.query(
    `SELECT "afterData" FROM "AuditLog" WHERE "recordId" = $1 AND action = 'PLAN_UPDATE' ORDER BY timestamp LIMIT 1`, [q2.id]);
  expect(JSON.stringify(log.afterData)).toContain('ตามสัญญาเลขที่ 12/2569');
  await p.close();
});
