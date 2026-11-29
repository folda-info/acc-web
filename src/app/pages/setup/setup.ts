import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-setup',
  imports: [FormsModule, CommonModule, RouterLink],
  template: `
    <div class="login-wrap">
      <div class="login-card">
        <div class="brand"><div class="brand-mark">acc</div><div class="brand-name">folda</div></div>
        <p class="brand-sub">ตั้งค่าบัญชีแรก (ทำได้ครั้งเดียว)</p>
        @if (error()) { <div class="alert-error">{{ error() }}</div> }
        <form (ngSubmit)="submit()" class="form">
          <div class="field">
            <label class="label">Username</label>
            <input class="input" [(ngModel)]="username" name="username" placeholder="somchai" autocomplete="off">
            @if (hasThai(username)) {
              <span class="field-hint field-hint-warn">ใช้ได้เฉพาะ a-z, 0-9, . _ -</span>
            }
          </div>
          <div class="field">
            <label class="label">รหัสผ่าน</label>
            <input class="input" type="password" [(ngModel)]="password" name="password" placeholder="ตั้งอย่างน้อย 8 ตัว">
          </div>
          <div class="field">
            <label class="label">ยืนยันรหัสผ่าน</label>
            <input class="input" type="password" [(ngModel)]="confirmPassword" name="confirmPassword" placeholder="กรอกรหัสผ่านอีกครั้ง">
          </div>
          <button type="submit" class="btn-submit" [disabled]="loading()">
            @if (loading()) { <span class="spinner"></span> กำลังสร้าง... } @else { สร้างบัญชีและเข้าสู่ระบบ }
          </button>
        </form>
        <p class="setup-link">มีบัญชีแล้ว? <a routerLink="/login">เข้าสู่ระบบ</a></p>
      </div>
    </div>
  `,
  styleUrl: '../login/login.scss',
})
export class Setup {
  private auth = inject(AuthService);
  private router = inject(Router);

  username = ''; password = ''; confirmPassword = '';
  error = signal(''); loading = signal(false);

  hasThai(s: string) { return s && /[ก-๙]/.test(s); }

  submit() {
    if (!this.username || !this.password) { this.error.set('กรุณากรอกข้อมูลให้ครบ'); return; }
    if (!/^[a-zA-Z0-9._-]+$/.test(this.username)) { this.error.set('Username ใช้ได้เฉพาะ a-z, 0-9, . _ -'); return; }
    if (this.password.length < 8) { this.error.set('รหัสผ่านต้องมีอย่างน้อย 8 ตัว'); return; }
    if (this.password !== this.confirmPassword) { this.error.set('รหัสผ่านไม่ตรงกัน'); return; }
    this.loading.set(true);
    this.auth.setup(this.username, this.password).subscribe({
      next: () => { this.loading.set(false); this.router.navigate(['/dashboard']); },
      error: (e) => { this.loading.set(false); this.error.set(e.error?.error ?? 'เกิดข้อผิดพลาด'); },
    });
  }
}
