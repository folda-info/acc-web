import { Component, computed, forwardRef, input, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

export interface SearchOption { value: string; label: string; sub?: string }

@Component({
  selector: 'app-search-select',
  templateUrl: './search-select.component.html',
  styleUrl: './search-select.component.scss',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => SearchSelectComponent), multi: true }],
})
export class SearchSelectComponent implements ControlValueAccessor {
  options     = input<SearchOption[]>([]);
  placeholder = input('ค้นหา…');
  emptyLabel  = input('');
  inputName   = input('');

  value    = signal('');
  query    = signal('');
  open     = signal(false);
  active   = signal(0);
  disabled = signal(false);

  private onChange = (_: string) => {};
  private onTouched = () => {};

  selectedLabel = computed(() => this.options().find(o => o.value === this.value())?.label ?? this.value());

  filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = q ? this.options().filter(o => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q)) : this.options();
    return this.emptyLabel() && !q ? [{ value: '', label: this.emptyLabel() }, ...list] : list;
  });

  writeValue(v: string | null) { this.value.set(v ?? ''); }
  registerOnChange(fn: (v: string) => void) { this.onChange = fn; }
  registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled.set(d); }

  onFocus() { this.query.set(''); this.active.set(0); this.open.set(true); }

  onInput(e: Event) {
    this.query.set((e.target as HTMLInputElement).value);
    this.active.set(0);
    this.open.set(true);
  }

  onBlur() { this.open.set(false); this.query.set(''); this.onTouched(); }

  pick(o: SearchOption, el?: HTMLInputElement) {
    this.value.set(o.value);
    this.onChange(o.value);
    this.open.set(false);
    this.query.set('');
    el?.blur();
  }

  onKey(e: KeyboardEvent, el: HTMLInputElement) {
    const n = this.filtered().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.open.set(true); this.active.set(Math.min(this.active() + 1, n - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.active.set(Math.max(this.active() - 1, 0)); }
    else if (e.key === 'Enter' && this.open()) {
      e.preventDefault();
      const o = this.filtered()[this.active()];
      if (o) this.pick(o, el);
    } else if (e.key === 'Escape') el.blur();
  }
}
