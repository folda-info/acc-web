import { test, expect, Page, Browser } from '@playwright/test';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const apiDir = resolve(process.cwd(), '../acc-api');
const req = createRequire(resolve(apiDir, 'package.json'));
const { createSigner } = req('fast-jwt');
const { Pool } = req('pg');

function apiEnv(name: string): string | undefined {
  const line = readFileSync(resolve(apiDir, '.env'), 'utf8').split('\n').find(l => l.startsWith(name + '='));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '');
}

const pool = new Pool({ connectionString: apiEnv('DATABASE_URL') });
const CUSTOMER = `E2E ใช้งานจริง ${Date.now()}`;

let admin: Page;
let director: Page;

async function loginDirector(browser: Browser): Promise<Page> {
  const base = test.info().project.use.baseURL!;
  const { rows } = await pool.query(`SELECT id, username FROM "User" WHERE role = 'DIRECTOR' LIMIT 1`);
  if (!rows.length) throw new Error('ไม่มีบัญชีกรรมการใน DB');
  const pass = process.env['E2E_DIRECTOR_PASS'];
  if (pass) {
    const ctx = await browser.newContext({ baseURL: base, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.fill('input[name="username"]', process.env['E2E_DIRECTOR_USER'] ?? rows[0].username);
    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard', { timeout: 15000 });
    return page;
  }
  const sign = createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 3_600_000 });
  const token = sign({ id: rows[0].id, username: rows[0].username, role: 'DIRECTOR' });
  const ctx = await browser.newContext({
    baseURL: base,
    storageState: { cookies: [], origins: [{ origin: base, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

const footerBtn = (p: Page, name: string) => p.locator('.doc-detail-panel .panel-footer').getByRole('button', { name, exact: true });
const detailStatus = (p: Page) => p.locator('.doc-detail-panel .panel-header-right .badge');
const confirmBtn = (p: Page, name: string) => p.locator('.cd-box').getByRole('button', { name, exact: true });

async function openDoc(p: Page, path: string, docNumber: string) {
  await p.goto(path);
  await p.locator('.data-table tbody tr', { hasText: docNumber }).click();
  await expect(p.locator('.doc-detail-panel .panel-docnum')).toHaveText(docNumber);
}

async function listStatus(p: Page, path: string, docNumber: string) {
  await p.goto(path);
  return p.locator('.data-table tbody tr', { hasText: docNumber }).locator('.badge');
}

async function toastText(p: Page, pattern: RegExp) {
  const t = p.locator('mat-snack-bar-container, .mat-mdc-snack-bar-container').filter({ hasText: pattern }).first();
  await expect(t).toBeVisible({ timeout: 8000 });
  return (await t.innerText()).trim();
}

async function cashflowRows(p: Page, keyword: string) {
  await p.goto('/cashflow');
  await p.locator('.search-input').fill(keyword);
  const rows = p.locator('.cf-table tbody tr', { hasText: keyword });
  await expect(rows.first()).toBeVisible({ timeout: 8000 });
  return rows;
}

async function createBillingNote(p: Page, amount: string): Promise<string> {
  await p.goto('/documents/billing-notes');
  await p.getByRole('button', { name: /สร้างใบแจ้งหนี้/ }).click();
  await expect(p.locator('.doc-form-panel')).toBeVisible();
  const opt = p.locator('select[name="customer"] option', { hasText: CUSTOMER });
  await expect(opt).toBeAttached({ timeout: 8000 });
  await p.selectOption('select[name="customer"]', { label: CUSTOMER });
  const row = p.locator('.lines-table tbody tr').first();
  await row.locator('input.line-input').first().fill('ค่าบริการติดตั้งระบบ');
  await row.locator('input.line-input.num').nth(0).fill('1');
  await row.locator('input.line-input.num').nth(1).fill(amount);
  await p.click('input[name="senderSearch"]');
  await p.locator('.ss-opt').nth(1).click();
  await p.check('input[name="showBankInfo"]');
  await p.locator('.doc-form-panel .panel-footer').getByRole('button', { name: 'สร้างเอกสาร' }).click();
  await expect(p.locator('.doc-form-panel')).toHaveCount(0, { timeout: 10000 });
  await expect(detailStatus(p)).toHaveText('ร่าง');
  return (await p.locator('.doc-detail-panel .panel-docnum').innerText()).trim();
}

test.describe('ใช้งานจริง: ใบแจ้งหนี้ → รับชำระ → แก้ไข', () => {
  test.describe.configure({ mode: 'serial' });

  let bn = '';
  let tax1 = '';
  let tax2 = '';

  test.beforeAll(async ({ browser }) => {
    const base = test.info().project.use.baseURL!;
    admin = await (await browser.newContext({ baseURL: base, storageState: 'e2e/.auth/user.json' })).newPage();
    director = await loginDirector(browser);
  });

  test.afterAll(async () => {
    const { rows } = await pool.query(
      `SELECT d.id FROM "Document" d JOIN "Customer" c ON c.id = d."customerId" WHERE c.name = $1`, [CUSTOMER]);
    const ids = rows.map((r: any) => r.id);
    await pool.query(`DELETE FROM "Transaction" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "DocumentLine" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "Document" WHERE id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM "Customer" WHERE name = $1`, [CUSTOMER]);
    await pool.end();
    await admin?.context().close();
    await director?.context().close();
  });

  test('ADMIN เพิ่มลูกค้าผ่านหน้าลูกค้า', async () => {
    await admin.goto('/customers');
    await admin.getByRole('button', { name: '+ เพิ่มลูกค้า' }).click();
    await admin.fill('input[name="name"]', CUSTOMER);
    await admin.fill('textarea[name="address"]', '99 ถนนทดสอบ กรุงเทพฯ');
    await admin.locator('.panel-footer .btn-primary').click();
    await expect(admin.getByText(CUSTOMER)).toBeVisible({ timeout: 8000 });
  });

  test('ADMIN สร้างใบแจ้งหนี้ได้ แต่ไม่มีปุ่มอนุมัติ', async () => {
    bn = await createBillingNote(admin, '1000');
    await expect(footerBtn(admin, 'อนุมัติ')).toHaveCount(0);
    await expect(footerBtn(admin, 'แก้ไข')).toBeVisible();
  });

  test('กรรมการอนุมัติ แล้วดาวน์โหลด PDF ได้', async () => {
    await openDoc(director, '/documents/billing-notes', bn);
    await footerBtn(director, 'อนุมัติ').click();
    await expect(detailStatus(director)).toHaveText('อนุมัติแล้ว', { timeout: 8000 });
    const dl = director.waitForEvent('download');
    await footerBtn(director, '↓ PDF').click();
    const file = await dl;
    expect(file.suggestedFilename()).toBe(`${bn}.pdf`);
    const head = readFileSync((await file.path())!).subarray(0, 4).toString();
    expect(head).toBe('%PDF');
  });

  test('กรรมการรับชำระ หัก ณ ที่จ่าย 3% → ระบบออกใบเสร็จรับเงิน/ใบกำกับภาษีใบเดียว', async () => {
    await expect(footerBtn(director, 'รับชำระ')).toHaveCount(0);
    await expect(director.locator('.pay-next')).toContainText('ได้รับเงินแล้ว');
    await expect(director.locator('.flowb-link')).toBeVisible();
    await director.locator('.pay-next').getByRole('button', { name: 'รับชำระ' }).click();
    await expect(director.locator('.pay-modal')).toBeVisible();
    await director.selectOption('select[name="whtRate"]', '3');
    await expect(director.locator('input[name="whtAmount"]')).toHaveValue('30');
    await expect(director.locator('.net-received-box')).toContainText('1,040.00');
    await director.getByRole('button', { name: 'ยืนยันรับชำระ' }).click();
    const msg = await toastText(director, /ชำระแล้ว — ออก/);
    expect(msg).toContain('ใบเสร็จรับเงิน/ใบกำกับภาษี');
    tax1 = msg.match(/(RC\d+)/)![1];
    await expect(detailStatus(director)).toHaveText('ชำระแล้ว');

    await director.goto('/documents/tax-invoices');
    await expect(director.locator('.data-table')).toBeVisible();
    await expect(director.locator('.data-table tbody tr', { hasText: tax1 })).toHaveCount(0);
    await expect(await listStatus(director, '/documents/receipts', tax1)).toHaveText('รับเงินแล้ว');
    await expect(director.locator('.data-table tbody tr', { hasText: tax1 }).locator('.rc-tag')).toBeVisible();
    await openDoc(director, '/documents/receipts', tax1);
    await expect(director.locator('.panel-type')).toHaveText('ใบเสร็จรับเงิน / ใบกำกับภาษี');
    await expect(footerBtn(director, 'รับชำระ')).toHaveCount(0);
  });

  test('หน้ารายรับ-รายจ่าย มีรายรับจากใบแจ้งหนี้', async () => {
    const rows = await cashflowRows(director, bn);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('1,070.00');
    await expect(rows.first()).toContainText('30.00');
  });

  test('ADMIN ไม่เห็นปุ่มยกเลิกการรับชำระ', async () => {
    await openDoc(admin, '/documents/billing-notes', bn);
    await expect(footerBtn(admin, 'ยกเลิกการรับชำระ')).toHaveCount(0);
  });

  test('กรรมการยกเลิกการรับชำระ (รับเงินผิด) ต้องกรอกเหตุผลก่อน', async () => {
    await openDoc(director, '/documents/billing-notes', bn);
    await footerBtn(director, 'ยกเลิกการรับชำระ').click();
    await confirmBtn(director, 'ยืนยันยกเลิกการรับชำระ').click();
    await toastText(director, /กรุณาระบุเหตุผล/);
    await expect(detailStatus(director)).toHaveText('ชำระแล้ว');

    await director.fill('textarea[name="unpayReason"]', 'ลูกค้ายังไม่ได้โอนจริง');
    await confirmBtn(director, 'ยืนยันยกเลิกการรับชำระ').click();
    await expect(detailStatus(director)).toHaveText('อนุมัติแล้ว', { timeout: 8000 });
    await expect(director.locator('.cd-box')).toHaveCount(0);
    await expect(director.locator('.history-item', { hasText: 'ยกเลิกการรับชำระ' })).toContainText('ลูกค้ายังไม่ได้โอนจริง');
    await expect(director.locator('.pay-next').getByRole('button', { name: 'รับชำระ' })).toBeVisible();
  });

  test('หลังยกเลิกการรับชำระ: ใบเสร็จ/ใบกำกับเป็นยกเลิก', async () => {
    await expect(await listStatus(director, '/documents/receipts', tax1)).toHaveText('ยกเลิก');
  });

  test('หน้ารายรับ-รายจ่าย: รายการเดิมยังอยู่ + มีรายการกลับยอดติดลบ', async () => {
    const rows = await cashflowRows(director, bn);
    await expect(rows).toHaveCount(2);
    const reversal = rows.filter({ hasText: 'กลับรายการ' });
    await expect(reversal).toHaveCount(1);
    const amountCell = reversal.locator('td.num-col').first();
    await expect(amountCell.locator('.amt-expense')).toHaveText(/^\s*-1,040\.00\s*$/);
    await expect(amountCell.locator('.amt-breakdown')).toHaveText('1,070.00 − หัก ณ ที่จ่าย 30.00');
  });

  test('รับชำระใหม่ได้ ได้ใบกำกับเลขใหม่', async () => {
    await openDoc(director, '/documents/billing-notes', bn);
    await director.locator('.pay-next').getByRole('button', { name: 'รับชำระ' }).click();
    await director.selectOption('select[name="whtRate"]', '0');
    await director.getByRole('button', { name: 'ยืนยันรับชำระ' }).click();
    const msg = await toastText(director, /ชำระแล้ว — ออก/);
    tax2 = msg.match(/(RC\d+)/)![1];
    expect(tax2).not.toBe(tax1);
    await expect(detailStatus(director)).toHaveText('ชำระแล้ว');
  });

  test('ใบกำกับชื่อ/วันที่ผิด: ยกเลิกและออกใหม่ ได้เลขใหม่ อ้างเลขเดิม', async () => {
    await openDoc(director, '/documents/receipts', tax2);
    await footerBtn(director, 'ยกเลิกและออกใหม่').click();
    await expect(director.locator('.pay-modal')).toContainText('แก้ไม่ได้');
    await director.getByRole('button', { name: 'ยกเลิกใบเดิมและออกใหม่' }).click();
    await toastText(director, /กรุณาระบุเหตุผล/);
    await director.fill('input[name="riReason"]', 'สะกดชื่อลูกค้าผิด');
    await director.getByRole('button', { name: 'ยกเลิกใบเดิมและออกใหม่' }).click();
    await toastText(director, /แทนแล้ว/);
    const tax3 = (await director.locator('.doc-detail-panel .panel-docnum').innerText()).trim();
    expect(tax3).not.toBe(tax2);
    await expect(director.locator('.detail-notes')).toContainText(`ออกแทนเลขที่ ${tax2}`);
    await expect(director.locator('.detail-notes')).toContainText('สะกดชื่อลูกค้าผิด');
    await expect(director.locator('.doc-detail-panel .detail-totals')).toContainText('1,070.00');
    await expect(await listStatus(director, '/documents/receipts', tax2)).toHaveText('ยกเลิก');
  });

  test('ใบกำกับจากการรับชำระ ไม่มีปุ่มยกเลิกเอกสาร (ต้องใช้ยกเลิกการรับชำระ)', async () => {
    const { rows } = await pool.query(
      `SELECT "documentNumber" FROM "Document" WHERE type = 'TAX_INVOICE' AND status = 'ISSUED'
       AND "customerId" = (SELECT id FROM "Customer" WHERE name = $1)`, [CUSTOMER]);
    await openDoc(director, '/documents/receipts', rows[0].documentNumber);
    await expect(footerBtn(director, 'ยกเลิกและออกใหม่')).toBeVisible();
    await expect(footerBtn(director, 'ยกเลิกเอกสาร')).toHaveCount(0);
  });

  test('Flow B ลูกค้าราชการ: ออกใบกำกับก่อนรับเงิน มี popup เตือน VAT แล้วยกเลิกได้เมื่องานยกเลิก', async () => {
    const bn2 = await createBillingNote(director, '2000');
    await footerBtn(director, 'อนุมัติ').click();
    await expect(detailStatus(director)).toHaveText('อนุมัติแล้ว', { timeout: 8000 });

    await director.getByRole('button', { name: /ออกใบกำกับภาษีก่อน$/ }).click();
    await expect(director.locator('.cd-box')).toContainText('ต้องยื่น VAT เดือนนี้');
    await confirmBtn(director, 'ออกใบกำกับภาษี').click();
    await director.waitForURL('**/documents/tax-invoices');
    await expect(director.locator('.doc-form-panel')).toBeVisible();
    await director.locator('.doc-form-panel .panel-footer').getByRole('button', { name: 'สร้างเอกสาร' }).click();
    await expect(detailStatus(director)).toHaveText('ร่าง', { timeout: 10000 });
    await expect(director.locator('.doc-detail-panel')).toContainText(bn2);
    await footerBtn(director, 'ออกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ออกเอกสารแล้ว', { timeout: 8000 });

    await footerBtn(director, 'ยกเลิกเอกสาร').click();
    await director.fill('textarea[name="voidReason"]', 'งานยกเลิก');
    await confirmBtn(director, 'ยกเลิกเอกสาร').click();
    await expect(detailStatus(director)).toHaveText('ยกเลิก', { timeout: 8000 });
  });
});
