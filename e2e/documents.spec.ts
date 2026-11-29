import { test, expect, Page } from '@playwright/test';
import { login, API, USERNAME, PASSWORD } from './helpers';

function lineInput(page: Page, row: number, col: 'desc' | 'qty' | 'price') {
  const tr = page.locator('.lines-table tbody tr').nth(row);
  if (col === 'desc')  return tr.locator('input.line-input').nth(0);
  if (col === 'qty')   return tr.locator('input.line-input.num').nth(0);
  return                      tr.locator('input.line-input.num').nth(1);
}

async function createDraftTaxInvoice(page: Page, customerId: string): Promise<string> {
  await page.goto('/documents/tax-invoices');
  await page.waitForLoadState('networkidle');
  await page.locator('button.btn-primary').click();
  await expect(page.locator('.form-panel')).toBeVisible();

  await page.selectOption('select[name="customer"]', customerId);
  await lineInput(page, 0, 'desc').fill('บริการพัฒนาซอฟต์แวร์ E2E');
  await lineInput(page, 0, 'qty').fill('1');
  await lineInput(page, 0, 'price').fill('10000');

  await page.locator('.form-actions .btn-primary').click();
  await expect(page.locator('.form-panel')).not.toBeVisible({ timeout: 10000 });

  return await page.locator('.data-table tbody tr').first().locator('td strong').innerText();
}

async function createDraftQuotation(page: Page, customerId: string): Promise<string> {
  await page.goto('/documents/quotations');
  await page.waitForLoadState('networkidle');
  await page.locator('button.btn-primary').click();
  await expect(page.locator('.form-panel')).toBeVisible();
  await page.selectOption('select[name="customer"]', customerId);
  await lineInput(page, 0, 'desc').fill('บริการ E2E Quotation');
  await lineInput(page, 0, 'qty').fill('1');
  await lineInput(page, 0, 'price').fill('5000');
  await page.locator('.form-actions .btn-primary').click();
  await expect(page.locator('.form-panel')).not.toBeVisible({ timeout: 10000 });
  return await page.locator('.data-table tbody tr').first().locator('td strong').innerText();
}

