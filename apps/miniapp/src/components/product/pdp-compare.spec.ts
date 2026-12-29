import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('Tên món đọc được (Mini App)', () => {
  it('bảng so sánh không cắt dòng: hai món chỉ khác dung tích ở cuối tên', () => {
    expect(source('./pdp-compare.tsx')).not.toContain('WebkitLineClamp');
  });
  it('chip thương hiệu được ba dòng', () => {
    expect(source('../catalog/brand-grid.tsx')).toContain('WebkitLineClamp: 3');
  });
});
