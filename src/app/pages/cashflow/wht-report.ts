import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';
import { ymd } from '../../shared/be';

interface WhtPv {
  id: string; pvNumber: string; payeeName: string; payeeTaxId?: string;
  payeeWhtType?: string; amount: string; whtRate: string | null;
  whtAmount: string; whtDocNumber?: string; paymentDate: string;
}

interface FiledRecord {
  id: string; period: string; date: string; refNumber: string | null; amount: string;
}

interface PeriodGroup {
  period: string;
  items: WhtPv[];
  totalWht: number;
  totalBase: number;
  filed: FiledRecord | null;
}

@Component({
  selector: 'app-wht-report',
  imports: [CommonModule, FormsModule, MatSnackBarModule, DatePickerComponent],
  templateUrl: './wht-report.html',
  styleUrl: './wht-report.scss',
})
export class WhtReport implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  periods      = signal<PeriodGroup[]>([]);
  loading      = signal(true);
  saving       = signal(false);
  filingPeriod = signal<string | null>(null);
  fileForm     = { date: '', refNumber: '' };

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    let pvRows: WhtPv[]       = [];
    let filedRows: FiledRecord[] = [];
    let pending = 2;

    const merge = () => {
      if (--pending > 0) return;
      const filedByPeriod: Record<string, FiledRecord> = {};
      for (const f of filedRows) filedByPeriod[f.period] = f;

      const byPeriod: Record<string, PeriodGroup> = {};
      for (const pv of pvRows) {
        const period = this.pvPeriod(pv);
        if (!byPeriod[period]) {
          byPeriod[period] = { period, items: [], totalWht: 0, totalBase: 0, filed: filedByPeriod[period] ?? null };
        }
        byPeriod[period].items.push(pv);
        byPeriod[period].totalWht  += +pv.whtAmount;
        byPeriod[period].totalBase += +pv.amount;
      }

      this.periods.set(Object.values(byPeriod).sort((a, b) => {
        const [am, ay] = a.period.split('/').map(Number);
        const [bm, by] = b.period.split('/').map(Number);
        return by !== ay ? by - ay : bm - am;
      }));
      this.loading.set(false);
    };

    this.api.get<WhtPv[]>('/payment-vouchers/wht').subscribe({
      next: rows => { pvRows = rows; merge(); },
      error: () => { merge(); },
    });
    this.api.get<FiledRecord[]>('/transactions/wht-filed').subscribe({
      next: rows => { filedRows = rows; merge(); },
      error: () => { merge(); },
    });
  }

  pvPeriod(pv: WhtPv): string {
    const d = new Date(pv.paymentDate);
    return `${d.getMonth() + 1}/${d.getFullYear()}`;
  }

  openFilingForm(period: string) {
    this.fileForm = { date: ymd(), refNumber: '' };
    this.filingPeriod.set(period);
  }

  cancelFiling() { this.filingPeriod.set(null); }

  submitFiling() {
    const period = this.filingPeriod();
    if (!period || this.saving()) return;
    this.saving.set(true);
    this.api.post('/transactions/wht-file', { period, ...this.fileForm }).subscribe({
      next: () => {
        this.saving.set(false);
        this.filingPeriod.set(null);
        this.snack.open('บันทึกการยื่น ภ.ง.ด. แล้ว', '', { duration: 2500 });
        this.load();
      },
      error: (e: any) => {
        this.saving.set(false);
        this.snack.open(e.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
      },
    });
  }

  exportCsv(group: PeriodGroup) {
    const BOM = '﻿';
    const headers = ['วันที่', 'ชื่อผู้รับเงิน', 'เลขผู้เสียภาษี', 'ประเภท ภ.ง.ด.', 'เลข PV', 'เลข 50 ทวิ', 'ยอดจ้าง', '%WHT', 'ยอดหัก'];
    const rows = group.items.map(pv => [
      this.fmtDate(pv.paymentDate), pv.payeeName, pv.payeeTaxId ?? '',
      pv.payeeWhtType ? `ภ.ง.ด.${pv.payeeWhtType}` : '',
      pv.pvNumber, pv.whtDocNumber ?? '',
      pv.amount, pv.whtRate ?? '', pv.whtAmount,
    ]);
    const csv = BOM + [headers, ...rows].map(r => r.map(v => `"${v}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `wht-${group.period.replace('/', '-')}.csv`;
    a.click();
  }

  fmt(n: string | number | null) {
    if (n == null) return '—';
    return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtDate(d: string) {
    return new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });
  }

  fmtPeriod(p: string): string {
    const [m, y] = p.split('/');
    return `${m}/${+y + 543}`;
  }
}
