// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ phase: 'authenticated' as string, get: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, patch: mocks.patch } }));

import { NewsletterOptIn } from './newsletter-optin';

let mounted: Rendered[] = [];
const mount = async (place: 'footer_signup' | 'post_order' = 'footer_signup') => {
  const r = render(
    <QueryClientProvider client={newTestClient()}>
      <NewsletterOptIn place={place} />
    </QueryClientProvider>,
  );
  mounted.push(r);
  await flush(6);
  return r;
};
const consent = (over: Record<string, unknown> = {}) => ({ promo: true, confirmedAt: null, source: null, textVersion: null, ...over });

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.get.mockReset().mockResolvedValue(consent());
  mocks.patch.mockReset().mockResolvedValue({ notifyPromo: true });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('NewsletterOptIn (tubu-w142)', () => {
  it('chưa xác nhận: hiện câu đồng ý rõ ràng + nút "Đăng ký nhận tin" + "Không nhận tin"; chưa gửi gì', async () => {
    const r = await mount();
    const t = r.container.textContent ?? '';
    expect(t).toContain('Khi bấm "Đăng ký nhận tin", bạn đồng ý');
    expect(byText(r.container, 'button', 'Đăng ký nhận tin')).not.toBeNull();
    expect(byText(r.container, 'button', 'Không nhận tin')).not.toBeNull();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(r.container.querySelector('a[href="/chinh-sach/bao-mat"]')).not.toBeNull();
  });

  it('bấm đăng ký: gửi notifyPromo=true kèm nguồn và phiên bản câu chữ; ô chuyển sang "đang nhận" với nút huỷ', async () => {
    const r = await mount('post_order');
    click(byText(r.container, 'button', 'Đăng ký nhận tin') as HTMLElement);
    await flush(6);
    expect(mocks.patch).toHaveBeenCalledWith('/me/notifications/prefs', { notifyPromo: true, source: 'post_order', textVersion: 'newsletter-v1-2026-12-04' });
    expect(r.container.querySelector('[data-state="on"]')).not.toBeNull();
    expect(byText(r.container, 'button', 'Huỷ nhận tin')).not.toBeNull();
    expect(r.container.querySelector('[role="status"]')!.textContent).toContain('Bạn đang nhận tin ưu đãi');
  });

  it('huỷ MỘT chạm: một lần bấm gửi notifyPromo=false, không hỏi lại, báo đã huỷ, nút đăng ký quay lại', async () => {
    mocks.get.mockResolvedValue(consent({ confirmedAt: '2026-12-01T00:00:00Z', source: 'footer_signup' }));
    const r = await mount();
    expect(r.container.querySelector('[data-state="on"]')).not.toBeNull();
    click(byText(r.container, 'button', 'Huỷ nhận tin') as HTMLElement);
    await flush(6);
    expect(mocks.patch).toHaveBeenCalledTimes(1);
    expect(mocks.patch).toHaveBeenCalledWith('/me/notifications/prefs', { notifyPromo: false, source: 'footer_signup', textVersion: 'newsletter-v1-2026-12-04' });
    expect(r.container.querySelector('[role="status"]')!.textContent).toContain('Đã huỷ');
    expect(byText(r.container, 'button', 'Đăng ký nhận tin')).not.toBeNull();
  });

  const count = (r: Rendered, text: string) => (r.container.textContent ?? '').split(text).length - 1;

  it('vừa đăng ký xong: câu "Bạn đang nhận tin..." xuất hiện đúng MỘT lần và chính là vùng role="status"', async () => {
    const r = await mount();
    click(byText(r.container, 'button', 'Đăng ký nhận tin') as HTMLElement);
    await flush(6);
    expect(count(r, 'Bạn đang nhận tin ưu đãi từ Tubu Tree.')).toBe(1);
    expect(r.container.querySelector('[role="status"]')!.textContent).toBe('Bạn đang nhận tin ưu đãi từ Tubu Tree.');
  });

  it('đã đăng ký sẵn (mở lại ô): vẫn đúng một câu "đang nhận tin", không báo gì thêm', async () => {
    mocks.get.mockResolvedValue(consent({ confirmedAt: '2026-12-01T00:00:00Z', source: 'footer_signup' }));
    const r = await mount();
    expect(count(r, 'Bạn đang nhận tin ưu đãi từ Tubu Tree.')).toBe(1);
  });

  it('nút bấm bị gỡ sau khi lưu: focus về vùng thông báo (không rơi về <body>), cả khi đăng ký lẫn khi huỷ', async () => {
    const r = await mount();
    const status = () => r.container.querySelector<HTMLElement>('[role="status"]')!;
    const subscribe = byText(r.container, 'button', 'Đăng ký nhận tin') as HTMLElement;
    subscribe.focus();
    expect(document.activeElement).toBe(subscribe);
    click(subscribe);
    await flush(6);
    expect(byText(r.container, 'button', 'Huỷ nhận tin')).not.toBeNull();
    expect(document.activeElement).toBe(status());
    expect(status().getAttribute('tabindex')).toBe('-1');
    const cancel = byText(r.container, 'button', 'Huỷ nhận tin') as HTMLElement;
    cancel.focus();
    click(cancel);
    await flush(6);
    expect(byText(r.container, 'button', 'Đăng ký nhận tin')).not.toBeNull();
    expect(document.activeElement).toBe(status());
    expect(status().textContent).toContain('Đã huỷ');
  });

  it('lưu lỗi: không giật focus khỏi nút đang bấm', async () => {
    mocks.patch.mockRejectedValue(new Error('boom'));
    const r = await mount();
    const subscribe = byText(r.container, 'button', 'Đăng ký nhận tin') as HTMLElement;
    subscribe.focus();
    click(subscribe);
    await flush(6);
    expect(document.activeElement).toBe(subscribe);
  });

  it('truy cập: nút có tên, vùng chạm 44px, vùng thông báo role="status" luôn có mặt ở cả hai trạng thái', async () => {
    const invite = await mount();
    expect(invite.container.querySelector('section')!.getAttribute('aria-label')).toBe('Nhận tin ưu đãi từ Tubu Tree');
    expect(invite.container.querySelector('[role="status"]')).not.toBeNull();
    expect(unnamedControls(invite.container)).toEqual([]);
    expect(smallTouchTargets(invite.container)).toEqual([]);
    click(byText(invite.container, 'button', 'Đăng ký nhận tin') as HTMLElement);
    await flush(6);
    expect(invite.container.querySelector('[role="status"]')).not.toBeNull();
    expect(unnamedControls(invite.container)).toEqual([]);
    expect(smallTouchTargets(invite.container)).toEqual([]);
  });

  it('"Không nhận tin" ở trạng thái mời: ghi tắt ngay một chạm', async () => {
    const r = await mount();
    click(byText(r.container, 'button', 'Không nhận tin') as HTMLElement);
    await flush(6);
    expect(mocks.patch).toHaveBeenCalledWith('/me/notifications/prefs', expect.objectContaining({ notifyPromo: false }));
  });

  it('lưu lỗi: báo tiếng Việt, trạng thái không đổi sang "đang nhận"', async () => {
    mocks.patch.mockRejectedValue(new Error('boom'));
    const r = await mount();
    click(byText(r.container, 'button', 'Đăng ký nhận tin') as HTMLElement);
    await flush(6);
    expect(r.container.querySelector('[role="status"]')!.textContent).toContain('Chưa lưu được');
    expect(r.container.querySelector('[data-state="on"]')).toBeNull();
  });

  it('khách chưa đăng nhập: chân trang chỉ có lời mời đăng nhập, KHÔNG gọi máy chủ; màn đặt xong không vẽ gì', async () => {
    mocks.phase = 'guest';
    const r = await mount('footer_signup');
    expect(r.container.textContent).toContain('Đăng nhập để đăng ký nhận tin ưu đãi');
    expect(r.container.querySelector('a[href="/dang-nhap"]')).not.toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
    const r2 = await mount('post_order');
    expect(r2.container.querySelector('[data-testid="newsletter"]')).toBeNull();
  });

  it('đang khôi phục phiên, chưa có dữ liệu hay lỗi tải: không vẽ gì', async () => {
    mocks.phase = 'loading';
    expect((await mount()).container.querySelector('[data-testid="newsletter"]')).toBeNull();
    mocks.phase = 'authenticated';
    mocks.get.mockRejectedValue(new Error('x'));
    expect((await mount()).container.querySelector('[data-testid="newsletter"]')).toBeNull();
  });
});
