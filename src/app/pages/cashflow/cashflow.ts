import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';
import { ymd } from '../../shared/be';
import { firstValueFrom } from 'rxjs';

interface Transaction {
  id: string; type: string; category: string | null;
  amount: string; vatAmount: string | null;
  whtRate: string | null; whtAmount: string | null; whtDocNumber: string | null;
  netAmount: string | null; paymentMethod: string | null; refNumber: string | null;
  date: string; period: string | null; description: string | null; documentId: string | null; pvId?: string | null;
  account?: string | null; toAccount?: string | null; transferId?: string | null;
  feeAmount?: number; attachments?: number;
  createdAt: string;
}

interface Attachment { id: string; fileName: string; mimeType: string; size: number; createdAt: string; }
type Wallet = { balance: number; opening: { amount: number; date: string } | null };
interface Balances { BANK: Wallet; CASH: Wallet; total: number; }

const ACCOUNT_LABEL: Record<string, string> = { BANK: 'ธนาคาร', CASH: 'เงินสดย่อย' };
const ATTACH_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

const PAY_METHODS = ['TRANSFER', 'CASH', 'PROMPTPAY'];
const PAY_LABELS: Record<string,string> = { TRANSFER: 'โอนเงิน', CASH: 'เงินสด', PROMPTPAY: 'พร้อมเพย์', CHEQUE: 'เช็ค' };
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
  deleteRow: Transaction | null = null;
  keepFee = false;

  balances     = signal<Balances | null>(null);
  accountFilter = '';
  readonly accountLabel = ACCOUNT_LABEL;

  showTransfer = signal(false);
  transferForm = this.defaultTransfer();
  showOpening  = signal(false);
  openingForm  = this.defaultOpening();

  attachments  = signal<Attachment[]>([]);
  pendingFiles: File[] = [];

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

  today() { return ymd(); }

  defaultTransfer() {
    return { from: 'BANK', to: 'CASH', amount: null as number|null, fee: null as number|null,
      date: this.today(), refNumber: '', description: '' };
  }

  defaultOpening() {
    const b = this.balances?.();
    const pick = (a: 'BANK' | 'CASH') => ({
      amount: b?.[a].opening?.amount ?? null as number|null,
      date: b?.[a].opening?.date?.slice(0, 10) ?? this.today(),
    });
    return { BANK: pick('BANK'), CASH: pick('CASH') };
  }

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

  onAccountChange(a: string) {
    this.accountFilter = a;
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
    if (this.accountFilter) params.set('account', this.accountFilter);
    if (this.search)     params.set('search', this.search);
    params.set('page',  String(this.page()));
    params.set('limit', String(this.pageSize));

    this.api.get<any>(`/transactions?${params}`).subscribe({
      next: res => {
        this.rows.set(res.items ?? []);
        this.total.set(res.total ?? 0);
        this.totalPages.set(res.totalPages ?? 1);
        this.totalIncome.set(res.totals?.income ?? 0);
        this.totalExpense.set(res.totals?.expense ?? 0);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
    this.loadBalances();
  }

  loadBalances() {
    this.api.get<Balances>('/transactions/balances').subscribe({ next: b => this.balances.set(b) });
  }

  openCreate() {
    this.editingId = null;
    this.form = this.defaultForm();
    this.attachments.set([]);
    this.pendingFiles = [];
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
    this.pendingFiles = [];
    this.attachments.set([]);
    if (row.attachments) this.loadAttachments(row.id);
    this.showForm.set(true);
  }

  loadAttachments(id: string) {
    this.api.get<Attachment[]>(`/transactions/${id}/attachments`).subscribe({ next: a => this.attachments.set(a) });
  }

  onFilesPicked(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    for (const f of files) {
      if (!ATTACH_TYPES.includes(f.type)) { this.snack.open(`${f.name}: แนบได้เฉพาะ PDF, JPG, PNG`, '', { duration: 3000 }); continue; }
      if (f.size > 10 * 1024 * 1024) { this.snack.open(`${f.name}: ไฟล์ใหญ่เกิน 10MB`, '', { duration: 3000 }); continue; }
      this.pendingFiles.push(f);
    }
  }

  removePending(i: number) { this.pendingFiles.splice(i, 1); }

  viewAttachment(txId: string, att: Attachment) {
    const win = window.open('', '_blank');
    this.api.getBlob(`/transactions/${txId}/attachments/${att.id}`).subscribe({
      next: blob => { if (win) win.location.href = URL.createObjectURL(blob); },
      error: () => { win?.close(); this.snack.open('เปิดไฟล์ไม่ได้', '', { duration: 3000 }); },
    });
  }

  openFirstAttachment(row: Transaction) {
    this.api.get<Attachment[]>(`/transactions/${row.id}/attachments`).subscribe({
      next: list => { if (list[0]) this.viewAttachment(row.id, list[0]); },
    });
  }

  deleteAttachment(att: Attachment) {
    if (!this.editingId) return;
    const id = this.editingId;
    this.api.delete(`/transactions/${id}/attachments/${att.id}`).subscribe({
      next: () => { this.loadAttachments(id); this.load(); },
      error: () => this.snack.open('ลบไฟล์ไม่ได้', '', { duration: 3000 }),
    });
  }

  private toBase64(f: File) {
    return new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
      r.onerror = reject;
      r.readAsDataURL(f);
    });
  }

  private async uploadPending(txId: string) {
    let failed = 0;
    for (const f of this.pendingFiles) {
      try {
        const dataBase64 = await this.toBase64(f);
        await firstValueFrom(this.api.post(`/transactions/${txId}/attachments`, { fileName: f.name, mimeType: f.type, dataBase64 }));
      } catch { failed++; }
    }
    this.pendingFiles = [];
    return failed;
  }

  onWhtRateChange() {
    if (this.form.whtRate && this.form.amount) {
      this.form.whtAmount = Math.round(this.form.amount * this.form.whtRate) / 100;
    }
  }

  onAmountChange() { this.onWhtRateChange(); }

  closeForm() { this.showForm.set(false); this.editingId = null; }

  bankWarn: { message: string; retry: () => void } | null = null;

  private askBankNegative(e: any, retry: () => void) {
    if (e?.status !== 409 || e?.error?.code !== 'BANK_NEGATIVE') return false;
    this.bankWarn = { message: e.error.error, retry };
    return true;
  }

  confirmBankWarn() {
    const w = this.bankWarn;
    this.bankWarn = null;
    w?.retry();
  }

  available(a: string) { return this.balances()?.[a as 'BANK' | 'CASH']?.balance ?? 0; }

  transferNeed() { return Number(this.transferForm.amount || 0) + Number(this.transferForm.fee || 0); }

  transferShort() {
    const f = this.transferForm;
    return this.transferNeed() > 0 && this.transferNeed() - this.available(f.from) > 0.004 ? this.transferNeed() - this.available(f.from) : 0;
  }

  save(allowNegative = false) {
    if (this.saving()) return;
    this.saving.set(true);
    const body = allowNegative ? { ...this.form, allowNegative: true } : this.form;
    const obs = this.editingId
      ? this.api.put<Transaction>(`/transactions/${this.editingId}`, body)
      : this.api.post<Transaction>('/transactions', body);
    obs.subscribe({
      next: async tx => {
        const failed = this.pendingFiles.length ? await this.uploadPending(tx.id) : 0;
        this.load(); this.closeForm(); this.saving.set(false);
        this.snack.open(failed ? `บันทึกแล้ว แต่แนบไฟล์ไม่สำเร็จ ${failed} ไฟล์` : 'บันทึกแล้ว', '', { duration: failed ? 4000 : 2000 });
      },
      error: e => {
        this.saving.set(false);
        if (!this.askBankNegative(e, () => this.save(true))) this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 5000 });
      },
    });
  }

  openTransfer() {
    this.transferForm = this.defaultTransfer();
    this.showTransfer.set(true);
  }

  swapTransfer() {
    const f = this.transferForm;
    [f.from, f.to] = [f.to, f.from];
  }

  saveTransfer(allowNegative = false) {
    if (this.saving()) return;
    const f = this.transferForm;
    if (!f.amount || f.amount <= 0) { this.snack.open('ใส่จำนวนเงิน', '', { duration: 2500 }); return; }
    if (f.from === 'CASH' && this.transferShort()) { this.snack.open('เงินสดย่อยไม่พอ', '', { duration: 2500 }); return; }
    this.saving.set(true);
    this.api.post('/transactions/transfer', allowNegative ? { ...f, allowNegative: true } : f).subscribe({
      next: () => { this.saving.set(false); this.showTransfer.set(false); this.load(); this.snack.open('บันทึกการโอนแล้ว', '', { duration: 2000 }); },
      error: e => {
        this.saving.set(false);
        if (!this.askBankNegative(e, () => this.saveTransfer(true))) this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 5000 });
      },
    });
  }

  openOpening() {
    this.openingForm = this.defaultOpening();
    this.showOpening.set(true);
  }

  async saveOpening() {
    if (this.saving()) return;
    const accounts = (['BANK', 'CASH'] as const).filter(a => this.openingForm[a].amount != null);
    if (!accounts.length) { this.snack.open('ใส่ยอดยกมาอย่างน้อย 1 กระเป๋า', '', { duration: 2500 }); return; }
    this.saving.set(true);
    try {
      for (const a of accounts) {
        const b = await firstValueFrom(this.api.put<Balances>('/transactions/opening', { account: a, ...this.openingForm[a] }));
        this.balances.set(b);
      }
      this.showOpening.set(false);
      this.snack.open('บันทึกยอดยกมาแล้ว', '', { duration: 2000 });
    } catch (e: any) {
      this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 5000 });
    }
    this.saving.set(false);
  }

  confirmDelete(row: Transaction) { this.deleteRow = row; this.keepFee = false; }
  cancelDelete() { this.deleteRow = null; this.keepFee = false; }

  doDelete() {
    if (!this.deleteRow) return;
    const row = this.deleteRow;
    const q = row.type === 'TRANSFER' && this.keepFee ? '?keepFee=1' : '';
    this.cancelDelete();
    this.api.delete(`/transactions/${row.id}${q}`).subscribe({
      next: () => { this.load(); this.snack.open('ลบแล้ว', '', { duration: 2000 }); },
      error: e => this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 5000 }),
    });
  }

  isManual(row: Transaction) { return !row.documentId && !row.pvId && !row.transferId && this.isCash(row); }

  routeLabel(row: Transaction) { return `${ACCOUNT_LABEL[row.account ?? ''] ?? '—'} → ${ACCOUNT_LABEL[row.toAccount ?? ''] ?? '—'}`; }

  methodLabel(row: Transaction) {
    if (row.type === 'TRANSFER') return '';
    if (this.isTaxPaid(row)) return this.accountLabel['BANK'];
    return PAY_LABELS[row.paymentMethod ?? ''] ?? 'โอนเงิน';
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

  private static TAX_LABEL: Record<string, string> = { WHT_PAYABLE: 'หัก ณ ที่จ่าย', VAT_INPUT: 'ภาษีซื้อ', WHT_FILED: 'นำส่ง ภ.ง.ด.', VAT_PAID: 'นำส่ง ภ.พ.30' };
  isCash(row: { type: string }) { return row.type === 'INCOME' || row.type === 'EXPENSE'; }
  isTaxPaid(row: { type: string }) { return row.type === 'WHT_FILED' || row.type === 'VAT_PAID'; }
  typeLabel(row: { type: string }) {
    return row.type === 'INCOME' ? 'รับ' : row.type === 'EXPENSE' ? 'จ่าย' : row.type === 'TRANSFER' ? 'ย้ายเงิน' : Cashflow.TAX_LABEL[row.type] ?? row.type;
  }

  isPvPaid(row: Transaction) { return row.type === 'EXPENSE' && !!row.pvId && row.netAmount != null; }

  isNetIncome(row: Transaction) { return row.type === 'INCOME' && row.netAmount != null; }

  cash(row: Transaction) { return this.isPvPaid(row) || this.isNetIncome(row) ? Number(row.netAmount) : Number(row.amount); }

  pvBreakdown(row: Transaction) {
    if (this.isNetIncome(row)) {
      const wht = Number(row.whtAmount ?? 0);
      return wht ? `${this.fmt(Math.abs(Number(row.amount)))} − หัก ณ ที่จ่าย ${this.fmt(Math.abs(wht))}` : '';
    }
    if (!this.isPvPaid(row)) return '';
    const amt = Number(row.amount), wht = Number(row.whtAmount ?? 0);
    const vat = Math.round((Number(row.netAmount) - amt + wht) * 100) / 100;
    if (!vat && !wht) return '';
    return [this.fmt(amt), vat ? `+ VAT ${this.fmt(vat)}` : '', wht ? `− หัก ณ ที่จ่าย ${this.fmt(wht)}` : ''].filter(Boolean).join(' ');
  }

  signed(row: Transaction) {
    return (row.type === 'EXPENSE' ? -1 : 1) * this.cash(row);
  }

  abs(n: string | number) { return Math.abs(Number(n)); }

  fmt(n: string | number | null) {
    if (n == null) return '—';
    return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtDate(d: string) { return new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
}
