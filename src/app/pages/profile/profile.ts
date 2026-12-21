import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { AuthService } from '../../services/auth.service';
import { ApiService } from '../../services/api.service';

const ROLE_LABELS: Record<string, string> = { ADMIN: 'Admin', DIRECTOR: 'กรรมการ', STAFF: 'พนักงาน', VIEWER: 'ดูอย่างเดียว' };

@Component({
  selector: 'app-profile',
  imports: [CommonModule, FormsModule, RouterLink, MatSnackBarModule],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class Profile {
  auth = inject(AuthService);
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);
  get roleLabel() { return ROLE_LABELS[this.auth.user()?.role ?? ''] ?? this.auth.user()?.role; }

  pw = { current: '', next: '', confirm: '' };
  saving = signal(false);

  get pwError(): string {
    const n = this.pw.next;
    if (!n) return '';
    if (n.length < 8) return 'อย่างน้อย 8 ตัวอักษร';
    if (!/[A-Z]/.test(n) || !/[a-z]/.test(n) || !/[0-9]/.test(n)) return 'ต้องมีตัวพิมพ์ใหญ่ ตัวพิมพ์เล็ก และตัวเลข';
    if (this.pw.confirm && this.pw.confirm !== n) return 'ยืนยันรหัสผ่านไม่ตรงกัน';
    return '';
  }
  get canSave() { return !!this.pw.current && !!this.pw.next && this.pw.confirm === this.pw.next && !this.pwError && !this.saving(); }

  changePassword() {
    if (!this.canSave) return;
    this.saving.set(true);
    this.api.post('/auth/change-password', { currentPassword: this.pw.current, newPassword: this.pw.next }).subscribe({
      next: () => {
        this.saving.set(false);
        this.pw = { current: '', next: '', confirm: '' };
        this.snack.open('เปลี่ยนรหัสผ่านแล้ว', '', { duration: 3000 });
      },
      error: (e) => {
        this.saving.set(false);
        this.snack.open(e?.error?.error ?? 'เปลี่ยนรหัสผ่านไม่สำเร็จ', '', { duration: 3500 });
      },
    });
  }
}
