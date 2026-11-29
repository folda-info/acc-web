import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

interface User { id: string; username: string; name: string; role: string; signatureImage: string | null; }

const ROLES = ['VIEWER', 'STAFF', 'DIRECTOR', 'ADMIN'];
const ROLE_LABELS: Record<string, string> = { VIEWER: 'ดูอย่างเดียว', STAFF: 'เจ้าหน้าที่', DIRECTOR: 'กรรมการ', ADMIN: 'Admin' };

function emptyForm() { return { name: '', username: '', password: '', role: 'STAFF' }; }

@Component({
  selector: 'app-users',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent],
  templateUrl: './users.html',
  styleUrl: './users.scss',
})
export class Users implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);

  users = signal<User[]>([]);
  loading = signal(true);
  saving = signal(false);
  panelOpen = signal(false);
  editId = signal<string | null>(null);
  confirmDeleteId = signal<string | null>(null);

  form = emptyForm();
  roles = ROLES;
  roleLabels = ROLE_LABELS;

  ngOnInit() { this.load(); }

  load() {
    this.api.get<User[]>('/auth/users').subscribe({
      next: list => { this.users.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  openCreate() {
    this.editId.set(null);
    this.form = emptyForm();
    this.panelOpen.set(true);
  }

  openEdit(u: User) {
    this.editId.set(u.id);
    this.form = { name: u.name, username: u.username, password: '', role: u.role };
    this.panelOpen.set(true);
  }

  closePanel() {
    this.panelOpen.set(false);
    this.confirmDeleteId.set(null);
  }

  save() {
    if (this.saving()) return;
    const id = this.editId();
    if (!id) {
      if (!this.form.name || !this.form.username || !this.form.password) {
        this.snack.open('กรุณากรอกข้อมูลให้ครบ', '', { duration: 3000 }); return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(this.form.username)) {
        this.snack.open('Username ใช้ได้เฉพาะ a-z, 0-9, . _ -', '', { duration: 3000 }); return;
      }
    }
    this.saving.set(true);
    const req = id
      ? this.api.put<User>(`/auth/users/${id}`, {
          name: this.form.name,
          role: this.form.role,
          ...(this.form.password ? { password: this.form.password } : {}),
        })
      : this.api.post<User>('/auth/users', this.form);
    req.subscribe({
      next: () => {
        this.snack.open(id ? 'บันทึกแล้ว' : 'เพิ่มผู้ใช้แล้ว', '', { duration: 2500 });
        this.saving.set(false);
        this.panelOpen.set(false);
        this.load();
      },
      error: (e) => {
        this.snack.open((e.error as { error?: string })?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
        this.saving.set(false);
      },
    });
  }

  deleteUser() {
    const id = this.confirmDeleteId();
    if (!id) return;
    this.api.delete(`/auth/users/${id}`).subscribe({
      next: () => {
        this.users.update(list => list.filter(u => u.id !== id));
        this.confirmDeleteId.set(null);
        this.panelOpen.set(false);
        this.snack.open('ลบผู้ใช้แล้ว', '', { duration: 2500 });
      },
      error: (e) => this.snack.open((e.error as { error?: string })?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 }),
    });
  }

  roleClass(role: string) {
    return { 'badge-blue': role === 'DIRECTOR', 'badge-green': role === 'ADMIN', 'badge-gray': role === 'STAFF' };
  }
}
