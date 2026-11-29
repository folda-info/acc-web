import { Component, inject, OnInit, signal, computed, HostListener, ElementRef, ChangeDetectorRef } from '@angular/core';
import { forkJoin } from 'rxjs';
import { BeDatePipe } from '../../shared/be-date.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';
import { MonthPickerComponent } from '../../shared/month-picker/month-picker.component';

interface ServiceItem { id: string; name: string; unit: string | null; defaultPrice: number | null; vatType: string; }
interface Company    { id: string; name: string; address: string; taxId: string; vatId: string; phone: string; email: string; bankName?: string; bankBranch?: string; bankAccountNumber?: string; bankAccountName?: string; }
interface Customer   { id: string; name: string; taxId: string | null; branch: string | null; address: string; creditDays?: number; whtRate?: number | null; }
interface AuditEntry { id: string; action: string; timestamp: string; userName: string; before: Record<string,unknown>|null; after: Record<string,unknown>|null; }
interface DocLine    { seq: number; description: string; quantity: number; unit: string; unitPrice: number; amount: number; }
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
  billedAmount?: number; remainingAmount?: number;
  sourceDocumentId?: string;
  sourceDocument?: { id: string; documentNumber: string; type: string };
  linkedTaxInvoice?: { id: string; documentNumber: string; status: string } | null;
  lines: DocLine[];
  createdAt: string; updatedAt: string;
}

const TYPE_LABELS: Record<string, string> = {
  TAX_INVOICE: 'ใบกำกับภาษี', QUOTATION: 'ใบเสนอราคา',
  RECEIPT: 'ใบเสร็จรับเงิน', BILLING_NOTE: 'ใบวางบิล',
};
const STATUS_CLASS:  Record<string, string> = { DRAFT:'badge-gray', ISSUED:'badge-blue', PAID:'badge-green', VOID:'badge-red' };
const STATUS_LABELS: Record<string, string> = { DRAFT:'ร่าง', ISSUED:'ออกเอกสารแล้ว', PAID:'ชำระแล้ว', VOID:'ยกเลิก' };
const PAY_METHOD_LABELS: Record<string, string> = { TRANSFER:'โอนเงิน', CASH:'เงินสด', CHEQUE:'เช็ค' };
const PAGE_SIZE = 20;

