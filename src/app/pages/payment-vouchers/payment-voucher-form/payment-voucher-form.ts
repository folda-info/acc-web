import { Component, inject, OnInit, signal, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../../services/api.service';
import { ConfirmDialogComponent } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { ymd } from '../../../shared/be';
import { DatePickerComponent } from '../../../shared/date-picker/date-picker.component';

interface Payee { id: string; name: string; taxId?: string; address?: string; whtType?: string; }
interface PVLine { description: string; amount: number; whtRate?: number | null; whtAmount?: number | null; }

function emptyForm() {
  return {
    payeeId: '', payeeName: '', payeeTaxId: '', payeeAddress: '', payeeWhtType: '3',
    description: '', amount: 0,
    vatRate: null as number | null, vatAmount: null as number | null,
    whtRate: null as number | null, whtAmount: null as number | null,
    whtDocNumber: '', netAmount: 0, paymentDate: ymd(),
    paymentMethod: 'TRANSFER', bankRef: '', bankFee: null as number | null, status: 'DRAFT',
    expenseCategory: '',
    lines: [] as PVLine[],
  };
}

@Component({
  selector: 'app-payment-voucher-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule, ConfirmDialogComponent, DatePickerComponent],
  templateUrl: './payment-voucher-form.html',
  styleUrl: './payment-voucher-form.scss',
})
export class PaymentVoucherFormPage implements OnInit {
  private api = inject(ApiService);
  private snack = inject(MatSnackBar);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private cdr = inject(ChangeDetectorRef);

  payees = signal<Payee[]>([]);
  loading = signal(false);
  saving = signal(false);
  editId = signal<string | null>(null);
  pvNumber = signal('');
  isPaid = signal(false);
  isVoid = signal(false);
  hasWht = signal(false);
  confirmPayOpen = signal(false);
  confirmDeleteOpen = signal(false);
  confirmVoidOpen = signal(false);
  keepFee = false;

  get totalOut() { return +((this.form.netAmount || 0) + (this.form.bankFee || 0)).toFixed(2); }

  form = emptyForm();

  readonly methods = [
    { value: 'TRANSFER', label: 'โอนเงิน' },
    { value: 'CASH',     label: 'เงินสด' },
  ];
  readonly expenseCategories = [
    'ค่าจ้างแรงงาน',
    'ค่าบริการวิชาชีพ',
    'ค่าเช่า',
    'ค่าสาธารณูปโภค',
    'ค่าวัสดุสำนักงาน',
    'อื่นๆ',
  ];
  readonly whtRates = [null, 1, 1.5, 3, 5, 10, 15];
  readonly whtTypes = [
    { value: '3',  label: 'ภ.ง.ด.3' },
    { value: '53', label: 'ภ.ง.ด.53' },
  ];

  get isEdit() { return !!this.editId(); }

  ngOnInit() {
    this.loadPayees();
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.editId.set(id);
      this.loadPv(id);
    } else {
      const copy = this.router.getCurrentNavigation()?.extras?.state?.['copyFrom']
        ?? history.state?.copyFrom;
      if (copy) {
        this.form = { ...copy, status: 'DRAFT', whtDocNumber: '' };
      } else {
        this.addLine();
      }
    }
  }

  loadPayees() {
    this.api.get<Payee[]>('/payees').subscribe({ next: list => this.payees.set(list) });
  }

  loadPv(id: string) {
    this.loading.set(true);
    this.api.get<any>(`/payment-vouchers/${id}`).subscribe({
      next: (pv) => {
        this.form = {
          payeeId: pv.payeeId ?? '', payeeName: pv.payeeName, payeeTaxId: pv.payeeTaxId ?? '',
          payeeAddress: pv.payeeAddress ?? '', payeeWhtType: pv.payeeWhtType ?? '3',
          description: pv.description ?? '', amount: +pv.amount,
          vatRate: pv.vatRate ? +pv.vatRate : null, vatAmount: pv.vatAmount ? +pv.vatAmount : null,
          whtRate: pv.whtRate ? +pv.whtRate : null, whtAmount: pv.whtAmount ? +pv.whtAmount : null,
          whtDocNumber: pv.whtDocNumber ?? '', netAmount: +pv.netAmount,
          paymentDate: pv.paymentDate?.split('T')[0] ?? ymd(),
          paymentMethod: pv.paymentMethod, bankRef: pv.bankRef ?? '', bankFee: pv.bankFee ? +pv.bankFee : null, status: pv.status,
          expenseCategory: pv.expenseCategory ?? '',
          lines: (pv.lines ?? []).map((l: any) => ({
            description: l.description, amount: +l.amount,
            whtRate: l.whtRate ? +l.whtRate : null, whtAmount: l.whtAmount ? +l.whtAmount : null,
          })),
        };
        this.pvNumber.set(pv.pvNumber);
        this.isPaid.set(pv.status === 'PAID');
        this.isVoid.set(pv.status === 'VOID');
        this.hasWht.set(!!pv.whtAmount);
        this.savedSnap = JSON.stringify(this.form);
        this.loading.set(false);
      },
      error: () => { this.loading.set(false); this.snack.open('โหลดข้อมูลไม่ได้', '', { duration: 3000 }); this.back(); },
    });
  }

  selectPayee(id: string) {
    if (!id) { this.form.payeeName = ''; this.form.payeeTaxId = ''; this.form.payeeAddress = ''; this.form.payeeWhtType = '3'; return; }
    const p = this.payees().find(x => x.id === id);
    if (!p) return;
    this.form.payeeName = p.name;
    this.form.payeeTaxId = p.taxId ?? '';
    this.form.payeeAddress = p.address ?? '';
    this.form.payeeWhtType = p.whtType ?? '3';
    this.cdr.markForCheck();
  }

  addLine() {
    this.form.lines.push({ description: '', amount: 0, whtRate: null, whtAmount: null });
  }

  removeLine(i: number) {
    this.form.lines.splice(i, 1);
    this.calcTotals();
  }

  calcLineWht(i: number) {
    const l = this.form.lines[i];
    l.whtAmount = l.whtRate ? +(l.amount * l.whtRate / 100).toFixed(2) : null;
    this.calcTotals();
  }

  calcTotals() {
    if (this.form.lines.length > 0) {
      this.form.amount = +this.form.lines.reduce((s, l) => s + (l.amount || 0), 0).toFixed(2);
      const totalWht = this.form.lines.reduce((s, l) => s + (l.whtAmount || 0), 0);
      this.form.whtAmount = totalWht > 0 ? +totalWht.toFixed(2) : null;
    } else if (this.form.whtRate) {
      this.form.whtAmount = +(this.form.amount * this.form.whtRate / 100).toFixed(2);
    }
    this.form.vatAmount = this.form.vatRate ? +(this.form.amount * this.form.vatRate / 100).toFixed(2) : null;
    this.form.netAmount = +(this.form.amount + (this.form.vatAmount || 0) - (this.form.whtAmount || 0)).toFixed(2);
  }

  calcSimpleWht() {
    this.form.whtAmount = this.form.whtRate ? +(this.form.amount * this.form.whtRate / 100).toFixed(2) : null;
    this.form.vatAmount = this.form.vatRate ? +(this.form.amount * this.form.vatRate / 100).toFixed(2) : null;
    this.form.netAmount = +(this.form.amount + (this.form.vatAmount || 0) - (this.form.whtAmount || 0)).toFixed(2);
  }

  calcVat() {
    this.form.vatAmount = this.form.vatRate ? +(this.form.amount * this.form.vatRate / 100).toFixed(2) : null;
    this.form.netAmount = +(this.form.amount + (this.form.vatAmount || 0) - (this.form.whtAmount || 0)).toFixed(2);
  }

  save() {
    if (!this.form.payeeName) { this.snack.open('กรุณากรอกชื่อผู้รับเงิน', '', { duration: 3000 }); return; }
    if (!this.form.expenseCategory) { this.snack.open('กรุณาเลือกหมวดค่าใช้จ่าย', '', { duration: 3000 }); return; }
    this.saving.set(true);
    const id = this.editId();
    const payload = { ...this.form, lines: this.form.lines.length > 0 ? this.form.lines : undefined };
    const req = id ? this.api.put(`/payment-vouchers/${id}`, payload) : this.api.post<any>('/payment-vouchers', payload);
    req.subscribe({
      next: (pv: any) => {
        this.saving.set(false);
        this.snack.open(id ? 'บันทึกแล้ว' : 'สร้างแล้ว', '', { duration: 2500 });
        if (!id && pv?.id) {
          this.router.navigate(['/payment-vouchers', pv.id, 'edit'], { replaceUrl: true });
        } else if (id) {
          this.loadPv(id);
        }
      },
      error: (e) => { this.saving.set(false); this.snack.open(e.error?.error ?? 'เกิดข้อผิดพลาด', '', { duration: 3000 }); },
    });
  }

  private savedSnap = '';
  get dirty() { return !!this.editId() && this.savedSnap !== '' && JSON.stringify(this.form) !== this.savedSnap; }

  pay() {
    const id = this.editId();
    if (!id || this.saving()) return;
    if (this.dirty) {
      this.confirmPayOpen.set(false);
      this.snack.open('มีการแก้ไขที่ยังไม่บันทึก กด "บันทึก" ก่อนจ่ายเงิน', '', { duration: 3500 });
      return;
    }
    this.saving.set(true);
    this.api.patch(`/payment-vouchers/${id}/pay`, {}).subscribe({
      next: () => { this.saving.set(false); this.confirmPayOpen.set(false); this.snack.open('บันทึกการจ่ายแล้ว', '', { duration: 2500 }); this.loadPv(id); },
      error: (e) => { this.saving.set(false); this.confirmPayOpen.set(false); this.snack.open(e.error?.error ?? 'ผิดพลาด', '', { duration: 3000 }); },
    });
  }

  deletePv() {
    const id = this.editId();
    if (!id) return;
    this.api.delete(`/payment-vouchers/${id}`).subscribe({
      next: () => { this.confirmDeleteOpen.set(false); this.snack.open('ลบแล้ว', '', { duration: 2500 }); this.back(); },
      error: (e) => { this.confirmDeleteOpen.set(false); this.snack.open(e.error?.error ?? 'ลบไม่ได้', '', { duration: 3000 }); },
    });
  }

  openPdf() {
    const id = this.editId();
    if (!id) return;
    this.api.getBlob(`/payment-vouchers/${id}/pdf`).subscribe(blob => {
      window.open(URL.createObjectURL(blob), '_blank');
    });
  }

  copyPv() {
    this.router.navigate(['/payment-vouchers/new'], {
      state: { copyFrom: { ...this.form, lines: [...this.form.lines] } },
    });
  }

  voidPv() {
    const id = this.editId();
    if (!id) return;
    this.api.patch(`/payment-vouchers/${id}/void`, { keepFee: this.keepFee }).subscribe({
      next: () => { this.confirmVoidOpen.set(false); this.keepFee = false; this.snack.open('ยกเลิกการจ่ายแล้ว', '', { duration: 2500 }); this.loadPv(id); },
      error: (e) => { this.confirmVoidOpen.set(false); this.snack.open(e.error?.error ?? 'ผิดพลาด', '', { duration: 3000 }); },
    });
  }

  openWhtCert() {
    const id = this.editId();
    if (!id) return;
    this.api.getBlob(`/payment-vouchers/${id}/wht-cert`).subscribe(blob => {
      window.open(URL.createObjectURL(blob), '_blank');
    });
  }

  back() { this.router.navigate(['/payment-vouchers']); }

  fmtMoney(n: number) { return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2 }); }
}
