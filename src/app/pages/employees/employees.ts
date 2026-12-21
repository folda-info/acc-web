import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { ApiService } from '../../services/api.service';
import { ThaiAddressComponent } from '../../shared/thai-address/thai-address.component';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { DatePickerComponent } from '../../shared/date-picker/date-picker.component';

export interface Employee {
  id: string;
  userId?: string;
  prefix: string;
  firstName: string;
  lastName: string;
  position: string;
  department: string;
  employmentType: string;
  startDate: string;
  endDate: string;
  nationalId: string;
  birthDate: string;
  addressLine: string;
  subDistrict: string;
  district: string;
  province: string;
  zipCode: string;
  phone: string;
  email: string;
  bankName: string;
  bankAccount: string;
  bankAccountName: string;
  salary: number | null;
  signatureImage: string | null;
  isActive: boolean;
  createdAt: string;
}

interface LookupItem { id: string; category: string; label: string; }

interface UserAccount { id: string; username: string; name: string; role: string; employeeId: string | null; }
function emptyUserForm() { return { username: '', password: '', confirmPassword: '', role: 'STAFF' }; }

function emptyForm(): Partial<Employee> {
  return {
    prefix: '', firstName: '', lastName: '', position: '', department: '',
    employmentType: '',
    phone: '', email: '',
    bankName: '', bankAccount: '', bankAccountName: '',
    startDate: '', endDate: '', nationalId: '', birthDate: '',
    addressLine: '', subDistrict: '', district: '', province: '', zipCode: '',
    salary: null,
    isActive: true,
  };
}

