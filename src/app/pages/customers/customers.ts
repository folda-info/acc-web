import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

interface Customer {
  id: string;
  name: string;
  type: string;
  address: string | null;
  taxId: string | null;
  branch: string | null;
  contactPerson: string | null;
  creditDays: number;
  whtRate: number | null;
  phone: string | null;
  email: string | null;
}

function emptyForm(): Partial<Customer> {
  return { name: '', type: 'COMPANY', address: '', taxId: '', branch: 'สำนักงานใหญ่', contactPerson: '', creditDays: 30, whtRate: null, phone: '', email: '' };
}

@Component({
  selector: 'app-customers',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent],
  templateUrl: './customers.html',
  styleUrl: './customers.scss',
})
export class Customers implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  customers = signal<Customer[]>([]);
  loading = signal(true);
  saving = signal(false);
  panelOpen = signal(false);
  editId = signal<string | null>(null);
  confirmDelete = signal(false);

  form: Partial<Customer> = emptyForm();

  readonly customerTypes = [
    { value: 'COMPANY',    label: 'บริษัท / นิติบุคคล' },
    { value: 'GOVERNMENT', label: 'หน่วยงานราชการ' },
    { value: 'INDIVIDUAL', label: 'บุคคลธรรมดา' },
  ];
  readonly whtRates = [null, 1.5, 3, 5, 10, 15];

  ngOnInit() { this.load(); }

  load() {
    this.api.get<Customer[]>('/customers').subscribe({
      next: list => { this.customers.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  openCreate() {
    this.editId.set(null);
    this.form = emptyForm();
    this.panelOpen.set(true);
  }

  openEdit(c: Customer) {
    this.editId.set(c.id);
    this.form = {
      name:          c.name,
      type:          c.type ?? 'COMPANY',
      address:       c.address ?? '',
      taxId:         c.taxId ?? '',
      branch:        c.branch ?? '',
      contactPerson: c.contactPerson ?? '',
      creditDays:    c.creditDays ?? 30,
      whtRate:       c.whtRate ?? null,
      phone:         c.phone ?? '',
      email:         c.email ?? '',
    };
    this.panelOpen.set(true);
  }

  closePanel() {
    this.panelOpen.set(false);
    this.confirmDelete.set(false);
  }

  save() {
    if (this.saving()) return;
    if (!this.form.name?.trim()) {
      this.snack.open('กรุณากรอกชื่อบริษัท / ลูกค้า', '', { duration: 3000 });
      return;
    }
    const tax = (this.form.taxId ?? '').replace(/\D/g, '');
    if (tax && tax.length !== 13) {
      this.snack.open('เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก', '', { duration: 3000 });
      return;
    }
    this.saving.set(true);
    const id = this.editId();
    const req = id
      ? this.api.put<Customer>(`/customers/${id}`, this.form)
      : this.api.post<Customer>('/customers', this.form);
    req.subscribe({
      next: () => {
        this.snack.open(id ? 'บันทึกแล้ว' : 'เพิ่มลูกค้าแล้ว', '', { duration: 2500 });
        this.saving.set(false);
        this.panelOpen.set(false);
        this.load();
      },
      error: (e) => {
        this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3500 });
        this.saving.set(false);
      },
    });
  }

  deleteCustomer() {
    const id = this.editId();
    if (!id) return;
    this.api.delete(`/customers/${id}`).subscribe({
      next: () => {
        this.customers.update(list => list.filter(c => c.id !== id));
        this.confirmDelete.set(false);
        this.panelOpen.set(false);
        this.snack.open('ลบลูกค้าแล้ว', '', { duration: 2500 });
      },
      error: (e) => {
        this.confirmDelete.set(false);
        this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 4000 });
      },
    });
  }
}
