import { Component, inject, OnInit, signal, computed, HostListener, ElementRef, ChangeDetectorRef } from '@angular/core';
import { bahtText, thaiAmount } from '../../shared/thai-text';
import { forkJoin, firstValueFrom } from 'rxjs';
import { BeDatePipe } from '../../shared/be-date.pipe';
import { CommonModule, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';
import { SearchSelectComponent, SearchOption } from '../../shared/search-select/search-select.component';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';
import { MonthPickerComponent } from '../../shared/month-picker/month-picker.component';
import { ymd } from '../../shared/be';

interface ServiceItem { id: string; name: string; unit: string | null; defaultPrice: number | null; vatType: string; }
interface Company    { id: string; name: string; address: string; taxId: string; vatId: string; phone: string; email: string; bankName?: string; bankBranch?: string; bankAccountNumber?: string; bankAccountName?: string; }
interface Customer   { id: string; name: string; taxId: string | null; branch: string | null; address: string; creditDays?: number; whtRate?: number | null; }
interface AuditEntry { id: string; action: string; timestamp: string; userName: string; before: Record<string,unknown>|null; after: Record<string,unknown>|null; }
interface PlanItem   { name: string; pct: number; condition: string; }
const PLAN_PRESETS: Record<string, PlanItem[]> = {
  '2 งวด 50/50': [
    { name: 'มัดจำ', pct: 50, condition: 'เมื่อลงนามสัญญา / ได้รับใบสั่งซื้อ' },
    { name: 'ส่งมอบงาน', pct: 50, condition: 'เมื่อส่งมอบงานแล้วเสร็จ' },
  ],
  '3 งวด 30/50/20': [
    { name: 'มัดจำ', pct: 30, condition: 'เมื่อลงนามสัญญา / ได้รับใบสั่งซื้อ' },
    { name: 'ส่งมอบงาน', pct: 50, condition: 'เมื่อส่งมอบงาน' },
    { name: 'ตรวจรับงาน', pct: 20, condition: 'เมื่อตรวจรับงานแล้วเสร็จ' },
  ],
};
interface DocLine    { seq: number; description: string; note?: string; quantity: number; unit: string; unitPrice: number; amount: number; }
interface Document {
  id: string; documentNumber: string; type: string; status: string;
  customerId: string; customer?: Customer;
  issueDate: string; serviceDate?: string; vatPeriod?: string; dueDate?: string;
  attention?: string; contactName?: string; contactTel?: string;
  validity?: string; paymentTerms?: string;
  subtotal: string; vatAmount: string; total: string; notes?: string; pricingType?: string;
  paymentDate?: string; paymentMethod?: string;
  whtRate?: number; whtAmount?: number; whtDocNumber?: string;
  poNumber?: string; poDate?: string;
  showBankInfo?: boolean;
  senderName?: string;
  subject?: string; signerTitle?: string; jobTitle?: string; bodyText?: string; isReceipt?: boolean;
  depositAccount?: string; chequeBank?: string; chequeBranch?: string; chequeNumber?: string; chequeDate?: string;
  billedAmount?: number; remainingAmount?: number;
  installmentNo?: number | null; installmentOf?: number | null; installmentLabel?: string;
  installmentPlan?: string | null;
  installmentBills?: { id: string; no: number; documentNumber: string; status: string; total: string }[];
  sourceDocumentId?: string;
  sourceDocument?: { id: string; documentNumber: string; type: string; status?: string; isReceipt?: boolean };
  relatedDocs?: { id: string; type: string; isReceipt?: boolean; status: string; documentNumber: string }[];
  linkedTaxInvoice?: { id: string; documentNumber: string; status: string } | null;
  lines: DocLine[];
  createdAt: string; updatedAt: string;
}

interface Attachment { id: string; fileName: string; mimeType: string; size: number; kind?: string; createdAt: string; uploadedBy?: string; }
interface PendingFile { file: File; kind: string; }

const ATTACH_KIND_LABELS: Record<string, string> = {
  SLIP: 'สลิปโอน', CHEQUE: 'รูปเช็ค', WHT_CERT: 'หนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ)', OTHER: 'อื่นๆ',
};

const APPROVAL_TYPES = ['QUOTATION', 'BILLING_NOTE'];
const TYPE_LABELS: Record<string, string> = {
  TAX_INVOICE: 'ใบกำกับภาษี', QUOTATION: 'ใบเสนอราคา',
  RECEIPT: 'ใบเสร็จรับเงิน', BILLING_NOTE: 'ใบแจ้งหนี้ / วางบิล',
  DELIVERY_NOTE: 'หนังสือส่งมอบงาน',
};
const STATUS_CLASS:  Record<string, string> = { DRAFT:'badge-gray', ISSUED:'badge-blue', PAID:'badge-green', DELIVERED:'badge-green', VOID:'badge-red' };
const STATUS_LABELS: Record<string, string> = { DRAFT:'ร่าง', ISSUED:'ออกเอกสารแล้ว', PAID:'ชำระแล้ว', DELIVERED:'ส่งมอบแล้ว', VOID:'ยกเลิก' };
const PAY_METHOD_LABELS: Record<string, string> = { TRANSFER:'โอนเงิน', CASH:'เงินสด', CHEQUE:'เช็ค' };
const PAGE_SIZE = 20;

interface SenderEmp { id: string; prefix?: string | null; firstName: string; lastName: string; position?: string | null; isActive?: boolean }

@Component({
  selector: 'app-documents',
  imports: [CommonModule, NgTemplateOutlet, FormsModule, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent, MonthPickerComponent, BeDatePipe, SearchSelectComponent],
  templateUrl: './documents.html',
  styleUrl: './documents.scss',
})
export class Documents implements OnInit {
  private api    = inject(ApiService);
  private auth   = inject(AuthService);
  private snack  = inject(MatSnackBar);
  private route  = inject(ActivatedRoute);
  private router = inject(Router);
  private elRef  = inject(ElementRef);
  private cdr    = inject(ChangeDetectorRef);

  // ── data ──────────────────────────────────────────────────
  documents    = signal<Document[]>([]);
  customers    = signal<Customer[]>([]);
  company      = signal<Company | null>(null);
  serviceItems = signal<ServiceItem[]>([]);
  loading      = signal(true);
  showCatalog  = false;

  // ── route-based type ──────────────────────────────────────
  docType   = signal<string>('TAX_INVOICE');
  pageTitle = computed(() => TYPE_LABELS[this.docType()] ?? 'เอกสาร');

  // ── filters ───────────────────────────────────────────────
  search          = signal('');
  statusFilter    = signal('');
  vatPeriodFilter = signal('');

  // ── pagination ────────────────────────────────────────────
  page = signal(1);

  // ── forms ─────────────────────────────────────────────────
  showForm   = signal(false);
  saving     = signal(false);
  editingId: string | null = null;

  senders = signal<{ id: string; name: string; position: string }[]>([]);
  form  = this.defaultForm();
  lines: DocLine[] = [];
  subtotal = 0; vatAmount = 0; total = 0;

  // ── detail panel ──────────────────────────────────────────
  selectedDoc   = signal<Document | null>(null);
  auditLogs     = signal<AuditEntry[]>([]);
  showPayForm   = false;
  confirmVoid   = signal(false);
  confirmFlowB = signal(false);
  confirmDelete = signal(false);
  confirmUnpay  = signal(false);
  unpayReason   = '';
  showReissue   = signal(false);
  reissueForm   = { customerId: '', issueDate: '', serviceDate: '', notes: '', reason: '' };
  showHelp      = signal(false);
  attachments   = signal<Attachment[]>([]);
  uploading     = signal(false);
  confirmUndeliver = signal(false);
  undeliverReason  = '';

  // ── WHT 50 ทวิ inline edit ────────────────────────────────
  editingWhtDoc = false;
  whtDocInput   = '';
  savingWhtDoc  = false;

  // ── QT PO approval ────────────────────────────────────────
  poInput   = '';
  poDateInput = '';
  savingPo  = false;

  // ── auto-created docs after pay ───────────────────────────
  autoCreated: { receiptTaxInvoice?: { id: string; documentNumber: string }; receipt?: { id: string; documentNumber: string } } | null = null;

  payForm = this.defaultPayForm();

  readonly actionLabels: Record<string, string> = {
    CREATE: 'สร้างเอกสาร', UPDATE: 'แก้ไขเอกสาร', ISSUE: 'ออกเอกสาร',
    UNISSUE: 'ยกเลิกการอนุมัติ', PAY: 'รับชำระ', VOID: 'ยกเลิกเอกสาร', DELETE: 'ลบเอกสาร',
    UNPAY: 'ยกเลิกการรับชำระ', REISSUE: 'ออกแทนใบเดิม',
    PLAN_UPDATE: 'แก้ตารางงวด', DELIVER: 'แนบไฟล์ลูกค้าเซ็น · ส่งมอบแล้ว', ATTACH: 'แนบไฟล์', UNDELIVER: 'ยกเลิกการส่งมอบ', ATTACH_DELETE: 'ลบไฟล์แนบ',
  };
  auditNote(e: AuditEntry): string {
    const a = (e.after ?? {}) as Record<string, any>;
    if (e.action === 'REISSUE') return `แทน ${a['replaces']} · ${a['reason']}`;
    if (e.action === 'DELIVER') return String(a['fileName'] ?? '');
    if (e.action === 'PLAN_UPDATE') {
      const pl = (a['installmentPlan'] ?? []) as { pct: number }[];
      return [pl.length ? `${pl.length} งวด ${pl.map(x => x.pct).join('/')}` : 'ล้างตาราง', a['note']].filter(Boolean).join(' · ');
    }
    if (e.action === 'ATTACH') return `${ATTACH_KIND_LABELS[String(a['kind'] ?? '')] ?? ''} · ${a['fileName'] ?? ''}`;
    if (e.action === 'ATTACH_DELETE') return `${(e.before as any)?.['fileName'] ?? ''} · ${a['reason'] ?? ''}`;
    if (a['replacedBy']) return `ออกใหม่เป็น ${a['replacedBy']} · ${a['reason']}`;
    return a['reason'] ? String(a['reason']) : '';
  }
  actionLabel(a: string, docType?: string) {
    if (a === 'ISSUE' && docType === 'QUOTATION') return 'อนุมัติใบเสนอราคา';
    if (a === 'VOID'  && docType === 'QUOTATION') return 'ยกเลิกใบเสนอราคา';
    if (a === 'ISSUE' && docType === 'BILLING_NOTE') return 'อนุมัติใบแจ้งหนี้';
    if (a === 'VOID'  && docType === 'BILLING_NOTE') return 'ยกเลิกใบแจ้งหนี้';
    if (a === 'ISSUE' && docType === 'DELIVERY_NOTE') return 'อนุมัติหนังสือส่งมอบ';
    if (a === 'VOID'  && docType === 'DELIVERY_NOTE') return 'ยกเลิกหนังสือส่งมอบ';
    return this.actionLabels[a] ?? a;
  }

  // ── per-type status options ───────────────────────────────
  readonly statusOptions: Record<string, {value:string; label:string}[]> = {
    TAX_INVOICE: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'ออกเอกสารแล้ว'},
      {value:'PAID',   label:'ชำระแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    QUOTATION: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'อนุมัติแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    RECEIPT: [
      {value:'DRAFT', label:'ร่าง'}, {value:'ISSUED', label:'ออกเอกสารแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    BILLING_NOTE: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'อนุมัติแล้ว'},
      {value:'PAID',   label:'ชำระแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    DELIVERY_NOTE: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'อนุมัติแล้ว'},
      {value:'DELIVERED', label:'ส่งมอบแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
  };
  get currentStatusOptions() { return this.statusOptions[this.docType()] ?? this.statusOptions['TAX_INVOICE']; }

  // ── computed ──────────────────────────────────────────────
  filtered = computed(() => {
    const t = this.docType();
    let docs = this.documents().filter(d => t === 'RECEIPT'
      ? d.type === 'RECEIPT' || (d.type === 'TAX_INVOICE' && d.isReceipt)
      : d.type === t && !(t === 'TAX_INVOICE' && d.isReceipt));
    if (this.statusFilter())    docs = docs.filter(d => d.status === this.statusFilter());
    if (this.vatPeriodFilter()) docs = docs.filter(d => d.vatPeriod === this.vatPeriodFilter());
    const q = this.search().toLowerCase();
    if (q) docs = docs.filter(d =>
      d.documentNumber.toLowerCase().includes(q) ||
      (d.customer?.name ?? '').toLowerCase().includes(q)
    );
    return docs;
  });

  totalPages    = computed(() => Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE)));
  pagedFiltered = computed(() => { const p = this.page(); return this.filtered().slice((p-1)*PAGE_SIZE, p*PAGE_SIZE); });
  pageEnd       = computed(() => Math.min(this.page() * PAGE_SIZE, this.filtered().length));

  get canIssue()         { const r = this.auth.user()?.role; return r === 'DIRECTOR'; }
  canPay(doc: Document) {
    if (doc.type === 'BILLING_NOTE') return true;
    return doc.type === 'TAX_INVOICE' && !doc.isReceipt && doc.sourceDocument?.status !== 'PAID';
  }

  get canAttach()        { return this.auth.user()?.role !== 'VIEWER'; }
  isRcDoc(doc: Document) { return doc.type === 'RECEIPT' || (doc.type === 'TAX_INVOICE' && !!doc.isReceipt); }
  readonly attachKindLabels = ATTACH_KIND_LABELS;
  readonly attachKinds = ['SLIP', 'CHEQUE', 'WHT_CERT', 'OTHER'];
  rcAttachKind = 'SLIP';
  hasWhtCert = computed(() => this.attachments().some(a => a.kind === 'WHT_CERT'));
  payFiles: PendingFile[] = [];
  payFileKind = 'SLIP';

  addPayFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.checkFile(file)) return;
    this.payFiles = [...this.payFiles, { file, kind: this.payFileKind }];
  }
  removePayFile(i: number) { this.payFiles = this.payFiles.filter((_, j) => j !== i); }

  private checkFile(file: File) {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { this.toast('แนบได้เฉพาะไฟล์ PDF, JPG หรือ PNG'); return false; }
    if (file.size > 10 * 1024 * 1024) { this.toast('ไฟล์ใหญ่เกิน 10MB'); return false; }
    return true;
  }

  private readBase64(file: File): Promise<string> {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] ?? '');
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
  }

  private async postFile(docId: string, file: File, kind?: string) {
    const dataBase64 = await this.readBase64(file);
    return firstValueFrom(this.api.post(`/documents/${docId}/attachments`, { fileName: file.name, mimeType: file.type, dataBase64, kind }));
  }

  async uploadRcFile(id: string, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.checkFile(file)) return;
    this.uploading.set(true);
    try {
      await this.postFile(id, file, this.rcAttachKind);
      this.toast('แนบไฟล์แล้ว');
      this.refreshSelected(id);
    } catch (e) { this.toast(this.errMsg(e)); }
    this.uploading.set(false);
  }
  get canDirectorIssue() { const r = this.auth.user()?.role; return r === 'DIRECTOR'; }

  get periodMismatch(): boolean {
    if (this.form.type !== 'TAX_INVOICE') return false;
    if (!this.form.issueDate || !this.form.serviceDate) return false;
    return this.form.issueDate.slice(0,7) !== this.form.serviceDate.slice(0,7);
  }

  // ── due date helpers ──────────────────────────────────────
  dueStatus(dueDate: string | undefined): 'overdue' | 'soon' | 'ok' | null {
    if (!dueDate) return null;
    const days = Math.ceil((new Date(dueDate).getTime() - Date.now()) / 86400000);
    if (days < 0)  return 'overdue';
    if (days <= 7) return 'soon';
    return 'ok';
  }

  dueLabel(dueDate: string | undefined): string {
    if (!dueDate) return '';
    const days = Math.ceil((new Date(dueDate).getTime() - Date.now()) / 86400000);
    if (days < 0)   return `เกิน ${Math.abs(days)} วัน`;
    if (days === 0) return 'วันนี้';
    if (days <= 7)  return `อีก ${days} วัน`;
    return '';
  }

  onCustomerChange() {
    const cust = this.customers().find(c => c.id === this.form.customerId);
    if (!cust) return;
    if ((this.form.type === 'QUOTATION' || this.form.type === 'DELIVERY_NOTE') && !this.form.attention) {
      this.form.attention = cust.name;
      if (this.form.type === 'DELIVERY_NOTE') this.regenBody();
    }
    if (this.form.type === 'BILLING_NOTE') {
      const credit = cust.creditDays ?? 30;
      const base = this.form.issueDate ? new Date(this.form.issueDate) : new Date();
      base.setDate(base.getDate() + credit);
      this.form.dueDate = ymd(base);
    }
  }

  onCustomerSelectChange(newId: string) {
    if (this.selectedSourceDoc && newId !== this.selectedSourceDoc.customerId) {
      this.pendingCustomerId = newId;
      this.form.customerId = this.selectedSourceDoc.customerId; // revert ก่อน
      this.confirmChangeCustomer = true;
    } else {
      this.form.customerId = newId;
      this.onCustomerChange();
    }
  }

  doChangeCustomer() {
    this.form.customerId = this.pendingCustomerId;
    this.clearSourceDoc();
    this.confirmChangeCustomer = false;
    this.pendingCustomerId = '';
    this.onCustomerChange();
  }

  cancelChangeCustomer() {
    this.confirmChangeCustomer = false;
    this.pendingCustomerId = '';
  }

  loadSourceDocs() {
    const isBN = this.form.type === 'BILLING_NOTE' || this.form.type === 'DELIVERY_NOTE';
    const sources = isBN
      ? [this.api.get<Document[]>('/documents?type=QUOTATION&status=ISSUED')]
      : [this.api.get<Document[]>('/documents?type=BILLING_NOTE&status=ISSUED')];
    forkJoin(sources).subscribe((results) => {
      const all = (results as Document[][]).flat();
      this.sourceDocs.set(all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    });
  }

  openSourcePicker() {
    if (!this.sourceDocs().length) this.loadSourceDocs();
    this.showSourcePicker = true;
  }

  selectSourceDoc(doc: Document) {
    this.selectedSourceDoc = doc;
    this.sourceDocumentId  = doc.id;
    this.showSourcePicker  = false;
    this.sourcePickerSearch = '';
    this.api.get<Document>(`/documents/${doc.id}`).subscribe(full => {
      this.selectedSourceDoc = full;
      this.form.customerId   = full.customerId;
      this.form.pricingType  = full.pricingType ?? 'EXCLUSIVE';
      if (this.form.type === 'DELIVERY_NOTE') {
        this.form.attention = full.attention || full.customer?.name || '';
        this.form.poNumber  = full.poNumber ?? '';
        this.form.jobTitle  = this.jobFromLines(full.lines);
        this.form.amount    = +full.total;
        this.regenBody();
      }
      this.lines = full.lines.map((l: any) => ({
        seq: l.seq, description: l.description,
        quantity: +l.quantity, unit: l.unit ?? '',
        unitPrice: +l.unitPrice, amount: +l.amount,
      }));
      this.calcTotals();
      this.initInstallment(full);
      this.onCustomerChange();
      this.cdr.markForCheck();
    });
  }

  clearSourceDoc() {
    this.qtSrc = null;
    this.selectedSourceDoc  = null;
    this.sourceDocumentId   = null;
    this.sourcePickerSearch = '';
  }

  // ── installments ─────────────────────────────────────────
  qtSrc: Document | null = null;
  inst = { mode: 'FULL' as 'FULL' | 'SPLIT', no: 1, of: null as number | null, by: 'PCT' as 'PCT' | 'AMT' | 'REST', pct: 0, amount: 0, name: '' };

  plan: PlanItem[] = [];
  planEditDoc = signal<Document | null>(null);
  planNote = '';
  planLockedNos: number[] = [];
  planLocked(i: number) { return this.planLockedNos.includes(i + 1); }

  openPlanEdit(doc: Document) {
    this.plan = this.planOf(doc).map(p => ({ ...p }));
    this.total = +doc.total;
    this.planLockedNos = (doc.installmentBills ?? []).map(b => b.no);
    this.planNote = '';
    this.planEditDoc.set(doc);
  }

  savePlanEdit() {
    const doc = this.planEditDoc();
    if (!doc) return;
    if (this.planError) { this.toast(`ตารางงวด: ${this.planError}`); return; }
    if (this.plan.some(p => !p.name.trim())) { this.toast('กรุณาใส่ชื่องวดให้ครบ'); return; }
    this.saving.set(true);
    this.api.patch<Document>(`/documents/${doc.id}/installment-plan`, { installmentPlan: this.plan, note: this.planNote }).subscribe({
      next: () => {
        this.saving.set(false);
        this.planEditDoc.set(null);
        this.plan = []; this.planLockedNos = [];
        this.toast('บันทึกตารางงวดแล้ว');
        this.refreshSelected(doc.id);
      },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }
  planPresets = Object.keys(PLAN_PRESETS);
  planOf(doc: Document | null | undefined): PlanItem[] {
    try { const a = doc?.installmentPlan ? JSON.parse(doc.installmentPlan) : []; return Array.isArray(a) ? a : []; } catch { return []; }
  }
  get planSum() { return +this.plan.reduce((t, p) => t + (+p.pct || 0), 0).toFixed(2); }
  get planError() { return this.plan.length && Math.abs(this.planSum - 100) > 0.01 ? `รวมกันต้องได้ 100% (ตอนนี้ ${this.planSum}%)` : ''; }
  planAmount(i: number) {
    const total = this.total;
    if (i === this.plan.length - 1 && !this.planError) {
      const others = this.plan.slice(0, -1).reduce((t, p) => t + +(total * (+p.pct || 0) / 100).toFixed(2), 0);
      return +(total - others).toFixed(2);
    }
    return +(total * (+this.plan[i].pct || 0) / 100).toFixed(2);
  }
  setPlanAmount(i: number, amt: number) {
    if (this.total > 0) this.plan[i].pct = +((+amt || 0) / this.total * 100).toFixed(2);
  }
  usePreset(key: string) { this.plan = PLAN_PRESETS[key].map(p => ({ ...p })); }
  addPlanRow() { this.plan.push({ name: `งวดที่ ${this.plan.length + 1}`, pct: +(Math.max(0, 100 - this.planSum)).toFixed(2), condition: '' }); }
  removePlanRow(i: number) { this.plan.splice(i, 1); }

  get qtPlan() { return this.planOf(this.qtSrc); }
  planBilled(no: number) { return this.qtSrc ? this.otherBNs(this.qtSrc).some(d => d.installmentNo === no) : false; }
  billOf(doc: Document, no: number) { return doc.installmentBills?.find(b => b.no === no); }
  billStatusLabel(status: string) { return status === 'PAID' ? 'ชำระแล้ว' : status === 'ISSUED' ? 'วางบิลแล้ว' : 'ร่าง'; }

  pickPlanItem(no: number) {
    const plan = this.qtPlan;
    const item = plan[no - 1];
    if (!item) return;
    const unbilled = plan.map((_, i) => i + 1).filter(n => !this.planBilled(n));
    const isLastOpen = unbilled.length === 1 && unbilled[0] === no;
    this.inst = { ...this.inst, mode: 'SPLIT', no, of: plan.length, pct: item.pct, name: item.name, by: isLastOpen ? 'REST' : 'PCT' };
    this.applyInstallment();
  }

  private qtLineSum(qt: Document) { return +qt.lines.reduce((t, l) => t + +l.amount, 0).toFixed(2); }

  private otherBNs(qt: Document) {
    return this.documents().filter(d => d.type === 'BILLING_NOTE' && d.sourceDocumentId === qt.id && d.status !== 'VOID' && d.id !== this.editingId);
  }

  get instBilledTotal() { return this.qtSrc ? +this.otherBNs(this.qtSrc).reduce((t, d) => t + +d.total, 0).toFixed(2) : 0; }
  get instRemaining()   { return this.qtSrc ? +(+this.qtSrc.total - this.instBilledTotal).toFixed(2) : 0; }
  get instAfter()       { return +(this.instRemaining - this.total).toFixed(2); }
  get instError(): string {
    if (!this.qtSrc || this.form.type !== 'BILLING_NOTE') return '';
    if (this.total > this.instRemaining + 0.05) return `เกินยอดคงเหลือของใบเสนอราคา ${this.instRemaining.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`;
    if (this.inst.mode === 'SPLIT') {
      if (!(this.inst.no >= 1)) return 'กรุณาระบุงวดที่';
      if (this.inst.of && this.inst.no > this.inst.of) return 'งวดที่ ต้องไม่เกินจำนวนงวดทั้งหมด';
      if (this.otherBNs(this.qtSrc).some(d => d.installmentNo === this.inst.no)) return `งวดที่ ${this.inst.no} มีอยู่แล้ว`;
    }
    return '';
  }
  get instPct() {
    const base = this.qtSrc ? +this.qtSrc.total : 0;
    return base > 0 ? +(this.total / base * 100).toFixed(2) : 0;
  }

  private initInstallment(qt: Document, keepLines = false) {
    if (this.form.type !== 'BILLING_NOTE' || qt.type !== 'QUOTATION') { this.qtSrc = null; return; }
    this.qtSrc = qt;
    const others = this.otherBNs(qt);
    const editing = this.editingId ? this.documents().find(d => d.id === this.editingId) : null;
    if (editing?.installmentNo) {
      this.inst = { mode: 'SPLIT', no: editing.installmentNo, of: editing.installmentOf ?? null, by: 'AMT', pct: 0, amount: +editing.total, name: this.planOf(qt)[editing.installmentNo - 1]?.name ?? '' };
      return;
    }
    if (keepLines) { this.inst.mode = 'FULL'; return; }
    const plan = this.planOf(qt);
    if (plan.length) {
      const next = plan.map((_, i) => i + 1).find(n => !others.some(d => d.installmentNo === n));
      if (next) { this.pickPlanItem(next); return; }
    }
    const lastOf = others.find(d => d.installmentOf)?.installmentOf ?? null;
    const nextNo = Math.max(0, ...others.map(d => d.installmentNo ?? 0)) + 1;
    this.inst = { mode: others.length ? 'SPLIT' : 'FULL', no: nextNo, of: lastOf, by: others.length ? 'REST' : 'PCT', pct: 0, amount: 0, name: '' };
    this.applyInstallment();
  }

  applyInstallment() {
    const qt = this.qtSrc;
    if (!qt) return;
    if (this.inst.mode === 'FULL') {
      this.lines = qt.lines.map(l => ({ seq: l.seq, description: l.description, note: l.note, quantity: +l.quantity, unit: l.unit ?? '', unitPrice: +l.unitPrice, amount: +l.amount }));
      this.calcTotals();
      return;
    }
    const sum = this.qtLineSum(qt);
    const billedLines = this.otherBNs(qt).reduce((t, d) => t + (d.pricingType === 'INCLUSIVE' ? +d.total : +d.subtotal), 0);
    const incl = this.form.pricingType === 'INCLUSIVE';
    let amt = this.inst.by === 'PCT' ? sum * (+this.inst.pct || 0) / 100
      : this.inst.by === 'AMT' ? (incl ? +this.inst.amount || 0 : (+this.inst.amount || 0) / 1.07)
      : sum - billedLines;
    amt = Math.max(0, +amt.toFixed(2));
    const pct = sum > 0 ? +(amt / sum * 100).toFixed(2) : 0;
    const title = qt.lines[0]?.description ?? '';
    const label = `ค่างวดที่ ${this.inst.no}${this.inst.of ? '/' + this.inst.of : ''}${this.inst.name ? ' ' + this.inst.name : ''} (${pct}%) ตามใบเสนอราคา ${qt.documentNumber}${title ? ' — ' + title : ''}`;
    this.lines = [{ seq: 1, description: label, quantity: 1, unit: 'งวด', unitPrice: amt, amount: amt }];
    this.calcTotals();
  }

  // ── lookup maps ───────────────────────────────────────────
  typeLabels      = TYPE_LABELS;
  statusClass     = STATUS_CLASS;
  statusLabels    = STATUS_LABELS;
  payMethodLabels = PAY_METHOD_LABELS;

  statusLabel(doc: Document) {
    if (doc.isReceipt && doc.status === 'ISSUED') return 'รับเงินแล้ว';
    if (doc.type === 'DELIVERY_NOTE' && doc.status === 'ISSUED') return 'อนุมัติแล้ว · รอลูกค้าเซ็น';
    if (APPROVAL_TYPES.includes(doc.type) && doc.status === 'ISSUED') return 'อนุมัติแล้ว';
    return STATUS_LABELS[doc.status] ?? doc.status;
  }
  pageSize        = PAGE_SIZE;
  whtRates        = [0, 1.5, 3, 5, 15];
  payMethods      = ['TRANSFER', 'CASH', 'CHEQUE'];

  ngOnInit() {
    const type = this.route.snapshot.data['docType'] as string;
    if (type) { this.docType.set(type); this.form.type = type; }

    this.loadDocuments();
    this.api.get<Customer[]>('/customers').subscribe(c => this.customers.set(c));
    this.api.get<Company>('/company').subscribe(c => {
      this.company.set(c);
      if (this.form.type === 'DELIVERY_NOTE' && this.showForm()) this.regenBody();
    });
    this.api.get<ServiceItem[]>('/service-items?active=true').subscribe(s => this.serviceItems.set(s));
    this.api.get<SenderEmp[]>('/employees').subscribe(list => {
      this.senders.set(list.filter(e => e.isActive !== false).map(e => ({
        id: e.id, name: `${e.prefix ?? ''}${e.firstName} ${e.lastName}`.trim(), position: e.position ?? '',
      })));
      if (this.showForm() && !this.editingId && this.form.type === 'BILLING_NOTE' && !this.form.senderName)
        this.form.senderName = this.mySender();
    });

    const state = (history.state ?? {}) as { prefill?: { customerId: string; notes: string; lines: DocLine[]; sourceDocumentId?: string } };
    if (state.prefill) {
      this.applyPrefill(state.prefill);
    } else {
      this.addLine();
    }
  }

  private opened = false;

  loadDocuments() {
    this.loading.set(true);
    this.api.get<Document[]>('/documents').subscribe({
      next: d => {
        this.documents.set(d); this.loading.set(false);
        const open = this.route.snapshot.queryParamMap.get('open');
        if (open && !this.opened) {
          this.opened = true;
          const doc = d.find(x => x.id === open);
          if (doc) this.openDetail(doc);
        }
      },
      error: () => this.loading.set(false),
    });
  }

  // ── filter helpers ────────────────────────────────────────
  onSearchChange() { this.page.set(1); }
  onFilterChange() { this.page.set(1); }

  @HostListener('document:click', ['$event'])
  onDocumentClick(e: MouseEvent) {
    const t = e.target as Node;
    if (this.showCatalog) {
      const picker = this.elRef.nativeElement.querySelector('.catalog-picker');
      if (picker && !picker.contains(t)) this.showCatalog = false;
    }
    if (this.showSourcePicker) {
      const sp = this.elRef.nativeElement.querySelector('.source-picker-wrap');
      if (sp && !sp.contains(t)) this.showSourcePicker = false;
    }
  }
  prevPage() { this.page.update(p => Math.max(1, p-1)); }
  nextPage() { this.page.update(p => Math.min(this.totalPages(), p+1)); }

  // ── detail panel ──────────────────────────────────────────
  openDetail(doc: Document) {
    this.selectedDoc.set(doc);
    this.showPayForm  = false;
    this.confirmVoid.set(false);
    this.confirmDelete.set(false);
    this.showForm.set(false);
    this.auditLogs.set([]);
    this.refreshSelected(doc.id);
  }

  closeDetail() {
    this.selectedDoc.set(null);
    this.showPayForm = false;
    this.auditLogs.set([]);
  }

  // ── create / edit form ────────────────────────────────────
  openCreate() {
    this.editingId = null;
    this.resetForm();
    if (this.form.type === 'DELIVERY_NOTE') this.fillLastSigner();
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  openEdit(doc: Document) {
    this.editingId = doc.id;
    this.form = {
      type: doc.type, customerId: doc.customerId,
      issueDate:   doc.issueDate.split('T')[0],
      serviceDate: doc.serviceDate ? doc.serviceDate.split('T')[0] : ymd(),
      dueDate:     doc.dueDate ? doc.dueDate.split('T')[0] : '',
      notes: doc.notes ?? '', pricingType: (doc as any).pricingType ?? 'EXCLUSIVE',
      attention: (doc as any).attention ?? '', contactName: (doc as any).contactName ?? '',
      contactTel: (doc as any).contactTel ?? '', validity: (doc as any).validity ?? '',
      paymentTerms: (doc as any).paymentTerms ?? '',
      showBankInfo: doc.showBankInfo !== false,
      senderName: doc.senderName ?? '',
      subject: doc.subject ?? '', signerTitle: doc.signerTitle ?? '', poNumber: doc.poNumber ?? '',
      jobTitle: doc.jobTitle || this.jobFromLines(doc.lines), amount: +doc.total, bodyText: doc.bodyText ?? '',
    };
    this.bodyEdited = !!doc.bodyText;
    if (doc.type === 'DELIVERY_NOTE' && !doc.bodyText) this.regenBody();
    this.lines = doc.lines.map(l => ({ ...l, quantity: +l.quantity, unitPrice: +l.unitPrice, amount: +l.amount }));
    this.calcTotals();
    this.qtSrc = null;
    this.plan = this.planOf(doc).map(p => ({ ...p }));
    this.planLockedNos = [];
    if (doc.type === 'BILLING_NOTE' && doc.sourceDocument?.type === 'QUOTATION') this.loadQuotationSource(doc.sourceDocument.id, true);
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  copyDoc(doc: Document) {
    const today = ymd();
    const isBN = doc.type === 'BILLING_NOTE';
    const isDN = doc.type === 'DELIVERY_NOTE';
    const due30 = ymd(new Date(Date.now() + 30 * 86400000));
    this.editingId = null;
    this.sourceDocumentId = isBN ? ((doc as any).sourceDocumentId ?? null) : null;
    this.form = {
      type: doc.type, customerId: doc.customerId,
      issueDate: today, serviceDate: today, dueDate: isBN ? due30 : '',
      notes: doc.notes ?? '', pricingType: (doc as any).pricingType ?? 'EXCLUSIVE',
      attention: (doc as any).attention ?? '', contactName: (doc as any).contactName ?? '',
      contactTel: (doc as any).contactTel ?? '', validity: '', paymentTerms: '',
      showBankInfo: isBN ? doc.showBankInfo === true : false,
      senderName: isBN ? (this.senders().some(e => e.name === doc.senderName) ? doc.senderName! : this.mySender()) : '',
      subject: isDN ? (doc.subject ?? '') : '', signerTitle: isDN ? (doc.signerTitle ?? '') : '',
      poNumber: isDN ? (doc.poNumber ?? '') : '',
      jobTitle: isDN ? (doc.jobTitle || this.jobFromLines(doc.lines)) : '', amount: isDN ? +doc.total : 0,
      bodyText: isDN ? (doc.bodyText ?? '') : '',
    };
    this.bodyEdited = isDN && !!doc.bodyText;
    if (isDN && !doc.bodyText) this.regenBody();
    this.lines = doc.lines.map(l => ({ seq: l.seq, description: l.description, note: l.note, quantity: +l.quantity, unit: l.unit, unitPrice: +l.unitPrice, amount: +l.amount }));
    this.plan = doc.type === 'QUOTATION' ? this.planOf(doc).map(p => ({ ...p })) : [];
    this.calcTotals();
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  cancelForm() { this.showForm.set(false); this.resetForm(); this.editingId = null; }

  submit() {
    if (!this.form.customerId) { this.toast('กรุณาเลือกลูกค้า'); return; }
    const isDN = this.form.type === 'DELIVERY_NOTE';
    if (isDN && !this.form.jobTitle.trim()) { this.toast('กรุณาระบุชื่องาน'); return; }
    if (!isDN && !this.lines.some(l => l.description)) { this.toast('กรุณาระบุรายการอย่างน้อย 1 รายการ'); return; }
    if (this.instError) { this.toast(this.instError); return; }
    if (this.form.type === 'QUOTATION' && this.planError) { this.toast(`ตารางงวด: ${this.planError}`); return; }
    if (this.form.type === 'QUOTATION' && this.plan.some(p => !p.name.trim())) { this.toast('กรุณาใส่ชื่องวดให้ครบ'); return; }
    this.saving.set(true);
    const wasEditing = this.editingId;
    const body: any = {
      ...this.form, subtotal: this.subtotal, vatAmount: this.vatAmount, total: this.total,
      lines: this.lines.filter(l => l.description).map(({ id: _id, documentId: _did, ...rest }: any) => rest),
    };
    if (this.form.type !== 'TAX_INVOICE') delete body.serviceDate;
    if (this.form.type !== 'BILLING_NOTE') { delete body.dueDate; delete body.showBankInfo; }
    if (this.form.type !== 'BILLING_NOTE') delete body.senderName;
    delete body.amount;
    if (isDN) {
      body.total = +this.form.amount || 0; body.subtotal = body.total; body.vatAmount = 0;
      delete body.lines; delete body.pricingType;
    } else {
      delete body.subject; delete body.signerTitle; delete body.poNumber; delete body.jobTitle; delete body.bodyText;
    }
    if (body.dueDate) body.dueDate = new Date(body.dueDate);
    if (!wasEditing && this.sourceDocumentId) body.sourceDocumentId = this.sourceDocumentId;
    if (this.form.type === 'QUOTATION') body.installmentPlan = this.plan.length ? JSON.stringify(this.plan) : null;
    if (this.form.type === 'BILLING_NOTE' && this.qtSrc) {
      const split = this.inst.mode === 'SPLIT';
      body.installmentNo = split ? this.inst.no : null;
      body.installmentOf = split ? this.inst.of || null : null;
    }

    const req = wasEditing
      ? this.api.put<Document>(`/documents/${wasEditing}`, body)
      : this.api.post<Document>('/documents', body);

    req.subscribe({
      next: (doc) => {
        this.saving.set(false); this.showForm.set(false); this.resetForm(); this.editingId = null;
        this.sourceDocumentId = null;
        this.loadDocuments();
        this.toast(wasEditing ? 'บันทึกการแก้ไขแล้ว' : 'สร้างเอกสารสำเร็จ');
        this.openDetail(doc);
      },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }

  // ── actions ───────────────────────────────────────────────
  approveOrIssue(id: string) {
    this.api.post(`/documents/${id}/issue`, {}).subscribe({
      next: () => {
        this.loadDocuments();
        const msg = this.docType() === 'QUOTATION' ? 'อนุมัติใบเสนอราคาแล้ว'
          : this.docType() === 'BILLING_NOTE' ? 'อนุมัติใบแจ้งหนี้แล้ว'
          : this.docType() === 'DELIVERY_NOTE' ? 'อนุมัติหนังสือส่งมอบแล้ว' : 'ออกเอกสารแล้ว';
        this.toast(msg);
        this.refreshSelected(id);
      },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  voidReason = '';
  startVoid()  { this.voidReason = ''; this.confirmVoid.set(true); }
  cancelVoid() { this.confirmVoid.set(false); }

  voidDoc(id: string) {
    if (this.selectedDoc()?.type === 'TAX_INVOICE' && !this.voidReason.trim()) { this.toast('กรุณาระบุเหตุผล'); return; }
    this.api.post(`/documents/${id}/void`, { reason: this.voidReason.trim() }).subscribe({
      next: () => { this.loadDocuments(); this.toast('ยกเลิกเอกสารแล้ว'); this.refreshSelected(id); this.confirmVoid.set(false); },
      error: (e) => { this.confirmVoid.set(false); this.toast(this.errMsg(e)); },
    });
  }

  bePeriod(p?: string | null) {
    if (!p) return '—';
    const [y, m] = p.split('-');
    return `${m}/${+y + 543}`;
  }

  relatedKind(r: { type: string; isReceipt?: boolean }) {
    if (r.type === 'TAX_INVOICE') return r.isReceipt ? 'ใบเสร็จรับเงิน/ใบกำกับภาษี' : 'ใบกำกับภาษี';
    return ({ QUOTATION: 'ใบเสนอราคา', BILLING_NOTE: 'ใบแจ้งหนี้', RECEIPT: 'ใบเสร็จรับเงิน', DELIVERY_NOTE: 'หนังสือส่งมอบงาน' } as Record<string, string>)[r.type] ?? r.type;
  }

  openRelated(r: { id: string; type: string; isReceipt?: boolean }) {
    const page = r.type === 'TAX_INVOICE'
      ? (r.isReceipt ? 'receipts' : 'tax-invoices')
      : ({ QUOTATION: 'quotations', BILLING_NOTE: 'billing-notes', RECEIPT: 'receipts', DELIVERY_NOTE: 'delivery-notes' } as Record<string, string>)[r.type];
    if (!page) return;
    const here = ({ QUOTATION: 'quotations', BILLING_NOTE: 'billing-notes', TAX_INVOICE: 'tax-invoices', RECEIPT: 'receipts', DELIVERY_NOTE: 'delivery-notes' } as Record<string, string>)[this.docType()];
    const local = page === here ? this.documents().find(d => d.id === r.id) : undefined;
    if (local) this.openDetail(local);
    else this.router.navigate(['/documents', page], { queryParams: { open: r.id } });
  }

  cancelApproval(id: string) {
    this.api.post(`/documents/${id}/unissue`, {}).subscribe({
      next: () => { this.loadDocuments(); this.toast('ยกเลิกการอนุมัติแล้ว — แก้ไขได้เลย'); this.refreshSelected(id); },
      error: (e) => { this.toast(this.errMsg(e)); },
    });
  }

  startUnpay() { this.unpayReason = ''; this.confirmUnpay.set(true); }

  unpayDoc(id: string) {
    if (!this.unpayReason.trim()) { this.toast('กรุณาระบุเหตุผล'); return; }
    this.api.post<any>(`/documents/${id}/unpay`, { reason: this.unpayReason.trim() }).subscribe({
      next: (res) => {
        this.confirmUnpay.set(false);
        this.loadDocuments();
        this.refreshSelected(id);
        const voided = (res?.voided ?? []).join(', ');
        this.toast(voided ? `ยกเลิกการรับชำระแล้ว — ยกเลิก ${voided}` : 'ยกเลิกการรับชำระแล้ว');
      },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  openReissue(doc: Document) {
    this.reissueForm = {
      customerId: doc.customerId,
      issueDate: ymd(),
      serviceDate: doc.serviceDate ? doc.serviceDate.split('T')[0] : '',
      notes: '', reason: '',
    };
    this.showReissue.set(true);
  }

  submitReissue(id: string) {
    if (!this.reissueForm.reason.trim()) { this.toast('กรุณาระบุเหตุผล'); return; }
    this.saving.set(true);
    this.api.post<Document>(`/documents/${id}/reissue`, this.reissueForm).subscribe({
      next: (doc) => {
        this.saving.set(false);
        this.showReissue.set(false);
        this.loadDocuments();
        this.toast(`ออก ${doc.documentNumber} แทนแล้ว`);
        this.openDetail(doc);
      },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }

  startDelete()  { this.confirmDelete.set(true); }
  cancelDelete() { this.confirmDelete.set(false); }

  deleteDoc(id: string) {
    this.api.delete(`/documents/${id}`).subscribe({
      next: () => { this.loadDocuments(); this.toast('ลบเอกสารแล้ว'); this.closeDetail(); this.confirmDelete.set(false); },
      error: (e) => { this.confirmDelete.set(false); this.toast(this.errMsg(e)); },
    });
  }

  openPayForm() {
    this.payForm = this.defaultPayForm();
    this.payFiles = [];
    this.payFileKind = 'SLIP';
    const doc = this.selectedDoc();
    if (doc) {
      const rate = Number(this.customers().find(c => c.id === doc.customerId)?.whtRate ?? 0);
      this.payForm.whtRate = this.whtRates.includes(rate) ? rate : 0;
      this.payForm.whtAmount = +(+doc.subtotal * this.payForm.whtRate / 100).toFixed(2);
    }
    this.showPayForm = true;
  }
  cancelPayForm() { this.showPayForm = false; }

  startEditWhtDoc() {
    this.whtDocInput = this.selectedDoc()?.whtDocNumber ?? '';
    this.editingWhtDoc = true;
  }
  cancelEditWhtDoc() { this.editingWhtDoc = false; }

  saveWhtDoc(id: string) {
    this.savingWhtDoc = true;
    this.api.patch(`/documents/${id}/wht-doc-number`, { whtDocNumber: this.whtDocInput.trim() }).subscribe({
      next: () => {
        this.savingWhtDoc = false;
        this.editingWhtDoc = false;
        this.loadDocuments();
        this.refreshSelected(id);
        this.toast('บันทึกเลขที่ 50 ทวิ แล้ว');
      },
      error: (e) => { this.savingWhtDoc = false; this.toast(this.errMsg(e)); },
    });
  }

  onWhtRateChange() {
    const doc = this.selectedDoc();
    if (!doc) return;
    this.payForm.whtAmount = +(+doc.subtotal * this.payForm.whtRate / 100).toFixed(2);
  }

  netReceived() {
    const doc = this.selectedDoc();
    if (!doc) return 0;
    return +(+doc.total - this.payForm.whtAmount).toFixed(2);
  }

  submitPay(id: string) {
    const f = this.payForm;
    if (f.paymentMethod === 'CHEQUE' && (!f.chequeBank.trim() || !f.chequeNumber.trim())) {
      this.toast('กรุณากรอกธนาคารและเลขที่เช็ค'); return;
    }
    if (f.paymentMethod === 'TRANSFER' && !this.depositLabel(this.company())) {
      this.toast('ยังไม่ได้ตั้งบัญชีธนาคารบริษัท — ไปเพิ่มที่หน้าข้อมูลบริษัทก่อน'); return;
    }
    this.saving.set(true);
    this.api.post<any>(`/documents/${id}/pay`, f).subscribe({
      next: async (res) => {
        const created = res?.autoCreated;
        const rc = created?.receiptTaxInvoice ?? created?.receipt;
        let failed = 0;
        if (rc) for (const pf of this.payFiles) {
          try { await this.postFile(rc.id, pf.file, pf.kind); } catch { failed++; }
        }
        this.payFiles = [];
        this.saving.set(false);
        this.showPayForm = false;
        this.autoCreated = created ?? null;
        this.loadDocuments();
        this.refreshSelected(id);
        const msg = created?.receiptTaxInvoice
          ? `ชำระแล้ว — ออกใบเสร็จรับเงิน/ใบกำกับภาษี ${created.receiptTaxInvoice.documentNumber}`
          : created?.receipt ? `ชำระแล้ว — ออก ${created.receipt.documentNumber}` : 'บันทึกการชำระแล้ว';
        this.toast(failed ? `${msg} · แนบไฟล์ไม่สำเร็จ ${failed} ไฟล์ แนบใหม่ที่ใบเสร็จ` : msg);
      },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }

  depositLabel(c: Company | null) {
    if (!c?.bankAccountNumber) return '';
    return [c.bankName, c.bankAccountNumber].filter(Boolean).join(' ');
  }

  approveQT(id: string) {
    if (!this.poInput.trim()) { this.toast('กรุณาระบุเลข PO'); return; }
    this.savingPo = true;
    this.api.patch(`/documents/${id}/approve`, { poNumber: this.poInput.trim(), poDate: this.poDateInput || null }).subscribe({
      next: () => { this.savingPo = false; this.poInput = ''; this.poDateInput = ''; this.loadDocuments(); this.refreshSelected(id); this.toast('บันทึก PO แล้ว'); },
      error: (e) => { this.savingPo = false; this.toast(this.errMsg(e)); },
    });
  }

  viewPdf(id: string) {
    const win = window.open('', '_blank');
    this.api.getBlob(`/documents/${id}/pdf`).subscribe({
      next: (blob) => { if (win) win.location.href = URL.createObjectURL(blob); },
      error: () => { win?.close(); this.toast('ไม่สามารถโหลด PDF ได้'); },
    });
  }

  downloadPdf(id: string, docNumber: string) {
    this.api.getBlob(`/documents/${id}/pdf`).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${docNumber}.pdf`;
        document.body.appendChild(a); a.click();
        document.body.removeChild(a); URL.revokeObjectURL(url);
      },
      error: () => this.toast('ไม่สามารถดาวน์โหลด PDF ได้'),
    });
  }

  convertBillingToTaxInvoice(doc: Document) {
    this.router.navigate(['/documents/tax-invoices'], {
      state: { prefill: { customerId: doc.customerId, notes: `อ้างอิงใบแจ้งหนี้ / วางบิล ${doc.documentNumber}`, lines: doc.lines, sourceDocumentId: doc.id, pricingType: doc.pricingType } },
    });
  }

  createDeliveryNote(doc: Document) {
    this.router.navigate(['/documents/delivery-notes'], {
      state: { prefill: { customerId: doc.customerId, notes: '', lines: doc.lines, sourceDocumentId: doc.id, pricingType: doc.pricingType,
        attention: doc.attention || doc.customer?.name || '', poNumber: doc.poNumber ?? '', total: +doc.total } },
    });
  }

  createBillingNote(doc: Document) {
    this.router.navigate(['/documents/billing-notes'], {
      state: { prefill: { customerId: doc.customerId, notes: `อ้างอิงใบเสนอราคา ${doc.documentNumber}`, lines: doc.lines, sourceDocumentId: doc.id, pricingType: doc.pricingType } },
    });
  }

  // ── catalog picker ───────────────────────────────────────
  toggleCatalog() { this.showCatalog = !this.showCatalog; }

  addFromCatalog(s: ServiceItem) {
    const price = s.defaultPrice != null ? +s.defaultPrice : 0;
    this.lines.push({ seq: this.lines.length+1, description: s.name, quantity: 1, unit: s.unit ?? '', unitPrice: price, amount: price });
    this.calcTotals();
    this.showCatalog = false;
  }

  // ── line helpers ──────────────────────────────────────────
  addLine()          { this.lines.push({ seq: this.lines.length+1, description:'', quantity:1, unit:'', unitPrice:0, amount:0 }); }
  removeLine(i: number) { this.lines.splice(i,1); this.lines.forEach((l,idx) => l.seq=idx+1); this.calcTotals(); }
  calcLine(line: DocLine) { line.amount = +(line.quantity*line.unitPrice).toFixed(2); this.calcTotals(); }
  calcTotals() {
    const lineTotal = +this.lines.reduce((s,l) => s+l.amount, 0).toFixed(2);
    if (this.form.pricingType === 'INCLUSIVE') {
      this.total     = lineTotal;
      this.subtotal  = +(lineTotal / 1.07).toFixed(2);
      this.vatAmount = +(lineTotal - this.subtotal).toFixed(2);
    } else {
      this.subtotal  = lineTotal;
      this.vatAmount = +(this.subtotal * 0.07).toFixed(2);
      this.total     = +(this.subtotal + this.vatAmount).toFixed(2);
    }
  }

  // ── private ───────────────────────────────────────────────
  private refreshSelected(id: string) {
    this.api.get<Document>(`/documents/${id}`).subscribe(doc => {
      this.selectedDoc.set(doc);
      this.loadAudit(id);
      this.attachments.set([]);
      if (doc.type === 'DELIVERY_NOTE' || this.isRcDoc(doc))
        this.api.get<Attachment[]>(`/documents/${id}/attachments`).subscribe(a => this.attachments.set(a));
    });
  }

  uploadSigned(id: string, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { this.toast('แนบได้เฉพาะไฟล์ PDF, JPG หรือ PNG'); return; }
    if (file.size > 10 * 1024 * 1024) { this.toast('ไฟล์ใหญ่เกิน 10MB'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const dataBase64 = String(reader.result).split(',')[1] ?? '';
      this.uploading.set(true);
      this.api.post(`/documents/${id}/attachments`, { fileName: file.name, mimeType: file.type, dataBase64 }).subscribe({
        next: () => { this.uploading.set(false); this.loadDocuments(); this.refreshSelected(id); this.toast('แนบไฟล์แล้ว — ส่งมอบแล้ว'); },
        error: (e) => { this.uploading.set(false); this.toast(this.errMsg(e)); },
      });
    };
    reader.readAsDataURL(file);
  }

  openAttachment(docId: string, a: Attachment) {
    const win = window.open('', '_blank');
    this.api.getBlob(`/documents/${docId}/attachments/${a.id}`).subscribe({
      next: (blob) => { if (win) win.location.href = URL.createObjectURL(blob); },
      error: () => { win?.close(); this.toast('เปิดไฟล์ไม่ได้'); },
    });
  }

  deletingAttachment = signal<Attachment | null>(null);
  deleteAttachReason = '';

  startDeleteAttachment(a: Attachment) { this.deleteAttachReason = ''; this.deletingAttachment.set(a); }

  deleteAttachment(docId: string) {
    const a = this.deletingAttachment();
    if (!a) return;
    if (!this.deleteAttachReason.trim()) { this.toast('กรุณาระบุเหตุผล'); return; }
    this.api.post(`/documents/${docId}/attachments/${a.id}/delete`, { reason: this.deleteAttachReason.trim() }).subscribe({
      next: () => { this.deletingAttachment.set(null); this.refreshSelected(docId); this.toast('ลบไฟล์แล้ว'); },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  startUndeliver() { this.undeliverReason = ''; this.confirmUndeliver.set(true); }

  undeliverDoc(id: string) {
    if (!this.undeliverReason.trim()) { this.toast('กรุณาระบุเหตุผล'); return; }
    this.api.post(`/documents/${id}/undeliver`, { reason: this.undeliverReason.trim() }).subscribe({
      next: () => { this.confirmUndeliver.set(false); this.loadDocuments(); this.refreshSelected(id); this.toast('ยกเลิกการส่งมอบแล้ว — แนบไฟล์ใหม่ได้'); },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  private loadAudit(id: string) {
    this.api.get<AuditEntry[]>(`/documents/${id}/audit`).subscribe({
      next: logs => this.auditLogs.set(logs),
      error: () => {},
    });
  }

  sourceDocumentId: string | null = null;

  // source picker
  showSourcePicker   = false;
  sourcePickerSearch = '';
  selectedSourceDoc: Document | null = null;
  sourceDocs         = signal<Document[]>([]);
  confirmChangeCustomer = false;
  pendingCustomerId     = '';

  get filteredSourceDocs() {
    const q = this.sourcePickerSearch.toLowerCase();
    return this.sourceDocs()
      .filter(d => d.lines?.length > 0)
      .filter(d => !q ||
        d.documentNumber.toLowerCase().includes(q) ||
        (d.customer?.name ?? '').toLowerCase().includes(q)
      );
  }

  private applyPrefill(data: { customerId: string; notes: string; lines: DocLine[]; sourceDocumentId?: string; pricingType?: string; attention?: string; poNumber?: string; total?: number }) {
    this.editingId = null;
    this.sourceDocumentId = data.sourceDocumentId ?? null;
    this.form = { ...this.defaultForm(), customerId: data.customerId, notes: data.notes, pricingType: data.pricingType ?? 'EXCLUSIVE',
      attention: data.attention ?? '', poNumber: data.poNumber ?? '' };
    if (this.form.type === 'DELIVERY_NOTE') {
      this.fillLastSigner();
      this.form.jobTitle = this.jobFromLines(data.lines);
      this.form.amount = data.total ?? 0;
      this.bodyEdited = false;
      this.regenBody();
    }
    this.lines = data.lines.map((l: any) => ({
      seq: l.seq, description: l.description,
      quantity: +l.quantity, unit: l.unit ?? '',
      unitPrice: +l.unitPrice, amount: +l.amount,
    }));
    this.calcTotals();
    this.showForm.set(true);
    this.selectedDoc.set(null);
    if (this.form.type === 'BILLING_NOTE' && data.sourceDocumentId) this.loadQuotationSource(data.sourceDocumentId);
    else if (data.sourceDocumentId) {
      const id = data.sourceDocumentId;
      this.api.get<Document>(`/documents/${id}`).subscribe(full => {
        if (this.sourceDocumentId === id) { this.selectedSourceDoc = full; this.cdr.markForCheck(); }
      });
    }
  }

  private loadQuotationSource(id: string, keepLines = false) {
    this.api.get<Document>(`/documents/${id}`).subscribe(full => {
      if (full.type !== 'QUOTATION') return;
      if (!keepLines) this.selectedSourceDoc = full;
      const run = () => { this.initInstallment(full, keepLines); this.cdr.markForCheck(); };
      if (this.documents().length || !this.loading()) run();
      else this.api.get<Document[]>('/documents').subscribe(d => { this.documents.set(d); run(); });
    });
  }

  private toast(msg: string) { this.snack.open(msg, '', { duration: 3000 }); }
  private errMsg(e: any)     { return (e.error as {error?: string})?.error ?? 'เกิดข้อผิดพลาด'; }

  mySender() {
    const id = this.auth.user()?.employeeId;
    return this.senders().find(e => e.id === id)?.name ?? '';
  }

  get senderOptions(): SearchOption[] {
    const n = this.form.senderName;
    const list = this.senders().map(e => ({ value: e.name, label: e.name, sub: e.position }));
    return n && !list.some(o => o.value === n) ? [{ value: n, label: n, sub: 'ชื่อเดิม' }, ...list] : list;
  }

  private defaultForm() {
    const today = ymd();
    const due30 = ymd(new Date(Date.now() + 30*24*60*60*1000));
    return { type: this.docType(), customerId:'', issueDate:today, serviceDate:today, dueDate:due30, notes:'', pricingType:'EXCLUSIVE', attention:'', contactName:'', contactTel:'', validity:'', paymentTerms:'', showBankInfo: false, senderName: this.mySender(), subject: 'ขอส่งมอบงาน', signerTitle: '', poNumber: '', jobTitle: '', amount: 0, bodyText: '' };
  }

  bodyEdited = false;

  private jobFromLines(lines: { description: string; quantity: number | string; unit?: string }[] | undefined): string {
    return (lines ?? []).filter(l => l.description).map(l =>
      !l.unit && +l.quantity === 1 ? l.description
        : `${l.description} จำนวน ${(+l.quantity).toLocaleString('th-TH', { maximumFractionDigits: 2 })}${l.unit ? ' ' + l.unit : ''}`,
    ).join(' และ');
  }

  dnTemplate(): string {
    const f = this.form;
    const company = this.company()?.name ?? '';
    const recipient = f.attention || this.customers().find(c => c.id === f.customerId)?.name || '';
    const ref = f.poNumber ? ` ตามใบสั่งจ้างเลขที่ ${f.poNumber}` : '';
    const amt = +f.amount || 0;
    return `ตามที่ ${recipient} ผู้สั่งจ้าง ได้ตกลงให้ ข้าพเจ้า ${company} ผู้รับจ้าง${f.jobTitle}${ref}\n\n`
      + `บัดนี้ ข้าพเจ้าได้ดำเนินการเสร็จเรียบร้อยแล้ว จึงใคร่ขอส่งมอบงาน เพื่อตรวจรับงานจ้าง${f.jobTitle} เป็นจำนวนเงิน ${thaiAmount(amt)} บาท (${bahtText(amt)})`;
  }

  regenBody(force = false) {
    if (force) this.bodyEdited = false;
    if (!this.bodyEdited) this.form.bodyText = this.dnTemplate();
  }

  private fillLastSigner() {
    const last = this.documents()
      .filter(d => d.type === 'DELIVERY_NOTE' && d.signerTitle)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (last) this.form.signerTitle = last.signerTitle ?? '';
  }

  private defaultPayForm() {
    return {
      paymentDate: ymd(), paymentMethod: 'TRANSFER', whtRate: 3, whtAmount: 0, whtDocNumber: '',
      depositAccount: this.depositLabel(this.company()), chequeBank: '', chequeBranch: '', chequeNumber: '', chequeDate: '',
    };
  }

  private resetForm() {
    this.bodyEdited = false;
    this.form  = this.defaultForm();
    this.lines = [{ seq:1, description:'', quantity:1, unit:'', unitPrice:0, amount:0 }];
    this.subtotal = 0; this.vatAmount = 0; this.total = 0;
    this.selectedSourceDoc = null; this.sourceDocumentId = null; this.qtSrc = null; this.plan = []; this.planLockedNos = [];
    this.sourcePickerSearch = ''; this.showSourcePicker = false;
  }
}