@Component({
  selector: 'app-documents',
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent, MonthPickerComponent, BeDatePipe],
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

  form  = this.defaultForm();
  lines: DocLine[] = [];
  subtotal = 0; vatAmount = 0; total = 0;

  // ── detail panel ──────────────────────────────────────────
  selectedDoc   = signal<Document | null>(null);
  auditLogs     = signal<AuditEntry[]>([]);
  showPayForm   = false;
  confirmVoid   = false;
  confirmDelete = false;

  // ── WHT 50 ทวิ inline edit ────────────────────────────────
  editingWhtDoc = false;
  whtDocInput   = '';
  savingWhtDoc  = false;

  // ── QT PO approval ────────────────────────────────────────
  poInput   = '';
  poDateInput = '';
  savingPo  = false;

  // ── auto-created docs after pay ───────────────────────────
  autoCreated: { taxInvoice?: { id: string; documentNumber: string }; receipt?: { id: string; documentNumber: string } } | null = null;

  payForm = this.defaultPayForm();

  readonly actionLabels: Record<string, string> = {
    CREATE: 'สร้างเอกสาร', UPDATE: 'แก้ไขเอกสาร', ISSUE: 'ออกเอกสาร',
    PAY: 'รับชำระ', VOID: 'ยกเลิกเอกสาร', DELETE: 'ลบเอกสาร',
  };
  actionLabel(a: string) { return this.actionLabels[a] ?? a; }

  // ── per-type status options ───────────────────────────────
  readonly statusOptions: Record<string, {value:string; label:string}[]> = {
    TAX_INVOICE: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'ออกเอกสารแล้ว'},
      {value:'PAID',   label:'ชำระแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    QUOTATION: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'ออกเอกสารแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    RECEIPT: [
      {value:'DRAFT', label:'ร่าง'}, {value:'ISSUED', label:'ออกเอกสารแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
    BILLING_NOTE: [
      {value:'DRAFT',  label:'ร่าง'}, {value:'ISSUED', label:'ส่งแล้ว'},
      {value:'PAID',   label:'ชำระแล้ว'}, {value:'VOID', label:'ยกเลิก'},
    ],
  };
  get currentStatusOptions() { return this.statusOptions[this.docType()] ?? this.statusOptions['TAX_INVOICE']; }

  // ── computed ──────────────────────────────────────────────
  filtered = computed(() => {
    let docs = this.documents().filter(d => d.type === this.docType());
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

  get canIssue()         { const r = this.auth.user()?.role; return r==='ADMIN'||r==='DIRECTOR'; }
  get canDirectorIssue() { return this.auth.user()?.role === 'DIRECTOR'; }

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
    if (this.form.type !== 'BILLING_NOTE') return;
    const cust = this.customers().find(c => c.id === this.form.customerId);
    if (!cust) return;
    const credit = cust.creditDays ?? 30;
    const base = this.form.issueDate ? new Date(this.form.issueDate) : new Date();
    base.setDate(base.getDate() + credit);
    this.form.dueDate = base.toISOString().split('T')[0];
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
    const isBN = this.form.type === 'BILLING_NOTE';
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
      this.lines = full.lines.map((l: any) => ({
        seq: l.seq, description: l.description,
        quantity: +l.quantity, unit: l.unit ?? '',
        unitPrice: +l.unitPrice, amount: +l.amount,
      }));
      this.calcTotals();
      this.onCustomerChange();
      this.cdr.markForCheck();
    });
  }

  clearSourceDoc() {
    this.selectedSourceDoc  = null;
    this.sourceDocumentId   = null;
    this.sourcePickerSearch = '';
  }

  // ── lookup maps ───────────────────────────────────────────
  typeLabels      = TYPE_LABELS;
  statusClass     = STATUS_CLASS;
  statusLabels    = STATUS_LABELS;
  payMethodLabels = PAY_METHOD_LABELS;
  pageSize        = PAGE_SIZE;
  whtRates        = [0, 1.5, 3, 5, 15];
  payMethods      = ['TRANSFER', 'CASH', 'CHEQUE'];

  ngOnInit() {
    const type = this.route.snapshot.data['docType'] as string;
    if (type) { this.docType.set(type); this.form.type = type; }

    this.loadDocuments();
    this.api.get<Customer[]>('/customers').subscribe(c => this.customers.set(c));
    this.api.get<Company>('/company').subscribe(c => this.company.set(c));
    this.api.get<ServiceItem[]>('/service-items?active=true').subscribe(s => this.serviceItems.set(s));

    const state = (history.state ?? {}) as { prefill?: { customerId: string; notes: string; lines: DocLine[]; sourceDocumentId?: string } };
    if (state.prefill) {
      this.applyPrefill(state.prefill);
    } else {
      this.addLine();
    }
  }

  loadDocuments() {
    this.loading.set(true);
    this.api.get<Document[]>('/documents').subscribe({
      next: d => { this.documents.set(d); this.loading.set(false); },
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
    this.confirmVoid  = false;
    this.confirmDelete = false;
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
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  openEdit(doc: Document) {
    this.editingId = doc.id;
    this.form = {
      type: doc.type, customerId: doc.customerId,
      issueDate:   doc.issueDate.split('T')[0],
      serviceDate: doc.serviceDate ? doc.serviceDate.split('T')[0] : new Date().toISOString().split('T')[0],
      dueDate:     doc.dueDate ? doc.dueDate.split('T')[0] : '',
      notes: doc.notes ?? '', pricingType: (doc as any).pricingType ?? 'EXCLUSIVE',
      attention: (doc as any).attention ?? '', contactName: (doc as any).contactName ?? '',
      contactTel: (doc as any).contactTel ?? '', validity: (doc as any).validity ?? '',
      paymentTerms: (doc as any).paymentTerms ?? '',
    };
    this.lines = doc.lines.map(l => ({ ...l, quantity: +l.quantity, unitPrice: +l.unitPrice, amount: +l.amount }));
    this.calcTotals();
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  cancelForm() { this.showForm.set(false); this.resetForm(); this.editingId = null; }

  submit() {
    if (!this.form.customerId) { this.toast('กรุณาเลือกลูกค้า'); return; }
    if (!this.lines.some(l => l.description)) { this.toast('กรุณาระบุรายการอย่างน้อย 1 รายการ'); return; }
    this.saving.set(true);
    const wasEditing = this.editingId;
    const body: any = {
      ...this.form, subtotal: this.subtotal, vatAmount: this.vatAmount, total: this.total,
      lines: this.lines.filter(l => l.description).map(({ id: _id, documentId: _did, ...rest }: any) => rest),
    };
    if (this.form.type !== 'TAX_INVOICE') delete body.serviceDate;
    if (this.form.type !== 'BILLING_NOTE') delete body.dueDate;
    if (body.dueDate) body.dueDate = new Date(body.dueDate);
    if (!wasEditing && this.sourceDocumentId) body.sourceDocumentId = this.sourceDocumentId;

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
  issue(id: string) {
    this.api.post(`/documents/${id}/issue`, {}).subscribe({
      next: () => { this.loadDocuments(); this.toast('ออกเอกสารแล้ว'); this.refreshSelected(id); },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  startVoid()  { this.confirmVoid = true; }
  cancelVoid() { this.confirmVoid = false; }

  voidDoc(id: string) {
    this.api.post(`/documents/${id}/void`, {}).subscribe({
      next: () => { this.loadDocuments(); this.toast('ยกเลิกเอกสารแล้ว'); this.refreshSelected(id); this.confirmVoid = false; },
      error: (e) => { this.confirmVoid = false; this.toast(this.errMsg(e)); },
    });
  }

  startDelete()  { this.confirmDelete = true; }
  cancelDelete() { this.confirmDelete = false; }

  deleteDoc(id: string) {
    this.api.delete(`/documents/${id}`).subscribe({
      next: () => { this.loadDocuments(); this.toast('ลบเอกสารแล้ว'); this.closeDetail(); this.confirmDelete = false; },
      error: (e) => { this.confirmDelete = false; this.toast(this.errMsg(e)); },
    });
  }

  openPayForm() {
    this.payForm = this.defaultPayForm();
    const doc = this.selectedDoc();
    if (doc) this.payForm.whtAmount = +(+doc.subtotal * this.payForm.whtRate / 100).toFixed(2);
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
    this.saving.set(true);
    this.api.post<any>(`/documents/${id}/pay`, this.payForm).subscribe({
      next: (res) => {
        this.saving.set(false);
        this.showPayForm = false;
        this.autoCreated = res?.autoCreated ?? null;
        this.loadDocuments();
        this.refreshSelected(id);
        const created = res?.autoCreated;
        if (created?.taxInvoice && created?.receipt) {
          this.toast(`ชำระแล้ว — ออก ${created.taxInvoice.documentNumber} + ${created.receipt.documentNumber}`);
        } else if (created?.receipt) {
          this.toast(`ชำระแล้ว — ออก ${created.receipt.documentNumber}`);
        } else {
          this.toast('บันทึกการชำระแล้ว');
        }
      },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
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

  convertToTaxInvoice(doc: Document) {
    this.router.navigate(['/documents/tax-invoices'], {
      state: { prefill: { customerId: doc.customerId, notes: doc.notes ?? '', lines: doc.lines, sourceDocumentId: doc.id, pricingType: doc.pricingType } },
    });
  }

  convertBillingToTaxInvoice(doc: Document) {
    this.router.navigate(['/documents/tax-invoices'], {
      state: { prefill: { customerId: doc.customerId, notes: `อ้างอิงใบวางบิล ${doc.documentNumber}`, lines: doc.lines, sourceDocumentId: doc.id, pricingType: doc.pricingType } },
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

  private applyPrefill(data: { customerId: string; notes: string; lines: DocLine[]; sourceDocumentId?: string; pricingType?: string }) {
    this.editingId = null;
    this.sourceDocumentId = data.sourceDocumentId ?? null;
    this.form = { ...this.defaultForm(), customerId: data.customerId, notes: data.notes, pricingType: data.pricingType ?? 'EXCLUSIVE' };
    this.lines = data.lines.map((l: any) => ({
      seq: l.seq, description: l.description,
      quantity: +l.quantity, unit: l.unit ?? '',
      unitPrice: +l.unitPrice, amount: +l.amount,
    }));
    this.calcTotals();
    this.showForm.set(true);
    this.selectedDoc.set(null);
  }

  private toast(msg: string) { this.snack.open(msg, '', { duration: 3000 }); }
  private errMsg(e: any)     { return (e.error as {error?: string})?.error ?? 'เกิดข้อผิดพลาด'; }

  private defaultForm() {
    const today = new Date().toISOString().split('T')[0];
    const due30 = new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0];
    return { type: this.docType(), customerId:'', issueDate:today, serviceDate:today, dueDate:due30, notes:'', pricingType:'EXCLUSIVE', attention:'', contactName:'', contactTel:'', validity:'', paymentTerms:'' };
  }

  private defaultPayForm() {
    return { paymentDate: new Date().toISOString().split('T')[0], paymentMethod: 'TRANSFER', whtRate: 3, whtAmount: 0, whtDocNumber: '' };
  }

  private resetForm() {
    this.form  = this.defaultForm();
    this.lines = [{ seq:1, description:'', quantity:1, unit:'', unitPrice:0, amount:0 }];
    this.subtotal = 0; this.vatAmount = 0; this.total = 0;
    this.selectedSourceDoc = null; this.sourceDocumentId = null;
    this.sourcePickerSearch = ''; this.showSourcePicker = false;
  }
}
