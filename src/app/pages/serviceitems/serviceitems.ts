import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

export interface ServiceItem {
  id: string;
  code: string | null;
  name: string;
  unit: string | null;
  defaultPrice: number | null;
  vatType: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
}

function emptyForm(): Partial<ServiceItem> {
  return {
    code: '', name: '', unit: '',
    defaultPrice: null, vatType: 'VAT7',
    description: '', isActive: true, sortOrder: 0,
  };
}

@Component({
  selector: 'app-serviceitems',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent],
  templateUrl: './serviceitems.html',
  styleUrl: './serviceitems.scss',
})
export class ServiceItemsPage implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  loading   = signal(true);
  saving    = signal(false);
  items     = signal<ServiceItem[]>([]);
  panelOpen = signal(false);
  editId    = signal<string | null>(null);
  confirmDeleteId = signal<string | null>(null);

  form: Partial<ServiceItem> = emptyForm();

  get confirmDeleteItem() {
    return this.items().find(x => x.id === this.confirmDeleteId());
  }

  ngOnInit() { this.load(); }

  load() {
    this.api.get<ServiceItem[]>('/service-items').subscribe({
      next: list => { this.items.set(list); this.loading.set(false); },
      error: ()  => this.loading.set(false),
    });
  }

  openAdd() {
    this.editId.set(null);
    this.form = emptyForm();
    this.form.sortOrder = this.items().length + 1;
    this.panelOpen.set(true);
  }

  openEdit(item: ServiceItem) {
    this.editId.set(item.id);
    this.form = {
      code: item.code ?? '',
      name: item.name,
      unit: item.unit ?? '',
      defaultPrice: item.defaultPrice,
      vatType: item.vatType,
      description: item.description ?? '',
      isActive: item.isActive,
      sortOrder: item.sortOrder,
    };
    this.panelOpen.set(true);
  }

  closePanel() { this.panelOpen.set(false); }

  save() {
    if (!this.form.name?.trim()) {
      this.snack.open('กรุณากรอกชื่อบริการ', '', { duration: 2500 });
      return;
    }
    this.saving.set(true);
    const payload = {
      code:         this.form.code?.trim() || null,
      name:         this.form.name.trim(),
      unit:         this.form.unit?.trim() || null,
      defaultPrice: this.form.defaultPrice ?? null,
      vatType:      this.form.vatType ?? 'VAT7',
      description:  this.form.description?.trim() || null,
      isActive:     this.form.isActive ?? true,
      sortOrder:    this.form.sortOrder ?? 0,
    };

    const id = this.editId();
    const req = id
      ? this.api.put<ServiceItem>(`/service-items/${id}`, payload)
      : this.api.post<ServiceItem>('/service-items', payload);

    req.subscribe({
      next: result => {
        if (id) {
          this.items.update(list => list.map(x => x.id === id ? result : x));
        } else {
          this.items.update(list => [...list, result]);
        }
        this.saving.set(false);
        this.panelOpen.set(false);
        this.snack.open(id ? 'บันทึกแล้ว' : 'เพิ่มรายการแล้ว', '', { duration: 2000 });
      },
      error: () => {
        this.saving.set(false);
        this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 });
      },
    });
  }

  askDelete(id: string) { this.confirmDeleteId.set(id); }
  cancelDelete()        { this.confirmDeleteId.set(null); }

  confirmDelete() {
    const id = this.confirmDeleteId();
    if (!id) return;
    this.api.delete(`/service-items/${id}`).subscribe({
      next: () => {
        this.items.update(list => list.filter(x => x.id !== id));
        this.confirmDeleteId.set(null);
        this.snack.open('ลบแล้ว', '', { duration: 2000 });
      },
      error: () => this.snack.open('ลบไม่ได้', '', { duration: 3000 }),
    });
  }

  toggleActive(item: ServiceItem) {
    this.api.put<ServiceItem>(`/service-items/${item.id}`, { isActive: !item.isActive }).subscribe({
      next: updated => this.items.update(list => list.map(x => x.id === updated.id ? updated : x)),
    });
  }

  vatLabel(v: string) { return v === 'VAT7' ? 'มี VAT 7%' : 'ไม่มี VAT'; }
}
