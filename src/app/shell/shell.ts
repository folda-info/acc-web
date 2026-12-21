import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../services/auth.service';
import { ConfirmDialogComponent } from '../shared/confirm-dialog/confirm-dialog.component';

const ROLE_LABELS: Record<string, string> = { ADMIN: 'Admin', DIRECTOR: 'กรรมการ', STAFF: 'พนักงาน', VIEWER: 'ดูอย่างเดียว' };

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, CommonModule, FormsModule, ConfirmDialogComponent],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class ShellComponent implements OnInit {
  private auth = inject(AuthService);
  private router = inject(Router);

  user = this.auth.user;
  menuOpen  = signal(false);
  showSwitch   = false;
  switching    = false;
  confirmLogout = false;
  switchError = '';
  switchForm = { username: '', password: '' };

  readonly icons: Record<string, string> = {
    home:       'M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2zM9 22V12h6v10',
    file:       'M6 2a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zM14 2v6h6',
    clip:       'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2',
    receipt:    'M5 2h14v20l-2.5-1.5L14 22l-2.5-1.5L9 22l-2.5-1.5L4 22zM8 10h8M8 14h5',
    dollar:     'M12 1v22M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6',
    percent:    'M19 5L5 19M5 7a2 2 0 100-4 2 2 0 000 4zM19 21a2 2 0 100-4 2 2 0 000 4z',
    chart:      'M18 20V10M12 20V4M6 20v-6',
    building:   'M2 21h20M4 21V7a1 1 0 011-1h14a1 1 0 011 1v14M9 21v-5h6v5',
    users:      'M9 11a3 3 0 100-6 3 3 0 000 6zM3 21v-1a6 6 0 0112 0v1M18 8a3 3 0 110 6M22 21v-1a4 4 0 00-4-4',
    user:       'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21v-2a7 7 0 0114 0v2',
    doclines:   'M6 2a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V4a2 2 0 00-2-2H6zM8 8h8M8 12h8M8 16h4',
    list:       'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    briefcase:  'M20 7H4a2 2 0 00-2 2v10a2 2 0 002 2h16a2 2 0 002-2V9a2 2 0 00-2-2zM16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2',
    upload:     'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12',
    contract:   'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2M9 12h6M9 16h4',
    pv:         'M9 14l2 2 4-4M5 3a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V7l-4-4H5z',
    payee:      'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zM8 11c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  };

  navGroups = [
    {
      section: null as string | null,
      items: [{ label: 'ภาพรวม', path: '/dashboard', icon: 'home' }],
    },
    {
      section: 'เอกสาร',
      items: [
        { label: 'ใบเสนอราคา',     path: '/documents/quotations',    icon: 'clip' },
        { label: 'ใบแจ้งหนี้ / วางบิล', path: '/documents/billing-notes', icon: 'doclines' },
        { label: 'หนังสือส่งมอบงาน', path: '/documents/delivery-notes', icon: 'doclines' },
        { label: 'ใบกำกับภาษี',    path: '/documents/tax-invoices',  icon: 'file' },
        { label: 'ใบเสร็จรับเงิน', path: '/documents/receipts',      icon: 'receipt' },
      ],
    },
    {
      section: 'สัญญา / จ่าย',
      items: [
        { label: 'สัญญา (Contract)', path: '/contracts',        icon: 'contract' },
        { label: 'ใบสำคัญจ่าย (PV)', path: '/payment-vouchers', icon: 'pv' },
        { label: 'ผู้รับเงิน (Payee)', path: '/payees',           icon: 'payee' },
      ],
    },
    {
      section: 'Cash Flow',
      items: [
        { label: 'รายรับ-รายจ่าย',  path: '/cashflow',        icon: 'dollar' },
        { label: 'กำไร-ขาดทุน P&L', path: '/cashflow/pnl',    icon: 'chart' },
        { label: 'นำเข้าข้อมูล',    path: '/cashflow/import', icon: 'upload' },
      ],
    },
    {
      section: 'รายงานภาษี',
      items: [
        { label: 'VAT / ภ.พ.30',      path: '/vat',                    icon: 'percent' },
        { label: '50 ทวิ รับ',        path: '/documents/wht',          icon: 'doclines' },
        { label: '50 ทวิ รับ (CSV)',  path: '/cashflow/wht-received',  icon: 'doclines' },
        { label: 'ภ.ง.ด.3/53 WHT',   path: '/cashflow/wht',           icon: 'percent' },
      ],
    },
    {
      section: 'ข้อมูล',
      items: [
        { label: 'ลูกค้า',   path: '/customers', icon: 'users' },
        { label: 'บุคลากร',  path: '/employees', icon: 'users' },
      ],
    },
    {
      section: 'ตั้งค่า',
      items: [
        { label: 'ข้อมูลบริษัท', path: '/settings/company', icon: 'building' },
      ],
    },
  ];

  roleLabel(role: string) { return ROLE_LABELS[role] ?? role; }

  ngOnInit() {
    if (!this.user()) {
      this.auth.me().subscribe({ error: () => this.router.navigate(['/login']) });
    }
  }

  toggleMenu() { this.menuOpen.update(v => !v); }
  closeMenu()  { this.menuOpen.set(false); }

  startLogout()  { this.confirmLogout = true; }
  cancelLogout() { this.confirmLogout = false; }

  logout() {
    this.confirmLogout = false;
    this.auth.logout();
    this.router.navigate(['/login'], { replaceUrl: true });
  }

  toggleSwitch() {
    this.showSwitch = !this.showSwitch;
    this.switchForm = { username: '', password: '' };
    this.switchError = '';
  }

  doSwitch() {
    const { username, password } = this.switchForm;
    if (!username || !password) { this.switchError = 'กรุณากรอกข้อมูลให้ครบ'; return; }
    this.switching = true;
    this.switchError = '';
    this.auth.login(username, password).subscribe({
      next: () => { this.switching = false; this.showSwitch = false; this.switchForm = { username: '', password: '' }; },
      error: () => { this.switching = false; this.switchError = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง'; },
    });
  }
}
