import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { ymd } from '../../shared/be';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';

interface Customer { id: string; name: string; }
interface Contract {
  id: string; code: string; name: string; type: string; status: string;
  customerId: string; customer?: Customer;
  value: number; startDate: string; endDate: string;
  billingCycle: string; billingDay: number; autoRenew: boolean; notes?: string;
  createdAt: string;
}
interface BnForm {
  description: string; amount: number;
  issueDate: string; dueDate: string; pricingType: string;
}

function emptyForm(): Partial<Contract> {
  const today = ymd();
  const nextYear = new Date();
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  return {
    name: '', type: 'MA', status: 'ACTIVE', customerId: '',
    value: 0, startDate: today, endDate: ymd(nextYear),
    billingCycle: 'MONTHLY', billingDay: 1, autoRenew: false, notes: '',
  };
}

@Component({
  selector: 'app-contracts',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent],
  templateUrl: './contracts.html',
  styleUrl: './contracts.scss',
})
export class ContractsPage implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  contracts = signal<Contract[]>([]);
  customers = signal<Customer[]>([]);
  reminders = signal<Contract[]>([]);
  loading = signal(true);
  saving = signal(false);
  panelOpen = signal(false);
  editId = signal<string | null>(null);
  confirmDeleteId = signal<string | null>(null);
  filterStatus = signal('ACTIVE');

  bnPanelOpen = signal(false);
  bnContract = signal<Contract | null>(null);
  bnSaving = signal(false);
  bnForm: BnForm = this.emptyBnForm();

  form: Partial<Contract> = emptyForm();

  readonly contractTypes = [
    { value: 'MA',       label: 'MA (บำรุงรักษา)' },
    { value: 'PROJECT',  label: 'โปรเจกต์' },
    { value: 'RETAINER', label: 'Retainer' },
    { value: 'OTHER',    label: 'อื่นๆ' },
  ];
  readonly billingCycles = [
    { value: 'MONTHLY',   label: 'รายเดือน' },
    { value: 'QUARTERLY', label: 'รายไตรมาส' },
    { value: 'YEARLY',    label: 'รายปี' },
    { value: 'ONE_TIME',  label: 'ครั้งเดียว' },
  ];
  readonly statusList = [
    { value: 'ACTIVE',    label: 'กำลังดำเนินการ' },
    { value: 'EXPIRED',   label: 'หมดอายุ' },
    { value: 'CANCELLED', label: 'ยกเลิก' },
  ];

  ngOnInit() {
    this.loadCustomers();
    this.load();
    this.loadReminders();
  }

  load() {
    this.loading.set(true);
    this.api.get<Contract[]>('/contracts').subscribe({
      next: list => { this.contracts.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  loadCustomers() {
    this.api.get<Customer[]>('/customers').subscribe({ next: list => this.customers.set(list) });
  }

  loadReminders() {
    this.api.get<Contract[]>('/contracts/reminders').subscribe({ next: list => this.reminders.set(list) });
  }

  get filtered() {
    const s = this.filterStatus();
    return this.contracts().filter(c => !s || c.status === s);
  }

  typeLabel(v: string) { return this.contractTypes.find(t => t.value === v)?.label ?? v; }
  cycleLabel(v: string) { return this.billingCycles.find(t => t.value === v)?.label ?? v; }
  statusLabel(v: string) { return this.statusList.find(t => t.value === v)?.label ?? v; }

  openCreate() {
    this.editId.set(null);
    this.form = emptyForm();
    this.panelOpen.set(true);
  }

  openEdit(c: Contract) {
    this.editId.set(c.id);
    this.form = {
      name: c.name, type: c.type, status: c.status,
      customerId: c.customerId, value: +c.value,
      startDate: c.startDate?.split('T')[0],
      endDate: c.endDate?.split('T')[0],
      billingCycle: c.billingCycle, billingDay: c.billingDay,
      autoRenew: c.autoRenew, notes: c.notes ?? '',
    };
    this.panelOpen.set(true);
  }

  closePanel() { this.panelOpen.set(false); }

  save() {
    if (!this.form.name || !this.form.customerId) { this.snack.open('กรุณากรอกชื่อและลูกค้า', '', { duration: 3000 }); return; }
    this.saving.set(true);
    const id = this.editId();
    const req = id
      ? this.api.put(`/contracts/${id}`, this.form)
      : this.api.post('/contracts', this.form);
    req.subscribe({
      next: () => { this.saving.set(false); this.closePanel(); this.load(); this.loadReminders(); this.snack.open(id ? 'แก้ไขแล้ว' : 'สร้างแล้ว', '', { duration: 2500 }); },
      error: (e) => { this.saving.set(false); this.snack.open(e.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 }); },
    });
  }

  askDelete(id: string) { this.confirmDeleteId.set(id); }

  confirmDelete() {
    const id = this.confirmDeleteId();
    if (!id) return;
    this.api.delete(`/contracts/${id}`).subscribe({
      next: () => { this.confirmDeleteId.set(null); this.load(); this.snack.open('ลบแล้ว', '', { duration: 2500 }); },
      error: (e) => { this.confirmDeleteId.set(null); this.snack.open(e.error?.error ?? 'ลบไม่ได้', '', { duration: 3000 }); },
    });
  }

  emptyBnForm(): BnForm {
    const today = ymd();
    const due = new Date(); due.setDate(due.getDate() + 30);
    return { description: '', amount: 0, issueDate: today, dueDate: ymd(due), pricingType: 'EXCLUSIVE' };
  }

  billingPeriodLabel(c: Contract): string {
    const now = new Date();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const y = now.getFullYear();
    const q = Math.ceil((now.getMonth() + 1) / 3);
    switch (c.billingCycle) {
      case 'MONTHLY':   return `เดือน ${m}/${y}`;
      case 'QUARTERLY': return `ไตรมาสที่ ${q}/${y}`;
      case 'YEARLY':    return `ประจำปี ${y}`;
      default:          return '';
    }
  }

  openBN(c: Contract) {
    const typeMap: Record<string, string> = { MA: 'ค่าบำรุงรักษา', PROJECT: 'ค่าบริการโปรเจกต์', RETAINER: 'ค่า Retainer', OTHER: 'ค่าบริการ' };
    const period = this.billingPeriodLabel(c);
    this.bnContract.set(c);
    this.bnForm = {
      ...this.emptyBnForm(),
      description: `${typeMap[c.type] ?? 'ค่าบริการ'} ${c.name}${period ? ' ' + period : ''}`,
      amount: +c.value,
    };
    this.bnPanelOpen.set(true);
  }

  closeBnPanel() { this.bnPanelOpen.set(false); this.bnContract.set(null); }

  saveBN() {
    const c = this.bnContract();
    if (!c) return;
    if (!this.bnForm.description || !this.bnForm.amount) {
      this.snack.open('กรุณากรอกรายละเอียดและยอดเงิน', '', { duration: 3000 }); return;
    }
    this.bnSaving.set(true);
    const amt = +this.bnForm.amount;
    const isInclusive = this.bnForm.pricingType === 'INCLUSIVE';
    const subtotal = isInclusive ? Math.round(amt / 1.07 * 100) / 100 : amt;
    const vatAmount = Math.round((amt - subtotal) * 100) / 100;
    const total = isInclusive ? amt : Math.round((subtotal + vatAmount) * 100) / 100;
    const body = {
      type: 'BILLING_NOTE',
      customerId: c.customerId,
      contractId: c.id,
      issueDate: this.bnForm.issueDate,
      dueDate: this.bnForm.dueDate,
      pricingType: this.bnForm.pricingType,
      subtotal, vatAmount, total,
      lines: [{
        seq: 1,
        description: this.bnForm.description,
        quantity: 1,
        unitPrice: this.bnForm.amount,
        amount: this.bnForm.amount,
      }],
    };
    this.api.post('/documents', body).subscribe({
      next: (doc: any) => {
        this.bnSaving.set(false);
        this.closeBnPanel();
        this.snack.open(`สร้างใบแจ้งหนี้ / วางบิล ${doc.documentNumber} แล้ว`, '', { duration: 3500 });
      },
      error: (e: any) => {
        this.bnSaving.set(false);
        this.snack.open(e.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
      },
    });
  }

  daysUntilExpiry(endDate: string): number {
    const diff = new Date(endDate).getTime() - new Date().getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  fmtDate(d: string) {
    if (!d) return '-';
    return new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  fmtMoney(n: number) {
    return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2 });
  }
}
