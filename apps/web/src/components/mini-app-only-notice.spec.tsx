import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ live: true }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true, miniappLiveEnabled: mocks.live }) }));
import { MiniAppOnlyNotice } from './mini-app-only-notice';

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.live = true;
});


describe('MiniAppOnlyNotice', () => {
  it('Mini App chưa Live (cờ miniapp.live_enabled tắt): vẫn nói rõ, không có nút mở Zalo', () => {
    mocks.live = false;
    const html = renderToStaticMarkup(<MiniAppOnlyNotice path="/doi-rac/quay" />);
    expect(html).toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(html).not.toContain('zalo.me/s/');
    expect(html).not.toContain('Mở trên Zalo');
  });

  it('nói rõ cần mở trên Zalo và có nút dẫn tới đúng màn Mini App', () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '123');
    const html = renderToStaticMarkup(<MiniAppOnlyNotice path="/doi-rac/quay" />);
    expect(html).toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(html).toContain('href="https://zalo.me/s/123/recycle/desk"');
    expect(html).toContain('Mở trên Zalo');
    expect(html).toContain('min-h-11');
  });

  it('đường dẫn không có màn tương ứng: mở trang chủ Mini App', () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '123');
    expect(renderToStaticMarkup(<MiniAppOnlyNotice path="/khong-co" />)).toContain('href="https://zalo.me/s/123/"');
  });

  it('miniappPath: mở thẳng đường dẫn Mini App, không tra ngược route map', () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '123');
    expect(renderToStaticMarkup(<MiniAppOnlyNotice miniappPath="/points/scan" />)).toContain('href="https://zalo.me/s/123/points/scan"');
  });

  it('chưa cấu hình id Mini App: vẫn có nút, dùng id chính thức', () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '');
    const html = renderToStaticMarkup(<MiniAppOnlyNotice path="/doi-rac/quay" />);
    expect(html).toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(html).toContain('href="https://zalo.me/s/2070857098114207963/recycle/desk"');
  });

  it('chỉ có App ID của Zalo App, thiếu id Mini App: không dựng link tới App ID', () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', '565779011239360460');
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '');
    const html = renderToStaticMarkup(<MiniAppOnlyNotice path="/doi-rac/quay" />);
    expect(html).not.toContain('565779011239360460');
    expect(html).toContain('zalo.me/s/2070857098114207963/');
  });

  it('mặc định đệm rộng (py-16); compact đệm nhỏ cho chỗ nằm trong thẻ', () => {
    expect(renderToStaticMarkup(<MiniAppOnlyNotice path="/x" />)).toContain('py-16');
    const compact = renderToStaticMarkup(<MiniAppOnlyNotice path="/x" compact />);
    expect(compact).not.toContain('py-16');
    expect(compact).toContain('py-4');
  });
});
