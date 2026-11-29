import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../services/api.service';

interface Document { type: string; status: string; total: string; issueDate: string; vatPeriod?: string; documentNumber: string; customer?: { name: string }; }
interface Customer { id: string; }

@Component({
  selector: 'app-dashboard',
  imports: [CommonModule, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnInit {
  private api = inject(ApiService);

  loading = signal(true);
  stats = signal({ customers: 0, docsThisMonth: 0, vatOutput: 0, unpaidTotal: 0 });
  recentDocs = signal<Document[]>([]);

  ngOnInit() {
    const period = new Date().toISOString().slice(0, 7);
    let loaded = 0;
    let customers = 0, documents: Document[] = [];

    const tryFinish = () => {
      if (++loaded < 2) return;
      const docsThisMonth = documents.filter(d => (d.vatPeriod === period || d.issueDate?.startsWith(period))).length;
      const vatOutput = documents
        .filter(d => d.type === 'TAX_INVOICE' && d.vatPeriod === period && ['ISSUED', 'PAID'].includes(d.status))
        .reduce((s, d) => s + +d.total * 7 / 107, 0);
      const unpaidTotal = documents
        .filter(d => d.status === 'ISSUED' && d.type !== 'QUOTATION')
        .reduce((s, d) => s + +d.total, 0);
      this.stats.set({ customers, docsThisMonth, vatOutput: +vatOutput.toFixed(2), unpaidTotal: +unpaidTotal.toFixed(2) });
      this.recentDocs.set(documents.slice(0, 5));
      this.loading.set(false);
    };

    this.api.get<Customer[]>('/customers').subscribe({ next: c => { customers = c.length; tryFinish(); }, error: tryFinish });
    this.api.get<Document[]>('/documents').subscribe({ next: d => { documents = d; tryFinish(); }, error: tryFinish });
  }
}
