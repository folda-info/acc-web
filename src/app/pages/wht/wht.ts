import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BeDatePipe } from '../../shared/be-date.pipe';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { MonthPickerComponent } from '../../shared/month-picker/month-picker.component';
import { toBE } from '../../shared/be';

interface WhtRecord {
  id: string;
  documentNumber: string;
  customer?: { id: string; name: string; taxId: string | null };
  paymentDate: string | null;
  subtotal: string;
  total: string;
  whtRate: number;
  whtAmount: number;
  whtDocNumber: string | null;
}

@Component({
  selector: 'app-wht',
  imports: [CommonModule, FormsModule, MonthPickerComponent, BeDatePipe],
  templateUrl: './wht.html',
  styleUrl: './wht.scss',
})
export class Wht implements OnInit {
  private api = inject(ApiService);
  readonly toBE = toBE;

  currentYear  = new Date().getFullYear();
  selectedYear = signal(new Date().getFullYear());
  get years() { return [this.currentYear, this.currentYear - 1, this.currentYear - 2]; }

  records      = signal<WhtRecord[]>([]);
  loading      = signal(true);
  search       = signal('');
  periodFilter = signal('');

  editingId    = signal<string | null>(null);
  editingValue = signal('');
  saving       = signal(false);
  statusFilter = signal<'' | 'missing' | 'filled'>('');

  filtered = computed(() => {
    let list = this.records();
    const period = this.periodFilter();
    if (period) list = list.filter(r => (r.paymentDate ?? '').startsWith(period));
    const status = this.statusFilter();
    if (status === 'missing') list = list.filter(r => !r.whtDocNumber);
    if (status === 'filled')  list = list.filter(r => !!r.whtDocNumber);
    const q = this.search().toLowerCase();
    if (!q) return list;
    return list.filter(r =>
      r.documentNumber.toLowerCase().includes(q) ||
      (r.customer?.name ?? '').toLowerCase().includes(q) ||
      (r.whtDocNumber ?? '').toLowerCase().includes(q)
    );
  });

  totalBase    = computed(() => this.filtered().reduce((s, r) => s + +r.subtotal, 0));
  totalWht     = computed(() => this.filtered().reduce((s, r) => s + +r.whtAmount, 0));
  missingCount = computed(() => this.filtered().filter(r => !r.whtDocNumber).length);

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.search.set('');
    this.periodFilter.set('');
    this.statusFilter.set('');
    this.api.get<WhtRecord[]>(`/documents/wht-received?year=${toBE(this.selectedYear())}`).subscribe({
      next: docs => { this.records.set(docs); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  startEdit(r: WhtRecord) {
    this.editingId.set(r.id);
    this.editingValue.set(r.whtDocNumber ?? '');
  }

  cancelEdit() { this.editingId.set(null); this.editingValue.set(''); }

  saveEdit(r: WhtRecord) {
    const val = this.editingValue().trim();
    this.saving.set(true);
    this.api.patch<any>(`/documents/${r.id}/wht-doc-number`, { whtDocNumber: val }).subscribe({
      next: () => {
        this.records.update(list =>
          list.map(x => x.id === r.id ? { ...x, whtDocNumber: val || null } : x)
        );
        this.saving.set(false);
        this.editingId.set(null);
      },
      error: () => this.saving.set(false),
    });
  }

  exportCsv() {
    const list = this.filtered();
    if (!list.length) return;
    const BOM = '﻿';
    const header = 'เลขที่ใบกำกับภาษี,วันที่รับชำระ,ชื่อลูกค้า,เลขผู้เสียภาษี,มูลค่าฐานภาษี,อัตรา WHT (%),ภาษีถูกหัก,เลขที่ 50 ทวิ';
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = list.map(r => {
      const date = r.paymentDate
        ? new Date(r.paymentDate).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' })
        : '';
      return [r.documentNumber, date, r.customer?.name ?? '', r.customer?.taxId ?? '',
              r.subtotal, r.whtRate, r.whtAmount, r.whtDocNumber ?? ''].map(q).join(',');
    });
    const csv = BOM + [header, ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `WHT-รับ-${toBE(this.selectedYear())}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }
}
