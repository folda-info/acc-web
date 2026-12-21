import { test, expect, Page, Browser } from '@playwright/test';
import { API, savedToken } from './helpers';
import { createRequire } from 'module';
import { resolve } from 'path';
import { dbPool, directorToken, deleteCustomerData, apiEnv } from './seed';

const { createSigner } = createRequire(resolve(process.cwd(), '../acc-api/package.json'))('fast-jwt');

const CUSTOMER = `E2E ส่งมอบ ${Date.now()}`;
const PO = 'POR-E2E/69';
const JOB = 'พัฒนาแอปพลิเคชันทดสอบ E2E';

const pool = dbPool();
let token = '';
let qtNumber = '';
let qtId = '';
let customerId = '';
let dnNumber = '';
let dnId = '';

async function call(method: string, path: string, body: unknown = {}, auth = token) {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}

async function directorPage(browser: Browser): Promise<Page> {
  const base = test.info().project.use.baseURL!;
  const ctx = await browser.newContext({
    baseURL: base,
    storageState: { cookies: [], origins: [{ origin: base, localStorage: [{ name: 'acc_token', value: token }] }] },
  });
  return ctx.newPage();
}

const footerBtn = (p: Page, name: string) => p.locator('.doc-detail-panel .panel-footer').getByRole('button', { name, exact: true });
const detailStatus = (p: Page) => p.locator('.doc-detail-panel .panel-header-right .badge');

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  token = await directorToken(pool);
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  customerId = (await call('POST', '/customers', { name: CUSTOMER, address: '-' })).body.id;
  const qt = (await call('POST', '/documents', {
    type: 'QUOTATION', customerId, issueDate: today, pricingType: 'EXCLUSIVE',
    subtotal: 10000, vatAmount: 700, total: 10700, attention: 'โรงพยาบาลทดสอบ E2E',
    lines: [{ seq: 1, description: JOB, quantity: 1, unit: 'ระบบ', unitPrice: 10000, amount: 10000 }],
  })).body;
  qtId = qt.id; qtNumber = qt.documentNumber;
  await call('POST', `/documents/${qtId}/issue`);
  await call('PATCH', `/documents/${qtId}/approve`, { poNumber: PO, poDate: today });
});

test.afterAll(async () => {
  await deleteCustomerData(pool, CUSTOMER);
  await pool.end();
});

