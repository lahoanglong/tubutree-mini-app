import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/lib/core-http-server', () => ({
  createServerHttp: () => ({ get: () => Promise.resolve({ webGuestCheckoutEnabled: false }) }),
}));

import GuestOrderLayout, { metadata } from './layout';

const child = <p data-testid="guest-order-child">trang theo dõi</p>;

describe('/don/[code] layout', () => {
  it('cờ mua không đăng nhập tắt: đơn đã đặt vẫn xem được (API đòi khoá theo dõi, không đòi cờ)', async () => {
    expect(renderToStaticMarkup(await GuestOrderLayout({ children: child }))).toContain('data-testid="guest-order-child"');
  });

  it('vẫn chặn lập chỉ mục và không gửi Referer', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe('no-referrer');
  });
});
