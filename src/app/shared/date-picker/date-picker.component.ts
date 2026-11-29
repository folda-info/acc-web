import { Component, forwardRef, HostListener, ElementRef, inject, Input } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CommonModule } from '@angular/common';

const MONTHS_TH = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const DAY_HEADERS = ['อา','จ','อ','พ','พฤ','ศ','ส'];

interface CalCell { day: number | null; today: boolean; selected: boolean; otherMonth: boolean; }

@Component({
  selector: 'app-date-picker',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './date-picker.component.html',
  styleUrl: './date-picker.component.scss',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DatePickerComponent), multi: true }],
})
export class DatePickerComponent implements ControlValueAccessor {
  private el = inject(ElementRef);

  @Input() placeholder = 'วว/ดด/ปปปป';
  @Input() name = '';

  value = '';
  isOpen = false;
  disabled = false;
  viewYear = new Date().getFullYear();
  viewMonth = new Date().getMonth();

  popupTop  = 0;
  popupLeft = 0;
  popupMinW = 0;
  flipUp    = false;

  readonly dayHeaders = DAY_HEADERS;
  readonly months = MONTHS_TH;

  get displayValue(): string {
    if (!this.value) return '';
    const p = this.value.split('-');
    if (p.length !== 3) return this.value;
    return `${p[2]}/${p[1]}/${+p[0] + 543}`;
  }

  get headerLabel(): string {
    return `${MONTHS_TH[this.viewMonth]} ${this.viewYear + 543}`;
  }

  get calendarCells(): CalCell[] {
    const firstDay = new Date(this.viewYear, this.viewMonth, 1).getDay();
    const daysInMonth = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth()+1)}-${pad(today.getDate())}`;
    const cells: CalCell[] = [];

    for (let i = 0; i < firstDay; i++)
      cells.push({ day: null, today: false, selected: false, otherMonth: true });

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${this.viewYear}-${pad(this.viewMonth+1)}-${pad(d)}`;
      cells.push({ day: d, today: dateStr === todayStr, selected: dateStr === this.value, otherMonth: false });
    }

    while (cells.length % 7 !== 0)
      cells.push({ day: null, today: false, selected: false, otherMonth: true });

    return cells;
  }

  toggle() {
    if (this.disabled) return;
    if (this.isOpen) { this.isOpen = false; return; }

    if (this.value) {
      const p = this.value.split('-');
      this.viewYear  = +p[0];
      this.viewMonth = +p[1] - 1;
    }

    const rect = this.el.nativeElement.querySelector('.dp-trigger').getBoundingClientRect();
    const popupH = 300;
    this.popupLeft = rect.left;
    this.popupMinW = Math.max(rect.width, 260);
    this.flipUp    = window.innerHeight - rect.bottom < popupH;
    this.popupTop  = this.flipUp ? rect.top - popupH - 4 : rect.bottom + 4;
    this.isOpen = true;
  }

  prevMonth() {
    if (this.viewMonth === 0) { this.viewMonth = 11; this.viewYear--; }
    else this.viewMonth--;
  }

  nextMonth() {
    if (this.viewMonth === 11) { this.viewMonth = 0; this.viewYear++; }
    else this.viewMonth++;
  }

  selectDay(cell: CalCell) {
    if (!cell.day || cell.otherMonth) return;
    this.value = `${this.viewYear}-${pad(this.viewMonth+1)}-${pad(cell.day)}`;
    this.onChange(this.value);
    this.onTouched();
    this.isOpen = false;
  }

  selectToday() {
    const t = new Date();
    this.value = `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`;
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
    if (v) {
      const p = v.split('-');
      if (p.length === 3) { this.viewYear = +p[0]; this.viewMonth = +p[1] - 1; }
    }
  }
  registerOnChange(fn: any)   { this.onChange = fn; }
  registerOnTouched(fn: any)  { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled = d; }
}

function pad(n: number): string { return String(n).padStart(2, '0'); }