const SIGNED_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('กรรมการออกหนังสือจากใบเสนอ → อนุมัติ → แนบไฟล์ลูกค้าเซ็น → ส่งมอบแล้ว', async ({ browser }) => {
  const p = await directorPage(browser);
  await p.goto('/documents/quotations');
  await p.locator('.data-table tbody tr', { hasText: qtNumber }).click();
  await p.getByRole('button', { name: '+ ออกหนังสือส่งมอบงาน' }).click();

  await expect(p).toHaveURL(/delivery-notes/);
  await expect(p.locator('.doc-form-panel h2')).toHaveText('สร้างหนังสือส่งมอบงาน');
  await expect(p.locator('input[name="subject"]')).toHaveValue('ขอส่งมอบงาน');
  await expect(p.locator('input[name="attention"]')).toHaveValue('โรงพยาบาลทดสอบ E2E');
  await expect(p.locator('input[name="poNumber"]')).toHaveValue(PO);
  await expect(p.locator('input[name="senderSearch"]')).toHaveCount(0);
  await expect(p.locator('.lines-section')).toHaveCount(0);
  await expect(p.locator('select[name="pricingType"]')).toHaveCount(0);
  await expect(p.locator('input[name="jobTitle"]')).toHaveValue(`${JOB} จำนวน 1 ระบบ`);
  await expect(p.locator('input[name="amount"]')).toHaveValue('10700');
  const body = p.locator('textarea[name="bodyText"]');
  await expect(body).toHaveValue(/ตามที่ โรงพยาบาลทดสอบ E2E ผู้สั่งจ้าง/);
  await expect(body).toHaveValue(/ตามใบสั่งจ้างเลขที่ POR-E2E\/69/);
  await expect(body).toHaveValue(/๑๐,๗๐๐ บาท \(หนึ่งหมื่นเจ็ดร้อยบาทถ้วน\)/);

  await p.fill('input[name="amount"]', '12000');
  await expect(body).toHaveValue(/๑๒,๐๐๐ บาท \(หนึ่งหมื่นสองพันบาทถ้วน\)/);
  await body.fill((await body.inputValue()) + '\n\nข้อความที่แก้เอง');
  await p.fill('input[name="amount"]', '12500');
  await expect(body).toHaveValue(/ข้อความที่แก้เอง/);
  await expect(body).toHaveValue(/๑๒,๐๐๐ บาท/);
  await p.getByRole('button', { name: '↻ สร้างจากแม่แบบใหม่' }).click();
  await expect(body).toHaveValue(/๑๒,๕๐๐ บาท/);
  await expect(body).not.toHaveValue(/ข้อความที่แก้เอง/);
  await body.fill((await body.inputValue()) + '\n\nข้อความที่แก้เอง');
  await p.fill('input[name="signerTitle"]', 'กรรมการผู้มีอำนาจลงนาม');
  await p.getByRole('button', { name: 'สร้างเอกสาร' }).click();

  const num = p.locator('.doc-detail-panel .panel-docnum');
  await expect(num).toHaveText(/^HOC\d{5}$/, { timeout: 8000 });
  dnNumber = (await num.innerText()).trim();
  await expect(detailStatus(p)).toHaveText('ร่าง');
  await expect(p.locator('.doc-detail-panel')).toContainText(`ใบสั่งจ้างเลขที่ ${PO}`);
  await expect(footerBtn(p, 'ลบ')).toHaveCount(0);
  await expect(p.locator('.dn-body-view')).toContainText('ข้อความที่แก้เอง');
  await expect(p.locator('.detail-lines')).toHaveCount(0);
  await expect(footerBtn(p, 'ดู PDF (ร่าง)')).toBeVisible();

  await footerBtn(p, 'อนุมัติ').click();
  await expect(detailStatus(p)).toHaveText('อนุมัติแล้ว · รอลูกค้าเซ็น', { timeout: 8000 });
  await expect(footerBtn(p, 'รับชำระ')).toHaveCount(0);
  await expect(footerBtn(p, 'ยกเลิกหนังสือส่งมอบ')).toHaveCount(0);
  await expect(footerBtn(p, 'ดู PDF')).toBeVisible();

  const { rows } = await pool.query(`SELECT id, subject, "signerTitle", "sourceDocumentId", "jobTitle", "bodyText", total, "vatAmount" FROM "Document" WHERE "documentNumber" = $1`, [dnNumber]);
  expect(rows[0].jobTitle).toBe(`${JOB} จำนวน 1 ระบบ`);
  expect(rows[0].bodyText).toContain('ข้อความที่แก้เอง');
  expect(+rows[0].total).toBe(12500);
  expect(+rows[0].vatAmount).toBe(0);
  dnId = rows[0].id;
  expect(rows[0].subject).toBe('ขอส่งมอบงาน');
  expect(rows[0].signerTitle).toBe('กรรมการผู้มีอำนาจลงนาม');
  expect(rows[0].sourceDocumentId).toBe(qtId);

  await p.setInputFiles('input[name="signedFile"]', { name: 'เซ็นรับ.pdf', mimeType: 'application/pdf', buffer: SIGNED_PDF });
  await expect(detailStatus(p)).toHaveText('ส่งมอบแล้ว', { timeout: 8000 });
  await expect(p.locator('.dn-attach')).toContainText('เซ็นรับ.pdf');
  await expect(p.locator('input[name="signedFile"]')).toHaveCount(0);
  await expect(footerBtn(p, 'ยกเลิกการอนุมัติ')).toHaveCount(0);

  const list = (await call('GET', `/documents/${dnId}/attachments`)).body;
  expect(list).toHaveLength(1);
  const file = await call('GET', `/documents/${dnId}/attachments/${list[0].id}`);
  expect(file.status).toBe(200);
  expect(Buffer.compare(file.body as Buffer, SIGNED_PDF)).toBe(0);
  await p.context().close();
});

