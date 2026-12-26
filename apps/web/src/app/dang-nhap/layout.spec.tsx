import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ get: vi.fn(), revalidate: [] as (number | undefined)[] }));
vi.mock('@/lib/core-http-server', () => ({
  createServerHttp: (init?: { revalidate?: number }) => {
    mocks.revalidate.push(init?.revalidate);
    return { get: (path: string) => mocks.get(path) };
  },
}));

import LoginLayout, { metadata } from './layout';
import { useServerLoginConfig } from './server-login-config';

let value: unknown;
function Probe() {
  value = useServerLoginConfig();
  return null;
}
const seen = async () => {
  renderToStaticMarkup(await LoginLayout({ children: <Probe /> }));
  return value;
};

beforeEach(() => {
  mocks.get.mockReset();
  mocks.revalidate = [];
  value = 'chưa vẽ';
});

describe('/dang-nhap layout: cờ đăng nhập đọc sẵn ở máy chủ', () => {
  it('chỉ đưa xuống các trường trang cần, không cả cấu hình công khai; đọc lại sau tối đa 60 giây', async () => {
    const used = {
      emailLoginConfigured: true,
      googleLoginConfigured: false,
      phoneLoginConfigured: true,
      loginZaloFirst: true,
      miniappLiveEnabled: false,
      webGuestCheckoutEnabled: true,
      webGuestCartEnabled: true,
      turnstileSiteKey: 'site',
    };
    mocks.get.mockResolvedValue({ ...used, freeshipThreshold: 199_000, metaPixelId: '1', newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 0 }, other: 1 } });
    expect(await seen()).toEqual({ ...used, newCustomer: { welcomeVoucher: { amount: 30_000 } } });
    expect(mocks.revalidate).toEqual([60]);
  });

  it('API lỗi: undefined, trang chờ bản của trình duyệt như trước', async () => {
    mocks.get.mockRejectedValue(new Error('offline'));
    expect(await seen()).toBeUndefined();
  });

  it('giữ tiêu đề riêng và chặn lập chỉ mục', () => {
    expect(metadata).toMatchObject({ title: 'Đăng nhập', robots: { index: false, follow: false } });
  });
});
