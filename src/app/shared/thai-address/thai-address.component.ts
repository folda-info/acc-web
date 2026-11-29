import {
  Component, Input, Output, EventEmitter, OnInit, OnChanges,
  SimpleChanges, signal, HostListener, ElementRef, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';

type Row = [string, string, string, string]; // [province, district, subDistrict, zipCode]

let cache: Row[] | null = null;
async function loadRows(): Promise<Row[]> {
  if (cache) return cache;
  const m = await import('./thai-addresses');
  cache = m.thaiAddresses as Row[];
  return cache;
}

function unique(arr: string[]): string[] {
  return [...new Set(arr)].sort((a, b) => a.localeCompare(b, 'th'));
}

@Component({
  selector: 'app-thai-address',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './thai-address.component.html',
  styleUrl: './thai-address.component.scss',
})
export class ThaiAddressComponent implements OnInit, OnChanges {
  @Input() province    = '';
  @Input() district    = '';
  @Input() subDistrict = '';
  @Input() zipCode     = '';

  @Output() provinceChange    = new EventEmitter<string>();
  @Output() districtChange    = new EventEmitter<string>();
  @Output() subDistrictChange = new EventEmitter<string>();
  @Output() zipCodeChange     = new EventEmitter<string>();

  private el   = inject(ElementRef);
  private rows: Row[] = [];

  loaded       = signal(false);
  provinces    = signal<string[]>([]);
  districts    = signal<string[]>([]);
  subDistricts = signal<string[]>([]);
  openIdx      = signal(-1);        // 0=province 1=district 2=subDistrict
  searches     = ['', '', ''];

  async ngOnInit() {
    this.rows = await loadRows();
    this.provinces.set(unique(this.rows.map(r => r[0])));
    this.refreshCascade();
    this.loaded.set(true);
  }

  ngOnChanges(changes: SimpleChanges) {
    if (!this.loaded()) return;
    if (changes['province']) this.refreshCascade();
    else if (changes['district']) this.refreshSubDistricts();
  }

  private refreshCascade() {
    this.districts.set(this.province
      ? unique(this.rows.filter(r => r[0] === this.province).map(r => r[1]))
      : []);
    this.refreshSubDistricts();
  }

  private refreshSubDistricts() {
    this.subDistricts.set(this.province && this.district
      ? unique(this.rows.filter(r => r[0] === this.province && r[1] === this.district).map(r => r[2]))
      : []);
  }

  get filteredProvinces()    { return this.filter(this.provinces(),    0); }
  get filteredDistricts()    { return this.filter(this.districts(),    1); }
  get filteredSubDistricts() { return this.filter(this.subDistricts(), 2); }

  private filter(list: string[], idx: number) {
    const s = this.searches[idx];
    return s ? list.filter(v => v.includes(s)) : list;
  }

  openDrop(idx: number) {
    this.openIdx.set(idx);
    this.searches[idx] = '';
  }

  onSearch(idx: number, e: Event) {
    this.searches[idx] = (e.target as HTMLInputElement).value;
  }

  selectProvince(p: string) {
    this.openIdx.set(-1);
    this.provinceChange.emit(p);
    this.districtChange.emit('');
    this.subDistrictChange.emit('');
    this.zipCodeChange.emit('');
  }

  selectDistrict(d: string) {
    this.openIdx.set(-1);
    this.districtChange.emit(d);
    this.subDistrictChange.emit('');
    this.zipCodeChange.emit('');
  }

  selectSubDistrict(s: string) {
    this.openIdx.set(-1);
    const zip = this.rows.find(
      r => r[0] === this.province && r[1] === this.district && r[2] === s
    )?.[3] ?? '';
    this.subDistrictChange.emit(s);
    this.zipCodeChange.emit(zip);
  }

  displayValue(idx: number, currentVal: string): string {
    return this.openIdx() === idx ? this.searches[idx] : currentVal;
  }

  @HostListener('document:mousedown', ['$event'])
  onDocClick(e: MouseEvent) {
    if (!this.el.nativeElement.contains(e.target)) this.openIdx.set(-1);
  }
}
