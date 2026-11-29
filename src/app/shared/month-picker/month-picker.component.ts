import { Component, forwardRef, HostListener, ElementRef, inject, Input } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';

const MONTHS_TH = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];

@Component({
  selector: 'app-month-picker',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './month-picker.component.html',
  styleUrl: './month-picker.component.scss',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MonthPickerComponent), multi: true }],
})
export class MonthPickerComponent implements ControlValueAccessor {
  private el = inject(ElementRef);

  @Input() placeholder = 'เดือน/ปี';
  @Input() name = '';

  value = '';
  isOpen = false;
  disabled = false;
  viewYear = new Date().getFullYear();

  popupTop  = 0;
  popupLeft = 0;
  popupMinW = 0;

  readonly months = MONTHS_TH;

  get displayValue(): string {
    if (!this.value) return '';
    const [y, m] = this.value.split('-');
    return `${MONTHS_TH[+m - 1]} ${+y + 543}`;
  }

  isSelected(i: number): boolean {
    if (!this.value) return false;
    const [y, m] = this.value.split('-');
    return +y === this.viewYear && +m === i + 1;
  }

  isCurrentMonth(i: number): boolean {
    const now = new Date();
    return now.getFullYear() === this.viewYear && now.getMonth() === i;
  }

  toggle() {
    if (this.disabled) return;
    if (this.isOpen) { this.isOpen = false; return; }

    if (this.value) this.viewYear = +this.value.split('-')[0];

    const rect = this.el.nativeElement.querySelector('.mp-trigger').getBoundingClientRect();
    const popupH = 220;
    this.popupLeft = rect.left;
    this.popupMinW = Math.max(rect.width, 220);
    const flipUp   = window.innerHeight - rect.bottom < popupH;
    this.popupTop  = flipUp ? rect.top - popupH - 4 : rect.bottom + 4;
    this.isOpen = true;
  }

  selectMonth(i: number) {
    this.value = `${this.viewYear}-${String(i + 1).padStart(2, '0')}`;
    this.onChange(this.value);
    this.onTouched();
    this.isOpen = false;
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent) {
    if (!this.el.nativeElement.contains(e.target)) this.isOpen = false;
  }

  onChange  = (_: string) => {};
  onTouched = () => {};

  writeValue(v: string) {
    this.value = v ?? '';
    if (v) this.viewYear = +v.split('-')[0];
  }
  registerOnChange(fn: any)   { this.onChange = fn; }
  registerOnTouched(fn: any)  { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled = d; }
}
