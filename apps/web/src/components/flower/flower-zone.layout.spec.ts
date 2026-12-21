import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(path.resolve(__dirname, 'flower-zone.css'), 'utf8');
const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(CSS)?.[1] ?? '';

describe('Khu Hoa: thẻ cùng hàng cao bằng nhau', () => {
  it('tên thẻ kẹp 2 dòng và luôn giữ chỗ đủ 2 dòng, để giá của các thẻ cùng hàng thẳng nhau', () => {
    const name = rule('.fz-name');
    expect(name).toMatch(/-webkit-line-clamp:\s*2/);
    expect(name).toMatch(/min-height:\s*2\.5em/);
    expect(name).toMatch(/overflow:\s*hidden/);
  });

  it('giá và dòng phụ là khối riêng, không dính vào cùng một dòng', () => {
    expect(rule('.fz-price')).toMatch(/display:\s*block/);
    expect(rule('.fz-meta')).toMatch(/display:\s*block/);
  });
});
