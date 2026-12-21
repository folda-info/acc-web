import { test, expect } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken } from './seed';

const pool = dbPool();
let token = '';
let pvId = '';
let pvNumber = '';
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

test.beforeAll(async () => {
  token = await directorToken(pool);
  const pv = await call('POST', '/payment-vouchers', {
    payeeName: `E2E ผู้รับเงิน PV ${Date.now()}`, paymentDate: today, paymentMethod: 'TRANSFER',
    amount: 5000, vatAmount: 350, whtRate: 3, whtAmount: 150, netAmount: 5200,
    lines: [{ description: 'ค่าบริการ', amount: 5000 }],
  });
  expect(pv.status).toBe(201);
  pvId = pv.body.id;
  pvNumber = pv.body.pvNumber;
  expect((await call('PATCH', `/payment-vouchers/${pvId}/pay`, {})).status).toBe(200);
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM "Transaction" WHERE "pvId" = $1`, [pvId]);
  await pool.query(`DELETE FROM "PaymentVoucherLine" WHERE "pvId" = $1`, [pvId]);
  await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = $1`, [pvId]);
  await pool.query(`DELETE FROM "PaymentVoucher" WHERE id = $1`, [pvId]);
  await pool.end();
});

test('รายรับ-รายจ่าย: PV ลงยอดเงินออกจริง (หลัง VAT/หัก ณ ที่จ่าย) แต่ข้อมูล P&L คงยอดก่อน VAT', async ({ page }) => {
  const list = await call('GET', `/transactions?search=${pvNumber}`);
  expect(list.body.totals.expense).toBe(5200);
  const { rows: [exp] } = await pool.query(`SELECT amount FROM "Transaction" WHERE "pvId" = $1 AND type = 'EXPENSE'`, [pvId]);
  expect(+exp.amount).toBe(5000);

  await page.addInitScript(t => localStorage.setItem('acc_token', t), token);
  await page.goto('/cashflow');
  await page.fill('.search-input', pvNumber);
  const row = page.locator('.data-table tbody tr', { hasText: pvNumber }).filter({ hasText: 'จ่าย' }).first();
  await expect(row.locator('.amt-expense')).toContainText('-5,200.00');
  await expect(row.locator('.amt-breakdown')).toHaveText('5,000.00 + VAT 350.00 − หัก ณ ที่จ่าย 150.00');
});
