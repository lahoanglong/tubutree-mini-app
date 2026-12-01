// @vitest-environment jsdom
import { render } from '@/test-utils/dom';
import { describe, expect, it, vi } from 'vitest';
import { RouteSkeleton, skeletonBackHref, skeletonKindFor } from './route-skeleton';

const nav = vi.hoisted(() => ({ path: '/tai-khoan/diem-xanh' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

describe('skeletonKindFor (R-76)', () => {
  it('chọn khung chờ theo trang đang mở, tiền tố dài nhất thắng', () => {
    expect(skeletonKindFor('/tai-khoan')).toBe('hub');
    expect(skeletonKindFor('/tai-khoan/diem-xanh')).toBe('loyalty');
    expect(skeletonKindFor('/vuon-xanh')).toBe('game');
    expect(skeletonKindFor('/tai-khoan/vi-tubu')).toBe('balance');
    expect(skeletonKindFor('/tai-khoan/don-hang/TUBU123')).toBe('list');
    expect(skeletonKindFor('/tai-khoan/ho-so')).toBe('form');
    expect(skeletonKindFor('/thanh-toan/chuyen-khoan/TUBU1')).toBe('form');
    expect(skeletonKindFor('/gio-hang')).toBe('list');
  });
  it('đường dẫn lạ hoặc chưa biết dùng khung danh sách', () => {
    expect(skeletonKindFor('/cong-dong')).toBe('list');
    expect(skeletonKindFor(null)).toBe('list');
    expect(skeletonKindFor('/tai-khoan-gia')).toBe('list');
  });
});

describe('skeletonBackHref (R-158)', () => {
  it('trang con của Tài khoản, kể cả chi tiết đơn, lùi về /tai-khoan trong lúc chờ', () => {
    expect(skeletonBackHref('/tai-khoan/don-hang/TUBU123')).toBe('/tai-khoan');
    expect(skeletonBackHref('/tai-khoan/diem-xanh')).toBe('/tai-khoan');
  });
  it('trang khác và chính /tai-khoan không khai báo đích', () => {
    expect(skeletonBackHref('/tai-khoan')).toBeUndefined();
    expect(skeletonBackHref('/gio-hang')).toBeUndefined();
    expect(skeletonBackHref(null)).toBeUndefined();
  });
});

describe('RouteSkeleton: chỗ giữ tiêu đề (không nhảy bố cục)', () => {
  const heights = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('[style*="height"]')).map((n) => n.style.height);

  it('standalone loyalty/game (loading.tsx, chưa có PageHeader): dải tiêu đề cỡ PageHeader trên điện thoại, không thanh 24px, khối cách mt-4', () => {
    for (const kind of ['loyalty', 'game'] as const) {
      const { container } = render(<RouteSkeleton kind={kind} standalone />);
      const band = container.querySelector('[data-page-bleed]') as HTMLElement;
      expect(band.className).toContain('max-md:pt-[calc(12px+var(--safe-top))]');
      expect(band.className).toContain('max-md:bg-[var(--color-bg-surface)]');
      expect(container.querySelector('[role="status"]')?.className).not.toMatch(/(^|\s)py-4/);
      expect(container.querySelector('.mt-4')).not.toBeNull();
      expect((band.firstElementChild as HTMLElement).getAttribute('style')).toContain('calc(var(--type-title-lg-size) * var(--type-title-lg-lh))');
    }
  });

  it('standalone ở trang con Tài khoản (thông báo, đơn hàng…, có nút lùi nổi): cũng có dải cỡ PageHeader mang data-page-bleed, để đệm 48px của body.with-back-btn không bật lên trong lúc chờ rồi tắt khi trang về (#main-content tụt 44–48px, CLS 0,1182)', () => {
    for (const [path, kind] of [['/tai-khoan/thong-bao', 'list'], ['/tai-khoan/vi-tubu', 'balance'], ['/tai-khoan/ho-so', 'form']] as const) {
      nav.path = path;
      const { container } = render(<RouteSkeleton kind={kind} standalone />);
      const band = container.querySelector('[data-page-bleed]') as HTMLElement;
      expect(band.className).toContain('max-md:pt-[calc(12px+var(--safe-top))]');
      expect(band.className).toContain('md:hidden');
      expect(container.querySelector('[role="status"]')?.className).not.toMatch(/(^|\s)py-4/);
      expect(container.querySelector('.mt-4')).not.toBeNull();
    }
    nav.path = '/tai-khoan/diem-xanh';
  });

  it('standalone ở chính /tai-khoan (trang gốc, không nút lùi, trang thật không có PageHeader): vẫn thanh tiêu đề 24 và py-4, không dải', () => {
    nav.path = '/tai-khoan';
    const { container } = render(<RouteSkeleton kind="hub" standalone />);
    expect(container.querySelector('[data-page-bleed]')).toBeNull();
    expect(heights(container)[0]).toBe('24px');
    expect(container.querySelector('[role="status"]')?.className).toContain('py-4');
    nav.path = '/tai-khoan/diem-xanh';
  });

  it('mặc định (AuthLoading trong khung trang, đã có PageHeader): bỏ thanh tiêu đề và py-4', () => {
    const { container } = render(<RouteSkeleton kind="loyalty" />);
    expect(heights(container)[0]).toBe('180px');
    expect(container.querySelector('[role="status"]')?.className).not.toContain('py-4');
    const game = render(<RouteSkeleton kind="game" />);
    expect(heights(game.container)[0]).toBe('160px');
  });

  it('trang con của Tài khoản: khung standalone lẫn khung trong trang đều khai đích lùi /tai-khoan cho nút lùi nổi (R-158)', () => {
    for (const standalone of [true, false]) {
      const { container } = render(<RouteSkeleton kind="loyalty" standalone={standalone} />);
      expect(container.querySelector('[data-back-href]')?.getAttribute('data-back-href')).toBe('/tai-khoan');
    }
  });
});
