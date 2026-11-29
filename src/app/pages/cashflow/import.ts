import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';

interface ImportRow {
  date: string;
  type: string;
  category: string;
  description: string;
  amount: number | string;
  paymentMethod: string;
  refNumber: string;
  _error?: string;
}

const REQUIRED_COLS = ['date', 'type', 'amount'];
const PAY_METHODS = ['TRANSFER', 'CASH', 'PROMPTPAY'];

@Component({
  selector: 'app-import',
  imports: [CommonModule, FormsModule, MatSnackBarModule],
  templateUrl: './import.html',
  styleUrl: './import.scss',
})
export class ImportPage {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);
  private router = inject(Router);

  rows      = signal<ImportRow[]>([]);
  importing = signal(false);
  result    = signal<{ inserted: number; skipped: number; errors: string[] } | null>(null);
  parseError = signal('');
  payMethods = PAY_METHODS;

  get validRows()   { return this.rows().filter(r => !r._error); }
  get invalidRows() { return this.rows().filter(r =>  r._error); }

  onFile(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.parseError.set('');
    this.result.set(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      this.parseCsv(text);
    };
    reader.readAsText(file, 'utf-8');
  }

  private parseCsv(text: string) {
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
    if (lines.length < 2) { this.parseError.set('ไฟล์ต้องมีอย่างน้อย 1 แถวข้อมูล (ไม่นับหัว)'); return; }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/^"(.*)"$/, '$1'));
    for (const col of REQUIRED_COLS) {
      if (!headers.includes(col)) { this.parseError.set(`ไม่พบคอลัมน์ "${col}" ในไฟล์`); return; }
    }

    const parsed: ImportRow[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitCsvLine(lines[i]);
      const row: any = {};
      headers.forEach((h, idx) => { row[h] = (cells[idx] ?? '').trim(); });

      const r: ImportRow = {
        date:          row['date'] ?? '',
        type:          (row['type'] ?? '').toUpperCase(),
        category:      row['category'] ?? '',
        description:   row['description'] ?? '',
        amount:        row['amount'] ?? '',
        paymentMethod: (row['paymentmethod'] ?? row['payment_method'] ?? 'TRANSFER').toUpperCase(),
        refNumber:     row['refnumber'] ?? row['ref_number'] ?? '',
      };

      if (!r.date || isNaN(new Date(r.date).getTime())) r._error = `วันที่ไม่ถูกต้อง: "${r.date}"`;
      else if (!['INCOME', 'EXPENSE'].includes(r.type)) r._error = `type ต้องเป็น INCOME หรือ EXPENSE (พบ: "${r.type}")`;
      else if (!r.amount || isNaN(Number(r.amount))) r._error = `จำนวนเงินไม่ถูกต้อง: "${r.amount}"`;

      parsed.push(r);
    }
    this.rows.set(parsed);
  }

  doImport() {
    if (this.importing() || this.validRows.length === 0) return;
    this.importing.set(true);
    const payload = this.validRows.map(r => ({
      date:          r.date,
      type:          r.type,
      category:      r.category || null,
      description:   r.description || null,
      amount:        Number(r.amount),
      paymentMethod: r.paymentMethod || null,
      refNumber:     r.refNumber || null,
    }));
    this.api.post<{ inserted: number; skipped: number; errors: string[] }>('/transactions/import', payload).subscribe({
      next: res => {
        this.result.set(res);
        this.importing.set(false);
        this.rows.set([]);
        this.snack.open(`นำเข้าแล้ว ${res.inserted} รายการ`, '', { duration: 3000 });
      },
      error: () => { this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }); this.importing.set(false); },
    });
  }

  reset() { this.rows.set([]); this.result.set(null); this.parseError.set(''); }
  goBack() { this.router.navigate(['/cashflow']); }

  fmtAmt(n: string | number) {
    return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQuote = !inQuote; }
    else if (c === ',' && !inQuote) { result.push(cur); cur = ''; }
    else { cur += c; }
  }
  result.push(cur);
  return result;
}
