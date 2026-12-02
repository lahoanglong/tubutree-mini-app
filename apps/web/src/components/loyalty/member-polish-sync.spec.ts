import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const WEB = read('apps/web/src/components/loyalty/member-polish.css');
const MINI = read('apps/miniapp/src/css/member-polish.css');
// Bỏ dòng "Bản Mini / Bản web: …" ở chú thích đầu tệp (hai bản trỏ sang nhau), phần còn lại phải trùng từng ký tự.
const body = (css: string) => css.replace(/^ \* Bản (Mini|web): .*$/m, '');

describe('member-polish.css: web và Mini giữ giống hệt', () => {
  it('cùng nội dung (trừ dòng trỏ sang bản kia)', () => {
    expect(body(WEB)).toBe(body(MINI));
  });

  it('chỗ giữ dài bằng chữ thật: hai chữ ma ở ::before/::after cùng ô lưới với chữ thật, ẩn khỏi mắt và trình đọc màn hình', () => {
    const block = WEB.slice(WEB.indexOf('.tubu-full-length'));
    expect(block).toMatch(/\.tubu-full-length\s*\{[^}]*display:\s*grid/);
    expect(block).toMatch(/\.tubu-full-length::before,\s*\.tubu-full-length::after,\s*\.tubu-full-length > \*\s*\{[^}]*grid-area:\s*1 \/ 1/);
    expect(block).toMatch(/\.tubu-full-length::before\s*\{[^}]*content:\s*attr\(data-ghost-a\)/);
    expect(block).toMatch(/\.tubu-full-length::after\s*\{[^}]*content:\s*attr\(data-ghost-b\)/);
    expect(block).toMatch(/\.tubu-full-length::before,\s*\.tubu-full-length::after\s*\{[^}]*visibility:\s*hidden/);
  });
});
