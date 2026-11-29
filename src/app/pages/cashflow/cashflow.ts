import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';

interface Transaction {
  id: string; type: string; category: string | null;
  amount: string; vatAmount: string | null;
  whtRate: string | null; whtAmount: string | null; whtDocNumber: string | null;
  netAmount: string | null; paymentMethod: string | null; refNumber: string | null;
  date: string; period: string | null; description: string | null; documentId: string | null;
  createdAt: string;
}

const PAY_METHODS = ['TRANSFER', 'CASH', 'PROMPTPAY'];
const PAY_LABELS: Record<string,string> = { TRANSFER: 'โอนเงิน', CASH: 'เงินสด', PROMPTPAY: 'พร้อมเพย์' };
const WHT_RATES = [1, 3, 5, 15];

const MONTHS = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];

@Component({
  selector: 'app-cashflow',
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent],
  templateUrl: './cashflow.html',
  styleUrl: './cashflow.scss',
})
export class Cashflow implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  rows       = signal<Transaction[]>([]);
  loading    = signal(true);
  showForm   = signal(false);
  saving     = signal(false);
  editingId: string | null = null;
  confirmDeleteId: string | null = null;

  // pagination state
  page       = signal(1);
  totalPages = signal(1);
  total      = signal(0);
  readonly pageSize = 30;

  // filter state
  search       = '';
  typeFilter   = '';
  yearFilter   = signal('');
  monthFilter  = signal(0);
  readonly months = MONTHS;

  // summary for month-has-data dots (loaded per year)
  monthSummary = signal<Record<string, boolean>>({});
  uniqueYears  = signal<string[]>([]);

  // totals (from current page — reset when filter changes)
  totalIncome  = signal(0);
  totalExpense = signal(0);
  get netBalance() { return this.totalIncome() - this.totalExpense(); }

  incomeCategories  = signal<string[]>([]);
  expenseCategories = signal<string[]>([]);
  payMethods = PAY_METHODS;
  payLabels  = PAY_LABELS;
  whtRates   = WHT_RATES;

  form = this.defaultForm();

  defaultForm() {
    return {
      type: 'EXPENSE', category: '', amount: 0, vatAmount: null as number|null,
      whtRate: null as number|null, whtAmount: null as number|null, whtDocNumber: '',
      paymentMethod: 'TRANSFER', refNumber: '', date: this.today(), description: '',
    };
  }

  today() { return new Date().toISOString().slice(0, 10); }

  get categories() {
    return this.form.type === 'INCOME' ? this.incomeCategories() : this.expenseCategories();
  }

  get filteredRows() { return this.rows(); }

  hasDataInMonth(mo: number): boolean {
    return !!this.monthSummary()[mo];
  }

  selectYear(yr: string) {
    this.yearFilter.set(yr === this.yearFilter() ? '' : yr);
    this.monthFilter.set(0);
    this.page.set(1);
    this.load();
  }

  selectMonth(mo: number) {
    this.monthFilter.set(mo === this.monthFilter() ? 0 : mo);
    this.page.set(1);
    this.load();
  }

  onTypeChange(t: string) {
    this.typeFilter = t;
    this.page.set(1);
    this.load();
  }

  onSearchChange() {
    this.page.set(1);
    this.load();
  }

  goPage(p: number) {
    this.page.set(p);
    this.load();
  }

  ngOnInit() { this.loadCategories(); this.loadYears(); this.load(); }

  loadCategories() {
    this.api.get<{ income: string[]; expense: string[] }>('/transactions/categories').subscribe({
      next: c => { this.incomeCategories.set(c.income); this.expenseCategories.set(c.expense); },
    });
  }

  loadYears() {
    this.api.get<any>('/transactions/summary').subscribe({
      next: rows => {
        const years = [...new Set((rows as any[]).map((r: any) => String(r.period ?? '').split('/')[1]).filter(Boolean))].sort((a,b) => b.localeCompare(a));
        this.uniqueYears.set(years);
      },
    });
  }

  loadMonthSummary(yr: string) {
    this.api.get<any[]>(`/transactions/summary?year=${yr}`).subscribe({
      next: rows => {
        const map: Record<string, boolean> = {};
        for (const r of rows) {
          const m = parseInt(String(r.period).split('/')[0]);
          if ((r.income ?? 0) + (r.expense ?? 0) > 0) map[m] = true;
        }
        this.monthSummary.set(map);
      },
    });
  }

  load() {
    this.loading.set(true);
    const yr = this.yearFilter();
    const mo = this.monthFilter();
    if (yr) this.loadMonthSummary(yr);

    const params = new URLSearchParams();
    if (yr)              params.set('year',   yr);
    if (mo)              params.set('month',  String(mo));
    if (this.typeFilter) params.set('type',   this.typeFilter);
    if (this.search)     params.set('search', this.search);
    params.set('page',  String(this.page()));
    params.set('limit', String(this.pageSize));

    this.api.get<any>(`/transactions?${params}`).subscribe({
      next: res => {
        this.rows.set(res.items ?? []);
        this.total.set(res.total ?? 0);
        this.totalPages.set(res.totalPages ?? 1);
        // calc totals from full result set via summary cards
        const inc = (res.items ?? []).filter((r: Transaction) => r.type === 'INCOME').reduce((s: number, r: Transaction) => s + +r.amount, 0);
        const exp = (res.items ?? []).filter((r: Transaction) => r.type === 'EXPENSE').reduce((s: number, r: Transaction) => s + +r.amount, 0);
        this.totalIncome.set(inc);
        this.totalExpense.set(exp);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  openCreate() {
    this.editingId = null;
    this.form = this.defaultForm();
    this.showForm.set(true);
  }

  openEdit(row: Transaction) {
    this.editingId = row.id;
    this.form = {
      type: row.type, category: row.category ?? '',
      amount: +row.amount, vatAmount: row.vatAmount ? +row.vatAmount : null,
      whtRate: row.whtRate ? +row.whtRate : null,
      whtAmount: row.whtAmount ? +row.whtAmount : null,
      whtDocNumber: row.whtDocNumber ?? '',
      paymentMethod: row.paymentMethod ?? 'TRANSFER',
      refNumber: row.refNumber ?? '',
      date: row.date.slice(0, 10),
      description: row.description ?? '',
    };
    this.showForm.set(true);
  }

  onWhtRateChange() {
    if (this.form.whtRate && this.form.amount) {
      this.form.whtAmount = Math.round(this.form.amount * this.form.whtRate) / 100;
    }
  }

  onAmountChange() { this.onWhtRateChange(); }

  closeForm() { this.showForm.set(false); this.editingId = null; }

  save() {
    if (this.saving()) return;
    this.saving.set(true);
    const obs = this.editingId
      ? this.api.put<Transaction>(`/transactions/${this.editingId}`, this.form)
      : this.api.post<Transaction>('/transactions', this.form);
    obs.subscribe({
      next: () => { this.load(); this.closeForm(); this.snack.open('บันทึกแล้ว', '', { duration: 2000 }); this.saving.set(false); },
      error: () => { this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }); this.saving.set(false); },
    });
  }

  confirmDelete(id: string) { this.confirmDeleteId = id; }
  cancelDelete() { this.confirmDeleteId = null; }

  doDelete() {
    if (!this.confirmDeleteId) return;
    const id = this.confirmDeleteId;
    this.confirmDeleteId = null;
    this.api.delete(`/transactions/${id}`).subscribe({
      next: () => { this.load(); this.snack.open('ลบแล้ว', '', { duration: 2000 }); },
      error: () => this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }),
    });
  }

  pagesArray() {
    const tp = this.totalPages();
    const cur = this.page();
    const all = Array.from({ length: tp }, (_, i) => i + 1);
    if (tp <= 7) return all;
    // show window around current page
    const window = new Set([1, tp, cur - 1, cur, cur + 1].filter(p => p >= 1 && p <= tp));
    return [...window].sort((a, b) => a - b);
  }

  fmt(n: string | number | null) {
    if (n == null) return '—';
    return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtDate(d: string) { return new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
}
