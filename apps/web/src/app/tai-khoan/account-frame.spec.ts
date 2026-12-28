import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

const PAGES = [
  'tai-khoan/don-hang/page.tsx',
  'tai-khoan/don-hang/[code]/page.tsx',
  'tai-khoan/dia-chi/page.tsx',
  'tai-khoan/cai-dat/page.tsx',
  'tai-khoan/thong-bao/page.tsx',
  'tai-khoan/ho-so/page.tsx',
  'tai-khoan/yeu-thich/page.tsx',
  'tai-khoan/ledger-shell.tsx',
  'kho-qua/page.tsx',
  'kho-qua/cua-toi/page.tsx',
];

describe('cụm tài khoản: một đầu trang, một bề rộng', () => {
  it.each(PAGES)('%s: bề rộng PAGE_WIDE, đầu trang PageHeader, không có đường dẫn riêng', (file) => {
    const source = read(file);
    expect(source).toContain('PAGE_WIDE');
    expect(source).not.toContain('PAGE_NARROW');
    expect(source).toContain('<PageHeader');
    expect(source).not.toContain('<BackLink');
  });
});
