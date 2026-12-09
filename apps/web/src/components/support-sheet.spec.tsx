// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  chatEnabled: true,
  support: { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null } as unknown,
  oa: { available: true, openChat: vi.fn(async () => undefined) },
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ chat: { enabled: mocks.chatEnabled }, isLoaded: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: async () => ({ support: mocks.support }) } }));
vi.mock('@/lib/platform-bridge', () => ({ platformBridge: { get oa() { return mocks.oa; } } }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { QueryClientProvider } from '@tanstack/react-query';
import { newTestClient } from '@/test-utils/render-hook';
import { SupportSheetBody } from './support-sheet';

let mounted: Rendered | null = null;
const mount = async (props: { orderCode?: string } = {}) => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <SupportSheetBody {...props} />
    </QueryClientProvider>,
  );
  await flush(8);
  return mounted.container;
};
const row = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-support="${id}"]`);

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.chatEnabled = true;
  mocks.support = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null };
  mocks.oa = { available: true, openChat: vi.fn(async () => undefined) };
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('SupportSheetBody (bottom sheet Hỗ trợ, 4 mục)', () => {
  it('đúng 4 mục theo thứ tự Hỏi đơn hàng, Đổi trả hàng, Hỏi cách dùng, Chat Zalo OA; mỗi mục có tên rõ và một dòng gợi ý, cao tối thiểu 44px', async () => {
    const c = await mount({ orderCode: 'TT001' });
    const ids = Array.from(c.querySelectorAll('[data-support]')).map((e) => e.getAttribute('data-support'));
    expect(ids).toEqual(['order', 'returns', 'howto', 'oa']);
    for (const id of ids) {
      const el = row(c, id!)!;
      expect(el.className).toContain('min-h-14');
      expect(el.querySelector('svg')).not.toBeNull();
    }
    expect(row(c, 'order')!.textContent).toContain('Hỏi đơn hàng');
    expect(row(c, 'returns')!.textContent).toContain('Đổi trả hàng');
    expect(row(c, 'howto')!.textContent).toContain('Hỏi cách dùng');
    expect(row(c, 'oa')!.textContent).toContain('Chat Zalo OA');
  });
  it('liên kết thật: Hỏi đơn hàng vào chat kèm mã đơn (đã đăng nhập, chat bật); Đổi trả tới chính sách đổi trả; Hỏi cách dùng tới Cẩm nang', async () => {
    const c = await mount({ orderCode: 'TT 001' });
    expect(row(c, 'order')!.getAttribute('href')).toBe('/ho-tro/chat?order=TT%20001');
    expect(row(c, 'returns')!.getAttribute('href')).toBe('/chinh-sach/doi-tra');
    expect(row(c, 'howto')!.getAttribute('href')).toBe('/cam-nang');
  });
  it('chưa đăng nhập, chat bật: Hỏi đơn hàng mời đăng nhập rồi vào chat (giữ đường quay lại); không có mã đơn thì chat trơn', async () => {
    mocks.phase = 'guest';
    const c = await mount();
    expect(row(c, 'order')!.getAttribute('href')).toContain('/dang-nhap');
    expect(decodeURIComponent(row(c, 'order')!.getAttribute('href')!)).toContain('/ho-tro/chat');
  });
  it('chat tắt: Hỏi đơn hàng mở Zalo OA với mã đơn làm ngữ cảnh (không dẫn tới chat đã tắt)', async () => {
    mocks.chatEnabled = false;
    const c = await mount({ orderCode: 'TT001' });
    expect(row(c, 'order')!.tagName).toBe('BUTTON');
    await act(async () => click(row(c, 'order')!));
    expect(mocks.oa.openChat).toHaveBeenCalledWith('Hỗ trợ đơn TT001');
  });
  it('mục Chat Zalo OA: bấm mở OA đúng một lần dù bấm đúp; có mã đơn thì kèm ngữ cảnh; không có OA thì mục này ẩn (còn 3 mục)', async () => {
    const c = await mount({ orderCode: 'TT001' });
    let release!: () => void;
    mocks.oa.openChat.mockImplementation(() => new Promise<undefined>((r) => (release = () => r(undefined))));
    await act(async () => {
      click(row(c, 'oa')!);
      click(row(c, 'oa')!);
    });
    expect(mocks.oa.openChat).toHaveBeenCalledTimes(1);
    expect(mocks.oa.openChat).toHaveBeenCalledWith('Hỗ trợ đơn TT001');
    await act(async () => release());
    mounted?.unmount();
    mocks.oa = { available: false, openChat: vi.fn(async () => undefined) };
    const none = await mount();
    expect(row(none, 'oa')).toBeNull();
    expect(none.querySelectorAll('[data-support]')).toHaveLength(3);
  });
  it('giữ đường gọi trực tiếp: một dòng nhỏ cuối có hotline (tel:) và email (mailto: kèm mã đơn); không có số thì không vẽ dòng', async () => {
    const c = await mount({ orderCode: 'TT001' });
    expect(c.querySelector('a[href="tel:0984606774"]')).not.toBeNull();
    expect(c.querySelector(`a[href="mailto:tubutree@gmail.com?subject=${encodeURIComponent('Hỗ trợ đơn TT001')}"]`)).not.toBeNull();
    mounted?.unmount();
    mocks.support = { hotline: null, email: null, zaloOaName: null };
    const none = await mount();
    expect(none.querySelector('a[href^="tel:"]')).toBeNull();
    expect(none.querySelector('a[href^="mailto:"]')).toBeNull();
  });
  it('tên truy cập của mục bắt đầu bằng chữ nhìn thấy (WCAG 2.5.3)', async () => {
    const c = await mount({ orderCode: 'TT001' });
    for (const el of Array.from(c.querySelectorAll<HTMLElement>('[data-support]'))) {
      const visible = (el.querySelector('[data-support-title]')?.textContent ?? '').trim().toLowerCase();
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').toLowerCase();
      expect(name.startsWith(visible), `${name} / ${visible}`).toBe(true);
    }
  });
});
