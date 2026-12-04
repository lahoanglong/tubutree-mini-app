import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/error-report', () => ({ reportError: vi.fn() }));

import GlobalError from './global-error';

describe('GlobalError (A11Y-22)', () => {
  it('nạp globals.css: layout gốc không chạy nên nếu thiếu thì trang lỗi không có Tailwind/token', () => {
    const src = readFileSync(fileURLToPath(new URL('./global-error.tsx', import.meta.url)), 'utf8');
    expect(src).toMatch(/^import '\.\/globals\.css';$/m);
  });

  it('tự vẽ <html lang="vi"> với h1, nút "Thử lại" dùng kiểu nút chính', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('x')} reset={() => {}} />);
    expect(html).toContain('<html lang="vi">');
    expect(html).toContain('<h1');
    expect(html).toMatch(/<button[^>]*class="[^"]*bg-forest-600[^"]*"[^>]*>Thử lại<\/button>/);
  });

  it('có dòng hỗ trợ (hotline mặc định, link tel:) và mã tham chiếu từ digest; không digest thì không in mã và không có "undefined"', () => {
    const withDigest = renderToStaticMarkup(<GlobalError error={Object.assign(new Error('x'), { digest: '987654' })} reset={() => {}} />);
    expect(withDigest).toContain('Cần hỗ trợ?');
    expect(withDigest).toContain('href="tel:0984606774"');
    expect(withDigest).toContain('Gọi 0984 606 774');
    expect(withDigest).toContain('Mã tham chiếu: 987654');
    const without = renderToStaticMarkup(<GlobalError error={new Error('x')} reset={() => {}} />);
    expect(without).toContain('Cần hỗ trợ?');
    expect(without).not.toContain('Mã tham chiếu');
    expect(without).not.toMatch(/undefined|null/);
  });

  it('không kéo module nặng vào khung lỗi gốc: error-screen chỉ nhập mô-đun nhỏ (không react-query, lucide, client-copy, bảng ui)', () => {
    const src = readFileSync(fileURLToPath(new URL('../components/error-screen.tsx', import.meta.url)), 'utf8');
    const imports = Array.from(src.matchAll(/^import .* from '([^']+)';$/gm)).map((m) => m[1]);
    expect(imports.sort()).toEqual(
      ['@/components/triangle-alert-icon', '@/lib/btn-primary', '@/lib/support-hotline-default', '@/lib/use-chunk-recovery', '@/lib/use-client-error-report', '@tubutree/app-core/error-generic'].sort(),
    );
  });
});
