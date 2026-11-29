import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { ApiService } from '../../services/api.service';

export interface LookupItem {
  id: string;
  category: string;
  label: string;
  sortOrder: number;
  isActive: boolean;
}

type Category = 'position' | 'department' | 'employmentType' | 'bank' | 'incomeCategory' | 'expenseCategory';

const CATEGORY_LABELS: Record<Category, string> = {
  position:         'ตำแหน่ง',
  department:       'แผนก',
  employmentType:   'ประเภทพนักงาน',
  bank:             'ธนาคาร',
  incomeCategory:   'หมวดรายรับ',
  expenseCategory:  'หมวดรายจ่าย',
};

@Component({
  selector: 'app-lookups',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSnackBarModule],
  templateUrl: './lookups.html',
  styleUrl: './lookups.scss',
})
// v2
export class LookupsPage implements OnInit {
  private api   = inject(ApiService);
  private snack = inject(MatSnackBar);

  loading   = signal(true);
  all       = signal<LookupItem[]>([]);
  activeTab = signal<Category>('position');

  newLabel: Record<Category, string> = { position: '', department: '', employmentType: '', bank: '', incomeCategory: '', expenseCategory: '' };
  editingId = signal<string | null>(null);
  editLabel = '';

  readonly tabs: Category[] = ['position', 'department', 'employmentType', 'bank', 'incomeCategory', 'expenseCategory'];
  readonly tabLabels = CATEGORY_LABELS;

  ngOnInit() { this.load(); }

  load() {
    this.api.get<LookupItem[]>('/lookups?all=1').subscribe({
      next: list => { this.all.set(list); this.loading.set(false); },
      error: ()  => this.loading.set(false),
    });
  }

  items(cat: Category): LookupItem[] {
    return this.all()
      .filter(x => x.category === cat)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  activeCount(cat: Category) {
    return this.all().filter(x => x.category === cat && x.isActive).length;
  }

  /* ── Add ───────────────────────────────────────── */
  add(cat: Category) {
    const label = this.newLabel[cat].trim();
    if (!label) return;
    const nextOrder = Math.max(0, ...this.items(cat).map(x => x.sortOrder)) + 1;
    this.api.post<LookupItem>('/lookups', { category: cat, label, sortOrder: nextOrder }).subscribe({
      next: item => { this.all.update(list => [...list, item]); this.newLabel[cat] = ''; },
      error: () => this.snack.open('เกิดข้อผิดพลาด', '', { duration: 3000 }),
    });
  }

  /* ── Edit label ────────────────────────────────── */
  startEdit(item: LookupItem) { this.editingId.set(item.id); this.editLabel = item.label; }

  saveEdit(item: LookupItem) {
    const label = this.editLabel.trim();
    if (!label) { this.cancelEdit(); return; }
    this.api.put<LookupItem>(`/lookups/${item.id}`, { label }).subscribe({
      next: updated => {
        this.all.update(list => list.map(x => x.id === updated.id ? updated : x));
        this.editingId.set(null);
      },
    });
  }

  cancelEdit() { this.editingId.set(null); }

  /* ── Reorder ───────────────────────────────────── */
  moveUp(item: LookupItem) {
    const list = this.items(item.category as Category);
    const idx = list.findIndex(x => x.id === item.id);
    if (idx <= 0) return;
    this.swapOrder(list[idx], list[idx - 1]);
  }

  moveDown(item: LookupItem) {
    const list = this.items(item.category as Category);
    const idx = list.findIndex(x => x.id === item.id);
    if (idx >= list.length - 1) return;
    this.swapOrder(list[idx], list[idx + 1]);
  }

  private swapOrder(a: LookupItem, b: LookupItem) {
    const aOrd = a.sortOrder, bOrd = b.sortOrder;
    this.api.put<LookupItem>(`/lookups/${a.id}`, { sortOrder: bOrd }).subscribe({
      next: ua => this.all.update(list => list.map(x => x.id === ua.id ? ua : x)),
    });
    this.api.put<LookupItem>(`/lookups/${b.id}`, { sortOrder: aOrd }).subscribe({
      next: ub => this.all.update(list => list.map(x => x.id === ub.id ? ub : x)),
    });
  }

  /* ── Toggle status ─────────────────────────────── */
  toggleActive(item: LookupItem) {
    this.api.put<LookupItem>(`/lookups/${item.id}`, { isActive: !item.isActive }).subscribe({
      next: updated => this.all.update(list => list.map(x => x.id === updated.id ? updated : x)),
    });
  }

  /* ── Keyboard shortcuts ────────────────────────── */
  onAddKeydown(cat: Category, e: KeyboardEvent) { if (e.key === 'Enter') this.add(cat); }
  onEditKeydown(item: LookupItem, e: KeyboardEvent) {
    if (e.key === 'Enter')  this.saveEdit(item);
    if (e.key === 'Escape') this.cancelEdit();
  }
}
