import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { BeDatePipe } from '../../shared/be-date.pipe';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';

interface ServiceItem { id: string; name: string; unit: string | null; defaultPrice: number | null; vatType: string; }
interface Company { id: string; name: string; address: string; taxId: string; vatId: string; phone: string; email: string; bankName?: string; bankBranch?: string; bankAccountNumber?: string; bankAccountName?: string; }
interface Customer { id: string; name: string; taxId: string | null; branch: string | null; address: string; creditDays?: number; whtRate?: number | null; }
interface AuditEntry { id: string; action: string; timestamp: string; userName: string; before: Record<string,unknown>|null; after: Record<string,unknown>|null; }
interface DocLine { seq: number; description: string; quantity: number; unit: string; unitPrice: number; amount: number; }
interface Document {
  id: string; documentNumber: string; type: string; status: string;
  customerId: string; customer?: Customer;
  issueDate: string; serviceDate?: string; vatPeriod?: string; dueDate?: string;
  attention?: string; contactName?: string; contactTel?: string;
  validity?: string; paymentTerms?: string;
  subtotal: string; vatAmount: string; total: string; notes?: string; pricingType?: string;
  paymentDate?: string; paymentMethod?: string;
  whtRate?: number; whtAmount?: number; whtDocNumber?: string;
  lines: DocLine[];
  createdBy?: { id: string; name: string }; issuedBy?: { id: string; name: string };
  createdAt: string; updatedAt: string;
}

const TYPE_LABELS: Record<string, string> = {
  TAX_INVOICE: 'ใบกำกับภาษี', QUOTATION: 'ใบเสนอราคา',
  RECEIPT: 'ใบเสร็จรับเงิน', BILLING_NOTE: 'ใบวางบิล',
};
const STATUS_CLASS:  Record<string, string> = { DRAFT:'badge-gray', ISSUED:'badge-blue', PAID:'badge-green', VOID:'badge-red' };
const STATUS_LABELS: Record<string, string> = { DRAFT:'ร่าง', ISSUED:'ออกเอกสารแล้ว', PAID:'ชำระแล้ว', VOID:'ยกเลิก' };
const PAY_METHOD_LABELS: Record<string, string> = { TRANSFER:'โอนเงิน', CASH:'เงินสด', CHEQUE:'เช็ค' };

@Component({
  selector: 'app-document-detail',
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent, BeDatePipe],
  templateUrl: './document-detail.html',
  styleUrl: './document-detail.scss',
})
export class DocumentDetail implements OnInit {
  private api      = inject(ApiService);
  private auth     = inject(AuthService);
  private snack    = inject(MatSnackBar);
  private route    = inject(ActivatedRoute);
  private router   = inject(Router);
  private location = inject(Location);

  // ── data ──────────────────────────────────────────────────
  doc          = signal<Document | null>(null);
  company      = signal<Company | null>(null);
  customers    = signal<Customer[]>([]);
  serviceItems = signal<ServiceItem[]>([]);
  auditLogs    = signal<AuditEntry[]>([]);
  loading      = signal(true);
  saving       = signal(false);

  // ── pay form ──────────────────────────────────────────────
  showPayForm  = false;
  confirmVoid  = false;
  confirmDelete = false;
  whtRates     = [0, 1.5, 3, 5, 15];
  payMethods   = ['TRANSFER','CASH','CHEQUE'];
  payForm      = this.defaultPayForm();

  // ── edit form ─────────────────────────────────────────────
  showEditForm = signal(false);
  showCatalog  = false;
  editForm     = this.defaultEditForm('TAX_INVOICE');
  editLines: DocLine[] = [];
  editSub = 0; editVat = 0; editTotal = 0;

  get editPeriodMismatch(): boolean {
    if (this.editForm.type !== 'TAX_INVOICE') return false;
    if (!this.editForm.issueDate || !this.editForm.serviceDate) return false;
    return this.editForm.issueDate.slice(0,7) !== this.editForm.serviceDate.slice(0,7);
  }

  // ── lookup maps ───────────────────────────────────────────
  typeLabels      = TYPE_LABELS;
  statusClass     = STATUS_CLASS;
  statusLabels    = STATUS_LABELS;
  payMethodLabels = PAY_METHOD_LABELS;

  readonly actionLabels: Record<string, string> = {
    CREATE: 'สร้างเอกสาร', UPDATE: 'แก้ไขเอกสาร', ISSUE: 'ออกเอกสาร',
    PAY: 'รับชำระ', VOID: 'ยกเลิกเอกสาร', DELETE: 'ลบเอกสาร',
  };
  actionLabel(a: string) { return this.actionLabels[a] ?? a; }

