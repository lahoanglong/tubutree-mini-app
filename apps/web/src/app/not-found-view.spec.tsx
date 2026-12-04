// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { duplicateControlNames, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/khong-co-trang-nay',
  useSearchParams: () => new URLSearchParams(),
}));

import { NotFoundView } from './not-found-view';
import { metadata } from './not-found';

let mounted: Rendered | null = null;
const mount = () => {
  mounted = render(<NotFoundView />);
  return mounted.container;
};
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('404 của web có lối đi (W318)', () => {
  it('giữ tiêu đề cũ: h1 ẩn "Không tìm thấy trang", dòng "Trang này lạc vào vườn rồi", nút "Về trang chủ"; tiêu đề tab và noindex không đổi', () => {
    const c = mount();
    expect(c.querySelector('h1')?.textContent).toBe('Không tìm thấy trang');
    expect(c.textContent).toContain('Trang này lạc vào vườn rồi');
    expect(Array.from(c.querySelectorAll('button')).some((b) => b.textContent === 'Về trang chủ')).toBe(true);
    expect(metadata.title).toBe('Không tìm thấy trang');
    // Next tự thêm noindex cho 404; không đặt robots riêng để khỏi lệch.
    expect(metadata.robots).toBeUndefined();
  });

  it('có ô tìm sản phẩm (form GET về /san-pham, id riêng không trùng ô ở thanh đầu), chỉ dưới md', () => {
    const c = mount();
    const box = c.querySelector('[data-testid="not-found-search"]')!;
    expect(box.className).toContain('md:hidden');
    const form = box.querySelector('form[role="search"]')!;
    expect(form.getAttribute('action')).toBe('/san-pham');
    const input = form.querySelector('input[name="q"]')!;
    expect(input.id).toBe('not-found-q');
    expect(input.id).not.toBe('site-search-q');
    expect(form.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
  });

  it('có 4 liên kết nhóm hàng tới /san-pham?segment=…', () => {
    const c = mount();
    const links = Array.from(c.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Xem theo nhóm hàng"] a'));
    expect(links).toHaveLength(4);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/san-pham?segment=mom_baby',
      '/san-pham?segment=home_clean',
      '/san-pham?segment=skincare',
      '/san-pham?segment=eco',
    ]);
    for (const a of links) expect(a.textContent!.trim().length).toBeGreaterThan(0);
  });

  it('có hotline mặc định: "Cần hỗ trợ? Gọi 0984 606 774", link tel: là số gốc', () => {
    const c = mount();
    const tel = c.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!;
    expect(tel.getAttribute('href')).toBe('tel:0984606774');
    expect(tel.textContent).toBe('Gọi 0984 606 774');
    expect(tel.parentElement!.textContent).toContain('Cần hỗ trợ?');
  });

  it('khổ 375px (jsdom, không đo được bố cục thật): không có độ rộng cố định lớn hơn 375 trong khối lối đi, hàng liên kết tự xuống dòng, vùng chạm ≥ 44px, không nút không tên hay nhãn trùng', () => {
    const c = mount();
    const nav = c.querySelector('nav[aria-label="Xem theo nhóm hàng"]')!;
    expect(nav.className).toContain('flex-wrap');
    const block = nav.parentElement!;
    expect(block.className).toContain('max-w-sm'); // 384px tối đa, w-full: co theo khung 375px
    expect(block.className).toContain('w-full');
    expect(c.innerHTML).not.toMatch(/(?:width|min-width):\s*(?:3[8-9]\d|[4-9]\d\d|\d{4,})px/);
    expect(smallTouchTargets(c, { links: true })).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(duplicateControlNames(c)).toEqual([]);
  });
});
