import { test, expect } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken } from './seed';

const pool = dbPool();
let token = '';
const pvIds: string[] = [];
const txIds: string[] = [];
const tag = `E2E PV ลบแถว ${Date.now()}`;
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

const pvBody = (lines: string[], paymentDate = today) => ({
  payeeName: tag, paymentDate, paymentMethod: 'TRANSFER',
  amount: 3000, vatRate: 7, vatAmount: 210, whtRate: 3, whtAmount: 90, netAmount: 3120,
  lines: lines.map((description, i) => ({ description, amount: i === 0 ? 3000 : 0 })),
});

async function createPv(lines: string[], paymentDate = today) {
  const res = await call('POST', '/payment-vouchers', pvBody(lines, paymentDate));
  expect(res.status).toBe(201);
  pvIds.push(res.body.id);
  return res.body.id as string;
}

const count = async (sql: string, id: string) => Number((await pool.query(sql, [id])).rows[0].n);

test.beforeAll(async () => { token = await directorToken(pool); });

test.afterAll(async () => {
  if (pvIds.length) {
    await pool.query(`DELETE FROM "Transaction" WHERE "pvId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "PaymentVoucherLine" WHERE "pvId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "PaymentVoucher" WHERE id = ANY($1::uuid[])`, [pvIds]);
  }
  if (txIds.length) await pool.query(`DELETE FROM "Transaction" WHERE id = ANY($1::uuid[])`, [txIds]);
  await pool.end();
});

test('แก้ PV ร่างที่มีหลายรายการได้ และรายการเก่าถูกแทนที่ทั้งหมด', async () => {
  const id = await createPv(['ก', 'ข']);
  const put = await call('PUT', `/payment-vouchers/${id}`, pvBody(['ค', 'ง', 'จ']));
  expect(put.status).toBe(200);
  expect(put.body.lines.map((l: any) => l.description)).toEqual(['ค', 'ง', 'จ']);
});

test('ลบ PV ร่างที่มีหลายรายการ ไม่เหลือรายการค้าง', async () => {
  const id = await createPv(['ก', 'ข', 'ค']);
  expect((await call('DELETE', `/payment-vouchers/${id}`)).status).toBe(200);
  expect(await count(`SELECT count(*) n FROM "PaymentVoucherLine" WHERE "pvId" = $1`, id)).toBe(0);
});

test('ยกเลิก PV ที่จ่ายแล้ว ลบรายจ่าย ภาษีหัก ณ ที่จ่าย และ VAT ซื้อ ครบทุกรายการ', async () => {
  const id = await createPv(['ก', 'ข'], '2020-01-15');
  expect((await call('PATCH', `/payment-vouchers/${id}/pay`, {})).status).toBe(200);
  expect(await count(`SELECT count(*) n FROM "Transaction" WHERE "pvId" = $1`, id)).toBe(3);
  expect((await call('PATCH', `/payment-vouchers/${id}/void`, {})).status).toBe(200);
  expect(await count(`SELECT count(*) n FROM "Transaction" WHERE "pvId" = $1`, id)).toBe(0);
});

test('ยกเลิก PV ไม่ได้ ถ้ายื่น ภ.ง.ด. งวดนั้นแล้ว', async () => {
  const id = await createPv(['ก'], '2020-02-15');
  expect((await call('PATCH', `/payment-vouchers/${id}/pay`, {})).status).toBe(200);
  const { rows: [wht] } = await pool.query(`SELECT period FROM "Transaction" WHERE "pvId" = $1 AND type = 'WHT_PAYABLE'`, [id]);
  const already = (await pool.query(`SELECT 1 FROM "Transaction" WHERE type = 'WHT_FILED' AND period = $1`, [wht.period])).rowCount;
  if (!already) {
    const { rows: [f] } = await pool.query(
      `INSERT INTO "Transaction" (id, type, amount, period, date, description, "createdAt")
       VALUES (gen_random_uuid(), 'WHT_FILED', 0, $1, now(), $2, now()) RETURNING id`, [wht.period, tag]);
    txIds.push(f.id);
  }
  const res = await call('PATCH', `/payment-vouchers/${id}/void`, {});
  expect(res.status).toBe(400);
  expect(res.body.error).toContain('ยื่น ภ.ง.ด.');
  expect(await count(`SELECT count(*) n FROM "Transaction" WHERE "pvId" = $1`, id)).toBe(3);
});