test.describe('Documents', () => {
  test.describe.configure({ mode: 'serial' });
  let customerId = '';

  test.beforeAll(async ({ request }) => {
    const loginRes = await request.post(`${API}/auth/login`, {
      data: { username: USERNAME, password: PASSWORD },
    });
    const { token } = await loginRes.json();
    const res = await request.post(`${API}/customers`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: 'ลูกค้า E2E', address: '123 ถนนทดสอบ', taxId: '', branch: 'สำนักงานใหญ่', phone: '', email: '' },
    });
    const body = await res.json();
    customerId = body.id ?? '';
  });

  test.beforeEach(async ({ page }) => {
    await login(page);
    await page.goto('/documents/tax-invoices');
    await page.waitForLoadState('networkidle');
  });

  test('page header and create button render', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ใบกำกับภาษี');
    await expect(page.locator('button.btn-primary')).toContainText('สร้าง');
  });

  test('each document type has its own page', async ({ page }) => {
    await page.goto('/documents/quotations');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1')).toContainText('ใบเสนอราคา');

    await page.goto('/documents/receipts');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1')).toContainText('ใบเสร็จรับเงิน');

    await page.goto('/documents/credit-notes');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1')).toContainText('ใบลดหนี้');
  });

  test('form opens/closes', async ({ page }) => {
    await expect(page.locator('.form-panel')).not.toBeVisible();
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    await page.locator('.form-actions .btn-secondary').click();
    await expect(page.locator('.form-panel')).not.toBeVisible();
  });

  test('service date field appears only for TAX_INVOICE', async ({ page }) => {
    // TAX_INVOICE page — serviceDate always shown
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    await expect(page.locator('input[name="serviceDate"]')).toBeVisible();
    await page.locator('.form-actions .btn-secondary').click();

    // QUOTATION page — serviceDate never shown
    await page.goto('/documents/quotations');
    await page.waitForLoadState('networkidle');
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    await expect(page.locator('input[name="serviceDate"]')).not.toBeVisible();
  });

  test('add line / remove line', async ({ page }) => {
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    const addLineBtn = page.locator('button', { hasText: '+ เพิ่มรายการ' });
    await addLineBtn.click();
    const rows = page.locator('.lines-table tbody tr');
    await expect(rows).toHaveCount(2);
    await rows.nth(0).locator('.btn-icon').click();
    await expect(rows).toHaveCount(1);
  });

  test('totals auto-calculate', async ({ page }) => {
    await page.locator('button.btn-primary').click();
    await expect(page.locator('.form-panel')).toBeVisible();
    await lineInput(page, 0, 'qty').fill('2');
    await lineInput(page, 0, 'price').fill('1000');
    await lineInput(page, 0, 'desc').click();
    const grandTotal = page.locator('.total-row.grand span').last();
    await expect(grandTotal).toContainText('2,140.00');
  });

  test('create TAX_INVOICE draft and appear in list', async ({ page }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    expect(docNum).toMatch(/TAX-\d{4}-\d{2}-\d{4}/);
    await expect(page.locator('.data-table')).toContainText(docNum);
  });

  test('issue document changes status to ออกแล้ว', async ({ page }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    const row = page.locator('.data-table tbody tr', { hasText: docNum });
    await expect(page.locator('.detail-panel')).toBeVisible();
    await page.locator('.panel-actions button', { hasText: 'ออกเอกสาร' }).click();
    await expect(row.locator('.badge')).toContainText('ออกแล้ว', { timeout: 8000 });
  });

  test('pay document changes status to ชำระแล้ว', async ({ page }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    const row = page.locator('.data-table tbody tr', { hasText: docNum });
    await expect(page.locator('.detail-panel')).toBeVisible();
    await page.locator('.panel-actions button', { hasText: 'ออกเอกสาร' }).click();
    await expect(row.locator('.badge')).toContainText('ออกแล้ว', { timeout: 8000 });
    await expect(page.locator('.panel-actions button', { hasText: 'รับชำระ + WHT' })).toBeVisible({ timeout: 8000 });
    await page.locator('.panel-actions button', { hasText: 'รับชำระ + WHT' }).click();
    await expect(page.locator('.pay-form-panel')).toBeVisible();
    await page.locator('.pay-form-panel button', { hasText: 'บันทึก' }).click();
    await expect(row.locator('.badge')).toContainText('ชำระแล้ว', { timeout: 8000 });
  });

  test('void issued document changes status to ยกเลิก', async ({ page }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    const row = page.locator('.data-table tbody tr', { hasText: docNum });
    await expect(page.locator('.detail-panel')).toBeVisible();
    await page.locator('.panel-actions button', { hasText: 'ออกเอกสาร' }).click();
    await expect(row.locator('.badge')).toContainText('ออกแล้ว', { timeout: 8000 });
    await expect(page.locator('.panel-actions button', { hasText: 'ยกเลิกเอกสาร' })).toBeVisible({ timeout: 8000 });
    await page.locator('.panel-actions button', { hasText: 'ยกเลิกเอกสาร' }).click();
    await page.locator('.panel-actions button', { hasText: 'ยืนยัน' }).click();
    await expect(row.locator('.badge')).toContainText('ยกเลิก', { timeout: 8000 });
  });

  test('PDF button visible after issue, API returns valid PDF', async ({ page, request }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    const row = page.locator('.data-table tbody tr', { hasText: docNum });
    await expect(page.locator('.detail-panel')).toBeVisible();
    await page.locator('.panel-actions button', { hasText: 'ออกเอกสาร' }).click();
    await expect(row.locator('.badge')).toContainText('ออกแล้ว', { timeout: 8000 });

    const pdfBtn = page.locator('.panel-actions button', { hasText: 'PDF' });
    await expect(pdfBtn).toBeVisible({ timeout: 8000 });

    const token = await page.evaluate(() => localStorage.getItem('acc_token') ?? '');
    const docsRes = await request.get(`${API}/documents`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const docs = await docsRes.json() as Array<{ id: string; documentNumber: string }>;
    const doc = docs.find(d => d.documentNumber === docNum);
    expect(doc).toBeTruthy();

    const pdfRes = await request.get(`${API}/documents/${doc!.id}/pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()['content-type']).toContain('application/pdf');
    const body = await pdfRes.body();
    expect(body.length).toBeGreaterThan(5000);
  });

  test('audit log shows history after issue', async ({ page }) => {
    const docNum = await createDraftTaxInvoice(page, customerId);
    const row = page.locator('.data-table tbody tr', { hasText: docNum });
    await expect(page.locator('.detail-panel')).toBeVisible();
    await expect(page.locator('.history-section')).toContainText('สร้างเอกสาร', { timeout: 5000 });
    await page.locator('.panel-actions button', { hasText: 'ออกเอกสาร' }).click();
    await expect(row.locator('.badge')).toContainText('ออกแล้ว', { timeout: 8000 });
    await expect(page.locator('.history-section')).toContainText('ออกเอกสาร', { timeout: 5000 });
  });

  test('QUOTATION shows convert to TAX_INVOICE button in panel', async ({ page }) => {
    await createDraftQuotation(page, customerId);
    await expect(page.locator('.detail-panel')).toBeVisible();
    await expect(page.locator('.panel-actions button', { hasText: 'แปลงเป็นใบกำกับภาษี' })).toBeVisible();
    await expect(page.locator('.panel-actions button', { hasText: 'รับชำระ' })).not.toBeVisible();
  });

  test('QUOTATION PDF available from DRAFT state', async ({ page, request }) => {
    const docNum = await createDraftQuotation(page, customerId);
    await expect(page.locator('.detail-panel')).toBeVisible();
    const pdfBtn = page.locator('.panel-actions button', { hasText: 'PDF' });
    await expect(pdfBtn).toBeVisible();
    const token = await page.evaluate(() => localStorage.getItem('acc_token') ?? '');
    const docsRes = await request.get(`${API}/documents`, { headers: { Authorization: `Bearer ${token}` } });
    const docs = await docsRes.json() as Array<{ id: string; documentNumber: string }>;
    const doc = docs.find(d => d.documentNumber === docNum);
    expect(doc).toBeTruthy();
    const pdfRes = await request.get(`${API}/documents/${doc!.id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()['content-type']).toContain('application/pdf');
    expect((await pdfRes.body()).length).toBeGreaterThan(5000);
  });

  test('convert QUOTATION to TAX_INVOICE creates new document without error', async ({ page }) => {
    await createDraftQuotation(page, customerId);
    await expect(page.locator('.detail-panel')).toBeVisible();
    await page.locator('.panel-actions button', { hasText: 'แปลงเป็นใบกำกับภาษี' }).click();
    // navigates to tax-invoices page with pre-filled form
    await page.waitForURL(/\/documents\/tax-invoices/, { timeout: 8000 });
    await expect(page.locator('.form-panel')).toBeVisible();
    await page.locator('.form-actions .btn-primary').click();
    await expect(page.locator('.form-panel')).not.toBeVisible({ timeout: 10000 });
    const newDocNum = await page.locator('.data-table tbody tr').first().locator('td strong').innerText();
    expect(newDocNum).toMatch(/TAX-\d{4}-\d{2}-\d{4}/);
  });

  test('tax-invoices page shows only TAX_INVOICE documents', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('ใบกำกับภาษี');
    // No quotation or receipt number formats should appear
    await expect(page.locator('.data-table tbody td', { hasText: 'QT-' })).toHaveCount(0);
  });

  test('filter by TAX_INVOICE hides other types', async ({ page }) => {
    // Already on tax-invoices page — no QUOTATION type text in table
    await expect(page.locator('.data-table tbody td', { hasText: 'ใบเสนอราคา' })).toHaveCount(0);
    await expect(page.locator('.data-table tbody td', { hasText: 'ใบแจ้งหนี้' })).toHaveCount(0);
  });
});
