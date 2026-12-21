import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { toBE, ymd } from '../../shared/be';
import { BeDatePipe } from '../../shared/be-date.pipe';

interface MonthCard {
  period: string;       // YYYY-MM
  status: 'OPEN' | 'CLOSED';
  vatOutput: number;
  documentCount: number;
  closedAt: string | null;
}

interface VatDoc {
  id: string; documentNumber: string; issueDate: string; status: string; isReceipt?: boolean;
  subtotal: string; vatAmount: string;
  customer?: { name: string; taxId: string | null; branch: string | null };
}

interface VatDetail {
  period: string; vatOutput: number; subtotalOutput: number;
  vatInputFromPV: number; vatInput: number; netPayable: number;
  status: string; documentCount: number; voidCount?: number; documents: VatDoc[];
}

const MONTH_TH_SHORT = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.',
                        'ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const MONTH_TH_FULL  = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน',
                         'กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];

@Component({
  selector: 'app-vat',
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent, BeDatePipe],
  templateUrl: './vat.html',
  styleUrl: './vat.scss',
})
export class Vat implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  // ── calendar state ──
  yearCE = signal(new Date().getFullYear());
  yearBE = computed(() => toBE(this.yearCE()));
  months = signal<MonthCard[]>([]);
  calLoading = signal(false);

  // ── detail panel state ──
  selected = signal<string | null>(null);   // period YYYY-MM
  detail   = signal<VatDetail | null>(null);
  detailLoading = signal(false);
  vatInputAmount = 0;
  confirmClose = false;
  closing = signal(false);

  readonly monthNames = MONTH_TH_SHORT;
  readonly years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i);
  private readonly currentPeriod = ymd().slice(0, 7); // YYYY-MM CE

  ngOnInit() { this.loadYear(); }

  loadYear() {
    this.calLoading.set(true);
    this.selected.set(null);
    this.detail.set(null);
    this.api.get<MonthCard[]>(`/vat/year/${this.yearCE()}`).subscribe({
      next: (d) => { this.months.set(d); this.calLoading.set(false); },
      error: () => this.calLoading.set(false),
    });
  }

  selectMonth(period: string) {
    this.selected.set(period);
    this.confirmClose = false;
    this.detailLoading.set(true);
    this.detail.set(null);
    this.api.get<VatDetail>(`/vat/${period}`).subscribe({
      next: (d) => { this.detail.set(d); this.vatInputAmount = d.vatInput; this.detailLoading.set(false); },
      error: () => this.detailLoading.set(false),
    });
  }

  startClose() { this.confirmClose = true; }

  closePeriod() {
    const period = this.selected();
    if (!period) return;
    this.confirmClose = false;
    this.closing.set(true);
    this.api.post(`/vat/${period}/close`, { vatInput: this.vatInputAmount }).subscribe({
      next: () => {
        this.closing.set(false);
        this.snack.open(`ปิดงวด ${this.periodLabel(period)} สำเร็จ`, '', { duration: 3000 });
        this.loadYear();
        this.selectMonth(period);
      },
      error: (e) => {
        this.closing.set(false);
        this.snack.open((e.error as { error?: string })?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
      },
    });
  }

  monthLabel(period: string) {
    const mo = +period.split('-')[1] - 1;
    return MONTH_TH_SHORT[mo];
  }

  monthLabelFull(period: string) {
    const mo = +period.split('-')[1] - 1;
    return MONTH_TH_FULL[mo];
  }

  isFuture(period: string) {
    return period > this.currentPeriod;
  }

  periodLabel(period: string) {
    const [year, mo] = period.split('-');
    return `${MONTH_TH_SHORT[+mo - 1]} ${+year + 543}`;
  }

  downloadPdf() {
    const period = this.selected();
    if (!period) return;
    this.api.getBlob(`/vat/${period}/pdf`).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `VAT30-${period}.pdf`;
        document.body.appendChild(a); a.click();
        document.body.removeChild(a); URL.revokeObjectURL(url);
      },
      error: () => this.snack.open('ไม่สามารถสร้าง PDF ได้', '', { duration: 3000 }),
    });
  }

  exportCsv() {
    const d = this.detail();
    if (!d || d.documents.length === 0) return;
    const BOM = '﻿';
    const header = 'เลขที่ใบกำกับภาษี,วันที่ออก,ชื่อลูกค้า,เลขผู้เสียภาษี,สาขา,มูลค่าฐานภาษี,ภาษีมูลค่าเพิ่ม,สถานะ';
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = d.documents.map(doc => {
      const date = doc.issueDate
        ? new Date(doc.issueDate).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' })
        : '';
      return [
        doc.documentNumber, date,
        doc.customer?.name ?? '', doc.customer?.taxId ?? '', doc.customer?.branch ?? '',
        doc.subtotal, doc.vatAmount, doc.status === 'VOID' ? 'ยกเลิก' : '',
      ].map(q).join(',');
    });
    const csv = BOM + [header, ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `ภพ30_${d.period}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }
}
