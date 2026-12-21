/**
 * Demo script: สร้าง QT ใหม่พร้อม note field — รันแบบ headed + slowMo
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'fs';

async function main() {
  const storageState = JSON.parse(readFileSync('e2e/.auth/user.json', 'utf-8'));

  const browser = await chromium.launch({ headless: false, slowMo: 300 });
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });

  // ── 1. ไปหน้า Quotations ──────────────────────────────────────────────
  await page.goto('http://localhost:4201/documents/quotations');
  await page.waitForLoadState('networkidle');

  // ── 2. กด "+ สร้าง..." ───────────────────────────────────────────────
  await page.getByRole('button', { name: /^\+\s*สร้าง/ }).click();
  await page.waitForTimeout(600);

  // ── 3. เลือกลูกค้า ────────────────────────────────────────────────────
  const customerSelect = page.locator('select[name="customerId"]');
  await customerSelect.selectOption({ index: 1 });
  await page.waitForTimeout(400);

  // ── 4. กรอกรายการหลัก (แถว 1) ────────────────────────────────────────
  const descInput = page.locator('input.line-input').first();
  await descInput.fill('จ้างพัฒนาระบบบริหารจัดการโรงพยาบาล');
  await page.waitForTimeout(400);

  // กรอก note ใต้ description (textarea แรก)
  const noteInput = page.locator('textarea.line-note-input').first();
  await noteInput.fill('1.1 Login System\n1.2 Registration\n1.3 Doctor Room\n1.4 Pharmacy');
  await page.waitForTimeout(500);

  // กรอก qty / unit / price
  await page.locator('input.line-input.num').nth(0).fill('1');
  await page.waitForTimeout(200);
  await page.locator('input.line-input').nth(2).fill('งาน');
  await page.waitForTimeout(200);
  await page.locator('input.line-input.num').nth(1).fill('1177000');
  await page.waitForTimeout(400);

  // ── 5. บันทึก ─────────────────────────────────────────────────────────
  await page.getByRole('button', { name: /บันทึก/ }).click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);

  // ── 6. ดู detail — เห็น note ใต้ description ─────────────────────────
  await page.waitForTimeout(1500);

  // ── 7. ออก PDF ────────────────────────────────────────────────────────
  await page.getByRole('button', { name: /ออกเอกสาร/ }).first().click();
  await page.waitForTimeout(600);
  // confirm dialog
  const confirmBtn = page.getByRole('button', { name: /ออกเอกสาร/ }).last();
  if (await confirmBtn.isVisible()) await confirmBtn.click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);

  await page.getByText('↓ PDF').click();
  await page.waitForTimeout(3000);

  console.log('✅ Demo เสร็จ — ปิดหน้าต่างเองได้เลยครับ');
  // ไม่ close — ให้ผู้ใช้ดูค้างไว้
}

main().catch(console.error);
