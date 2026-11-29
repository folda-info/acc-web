import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

interface Payee {
  id: string; name: string; taxId?: string; address?: string;
  type: string; whtType: string; isActive: boolean;
}

function emptyForm(): Partial<Payee> {
  return { name: '', taxId: '', address: '', type: 'PERSON', whtType: '3', isActive: true };
}

@Component({
  selector: 'app-payees',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent],
  templateUrl: './payees.html',
  styleUrl: './payees.scss',
})
export class PayeesPage implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  payees = signal<Payee[]>([]);
  loading = signal(true);
  saving = signal(false);
  panelOpen = signal(false);
  editId = signal<string | null>(null);
  confirmDeleteId = signal<string | null>(null);
  search = '';

  form: Partial<Payee> = emptyForm();

  readonly types = [
    { value: 'PERSON',  label: 'บุคคลธรรมดา' },
    { value: 'COMPANY', label: 'นิติบุคคล' },
  ];
  readonly whtTypes = [
    { value: '3',  label: 'ภ.ง.ด.3 (บุคคลธรรมดา)' },
    { value: '53', label: 'ภ.ง.ด.53 (นิติบุคคล)' },
  ];

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.get<Payee[]>('/payees').subscribe({
      next: list => { this.payees.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  get filtered() {
    if (!this.search) return this.payees();
    const s = this.search.toLowerCase();
    return this.payees().filter(p =>
      p.name.toLowerCase().includes(s) || (p.taxId ?? '').toLowerCase().includes(s)
    );
  }

  typeLabel(v: string) { return this.types.find(t => t.value === v)?.label ?? v; }
  whtLabel(v: string) { return this.whtTypes.find(t => t.value === v)?.label ?? v; }

  openCreate() { this.editId.set(null); this.form = emptyForm(); this.panelOpen.set(true); }
  openEdit(p: Payee) {
    this.editId.set(p.id);
    this.form = { name: p.name, taxId: p.taxId ?? '', address: p.address ?? '', type: p.type, whtType: p.whtType, isActive: p.isActive };
    this.panelOpen.set(true);
  }
  closePanel() { this.panelOpen.set(false); }

  save() {
    if (!this.form.name) { this.snack.open('กรุณากรอกชื่อ', '', { duration: 3000 }); return; }
    this.saving.set(true);
    const id = this.editId();
    const req = id ? this.api.put(`/payees/${id}`, this.form) : this.api.post('/payees', this.form);
    req.subscribe({
      next: () => { this.saving.set(false); this.closePanel(); this.load(); this.snack.open(id ? 'แก้ไขแล้ว' : 'สร้างแล้ว', '', { duration: 2500 }); },
      error: (e) => { this.saving.set(false); this.snack.open(e.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 }); },
    });
  }

  askDelete(id: string) { this.confirmDeleteId.set(id); }
  confirmDelete() {
    const id = this.confirmDeleteId();
    if (!id) return;
    this.api.delete(`/payees/${id}`).subscribe({
      next: () => { this.confirmDeleteId.set(null); this.load(); this.snack.open('ลบแล้ว', '', { duration: 2500 }); },
      error: (e) => { this.confirmDeleteId.set(null); this.snack.open(e.error?.error ?? 'ลบไม่ได้', '', { duration: 3000 }); },
    });
  }
}
