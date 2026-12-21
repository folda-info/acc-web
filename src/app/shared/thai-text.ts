const DIGITS = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const POSITIONS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

function readGroup(num: number): string {
  let result = '';
  const s = num.toString();
  for (let i = 0; i < s.length; i++) {
    const d = +s[i];
    const pos = s.length - 1 - i;
    if (d === 0) continue;
    if (d === 1 && pos === 1) result += 'สิบ';
    else if (d === 2 && pos === 1) result += 'ยี่สิบ';
    else result += DIGITS[d] + POSITIONS[pos];
  }
  return result;
}

export function bahtText(amount: number): string {
  const n = Math.round(Number(amount) * 100);
  if (n === 0) return 'ศูนย์บาทถ้วน';
  const satang = n % 100;
  const baht = Math.floor(n / 100);
  let result = baht >= 1000000
    ? readGroup(Math.floor(baht / 1000000)) + 'ล้าน' + readGroup(baht % 1000000)
    : readGroup(baht);
  result += 'บาท';
  return result + (satang > 0 ? readGroup(satang) + 'สตางค์' : 'ถ้วน');
}

export function thaiDigits(s: string): string {
  return s.replace(/[0-9]/g, d => '๐๑๒๓๔๕๖๗๘๙'[+d]);
}

export function thaiAmount(n: number): string {
  return thaiDigits(n.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }));
}
