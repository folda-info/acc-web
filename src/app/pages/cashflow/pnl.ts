import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { toBE } from '../../shared/be';

interface PnlData {
  year: number;
  totalIncome: number;
  totalExpense: number;
  netProfit: number;
  estimatedTax: number;
  availableYears: number[];
  byCategory: { category: string; amount: number }[];
}

@Component({
  selector: 'app-pnl',
  imports: [CommonModule, FormsModule],
  templateUrl: './pnl.html',
  styleUrl: './pnl.scss',
})
export class Pnl implements OnInit {
  private api = inject(ApiService);
  readonly toBE = toBE;

  data    = signal<PnlData | null>(null);
  loading = signal(true);
  year    = new Date().getFullYear();

  get years() {
    const y = new Date().getFullYear();
    return [y, y - 1, y - 2];
  }

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.get<PnlData>(`/transactions/pnl?year=${this.year}`).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  fmt(n: number | null) {
    if (n == null) return '—';
    return n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  pct(part: number, total: number) {
    if (!total) return '0';
    return Math.round((part / total) * 100).toString();
  }
}
