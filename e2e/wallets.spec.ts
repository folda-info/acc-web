import { test, expect } from '@playwright/test';
import { API } from './helpers';
import { dbPool, directorToken } from './seed';

const pool = dbPool();
let token = '';
const txIds: string[] = [];
const pvIds: string[] = [];
const tag = `E2E กระเป๋าเงิน ${Date.now()}`;
const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const day = '2099-02-01';
let savedOpening: any[] = [];

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

const balances = async () => (await call('GET', '/transactions/balances')).body;
const round = (n: number) => Math.round(n * 100) / 100;

async function transfer(body: Record<string, unknown>) {
  const res = await call('POST', '/transactions/transfer', { from: 'BANK', to: 'CASH', date: day, description: tag, ...body });
  if (res.status === 201) txIds.push(res.body.id);
  return res;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  savedOpening = (await pool.query(`SELECT * FROM "Transaction" WHERE type = 'OPENING'`)).rows;
  for (const account of ['BANK', 'CASH'])
    expect((await call('PUT', '/transactions/opening', { account, amount: 10000, date: '2099-01-01' })).status).toBe(200);
});

test.afterAll(async () => {
  if (pvIds.length) {
    await pool.query(`DELETE FROM "Transaction" WHERE "pvId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "PaymentVoucherLine" WHERE "pvId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [pvIds]);
    await pool.query(`DELETE FROM "PaymentVoucher" WHERE id = ANY($1::uuid[])`, [pvIds]);
  }
  await pool.query(`DELETE FROM "Transaction" WHERE "transferId" = ANY($1::uuid[])`, [txIds]);
  await pool.query(`DELETE FROM "Transaction" WHERE id = ANY($1::uuid[]) OR description LIKE $2`, [txIds, `%${tag}%`]);
  await pool.query(`DELETE FROM "Transaction" WHERE period = '2/2099' AND type IN ('WHT_PAYABLE', 'WHT_FILED', 'VAT_PAID')`);
  await pool.query(`DELETE FROM "VATReturn" WHERE period = '2099-02'`);
  await pool.query(`DELETE FROM "Document" WHERE "documentNumber" LIKE 'E2EVAT%'`);
  await pool.query(`DELETE FROM "Transaction" WHERE type = 'OPENING'`);
  for (const o of savedOpening)
    await pool.query(`INSERT INTO "Transaction" (id, type, account, amount, date, period, description, "createdById", "createdAt")
      VALUES ($1, 'OPENING', $2, $3, $4, $5, $6, $7, $8)`, [o.id, o.account, o.amount, o.date, o.period, o.description, o.createdById, o.createdAt]);
  await pool.end();
});

test('โอนธนาคาร → เงินสดย่อย พร้อมค่าธรรมเนียม: ยอดย้ายกระเป๋า รายจ่ายนับแค่ค่าธรรมเนียม', async () => {
  const before = await balances();
  const res = await transfer({ amount: 5000, fee: 15 });
  expect(res.status).toBe(201);
  const after = await balances();
  expect(round(after.BANK.balance - before.BANK.balance)).toBe(-5015);
  expect(round(after.CASH.balance - before.CASH.balance)).toBe(5000);
  expect(round(after.total - before.total)).toBe(-15);

  const { rows } = await pool.query(`SELECT type, category, account, amount FROM "Transaction" WHERE "transferId" = $1`, [res.body.id]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ type: 'EXPENSE', category: 'ค่าธรรมเนียม Bank', account: 'BANK' });
  expect(+rows[0].amount).toBe(15);

  const list = await call('GET', `/transactions?search=${encodeURIComponent(tag)}`);
  expect(list.body.totals.income).toBe(0);
  const row = list.body.items.find((t: any) => t.id === res.body.id);
  expect(row.feeAmount).toBe(15);
});

test('ค่าธรรมเนียมที่ผูกกับรายการโอน ลบ/แก้ตรงๆ ไม่ได้', async () => {
  const res = await transfer({ amount: 100, fee: 10 });
  const { rows: [fee] } = await pool.query(`SELECT id FROM "Transaction" WHERE "transferId" = $1`, [res.body.id]);
  expect((await call('DELETE', `/transactions/${fee.id}`)).status).toBe(400);
  expect((await call('PUT', `/transactions/${fee.id}`, { type: 'EXPENSE', amount: 1, date: day })).status).toBe(400);
});

test('ลบรายการโอนแบบไม่เก็บค่าธรรมเนียม: ยอดกลับเหมือนเดิม', async () => {
  const before = await balances();
  const res = await transfer({ amount: 2000, fee: 15 });
  expect((await call('DELETE', `/transactions/${res.body.id}`)).status).toBe(204);
  const after = await balances();
  expect(round(after.BANK.balance)).toBe(round(before.BANK.balance));
  expect(round(after.CASH.balance)).toBe(round(before.CASH.balance));
  expect((await pool.query(`SELECT 1 FROM "Transaction" WHERE "transferId" = $1`, [res.body.id])).rowCount).toBe(0);
});

test('ลบรายการโอนแบบเก็บค่าธรรมเนียม: เหลือรายจ่าย 15 ที่แก้/ลบเองได้', async () => {
  const before = await balances();
  const res = await transfer({ amount: 2000, fee: 15 });
  const { rows: [fee] } = await pool.query(`SELECT id FROM "Transaction" WHERE "transferId" = $1`, [res.body.id]);
  txIds.push(fee.id);
  expect((await call('DELETE', `/transactions/${res.body.id}?keepFee=1`)).status).toBe(204);
  const after = await balances();
  expect(round(after.BANK.balance - before.BANK.balance)).toBe(-15);
  expect(round(after.CASH.balance - before.CASH.balance)).toBe(0);
  const { rows: [kept] } = await pool.query(`SELECT "transferId", description FROM "Transaction" WHERE id = $1`, [fee.id]);
  expect(kept.transferId).toBeNull();
  expect(kept.description).toContain('ลบรายการโอนแล้ว');
  expect((await call('DELETE', `/transactions/${fee.id}`)).status).toBe(204);
});

test('โอนผิดรูปแบบถูกปฏิเสธ', async () => {
  expect((await transfer({ amount: 100, to: 'BANK' })).status).toBe(400);
  expect((await transfer({ amount: 0 })).status).toBe(400);
  expect((await transfer({ amount: 100, fee: -5 })).status).toBe(400);
  expect((await call('POST', '/transactions', { type: 'TRANSFER', amount: 100, date: today })).status).toBe(400);
});

test('รายจ่ายเงินสดลงตรงหน้ารายรับ-รายจ่าย หักจากเงินสดย่อย ไม่กระทบธนาคาร', async () => {
  const before = await balances();
  const res = await call('POST', '/transactions', {
    type: 'EXPENSE', category: 'อื่นๆ', amount: 300, paymentMethod: 'CASH', date: day, description: tag,
  });
  expect(res.status).toBe(201);
  txIds.push(res.body.id);
  expect(res.body.account).toBe('CASH');
  const after = await balances();
  expect(round(after.CASH.balance - before.CASH.balance)).toBe(-300);
  expect(round(after.BANK.balance - before.BANK.balance)).toBe(0);

  const cashOnly = await call('GET', `/transactions?account=CASH&search=${encodeURIComponent(tag)}`);
  expect(cashOnly.body.items.some((t: any) => t.id === res.body.id)).toBe(true);
  const bankOnly = await call('GET', `/transactions?account=BANK&search=${encodeURIComponent(tag)}`);
  expect(bankOnly.body.items.some((t: any) => t.id === res.body.id)).toBe(false);
});

test('จ่าย PV เงินสด ลงกระเป๋าเงินสดย่อย', async () => {
  const pv = await call('POST', '/payment-vouchers', {
    payeeName: tag, paymentDate: '2020-05-15', paymentMethod: 'CASH',
    amount: 500, netAmount: 500, lines: [{ description: 'ก', amount: 500 }],
  });
  expect(pv.status).toBe(201);
  pvIds.push(pv.body.id);
  expect((await call('PATCH', `/payment-vouchers/${pv.body.id}/pay`, {})).status).toBe(200);
  const { rows } = await pool.query(`SELECT account FROM "Transaction" WHERE "pvId" = $1 AND type = 'EXPENSE'`, [pv.body.id]);
  expect(rows.map(r => r.account)).toEqual(['CASH']);
});

test('ยอดยกมา: นับเฉพาะรายการตั้งแต่วันที่ยกมา', async () => {
  expect((await call('PUT', '/transactions/opening', { account: 'CASH', amount: -1, date: '2099-03-01' })).status).toBe(400);
  const res = await call('PUT', '/transactions/opening', { account: 'CASH', amount: 1000, date: '2099-03-01' });
  expect(res.status).toBe(200);
  expect(res.body.CASH.balance).toBe(1000);
  expect(res.body.CASH.opening.amount).toBe(1000);

  const exp = await call('POST', '/transactions', {
    type: 'EXPENSE', category: 'อื่นๆ', amount: 120, paymentMethod: 'CASH', date: '2099-03-02', description: tag,
  });
  txIds.push(exp.body.id);
  expect((await balances()).CASH.balance).toBe(880);

  const again = await call('PUT', '/transactions/opening', { account: 'CASH', amount: 2000, date: '2099-03-01' });
  expect(again.body.CASH.balance).toBe(1880);
  expect((await pool.query(`SELECT 1 FROM "Transaction" WHERE type = 'OPENING' AND account = 'CASH'`)).rowCount).toBe(1);

  const list = await call('GET', `/transactions?year=2099`);
  expect(list.body.items.some((t: any) => t.type === 'OPENING')).toBe(false);
});

test('แนบรูปบิล: อัปโหลด ดู นับในรายการ และลบตามเมื่อลบรายการ', async () => {
  const tx = await call('POST', '/transactions', {
    type: 'EXPENSE', category: 'อื่นๆ', amount: 20, paymentMethod: 'CASH', date: today, description: tag,
  });
  txIds.push(tx.body.id);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c90000000049454e44ae426082', 'hex');
  expect((await call('POST', `/transactions/${tx.body.id}/attachments`, { fileName: 'bill.txt', mimeType: 'text/plain', dataBase64: 'aGk=' })).status).toBe(400);
  const up = await call('POST', `/transactions/${tx.body.id}/attachments`, { fileName: 'บิล.png', mimeType: 'image/png', dataBase64: png.toString('base64') });
  expect(up.status).toBe(201);

  const list = await call('GET', `/transactions?search=${encodeURIComponent(tag)}`);
  expect(list.body.items.find((t: any) => t.id === tx.body.id).attachments).toBe(1);

  const file = await fetch(`${API}/transactions/${tx.body.id}/attachments/${up.body.id}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(file.headers.get('content-type')).toContain('image/png');
  expect(Buffer.from(await file.arrayBuffer()).equals(png)).toBe(true);

  expect((await call('DELETE', `/transactions/${tx.body.id}`)).status).toBe(204);
  expect((await pool.query(`SELECT 1 FROM "TransactionAttachment" WHERE id = $1`, [up.body.id])).rowCount).toBe(0);
});

test('ยื่น ภ.ง.ด. แล้ว เงินนำส่งหักจากยอดธนาคาร ไม่กระทบเงินสดย่อย', async () => {
  await pool.query(`INSERT INTO "Transaction" (id, type, amount, period, date, description, "createdAt")
    VALUES (gen_random_uuid(), 'WHT_PAYABLE', 90, '2/2099', $1, $2, now())`, [day, tag]);
  const before = await balances();
  const res = await call('POST', '/transactions/wht-file', { period: '2/2099', date: day });
  expect(res.status).toBe(201);
  expect(res.body.account).toBe('BANK');
  const after = await balances();
  expect(round(after.BANK.balance - before.BANK.balance)).toBe(-90);
  expect(after.CASH.balance).toBe(before.CASH.balance);
  const bank = await call('GET', '/transactions?year=2099&month=2&account=BANK&limit=100');
  expect(bank.body.items.some((t: any) => t.id === res.body.id)).toBe(true);
  expect(bank.body.totals.expense).toBe(round(bank.body.items.filter((t: any) => t.type === 'EXPENSE')
    .reduce((s: number, t: any) => s + Number(t.netAmount ?? t.amount), 0)));
  const cash = await call('GET', '/transactions?year=2099&month=2&account=CASH&limit=100');
  expect(cash.body.items.some((t: any) => t.id === res.body.id)).toBe(false);
});

test('ปิดงวด ภ.พ.30 ที่ต้องชำระ ลงเงินนำส่งหักธนาคาร · ปิดซ้ำยอดเปลี่ยนตาม · ไม่ต้องชำระไม่ลง', async () => {
  const { rows: [c] } = await pool.query(`SELECT id FROM "Customer" LIMIT 1`);
  const { rows: [u] } = await pool.query(`SELECT id FROM "User" LIMIT 1`);
  await pool.query(`INSERT INTO "Document" ("documentNumber", type, status, "customerId", "issueDate", subtotal, "vatAmount", total, "vatPeriod", "createdById")
    VALUES ($1, 'TAX_INVOICE', 'ISSUED', $2, $3, 10000, 700, 10700, '2099-02', $4)`, [`E2EVAT${Date.now()}`, c.id, day, u.id]);
  const vatPaid = async () => (await pool.query(`SELECT id, amount, account FROM "Transaction" WHERE type = 'VAT_PAID' AND period = '2/2099'`)).rows;

  expect((await call('POST', '/vat/2099-02/close', { vatInput: 200 })).status).toBe(200);
  let rows = await vatPaid();
  expect(rows).toHaveLength(1);
  expect(+rows[0].amount).toBe(500);
  expect(rows[0].account).toBe('BANK');

  await pool.query(`UPDATE "Transaction" SET date = $1 WHERE id = $2`, [day, rows[0].id]);
  const before = await balances();
  expect((await call('POST', '/vat/2099-02/close', { vatInput: 300 })).status).toBe(200);
  rows = await vatPaid();
  expect(rows).toHaveLength(1);
  expect(+rows[0].amount).toBe(400);
  await pool.query(`UPDATE "Transaction" SET date = $1 WHERE id = $2`, [day, rows[0].id]);
  expect(round((await balances()).BANK.balance - before.BANK.balance)).toBe(100);

  expect((await call('POST', '/vat/2099-02/close', { vatInput: 900 })).status).toBe(200);
  expect(await vatPaid()).toHaveLength(0);
});

test('สร้าง PV พร้อมกันหลายใบ ได้เลขไม่ซ้ำ ไม่ error', async () => {
  const body = { payeeName: tag, paymentDate: today, paymentMethod: 'TRANSFER', amount: 100, netAmount: 100,
    lines: [{ description: 'ก', amount: 100 }] };
  const res = await Promise.all([1, 2, 3, 4].map(() => call('POST', '/payment-vouchers', body)));
  for (const r of res) if (r.body?.id) pvIds.push(r.body.id);
  expect(res.map(r => r.status)).toEqual([201, 201, 201, 201]);
  expect(new Set(res.map(r => r.body.pvNumber)).size).toBe(4);
});

test('เงินสดย่อยติดลบไม่ได้ทุกทาง · ธนาคารติดลบต้องยืนยันก่อน', async () => {
  const neg = `E2E ติดลบ ${Date.now()}`;
  const mine: string[] = [];
  const post = async (path: string, body: Record<string, unknown>) => {
    const r = await call('POST', path, { description: neg, ...body });
    if (r.status === 201) mine.push(r.body.id);
    return r;
  };
  const move = (from: string, to: string, amount: number, date: string, extra: Record<string, unknown> = {}) =>
    post('/transactions/transfer', { from, to, amount, date, ...extra });
  const cashExpense = (amount: number, date: string) =>
    post('/transactions', { type: 'EXPENSE', category: 'อื่นๆ', amount, paymentMethod: 'CASH', date });

  try {
    expect((await call('PUT', '/transactions/opening', { account: 'CASH', amount: 500, date: '2099-05-01' })).status).toBe(200);
    expect((await call('PUT', '/transactions/opening', { account: 'BANK', amount: 1000, date: '2099-05-01' })).status).toBe(200);

    const over = await move('CASH', 'BANK', 600, '2099-05-02');
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('CASH_NEGATIVE');
    expect(over.body.error).toContain('เงินสดย่อยไม่พอ');
    expect((await move('CASH', 'BANK', 490, '2099-05-02', { fee: 15 })).status).toBe(400);
    expect((await move('CASH', 'BANK', 500, '2099-05-02')).status).toBe(201);
    expect((await balances()).CASH.balance).toBe(0);

    expect((await cashExpense(1, '2099-05-03')).status).toBe(400);

    const refill = await move('BANK', 'CASH', 300, '2099-05-10');
    expect(refill.status).toBe(201);
    expect((await cashExpense(200, '2099-05-05')).status).toBe(400);
    const spent = await cashExpense(200, '2099-05-11');
    expect(spent.status).toBe(201);

    const del = await call('DELETE', `/transactions/${refill.body.id}`);
    expect(del.status).toBe(400);
    expect(del.body.code).toBe('CASH_NEGATIVE');

    const edit = await call('PUT', `/transactions/${spent.body.id}`, {
      type: 'EXPENSE', category: 'อื่นๆ', amount: 400, paymentMethod: 'CASH', date: '2099-05-11', description: neg });
    expect(edit.status).toBe(400);
    const toBank = await call('PUT', `/transactions/${spent.body.id}`, {
      type: 'EXPENSE', category: 'อื่นๆ', amount: 200, paymentMethod: 'TRANSFER', date: '2099-05-11', description: neg });
    expect(toBank.status).toBe(200);

    expect((await call('PUT', '/transactions/opening', { account: 'CASH', amount: 100, date: '2099-05-01' })).status).toBe(400);

    const pv = await call('POST', '/payment-vouchers', {
      payeeName: tag, paymentDate: '2099-05-04', paymentMethod: 'CASH', amount: 100, netAmount: 100,
      lines: [{ description: 'ก', amount: 100 }] });
    pvIds.push(pv.body.id);
    const pay = await call('PATCH', `/payment-vouchers/${pv.body.id}/pay`, {});
    expect(pay.status).toBe(400);
    expect(pay.body.code).toBe('CASH_NEGATIVE');
    expect((await pool.query(`SELECT status FROM "PaymentVoucher" WHERE id = $1`, [pv.body.id])).rows[0].status).toBe('DRAFT');

    const bank = await move('BANK', 'CASH', 5000, '2099-05-12');
    expect(bank.status).toBe(409);
    expect(bank.body.code).toBe('BANK_NEGATIVE');
    expect((await move('BANK', 'CASH', 5000, '2099-05-12', { allowNegative: true })).status).toBe(201);
    const bankExp = await post('/transactions', { type: 'EXPENSE', category: 'อื่นๆ', amount: 50, paymentMethod: 'TRANSFER', date: '2099-05-13' });
    expect(bankExp.status).toBe(409);
    expect((await post('/transactions', { type: 'EXPENSE', category: 'อื่นๆ', amount: 50, paymentMethod: 'TRANSFER', date: '2099-05-13', allowNegative: true })).status).toBe(201);
    expect((await post('/transactions', { type: 'INCOME', category: 'อื่นๆ', amount: 10, paymentMethod: 'TRANSFER', date: '2099-05-14' })).status).toBe(201);
  } finally {
    await pool.query(`DELETE FROM "Transaction" WHERE "transferId" = ANY($1::uuid[]) OR id = ANY($1::uuid[]) OR description = $2`, [mine, neg]);
  }
});

test('หน้าจอ: โอนออกจากเงินสดย่อยเกินยอดกดไม่ได้ · ธนาคารติดลบถามยืนยันก่อน', async ({ page }) => {
  await pool.query(`DELETE FROM "Transaction" WHERE type = 'OPENING'`);
  expect((await call('PUT', '/transactions/opening', { account: 'CASH', amount: 100000, date: today })).status).toBe(200);
  expect((await call('PUT', '/transactions/opening', { account: 'BANK', amount: 1000, date: today })).status).toBe(200);
  await page.addInitScript(t => localStorage.setItem('acc_token', t), token);
  await page.goto('/cashflow');
  await page.getByRole('button', { name: '⇄ โอนระหว่างกระเป๋า' }).click();
  await page.locator('.swap-btn').click();
  await expect(page.locator('.avail')).toContainText('มีอยู่');
  await page.locator('input[name="tAmount"]').fill('999999');
  await expect(page.locator('.hint.danger')).toContainText('เงินสดย่อยไม่พอ');
  await expect(page.getByRole('button', { name: 'บันทึกการโอน' })).toBeDisabled();

  await page.locator('.swap-btn').click();
  await expect(page.locator('.hint.warn')).toContainText('ยอดธนาคารในระบบจะติดลบ');
  await page.locator('input[name="tDesc"]').fill(tag);
  await page.getByRole('button', { name: 'บันทึกการโอน' }).click();
  await expect(page.getByText('ยอดธนาคารจะติดลบ')).toBeVisible();
  expect((await pool.query(`SELECT 1 FROM "Transaction" WHERE type = 'TRANSFER' AND amount = 999999`)).rowCount).toBe(0);
  await page.getByRole('button', { name: 'บันทึกต่อ' }).click();
  await expect(page.locator('.form-panel')).toHaveCount(0);
  const { rows } = await pool.query(`SELECT id FROM "Transaction" WHERE type = 'TRANSFER' AND amount = 999999 AND description = $1`, [tag]);
  expect(rows).toHaveLength(1);
  await pool.query(`DELETE FROM "Transaction" WHERE id = $1`, [rows[0].id]);
});

test('หน้าจอ: การ์ดยอดกระเป๋า + โอนพร้อมค่าธรรมเนียม + ลบแบบเก็บค่าธรรมเนียม', async ({ page }) => {
  for (const account of ['BANK', 'CASH'])
    expect((await call('PUT', '/transactions/opening', { account, amount: 100000, date: today })).status).toBe(200);
  await page.addInitScript(t => localStorage.setItem('acc_token', t), token);
  await page.goto('/cashflow');
  const cashCard = page.locator('.wallet-card', { hasText: 'เงินสดย่อย' });
  await expect(cashCard.locator('.wallet-value')).toHaveText(/\d/);
  const cardBefore = await cashCard.locator('.wallet-value').innerText();

  await page.getByRole('button', { name: '⇄ โอนระหว่างกระเป๋า' }).click();
  await page.locator('input[name="tAmount"]').fill('700');
  await page.locator('input[name="tFee"]').fill('15');
  await page.locator('input[name="tDesc"]').fill(tag);
  await expect(page.locator('.hint', { hasText: 'ค่าธรรมเนียม 15.00' })).toBeVisible();
  await page.getByRole('button', { name: 'บันทึกการโอน' }).click();

  await expect(cashCard.locator('.wallet-value')).not.toHaveText(cardBefore);

  await page.locator('input.search-input').fill(tag);
  const row = page.locator('tr.row-transfer', { hasText: tag }).filter({ hasText: '700.00' });
  await expect(row).toContainText('ธนาคาร → เงินสดย่อย');
  await expect(row).toContainText('ค่าธรรมเนียม 15.00');
  const { rows: [t] } = await pool.query(`SELECT id FROM "Transaction" WHERE type = 'TRANSFER' AND description = $1 AND amount = 700`, [tag]);
  txIds.push(t.id);

  await row.getByTitle('ลบ').click();
  await page.locator('.keep-fee').click();
  await page.getByRole('button', { name: 'ลบ', exact: true }).click();
  await expect(row).toHaveCount(0);

  expect((await pool.query(`SELECT 1 FROM "Transaction" WHERE id = $1`, [t.id])).rowCount).toBe(0);
  const { rows: fees } = await pool.query(
    `SELECT amount, "transferId", account FROM "Transaction" WHERE type = 'EXPENSE' AND "transferId" IS NULL AND description LIKE $1`, [`ค่าธรรมเนียมโอน%${tag}%ลบรายการโอนแล้ว%`]);
  expect(fees).toHaveLength(1);
  expect(+fees[0].amount).toBe(15);
  expect(fees[0].transferId).toBeNull();
  expect(fees[0].account).toBe('BANK');
});