test('รายรับ-รายจ่าย: รายรับนับยอดเงินเข้าจริง (หลังลูกค้าหัก ณ ที่จ่าย)', async () => {
  const res = await call('POST', '/transactions', {
    type: 'INCOME', category: 'อื่นๆ', amount: 10700, whtRate: 3, date: today, description: tag,
  });
  expect(res.status).toBe(201);
  txIds.push(res.body.id);
  const list = await call('GET', `/transactions?search=${encodeURIComponent(tag)}`);
  expect(list.body.totals.income).toBe(10379);
});

test('ค่าธรรมเนียมโอน: จ่าย PV แล้วแยกเป็นรายจ่าย "ค่าธรรมเนียม Bank" · ยกเลิกแบบไม่เก็บ ลบตาม', async () => {
  const id = await createPv(['ก'], '2020-03-15');
  const put = await call('PUT', `/payment-vouchers/${id}`, { ...pvBody(['ก'], '2020-03-15'), bankFee: 15 });
  expect(put.status).toBe(200);
  expect((await call('PATCH', `/payment-vouchers/${id}/pay`, {})).status).toBe(200);

  const { rows: [fee] } = await pool.query(
    `SELECT amount, "netAmount" FROM "Transaction" WHERE "pvId" = $1 AND type = 'EXPENSE' AND category = 'ค่าธรรมเนียม Bank'`, [id]);
  expect(+fee.amount).toBe(15);
  expect(+fee.netAmount).toBe(15);
  const list = await call('GET', `/transactions?search=${put.body.pvNumber}`);
  expect(list.body.totals.expense).toBe(3135);

  expect((await call('PATCH', `/payment-vouchers/${id}/void`, {})).status).toBe(200);
  expect(await count(`SELECT count(*) n FROM "Transaction" WHERE "pvId" = $1`, id)).toBe(0);
});

test('ค่าธรรมเนียมโอน: ติดลบไม่ได้', async () => {
  const id = await createPv(['ก'], '2020-03-15');
  const put = await call('PUT', `/payment-vouchers/${id}`, { ...pvBody(['ก'], '2020-03-15'), bankFee: -5 });
  expect(put.status).toBe(400);
});

test('ค่าธรรมเนียมโอน: ยกเลิก PV แบบติ๊ก "โอนไปแล้วจริง" (กดผ่านหน้าจอ) เก็บค่าธรรมเนียมไว้รายการเดียว', async ({ page }) => {
  const id = await createPv(['ก'], '2020-04-15');
  expect((await call('PUT', `/payment-vouchers/${id}`, { ...pvBody(['ก'], '2020-04-15'), bankFee: 15 })).status).toBe(200);
  expect((await call('PATCH', `/payment-vouchers/${id}/pay`, {})).status).toBe(200);

  await page.addInitScript(t => localStorage.setItem('acc_token', t), token);
  await page.goto(`/payment-vouchers/${id}/edit`);
  await expect(page.locator('.total-item', { hasText: 'เงินออกจากบัญชีรวม' })).toContainText('3,135.00');
  await page.getByRole('button', { name: 'ยกเลิกการจ่าย' }).click();
  await page.getByText('โอนไปแล้วจริง').click();
  await page.getByRole('button', { name: 'ยืนยันยกเลิก' }).click();
  await expect(page.locator('.status-badge.void')).toBeVisible();

  const { rows } = await pool.query(`SELECT type, category, amount, description FROM "Transaction" WHERE "pvId" = $1`, [id]);
  expect(rows).toHaveLength(1);
  expect(rows[0].category).toBe('ค่าธรรมเนียม Bank');
  expect(+rows[0].amount).toBe(15);
  expect(rows[0].description).toContain('ยกเลิกแล้ว');
});