  get canIssue()         { const r = this.auth.user()?.role; return r==='ADMIN'||r==='DIRECTOR'; }
  get canDirectorIssue() { return this.auth.user()?.role === 'DIRECTOR'; }

  // ── helpers ───────────────────────────────────────────────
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

  netReceived(): number {
    const d = this.doc();
    if (!d) return 0;
    return +(+d.total - this.payForm.whtAmount).toFixed(2);
  }

  onWhtRateChange() {
    const d = this.doc();
    if (!d) return;
    this.payForm.whtAmount = +(+d.subtotal * this.payForm.whtRate / 100).toFixed(2);
  }

  onEditCustomerChange() {
    if (this.editForm.type !== 'BILLING_NOTE') return;
    const cust = this.customers().find(c => c.id === this.editForm.customerId);
    if (!cust) return;
    const credit = cust.creditDays ?? 30;
    const base = this.editForm.issueDate ? new Date(this.editForm.issueDate) : new Date();
    base.setDate(base.getDate() + credit);
    this.editForm.dueDate = base.toISOString().split('T')[0];
  }

  // ── lifecycle ─────────────────────────────────────────────
  ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id')!;
    this.load(id);
    this.api.get<Company>('/company').subscribe(c => this.company.set(c));
    this.api.get<Customer[]>('/customers').subscribe(c => this.customers.set(c));
    this.api.get<ServiceItem[]>('/service-items?active=true').subscribe(s => this.serviceItems.set(s));
  }

  private load(id: string) {
    this.loading.set(true);
    this.api.get<Document>(`/documents/${id}`).subscribe({
      next: d => { this.doc.set(d); this.loading.set(false); this.loadAudit(id); },
      error: () => { this.loading.set(false); this.toast('ไม่พบเอกสาร'); this.goBack(); },
    });
  }

  private refresh() {
    const d = this.doc();
    if (d) this.load(d.id);
  }

  private loadAudit(id: string) {
    this.api.get<AuditEntry[]>(`/documents/${id}/audit`).subscribe({
      next: logs => this.auditLogs.set(logs),
      error: () => {},
    });
  }

  goBack() { this.location.back(); }

  // ── edit form ─────────────────────────────────────────────
  openEdit() {
    const d = this.doc();
    if (!d) return;
    this.editForm = {
      type: d.type, customerId: d.customerId,
      issueDate:   d.issueDate.split('T')[0],
      serviceDate: d.serviceDate ? d.serviceDate.split('T')[0] : new Date().toISOString().split('T')[0],
      dueDate:     d.dueDate ? d.dueDate.split('T')[0] : '',
      notes: d.notes ?? '', pricingType: d.pricingType ?? 'EXCLUSIVE',
      attention: (d as any).attention ?? '', contactName: (d as any).contactName ?? '', contactTel: (d as any).contactTel ?? '',
      validity: (d as any).validity ?? '', paymentTerms: (d as any).paymentTerms ?? '',
    };
    this.editLines = d.lines.map(l => ({ ...l, quantity: +l.quantity, unitPrice: +l.unitPrice, amount: +l.amount }));
    this.calcTotals();
    this.showCatalog = false;
    this.showEditForm.set(true);
  }

  cancelEdit() { this.showEditForm.set(false); }

  submitEdit() {
    if (!this.editLines.some(l => l.description)) { this.toast('กรุณาระบุรายการอย่างน้อย 1 รายการ'); return; }
    const d = this.doc();
    if (!d) return;
    this.saving.set(true);
    const body: any = {
      ...this.editForm, subtotal: this.editSub, vatAmount: this.editVat, total: this.editTotal,
      lines: this.editLines.filter(l => l.description).map(({ id: _id, documentId: _did, ...rest }: any) => rest),
    };
    if (this.editForm.type !== 'TAX_INVOICE') delete body.serviceDate;
    if (this.editForm.type !== 'BILLING_NOTE') delete body.dueDate;
    if (body.dueDate) body.dueDate = new Date(body.dueDate);

    this.api.put<Document>(`/documents/${d.id}`, body).subscribe({
      next: () => { this.saving.set(false); this.showEditForm.set(false); this.toast('บันทึกการแก้ไขแล้ว'); this.refresh(); },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }

  // ── catalog ───────────────────────────────────────────────
  toggleCatalog() { this.showCatalog = !this.showCatalog; }

  addFromCatalog(s: ServiceItem) {
    const price = s.defaultPrice != null ? +s.defaultPrice : 0;
    this.editLines.push({ seq: this.editLines.length + 1, description: s.name, quantity: 1, unit: s.unit ?? '', unitPrice: price, amount: price });
    this.calcTotals();
    this.showCatalog = false;
  }

  // ── line helpers ──────────────────────────────────────────
  addLine()          { this.editLines.push({ seq: this.editLines.length+1, description:'', quantity:1, unit:'', unitPrice:0, amount:0 }); }
  removeLine(i: number) { this.editLines.splice(i,1); this.editLines.forEach((l,idx) => l.seq=idx+1); this.calcTotals(); }
  calcLine(line: DocLine) { line.amount = +(line.quantity*line.unitPrice).toFixed(2); this.calcTotals(); }
  calcTotals() {
    this.editSub   = +this.editLines.reduce((s,l) => s+l.amount, 0).toFixed(2);
    this.editVat   = +(this.editSub*0.07).toFixed(2);
    this.editTotal = +(this.editSub+this.editVat).toFixed(2);
  }

  // ── issue / void / delete / pay ───────────────────────────
  issue() {
    const d = this.doc();
    if (!d) return;
    this.api.post(`/documents/${d.id}/issue`, {}).subscribe({
      next: () => { this.toast('ออกเอกสารแล้ว'); this.refresh(); },
      error: (e) => this.toast(this.errMsg(e)),
    });
  }

  startVoid()  { this.confirmVoid = true; }
  cancelVoid() { this.confirmVoid = false; }

  voidDoc() {
    const d = this.doc();
    if (!d) return;
    this.api.post(`/documents/${d.id}/void`, {}).subscribe({
      next: () => { this.toast('ยกเลิกเอกสารแล้ว'); this.confirmVoid = false; this.refresh(); },
      error: (e) => { this.confirmVoid = false; this.toast(this.errMsg(e)); },
    });
  }

  startDelete()  { this.confirmDelete = true; }
  cancelDelete() { this.confirmDelete = false; }

  deleteDoc() {
    const d = this.doc();
    if (!d) return;
    this.api.delete(`/documents/${d.id}`).subscribe({
      next: () => { this.toast('ลบเอกสารแล้ว'); this.confirmDelete = false; this.goBack(); },
      error: (e) => { this.confirmDelete = false; this.toast(this.errMsg(e)); },
    });
  }

  openPayForm()   { this.showPayForm = true; this.payForm = this.defaultPayForm(); }
  cancelPayForm() { this.showPayForm = false; }

  submitPay() {
    const d = this.doc();
    if (!d) return;
    this.saving.set(true);
    this.api.post(`/documents/${d.id}/pay`, this.payForm).subscribe({
      next: () => { this.saving.set(false); this.showPayForm = false; this.toast('บันทึกการชำระแล้ว'); this.refresh(); },
      error: (e) => { this.saving.set(false); this.toast(this.errMsg(e)); },
    });
  }

  viewPdf() {
    const d = this.doc();
    if (!d) return;
    const win = window.open('', '_blank');
    this.api.getBlob(`/documents/${d.id}/pdf`).subscribe({
      next: (blob) => { if (win) win.location.href = URL.createObjectURL(blob); },
      error: () => { win?.close(); this.toast('ไม่สามารถโหลด PDF ได้'); },
    });
  }

  downloadPdf() {
    const d = this.doc();
    if (!d) return;
    this.api.getBlob(`/documents/${d.id}/pdf`).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${d.documentNumber}.pdf`;
        document.body.appendChild(a); a.click();
        document.body.removeChild(a); URL.revokeObjectURL(url);
      },
      error: () => this.toast('ไม่สามารถดาวน์โหลด PDF ได้'),
    });
  }

  convertBillingToTaxInvoice() {
    const d = this.doc();
    if (!d) return;
    this.router.navigate(['/documents/tax-invoices'], {
      state: { prefill: { customerId: d.customerId, notes: `อ้างอิงใบวางบิล ${d.documentNumber}`, lines: d.lines, sourceDocumentId: d.id, pricingType: d.pricingType } },
    });
  }

  // ── private ───────────────────────────────────────────────
  private defaultPayForm() {
    return { paymentDate: new Date().toISOString().split('T')[0], paymentMethod: 'TRANSFER', whtRate: 3, whtAmount: 0, whtDocNumber: '' };
  }

  private defaultEditForm(type: string) {
    const today = new Date().toISOString().split('T')[0];
    const due30 = new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0];
    return { type, customerId:'', issueDate:today, serviceDate:today, dueDate:due30, notes:'', pricingType:'EXCLUSIVE', attention:'', contactName:'', contactTel:'', validity:'', paymentTerms:'' };
  }

  private toast(msg: string) { this.snack.open(msg, '', { duration: 3000 }); }
  private errMsg(e: any)     { return (e.error as {error?: string})?.error ?? 'เกิดข้อผิดพลาด'; }
}
