import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';

interface PV {
  id: string; pvNumber: string;
  payeeName: string; payeeTaxId?: string;
  amount: number; whtAmount?: number; netAmount: number;
  paymentDate: string; paymentMethod: string; status: string;
}

@Component({
  selector: 'app-payment-vouchers',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatSnackBarModule],
  templateUrl: './payment-vouchers.html',
  styleUrl: './payment-vouchers.scss',
})
export class PaymentVouchersPage implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  pvList = signal<PV[]>([]);
  loading = signal(true);
  filterStatus = '';
  search = '';

  readonly methods = [
    { value: 'TRANSFER', label: 'โอนเงิน' },
    { value: 'CASH',     label: 'เงินสด' },
  ];

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.get<PV[]>('/payment-vouchers').subscribe({
      next: list => { this.pvList.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  get filtered() {
    let list = this.pvList();
    if (this.filterStatus) list = list.filter(p => p.status === this.filterStatus);
    if (this.search) {
      const s = this.search.toLowerCase();
      list = list.filter(p => p.pvNumber.toLowerCase().includes(s) || p.payeeName.toLowerCase().includes(s));
    }
    return list;
  }

  statusLabel(s: string) {
    if (s === 'PAID') return 'จ่ายแล้ว';
    if (s === 'VOID') return 'ยกเลิกแล้ว';
    return 'ร่าง';
  }

  badgeClass(s: string) {
    if (s === 'PAID') return 'badge-paid';
    if (s === 'VOID') return 'badge-void';
    return 'badge-draft';
  }
  methodLabel(v: string) { return this.methods.find(m => m.value === v)?.label ?? v; }

  fmtDate(d: string) {
    if (!d) return '-';
    return new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  fmtMoney(n: number) { return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2 }); }
}
