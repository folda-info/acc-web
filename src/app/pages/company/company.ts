import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';
import { ThaiAddressComponent } from '../../shared/thai-address/thai-address.component';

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
}

function buildThaiAddress(f: Partial<Company>): string {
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
  imports: [CommonModule, FormsModule, MatSnackBarModule, ThaiAddressComponent],
  templateUrl: './company.html',
  styleUrl: './company.scss',
})
export class CompanySettings implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  loading = signal(true);
  saving  = signal(false);

  form: Partial<Company> = {
    name: '', nameEn: '',
    addressLine: '', subDistrict: '', district: '', province: '', zipCode: '',
    addressEn: '',
    taxId: '', vatId: '', branch: '',
    phone: '', email: '', website: '',
    bankName: '', bankBranch: '', bankAccountNumber: '', bankAccountName: '',
  };

  ngOnInit() {
    this.api.get<Company>('/company').subscribe({
      next: c => {
        this.form = {
          name: c.name ?? '', nameEn: c.nameEn ?? '',
          addressLine: c.addressLine ?? c.address ?? '',
          subDistrict: c.subDistrict ?? '', district: c.district ?? '',
          province: c.province ?? '', zipCode: c.zipCode ?? '',
          addressEn: c.addressEn ?? '',
          taxId: c.taxId ?? '', vatId: c.vatId ?? '', branch: c.branch ?? '',
          phone: c.phone ?? '', email: c.email ?? '', website: c.website ?? '',
        };
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  save() {
    if (this.saving()) return;
    this.saving.set(true);
    const payload = { ...this.form, address: buildThaiAddress(this.form) };
    this.api.put<Company>('/company', payload).subscribe({
      next: () => {
        this.snack.open('บันทึกข้อมูลบริษัทแล้ว', '', { duration: 2500 });
        this.saving.set(false);
      },
      error: () => {
        this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 });
        this.saving.set(false);
      },
    });
  }
}
