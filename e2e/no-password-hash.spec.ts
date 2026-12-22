import { test, expect } from '@playwright/test';
import { API, savedToken } from './helpers';

test('API ไม่ส่ง passwordHash ของผู้ใช้ใน documents / payment-vouchers / contracts', async ({ request }) => {
  const headers = { authorization: `Bearer ${savedToken()}` };
  const lists = ['documents?limit=50', 'payment-vouchers', 'contracts'];
  for (const path of lists) {
    const res = await request.get(`${API}/${path}`, { headers });
    expect(res.ok(), path).toBeTruthy();
    const text = await res.text();
    expect(text, path).not.toContain('passwordHash');

    const body = JSON.parse(text);
    const rows: any[] = Array.isArray(body) ? body : body.data ?? [];
    const first = rows.find(r => r.createdBy);
    if (!first) continue;
    expect(Object.keys(first.createdBy).sort(), path).toEqual(['employeeId', 'id', 'role', 'username']);

    const base = path.split('?')[0];
    const detail = await request.get(`${API}/${base}/${first.id}`, { headers });
    expect(detail.ok(), `${base}/:id`).toBeTruthy();
    expect(await detail.text(), `${base}/:id`).not.toContain('passwordHash');
  }
});
