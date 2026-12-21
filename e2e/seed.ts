import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { API } from './helpers';

const apiDir = resolve(process.cwd(), '../acc-api');
const req = createRequire(resolve(apiDir, 'package.json'));
const { createSigner } = req('fast-jwt');
const { Pool } = req('pg');

export function apiEnv(name: string): string | undefined {
  const line = readFileSync(resolve(apiDir, '.env'), 'utf8').split('\n').find(l => l.startsWith(name + '='));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '');
}

export function dbPool() {
  return new Pool({ connectionString: apiEnv('DATABASE_URL') });
}

export async function directorToken(pool: any): Promise<string> {
  const { rows } = await pool.query(`SELECT id, username FROM "User" WHERE role = 'DIRECTOR' LIMIT 1`);
  if (!rows.length) throw new Error('ไม่มีบัญชีกรรมการใน DB');
  const sign = createSigner({ key: apiEnv('JWT_SECRET') ?? 'dev-secret-change-in-production', expiresIn: 3_600_000 });
  return sign({ id: rows[0].id, username: rows[0].username, role: 'DIRECTOR' });
}

export async function deleteCustomerData(pool: any, customerName: string) {
  const { rows } = await pool.query(
    `SELECT d.id FROM "Document" d JOIN "Customer" c ON c.id = d."customerId" WHERE c.name = $1`, [customerName]);
  const ids = rows.map((r: any) => r.id);
  await pool.query(`DELETE FROM "DocumentAttachment" WHERE "documentId" = ANY($1::uuid[])`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM "Transaction" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM "AuditLog" WHERE "recordId" = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM "DocumentLine" WHERE "documentId" = ANY($1::uuid[])`, [ids]);
  await pool.query(`UPDATE "Document" SET "sourceDocumentId" = NULL WHERE "sourceDocumentId" = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM "Document" WHERE id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM "Customer" WHERE name = $1`, [customerName]);
}

export async function seedWhtPayment(customerName: string) {
  const pool = dbPool();
  const token = await directorToken(pool);
  const call = async (method: string, path: string, body: unknown = {}) => {
    const r = await fetch(`${API}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${await r.text()}`);
    return r.json();
  };
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const c = await call('POST', '/customers', { name: customerName, address: '-', taxId: '0105500000001' });
  const bn = await call('POST', '/documents', {
    type: 'BILLING_NOTE', customerId: c.id, issueDate: today, dueDate: today, pricingType: 'EXCLUSIVE',
    subtotal: 10000, vatAmount: 700, total: 10700,
    lines: [{ seq: 1, description: 'บริการ E2E WHT', quantity: 1, unit: 'งาน', unitPrice: 10000, amount: 10000 }],
  });
  await call('POST', `/documents/${bn.id}/issue`);
  const paid = await call('POST', `/documents/${bn.id}/pay`, { paymentDate: today, whtRate: 3, whtAmount: 300 });
  return {
    taxNumber: paid.autoCreated.receiptTaxInvoice.documentNumber as string,
    cleanup: async () => { await deleteCustomerData(pool, customerName); await pool.end(); },
  };
}
