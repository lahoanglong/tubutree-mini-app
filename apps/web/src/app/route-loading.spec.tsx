// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

const nav = vi.hoisted(() => ({ path: '/san-pham' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

import SanPhamLoading from './san-pham/loading';
import SlugLoading from './san-pham/[slug]/loading';
import CartLoading from './gio-hang/loading';
import OrderLoading from './don/[code]/loading';
import { skeletonKindFor } from '@/components/skeletons/route-skeleton';
import { GRID_PRODUCTS } from '@/lib/product-grid';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
const mount = (ui: React.ReactElement) => {
  mounted = render(ui);
  return mounted.container;
};
const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('loading.tsx của /san-pham, /gio-hang, /don/[code] (W334)', () => {
  const cases: [string, string, () => React.ReactElement][] = [
    ['/san-pham', 'san-pham/loading.tsx', () => <SanPhamLoading />],
    ['/gio-hang', 'gio-hang/loading.tsx', () => <CartLoading />],
    ['/don/TB7K4M', 'don/[code]/loading.tsx', () => <OrderLoading />],
  ];

  it.each(cases)('%s: render được, một vùng "Đang tải…" (role=status, aria-busy), một <main>, không nút/liên kết chờ bấm', (path, _file, ui) => {
    nav.path = path;
    const c = mount(ui());
    expect(c.querySelectorAll('main')).toHaveLength(1);
    const status = c.querySelector('[role="status"][aria-busy="true"]')!;
    expect(status).not.toBeNull();
    expect(status.textContent).toContain('Đang tải');
    expect(c.querySelectorAll('button, a, input')).toHaveLength(0);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c, { links: true })).toEqual([]);
  });

  it.each(cases)('%s: không đặt độ rộng cố định lớn hơn 375px (không tràn ngang ở điện thoại)', (path, _file, ui) => {
    nav.path = path;
    const c = mount(ui());
    const widths = Array.from(c.querySelectorAll<HTMLElement>('[style]')).flatMap((el) => [el.style.width, el.style.minWidth].filter((w) => /px$/.test(w)).map((w) => parseFloat(w)));
    for (const w of widths) expect(w, `${path} width ${w}px`).toBeLessThanOrEqual(375);
    expect(c.innerHTML).not.toMatch(/(?:min-)?w-\[(?:3[8-9]\d|[4-9]\d\d|\d{4,})px\]/);
  });

  it('khung <main> khớp trang thật (không lệch bố cục khi nội dung về): cùng lớp với page.tsx / cart-page.tsx', () => {
    // /san-pham: `${PAGE_WIDE} md:py-8` như BrowsePage
    expect(src('san-pham/page.tsx')).toContain('<main className={`${PAGE_WIDE} md:py-8`}>');
    expect(src('san-pham/loading.tsx')).toContain('<main className={`${PAGE_WIDE} md:py-8`}>');
    // /gio-hang: cùng lớp với CartPage
    const cartFrame = '`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0 md:max-w-[45rem] lg:max-w-frame`';
    expect(src('gio-hang/cart-page.tsx')).toContain(cartFrame);
    expect(src('gio-hang/loading.tsx')).toContain(cartFrame);
    // /don/[code]
    const orderFrame = '"mx-auto w-full max-w-3xl md:px-6 md:py-6"';
    expect(src('don/[code]/page.tsx')).toContain(orderFrame);
    expect(src('don/[code]/loading.tsx')).toContain(orderFrame);
  });

  it('Danh mục dùng khung lưới sản phẩm; Giỏ và Đơn dùng khung danh sách', () => {
    expect(skeletonKindFor('/san-pham')).toBe('grid');
    expect(skeletonKindFor('/gio-hang')).toBe('list');
    expect(skeletonKindFor('/don/TB7K4M')).toBe('list');
    nav.path = '/san-pham';
    const grid = mount(<SanPhamLoading />).querySelector('[class~="' + GRID_PRODUCTS.split(' ')[0] + '"]')!;
    expect(grid.children.length).toBe(6);
  });

  it('chi tiết sản phẩm không bị khung Danh mục che: [slug]/loading trả null', () => {
    expect(SlugLoading()).toBeNull();
  });

  it('khung chờ không tự quyết mã HTTP: không có notFound/redirect/dữ liệu trong ba tệp (chỉ vẽ khung)', () => {
    for (const f of ['san-pham/loading.tsx', 'san-pham/[slug]/loading.tsx', 'gio-hang/loading.tsx', 'don/[code]/loading.tsx']) {
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/notFound|redirect|fetch|useQuery|cookies|headers/);
    }
  });
});
