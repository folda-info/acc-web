import { Component, HostListener, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { AuthService } from '../../services/auth.service';
import { ThaiAddressComponent } from '../../shared/thai-address/thai-address.component';
import { BeDatePipe } from '../../shared/be-date.pipe';

interface Company {
  id: string;
  name: string;
  nameEn: string;
  address: string;
  addressLine: string;
  subDistrict: string;
  district: string;
  province: string;
  zipCode: string;
  addressEn: string;
  taxId: string;
  vatId: string;
  branch: string;
  phone: string;
  email: string;
  website: string;
  bankName: string;
  bankBranch: string;
  bankAccountNumber: string;
  bankAccountName: string;
  updatedAt?: string | null;
  updatedByName?: string | null;
}

type Form = Omit<Company, 'id' | 'address' | 'updatedAt' | 'updatedByName'>;

const EMPTY: Form = {
  name: '', nameEn: '',
  addressLine: '', subDistrict: '', district: '', province: '', zipCode: '',
  addressEn: '',
  taxId: '', vatId: '', branch: '',
  phone: '', email: '', website: '',
  bankName: '', bankBranch: '', bankAccountNumber: '', bankAccountName: '',
};

function buildThaiAddress(f: Partial<Form>): string {
  const isBkk = f.province === 'กรุงเทพมหานคร';
  return [
    f.addressLine,
    f.subDistrict ? (isBkk ? 'แขวง' : 'ต.') + f.subDistrict : '',
    f.district    ? (isBkk ? 'เขต'  : 'อ.') + f.district    : '',
    f.province    ? (isBkk ? f.province : 'จ.' + f.province) : '',
    f.zipCode,
  ].filter(Boolean).join(' ');
}

@Component({
  selector: 'app-company-settings',
  imports: [CommonModule, FormsModule, MatSnackBarModule, ThaiAddressComponent, BeDatePipe],
  templateUrl: './company.html',
  styleUrl: './company.scss',
})
export class CompanySettings implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);
  private auth  = inject(AuthService);

  loading = signal(true);
  saving  = signal(false);
  form: Form = { ...EMPTY };
  private saved: Form = { ...EMPTY };
  addrKey = 0;
  lastEdit = signal<{ at: string; by: string | null } | null>(null);

  get canEdit() { return ['ADMIN', 'DIRECTOR'].includes(this.auth.user()?.role ?? ''); }

  ngOnInit() { this.load(); }

  private load() {
    this.api.get<Company | null>('/company').subscribe({
      next: c => {
        this.lastEdit.set(c?.updatedAt ? { at: c.updatedAt, by: c.updatedByName ?? null } : null);
        const f = { ...EMPTY };
        if (c) for (const k of Object.keys(EMPTY) as (keyof Form)[]) f[k] = (c as any)[k] ?? '';
        if (c && !f.addressLine && c.address) f.addressLine = c.address;
        this.form = f;
        this.saved = { ...f };
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  get dirty() {
    return (Object.keys(EMPTY) as (keyof Form)[]).some(k => (this.form[k] ?? '') !== (this.saved[k] ?? ''));
  }

  get address() { return buildThaiAddress(this.form); }
  get branchLabel() { return this.form.branch.trim() || 'สำนักงานใหญ่'; }
  get depositLabel() {
    return this.form.bankAccountNumber.trim()
      ? [this.form.bankName.trim(), this.form.bankAccountNumber.trim()].filter(Boolean).join(' ') : '';
  }

  digits(v: string) { return v.replace(/\D/g, ''); }

  get errors(): Partial<Record<keyof Form, string>> {
    const f = this.form, e: Partial<Record<keyof Form, string>> = {};
    if (!f.name.trim()) e.name = 'กรุณากรอกชื่อบริษัท';
    if (!/^\d{13}$/.test(f.taxId.trim())) e.taxId = 'ต้องเป็นตัวเลข 13 หลัก';
    if (f.vatId.trim() && !/^\d{13}$/.test(f.vatId.trim())) e.vatId = 'ต้องเป็นตัวเลข 13 หลัก';
    if (!this.address) e.addressLine = 'กรุณากรอกที่อยู่';
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'อีเมลไม่ถูกต้อง';
    if (!f.bankName.trim() && f.bankAccountNumber.trim()) e.bankName = 'กรุณากรอกชื่อธนาคาร';
    if (f.bankName.trim() && !f.bankAccountNumber.trim()) e.bankAccountNumber = 'กรุณากรอกเลขบัญชี';
    return e;
  }
  get hasErrors() { return Object.keys(this.errors).length > 0; }

  reset() {
    this.form = { ...this.saved };
    this.addrKey++;
  }

  @HostListener('window:beforeunload', ['$event'])
  onLeave(e: BeforeUnloadEvent) { if (this.dirty) e.preventDefault(); }

  save() {
    if (this.saving() || !this.canEdit) return;
    if (this.hasErrors) { this.snack.open('กรุณาแก้ช่องที่ขึ้นสีแดงก่อนบันทึก', '', { duration: 3000 }); return; }
    this.saving.set(true);
    const payload = { ...this.form, taxId: this.digits(this.form.taxId), vatId: this.digits(this.form.vatId), address: this.address };
    this.api.put<Company>('/company', payload).subscribe({
      next: () => {
        this.saved = { ...this.form };
        this.snack.open('บันทึกข้อมูลบริษัทแล้ว', '', { duration: 2500 });
        this.saving.set(false);
        this.load();
      },
      error: (e) => {
        this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3500 });
        this.saving.set(false);
      },
    });
  }
}
