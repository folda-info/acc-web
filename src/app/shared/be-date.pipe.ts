import { Pipe, PipeTransform } from '@angular/core';
import { fmtDate } from './be';

@Pipe({ name: 'beDate', standalone: true })
export class BeDatePipe implements PipeTransform {
  transform(value: string | null | undefined, withTime = false): string {
    if (!value) return '—';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '—';
    const date = d.toLocaleDateString('th-TH', {
      day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Bangkok',
    });
    if (!withTime) return date;
    const time = d.toLocaleTimeString('th-TH', {
      hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok',
    });
    return `${date} ${time}`;
  }
}
