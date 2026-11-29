import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { toBE } from '../../shared/be';
import { BeDatePipe } from '../../shared/be-date.pipe';

interface WhtDoc {
  id: string; documentNumber: string; paymentDate: string;
  whtRate: string; whtAmount: string; whtDocNumber: string | null;
  subtotal: string; total: string;
  customer?: { name: string; taxId: string | null };
}

@Component({
  selector: 'app-wht-received',
  standalone: true,
  imports: [CommonModule, FormsModule, BeDatePipe],
  templateUrl: './wht-received.html',
  styleUrl: './wht-received.scss',
})
export class WhtReceived implements OnInit {
  private api = inject(ApiService);

  currentYear = toBE(new Date().getFullYear());
  selectedYear = signal(this.currentYear);
  docs = signal<WhtDoc[]>([]);
  loading = signal(false);

  get years() {
    const y = this.currentYear;
    return [y, y - 1, y - 2];
  }

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.get<WhtDoc[]>(`/documents/wht-received?year=${this.selectedYear()}`).subscribe({
      next: (d) => { this.docs.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  get totalWht() { return this.docs().reduce((s, d) => s + +d.whtAmount, 0); }
  get totalBase() { return this.docs().reduce((s, d) => s + +d.subtotal, 0); }

  exportCsv() {
    if (!this.docs().length) return;
    const BOM = '﻿';
    const header = 'เลขที่ใบกำกับภาษี,วันที่รับชำระ,ชื่อลูกค้า,เลขผู้เสียภาษี,มูลค่าฐานภาษี,อัตรา WHT (%),ภาษีถูกหัก,เลขที่ 50 ทวิ';
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = this.docs().map(d => {
      const date = d.paymentDate ? new Date(d.paymentDate).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' }) : '';
      return [
        d.documentNumber, date,
        d.customer?.name ?? '', d.customer?.taxId ?? '',
        d.subtotal, d.whtRate, d.whtAmount, d.whtDocNumber ?? '',
      ].map(q).join(',');
    });
    const csv = BOM + [header, ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `50-ทวิ-รับ-${this.selectedYear()}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }
}
