// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { guestCopy } from '@/lib/guest-checkout/copy';

const nav = vi.hoisted(() => ({ path: '/don/TB7K4M' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

import OrderLoading from './don/[code]/loading';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

// W334: đã ĐO mã HTTP trước/sau bằng `next build` + `next start` với API giả (xem tubu-w334-tb69.done.md). loading.tsx làm trang stream:
//  - `/san-pham/<slug lạ>`: 404 thành 200 (kể cả khi `[slug]/loading.tsx` trả null) và `/san-pham?page=9`: 307 thành 200 kèm chuyển hướng phía trình duyệt;
//  - `/gio-hang`: mã giữ nguyên nhưng HTML đầu thành khung chờ, nội dung giỏ và kệ gợi ý (ảnh LCP) về sau, trái thiết kế bản dựng sẵn.
// Nên các route đó KHÔNG có loading.tsx; chỉ `/don/[code]` có (layout gọi notFound() nằm TRÊN khung chờ nên vẫn 404; trang là client nên không có redirect/notFound phía máy chủ).
describe('loading.tsx chỉ ở /don/[code] (W334)', () => {
  it.each(['san-pham/loading.tsx', 'san-pham/[slug]/loading.tsx', 'gio-hang/loading.tsx'])('%s không tồn tại: có nó thì trang stream và đổi mã HTTP hoặc bản dựng sẵn (đã đo)', (file) => {
    expect(existsSync(resolve(__dirname, file)), file).toBe(false);
  });

  it('/don/[code]: render được, một vùng "Đang tải…" (role=status, aria-busy), một <main>, không nút/liên kết, tên và vùng chạm đạt', () => {
    mounted = render(<OrderLoading />);
    const c = mounted.container;
    expect(c.querySelectorAll('main')).toHaveLength(1);
    const status = c.querySelector('[role="status"][aria-busy="true"]')!;
    expect(status.textContent).toContain('Đang tải');
    expect(c.querySelectorAll('button, a, input')).toHaveLength(0);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c, { links: true })).toEqual([]);
  });

  it('/don/[code]: không đặt độ rộng cố định lớn hơn 375px; khung <main> khớp trang thật (không lệch bố cục khi nội dung về)', () => {
    mounted = render(<OrderLoading />);
    const widths = Array.from(mounted.container.querySelectorAll<HTMLElement>('[style]')).flatMap((el) => [el.style.width, el.style.minWidth].filter((w) => /px$/.test(w)).map((w) => parseFloat(w)));
    for (const w of widths) expect(w).toBeLessThanOrEqual(375);
    const frame = '"mx-auto w-full max-w-3xl md:px-6 md:py-6"';
    expect(src('don/[code]/page.tsx')).toContain(frame);
    expect(src('don/[code]/loading.tsx')).toContain(frame);
  });

  it('/don/[code]: khung chờ có cùng dải tiêu đề với trang thật, nên đệm 48px của nút lùi không bật rồi tắt; khung giả có lề 16px ở điện thoại', () => {
    mounted = render(<OrderLoading />);
    const main = mounted.container.querySelector('main')!;
    const header = main.firstElementChild!;
    expect(header.hasAttribute('data-page-bleed')).toBe(true);
    expect(header.querySelector('h1')!.textContent).toBe(guestCopy('trackTitle'));
    const block = '"mt-2 pb-6 md:pb-0"';
    expect(src('don/[code]/page.tsx')).toContain(block);
    expect(src('don/[code]/loading.tsx')).toContain(block);
    expect(main.querySelector('[role="status"]')!.parentElement!.className).toMatch(/(^|\s)px-4(\s|$)/);
  });

  it('khung chờ không tự quyết mã HTTP: không có notFound/redirect/dữ liệu trong tệp (chỉ vẽ khung)', () => {
    const code = src('don/[code]/loading.tsx')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/notFound|redirect|fetch|useQuery|cookies|headers/);
  });
});