test('ถอยทีละขั้น: ยกเลิกการส่งมอบ → ยกเลิกการอนุมัติ → ยกเลิกหนังสือ', async ({ browser }) => {
  const p = await directorPage(browser);
  await p.goto('/documents/delivery-notes');
  await p.locator('.data-table tbody tr', { hasText: dnNumber }).click();

  await footerBtn(p, 'ยกเลิกการส่งมอบ').click();
  await p.fill('textarea[name="undeliverReason"]', 'แนบผิดไฟล์');
  await p.locator('.cd-box').getByRole('button', { name: 'ยืนยันยกเลิกการส่งมอบ', exact: true }).click();
  await expect(detailStatus(p)).toHaveText('อนุมัติแล้ว · รอลูกค้าเซ็น', { timeout: 8000 });
  await expect(p.locator('.dn-attach')).toContainText('เซ็นรับ.pdf');
  await expect(p.locator('.dn-attach')).toContainText('ยกเลิกแล้ว');
  await expect(p.locator('input[name="signedFile"]')).toHaveCount(1);
  await expect(p.locator('.history-section')).toContainText('แนบผิดไฟล์');

  await p.locator('.dn-file', { hasText: 'เซ็นรับ.pdf' }).locator('.dn-file-del').click();
  await p.fill('textarea[name="deleteAttachReason"]', 'ไฟล์ผิดใบ');
  await p.locator('.cd-box').getByRole('button', { name: 'ลบไฟล์', exact: true }).click();
  await expect(p.locator('.dn-file')).toHaveCount(0, { timeout: 8000 });
  await expect(p.locator('.history-section')).toContainText('ลบไฟล์แนบ');
  await expect(p.locator('.history-section')).toContainText('เซ็นรับ.pdf · ไฟล์ผิดใบ');

  await footerBtn(p, 'ยกเลิกการอนุมัติ').click();
  await expect(detailStatus(p)).toHaveText('ร่าง', { timeout: 8000 });
  await expect(footerBtn(p, 'แก้ไข')).toBeVisible();

  await footerBtn(p, 'ยกเลิกหนังสือส่งมอบ').click();
  await p.locator('.cd-box').getByRole('button', { name: 'ยกเลิกเอกสาร', exact: true }).click();
  await expect(detailStatus(p)).toHaveText('ยกเลิก', { timeout: 8000 });
  for (const t of ['ยกเลิกหนังสือส่งมอบ', 'อนุมัติหนังสือส่งมอบ', 'ยกเลิกการส่งมอบ', 'ส่งมอบแล้ว'])
    await expect(p.locator('.history-section')).toContainText(t);
  await p.context().close();
});

test('PDF: อนุมัติแล้วใส่ลายเซ็นกรรมการ ไม่มีลายเซ็นเว้นเซ็นมือ', async () => {
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const dn = (await call('POST', '/documents', { type: 'DELIVERY_NOTE', customerId, issueDate: today, subtotal: 100, vatAmount: 7, total: 107,
    lines: [{ seq: 1, description: 'งาน PDF', quantity: 1, unitPrice: 100, amount: 100 }] })).body;
  const draftPdf = await call('GET', `/documents/${dn.id}/pdf`);
  expect(draftPdf.status).toBe(200);
  await call('POST', `/documents/${dn.id}/issue`);
  const issuedPdf = await call('GET', `/documents/${dn.id}/pdf`);
  expect((draftPdf.body as Buffer).length).not.toBe((issuedPdf.body as Buffer).length);
  const { rows: [emp] } = await pool.query(
    `SELECT e.id, e."signatureImage" FROM "User" u JOIN "Employee" e ON e.id = u."employeeId" WHERE u.role = 'DIRECTOR' LIMIT 1`);
  test.skip(!emp, 'บัญชีกรรมการไม่ได้ผูกพนักงาน');
  try {
    await pool.query(`UPDATE "Employee" SET "signatureImage" = NULL WHERE id = $1`, [emp.id]);
    const plain = await call('GET', `/documents/${dn.id}/pdf`);
    await pool.query(`UPDATE "Employee" SET "signatureImage" = $2 WHERE id = $1`, [emp.id, PNG_1PX]);
    const signed = await call('GET', `/documents/${dn.id}/pdf`);
    expect(plain.status).toBe(200);
    expect(signed.status).toBe(200);
    const imgs = (b: Buffer) => (b.toString('latin1').match(/\/Subtype\s*\/Image/g) ?? []).length;
    expect(imgs(signed.body)).toBeGreaterThan(imgs(plain.body));
  } finally {
    await pool.query(`UPDATE "Employee" SET "signatureImage" = $2 WHERE id = $1`, [emp.id, emp.signatureImage]);
  }
});

test('ADMIN สร้างร่างได้ แต่ไม่มีปุ่มยืนยัน และไม่มีปุ่มลบ', async ({ page }) => {
  await page.goto('/documents/delivery-notes');
  await page.getByRole('button', { name: '+ สร้างหนังสือส่งมอบงาน' }).click();
  await expect(page.locator('input[name="subject"]')).toHaveValue('ขอส่งมอบงาน');
  const opt = page.locator('select[name="customer"] option', { hasText: CUSTOMER });
  await expect(opt).toBeAttached({ timeout: 8000 });
  await page.selectOption('select[name="customer"]', { label: CUSTOMER });
  await expect(page.locator('input[name="attention"]')).toHaveValue(CUSTOMER);
  await page.fill('input[name="jobTitle"]', 'งานทดสอบ ADMIN');
  await page.fill('input[name="amount"]', '500');
  await expect(page.locator('textarea[name="bodyText"]')).toHaveValue(/ตามที่ .+ ผู้สั่งจ้าง .+ผู้รับจ้างงานทดสอบ ADMIN/);
  await page.getByRole('button', { name: 'สร้างเอกสาร' }).click();
  await expect(page.locator('.doc-detail-panel .panel-docnum')).toHaveText(/^HOC/, { timeout: 8000 });
  await expect(footerBtn(page, 'อนุมัติ')).toHaveCount(0);
  await expect(footerBtn(page, 'ลบ')).toHaveCount(0);
  await expect(footerBtn(page, 'ยกเลิกหนังสือส่งมอบ')).toHaveCount(0);
});