@Component({
  selector: 'app-employees',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ThaiAddressComponent, ConfirmDialogComponent, DatePickerComponent],
  templateUrl: './employees.html',
  styleUrl: './employees.scss',
})
export class EmployeesPage implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  loading          = signal(true);
  saving           = signal(false);
  savingUser       = signal(false);
  savingSignature  = signal(false);
  employees = signal<Employee[]>([]);
  users     = signal<UserAccount[]>([]);
  panelOpen   = signal(false);
  panelView   = signal<'form' | 'user'>('form');
  editId          = signal<string | null>(null);
  showUserCreate    = signal(false);
  confirmDeleteUser = signal(false);
  pendingRole       = signal('');

  form:     Partial<Employee> = emptyForm();
  userForm  = emptyUserForm();
  newPass   = '';
  confirmNewPass = '';

  positions:       string[] = [];
  departments:     string[] = [];
  employmentTypes: string[] = [];
  banks:           string[] = [];

  currentEmployee = computed(() => this.employees().find(e => e.id === this.editId()) ?? null);
  linkedUser      = computed(() => {
    const e = this.currentEmployee();
    return e ? (this.users().find(u => u.employeeId === e.id) ?? null) : null;
  });

  ngOnInit() {
    forkJoin({
      employees: this.api.get<Employee[]>('/employees'),
      lookups:   this.api.get<LookupItem[]>('/lookups'),
      users:     this.api.get<UserAccount[]>('/auth/users'),
    }).subscribe({
      next: ({ employees, lookups, users }) => {
        this.employees.set(employees);
        this.users.set(users);
        this.positions       = lookups.filter(l => l.category === 'position').map(l => l.label);
        this.departments     = lookups.filter(l => l.category === 'department').map(l => l.label);
        this.employmentTypes = lookups.filter(l => l.category === 'employmentType').map(l => l.label);
        this.banks           = lookups.filter(l => l.category === 'bank').map(l => l.label);
        if (this.employmentTypes.length) this.form.employmentType = this.employmentTypes[this.employmentTypes.length - 1];
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  load() {
    this.api.get<Employee[]>('/employees').subscribe({
      next: list => this.employees.set(list),
    });
  }

  openCreate() {
    this.editId.set(null);
    this.panelView.set('form');
    this.form = {
      ...emptyForm(),
      employmentType: this.employmentTypes.at(-1) ?? '',
    };
    this.panelOpen.set(true);
  }

  openEdit(e: Employee) {
    this.editId.set(e.id);
    this.panelView.set('form');
    this.showUserCreate.set(false);
    this.form = {
      prefix: e.prefix ?? '',
      firstName: e.firstName, lastName: e.lastName,
      position: e.position ?? '', department: e.department ?? '',
      employmentType: e.employmentType,
      startDate: e.startDate ? e.startDate.substring(0, 10) : '',
      endDate:   e.endDate   ? e.endDate.substring(0, 10)   : '',
      birthDate: e.birthDate ? e.birthDate.substring(0, 10) : '',
      nationalId: e.nationalId ?? '',
      phone: e.phone ?? '', email: e.email ?? '',
      bankName: e.bankName ?? '', bankAccount: e.bankAccount ?? '', bankAccountName: e.bankAccountName ?? '',
      addressLine: e.addressLine ?? '', subDistrict: e.subDistrict ?? '',
      district: e.district ?? '', province: e.province ?? '', zipCode: e.zipCode ?? '',
      salary: e.salary,
      isActive: e.isActive,
    };
    this.panelOpen.set(true);
  }

  closePanel() { this.panelOpen.set(false); this.panelView.set('form'); this.confirmDeleteUser.set(false); }

  private auth = inject(AuthService);
  get canManage() { return ['ADMIN', 'DIRECTOR'].includes(this.auth.user()?.role ?? ''); }
  get isAdmin() { return this.auth.user()?.role === 'ADMIN'; }
  get canSeePrivate() { return this.canManage || this.isOwn; }
  get isOwn() {
    const me = this.auth.user()?.id;
    return !!me && !!this.editId() && this.users().some(u => u.id === me && u.employeeId === this.editId());
  }

  get ownerName() {
    const f = this.form;
    return `${f.prefix ?? ''}${f.firstName ?? ''} ${f.lastName ?? ''}`.trim();
  }

  private normName(v: string) {
    return v.replace(/^(นางสาว|น\.ส\.|นาง|นาย|ด\.ช\.|ด\.ญ\.|mrs\.?|mr\.?|ms\.?|miss)\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  get accountNotOwner() {
    const n = (this.form.bankAccountName ?? '').trim();
    return !!n && !!this.form.firstName && this.normName(n) !== this.normName(this.ownerName);
  }

  get bankError(): string {
    const name = (this.form.bankName ?? '').trim(), acc = (this.form.bankAccount ?? '').trim();
    if (name && !acc) return 'กรุณากรอกเลขบัญชี';
    if (!name && acc) return 'กรุณาเลือกธนาคาร';
    return '';
  }

  save() {
    if (this.saving()) return;
    if (this.bankError) { this.snack.open(this.bankError, '', { duration: 3000 }); return; }
    this.saving.set(true);
    const id = this.editId();
    const hasAcc = !!(this.form.bankAccount ?? '').trim();
    const payload = {
      ...this.form,
      bankAccountName: hasAcc ? ((this.form.bankAccountName ?? '').trim() || this.ownerName) : '',
      startDate: this.form.startDate || null,
      endDate:   this.form.endDate   || null,
    };
    const req = id
      ? this.api.put<Employee>(`/employees/${id}`, payload)
      : this.api.post<Employee>('/employees', payload);
    req.subscribe({
      next: () => {
        this.snack.open(id ? 'บันทึกแล้ว' : 'เพิ่มบุคลากรแล้ว', '', { duration: 2500 });
        this.saving.set(false);
        this.panelOpen.set(false);
        this.load();
      },
      error: (e) => {
        this.snack.open(e?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
        this.saving.set(false);
      },
    });
  }

  openUserView() {
    this.panelView.set('user');
    this.newPass = '';
    this.confirmNewPass = '';
    const u = this.linkedUser();
    if (u) {
      this.pendingRole.set(u.role);
    } else {
      this.userForm = emptyUserForm();
      this.showUserCreate.set(true);
    }
  }

  startUserCreate() {
    this.userForm = emptyUserForm();
    this.showUserCreate.set(true);
  }

  createUserForEmployee() {
    if (this.savingUser()) return;
    const e = this.currentEmployee();
    if (!e) return;
    if (!/^[a-zA-Z0-9._-]+$/.test(this.userForm.username)) {
      this.snack.open('Username ใช้ได้เฉพาะ a-z, 0-9, . _ -', '', { duration: 3000 }); return;
    }
    if (this.userForm.password !== this.userForm.confirmPassword) {
      this.snack.open('รหัสผ่านไม่ตรงกัน', '', { duration: 3000 }); return;
    }
    this.savingUser.set(true);
    const { confirmPassword: _, ...payload } = this.userForm;
    this.api.post<UserAccount>('/auth/users', { ...payload, employeeId: e.id }).subscribe({
      next: (u) => {
        this.users.update(list => [...list, u]);
        this.showUserCreate.set(false);
        this.savingUser.set(false);
        this.snack.open('สร้างบัญชีแล้ว', '', { duration: 2500 });
      },
      error: (err) => {
        this.snack.open(err?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
        this.savingUser.set(false);
      },
    });
  }

  saveUser() {
    const u = this.linkedUser();
    if (!u || this.savingUser()) return;
    if (this.newPass && this.newPass !== this.confirmNewPass) {
      this.snack.open('รหัสผ่านไม่ตรงกัน', '', { duration: 3000 }); return;
    }
    const patch: any = {};
    if (this.pendingRole() !== u.role) patch.role = this.pendingRole();
    if (this.newPass) patch.password = this.newPass;
    if (!Object.keys(patch).length) { this.panelView.set('form'); return; }
    this.savingUser.set(true);
    this.api.put<UserAccount>(`/auth/users/${u.id}`, patch).subscribe({
      next: (updated) => {
        this.users.update(list => list.map(x => x.id === updated.id ? updated : x));
        this.newPass = '';
        this.confirmNewPass = '';
        this.savingUser.set(false);
        this.snack.open('บันทึกแล้ว', '', { duration: 2500 });
        this.panelView.set('form');
      },
      error: (err) => {
        this.snack.open(err?.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 });
        this.savingUser.set(false);
      },
    });
  }

  onSignatureFile(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { this.snack.open('กรุณาเลือกไฟล์รูปภาพ', '', { duration: 3000 }); return; }
    if (file.size > 500 * 1024) { this.snack.open('ไฟล์ต้องไม่เกิน 500KB', '', { duration: 3000 }); return; }
    const id = this.editId();
    if (!id) return;
    const reader = new FileReader();
    reader.onload = () => {
      this.savingSignature.set(true);
      this.api.put<Employee>(`/employees/${id}`, { signatureImage: reader.result as string }).subscribe({
        next: (updated) => {
          this.employees.update(list => list.map(e => e.id === id ? updated : e));
          this.savingSignature.set(false);
          this.snack.open('บันทึกลายเซ็นแล้ว', '', { duration: 2500 });
        },
        error: () => { this.savingSignature.set(false); this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }); },
      });
    };
    reader.readAsDataURL(file);
  }

  deleteSignature() {
    const id = this.editId();
    if (!id) return;
    this.savingSignature.set(true);
    this.api.put<Employee>(`/employees/${id}`, { signatureImage: null }).subscribe({
      next: (updated) => {
        this.employees.update(list => list.map(e => e.id === id ? updated : e));
        this.savingSignature.set(false);
        this.snack.open('ลบลายเซ็นแล้ว', '', { duration: 2500 });
      },
      error: () => { this.savingSignature.set(false); this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }); },
    });
  }

  deleteUser() {
    const u = this.linkedUser();
    if (!u) return;
    this.api.delete(`/auth/users/${u.id}`).subscribe({
      next: () => {
        this.users.update(list => list.filter(x => x.id !== u.id));
        this.confirmDeleteUser.set(false);
        this.snack.open('ลบบัญชีแล้ว', '', { duration: 2500 });
      },
    });
  }

  hasThai(s: string) { return /[ก-๙]/.test(s); }

  fmtSalary(n: number | null) {
    if (!n) return '—';
    return new Intl.NumberFormat('th-TH').format(n);
  }

  fmtDate(s: string) {
    if (!s) return '—';
    return new Date(s).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
  }
}
