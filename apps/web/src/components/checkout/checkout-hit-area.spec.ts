import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Ô chọn (radio, checkbox) của thanh toán chỉ cao 24px; vùng chạm thật là NHÃN bọc cả hàng. Khoá bằng nguồn: mọi ô chọn phải nằm trong một <label>
// có min-h-11 (44px) trở lên (hoặc lớp `payOptionClass`/OPTION_BASE của thanh toán không đăng nhập, cũng min-h-11). Đo thật ở 375px:
// radio phương thức thanh toán nhãn 343×64, VAT 343×44, công tắc Điểm Xanh 44×44.
const SRC = join(__dirname, '..', '..');
const FILES = [
  'app/thanh-toan/page.tsx',
  'app/thanh-toan/invoice-section.tsx',
  'components/checkout/order-zalo.tsx',
  'components/checkout/gift-rows.tsx',
  'components/checkout/pending-gift-rows.tsx',
  'components/checkout/guest-checkout.tsx',
];
const MIN_H = /min-h-(11|12|14)\b/;

function inputsWithLabel(text: string): { line: number; labelClass: string }[] {
  const out: { line: number; labelClass: string }[] = [];
  const re = /<input\b[^>]*?\btype="(?:checkbox|radio)"|<input\s*\n(?:[^>]*\n)*?\s*type="(?:checkbox|radio)"/g;
  for (const m of text.matchAll(re)) {
    const before = text.slice(0, m.index);
    const labelAt = before.lastIndexOf('<label');
    const labelTag = labelAt >= 0 ? before.slice(labelAt, before.indexOf('>', labelAt) + 1) : '';
    out.push({ line: before.split('\n').length, labelClass: labelTag });
  }
  return out;
}

describe('thanh toán: ô chọn nằm trong nhãn cao ≥ 44px', () => {
  it.each(FILES)('%s', (file) => {
    const text = readFileSync(join(SRC, file), 'utf8');
    const found = inputsWithLabel(text);
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) {
      const ok = MIN_H.test(f.labelClass) || /payOptionClass\(/.test(f.labelClass) || /className=\{`\$\{OPTION_BASE\}/.test(f.labelClass);
      expect({ file, line: f.line, ok, label: f.labelClass.slice(0, 120) }).toMatchObject({ ok: true });
    }
  });

  it('OPTION_BASE (hàng chọn phương thức thanh toán) có min-h-11', () => {
    const text = readFileSync(join(SRC, 'components/checkout/guest-checkout.tsx'), 'utf8');
    expect(/const OPTION_BASE =\s*'[^']*min-h-11/.test(text)).toBe(true);
  });
});