test('API: กฎของหนังสือส่งมอบ', async () => {
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const base = { type: 'DELIVERY_NOTE', customerId, issueDate: today, subtotal: 100, vatAmount: 7, total: 107,
    lines: [{ seq: 1, description: 'x', quantity: 1, unitPrice: 100, amount: 100 }] };

  const draftQt = (await call('POST', '/documents', { ...base, type: 'QUOTATION' })).body;
  const fromDraft = await call('POST', '/documents', { ...base, sourceDocumentId: draftQt.id });
  expect(fromDraft.status).toBe(400);

  const a = (await call('POST', '/documents', base)).body;
  const b = (await call('POST', '/documents', base)).body;
  const yy = String(new Date().getFullYear() + 543).slice(-2);
  expect(a.documentNumber).toMatch(new RegExp(`^HOC${yy}\\d{3}$`));
  expect(+b.documentNumber.slice(-3)).toBe(+a.documentNumber.slice(-3) + 1);

  expect((await call('POST', `/documents/${a.id}/issue`, {}, savedToken())).status).toBe(403);
  expect((await call('DELETE', `/documents/${a.id}`)).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/issue`)).status).toBe(200);
  expect((await call('POST', `/documents/${a.id}/pay`, {})).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/unpay`, { reason: 'x' })).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/void`)).status).toBe(400);

  const up = (body: object, auth?: string) => call('POST', `/documents/${a.id}/attachments`, body, auth);
  const pdf64 = SIGNED_PDF.toString('base64');
  expect((await up({ fileName: 'x.exe', mimeType: 'application/x-msdownload', dataBase64: pdf64 })).status).toBe(400);
  expect((await up({ fileName: 'big.pdf', mimeType: 'application/pdf', dataBase64: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') })).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/undeliver`, { reason: 'x' })).status).toBe(400);
  expect((await up({ fileName: 'ok.pdf', mimeType: 'application/pdf', dataBase64: pdf64 }, savedToken())).status).toBe(200);
  expect((await call('POST', `/documents/${a.id}/void`)).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/unissue`)).status).toBe(400);
  expect((await up({ fileName: 'again.pdf', mimeType: 'application/pdf', dataBase64: pdf64 })).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/undeliver`, { reason: 'x' }, savedToken())).status).toBe(403);
  expect((await call('POST', `/documents/${a.id}/undeliver`, {})).status).toBe(400);
  const [cur] = (await call('GET', `/documents/${a.id}/attachments`)).body;
  const del = (body: object, auth?: string) => call('POST', `/documents/${a.id}/attachments/${cur.id}/delete`, body, auth);
  expect((await del({ reason: 'x' })).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/undeliver`, { reason: 'ผิดไฟล์' })).status).toBe(200);
  expect((await del({})).status).toBe(400);
  expect((await del({ reason: 'ลบโดย ADMIN' }, savedToken())).status).toBe(200);
  expect((await call('GET', `/documents/${a.id}/attachments`)).body).toHaveLength(0);

  const { rows: [u] } = await pool.query(`SELECT id, username FROM "User" WHERE role = 'ADMIN' LIMIT 1`);
  const role = (r: string) => createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 600_000 })({ id: u.id, username: u.username, role: r });
  const b2 = (await call('POST', '/documents', base)).body;
  await call('POST', `/documents/${b2.id}/issue`);
  const up2 = (auth: string) => call('POST', `/documents/${b2.id}/attachments`, { fileName: 's.pdf', mimeType: 'application/pdf', dataBase64: pdf64 }, auth);
  expect((await up2(role('VIEWER'))).status).toBe(403);
  expect((await up2(role('STAFF'))).status).toBe(200);
  await call('POST', `/documents/${b2.id}/undeliver`, { reason: 'ทดสอบ' });
  const [old2] = (await call('GET', `/documents/${b2.id}/attachments`)).body;
  expect((await call('POST', `/documents/${b2.id}/attachments/${old2.id}/delete`, { reason: 'x' }, role('STAFF'))).status).toBe(200);
  expect((await call('POST', `/documents/${a.id}/void`)).status).toBe(400);
  expect((await call('POST', `/documents/${a.id}/unissue`)).status).toBe(200);
  expect((await call('POST', `/documents/${a.id}/void`, {}, savedToken())).status).toBe(403);
  expect((await call('POST', `/documents/${a.id}/void`)).status).toBe(200);
  expect((await call('POST', `/documents/${a.id}/void`)).status).toBe(400);
});
