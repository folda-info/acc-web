import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../../services/api.service';
import { ymd } from '../../shared/be';

interface Document { id: string; type: string; isReceipt?: boolean; status: string; total: string; vatAmount?: string; issueDate: string; vatPeriod?: string; documentNumber: string; sourceDocumentId?: string; customer?: { name: string }; }
interface Customer { id: string; }

@Component({
  selector: 'app-dashboard',
  imports: [CommonModule, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);

  private static PAGE: Record<string, string> = {
    QUOTATION: 'quotations', BILLING_NOTE: 'billing-notes', TAX_INVOICE: 'tax-invoices',
    RECEIPT: 'receipts', DELIVERY_NOTE: 'delivery-notes',
  };
  private static LABEL: Record<string, string> = { DRAFT: 'ร่าง', ISSUED: 'ออกเอกสารแล้ว', PAID: 'ชำระแล้ว', DELIVERED: 'ส่งมอบแล้ว', VOID: 'ยกเลิก' };
  private static KIND: Record<string, string> = {
    QUOTATION: 'ใบเสนอราคา', BILLING_NOTE: 'ใบแจ้งหนี้', TAX_INVOICE: 'ใบกำกับภาษี', RECEIPT: 'ใบเสร็จ', DELIVERY_NOTE: 'หนังสือส่งมอบงาน',
  };

  statusLabel(d: Document) { return Dashboard.LABEL[d.status] ?? d.status; }
  kind(d: Document) { return d.type === 'TAX_INVOICE' && d.isReceipt ? 'ใบเสร็จ/ใบกำกับภาษี' : Dashboard.KIND[d.type] ?? d.type; }
  open(d: Document) {
    this.router.navigate(['/documents', Dashboard.PAGE[d.type] ?? 'tax-invoices'], { queryParams: { open: d.id } });
  }

  loading = signal(true);
  stats = signal({ customers: 0, docsThisMonth: 0, vatOutput: 0, unpaidTotal: 0 });
  recentDocs = signal<Document[]>([]);

  ngOnInit() {
    const period = ymd().slice(0, 7);
    let loaded = 0;
    let customers = 0, documents: Document[] = [];

    const tryFinish = () => {
      if (++loaded < 2) return;
      const docsThisMonth = documents.filter(d => d.status !== 'VOID' && (d.vatPeriod === period || d.issueDate?.startsWith(period))).length;
      const vatOutput = documents
        .filter(d => d.type === 'TAX_INVOICE' && d.vatPeriod === period && ['ISSUED', 'PAID'].includes(d.status))
        .reduce((s, d) => s + +(d.vatAmount ?? 0), 0);
      const paidViaTax = new Set(documents
        .filter(d => d.type === 'TAX_INVOICE' && d.status === 'PAID' && d.sourceDocumentId)
        .map(d => d.sourceDocumentId));
      const unpaidTotal = documents
        .filter(d => d.type === 'BILLING_NOTE' && d.status === 'ISSUED' && !paidViaTax.has(d.id))
        .reduce((s, d) => s + +d.total, 0);
      this.stats.set({ customers, docsThisMonth, vatOutput: +vatOutput.toFixed(2), unpaidTotal: +unpaidTotal.toFixed(2) });
      this.recentDocs.set(documents.slice(0, 5));
      this.loading.set(false);
    };

    this.api.get<Customer[]>('/customers').subscribe({ next: c => { customers = c.length; tryFinish(); }, error: tryFinish });
    this.api.get<Document[]>('/documents').subscribe({ next: d => { documents = d; tryFinish(); }, error: tryFinish });
  }
}
