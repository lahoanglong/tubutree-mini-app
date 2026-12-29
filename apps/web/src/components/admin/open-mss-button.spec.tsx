// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { OpenMssButton } from './open-mss-button';

const SIGNIN_URL = 'https://mss.example.test/staff-signin#ticket=abc';
const FAILED = 'Chưa mở được MSS. Thử lại sau, hoặc đăng nhập MSS bằng mật khẩu.';

let mounted: Rendered | null = null;
let net: ReturnType<typeof mockFetch>;
let tab: { opener: unknown; close: ReturnType<typeof vi.fn>; location: { replace: ReturnType<typeof vi.fn> } };
const open = vi.fn();

const serve = (enabled: boolean, post: { status?: number; body: unknown } = { status: 201, body: { url: SIGNIN_URL } }) => {
  net = mockFetch({ '/admin/mss/staff-signin': (init) => (init?.method === 'POST' ? post : { body: { enabled } }) });
  vi.stubGlobal('fetch', vi.fn(net.fn));
};
const methods = () => net.calls.map((c) => c.init?.method ?? 'GET');
const mount = async () => {
  mounted = render(<OpenMssButton />);
  await flush();
  return mounted.container;
};

beforeEach(() => {
  tab = { opener: window, close: vi.fn(), location: { replace: vi.fn() } };
  open.mockReset().mockReturnValue(tab);
  vi.stubGlobal('open', open);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('nút Mở MSS', () => {
  it('cờ tắt: không vẽ gì', async () => {
    serve(false);
    expect((await mount()).innerHTML).toBe('');
  });

  it('bấm: mở tab ngay trong cú bấm, lấy vé rồi đưa tab đó sang MSS; tab mới không với lại được trang quản trị', async () => {
    serve(true);
    const c = await mount();
    const b = c.querySelector('button')!;
    expect(b.textContent).toBe('Mở MSS');
    expect(b.className).toContain('min-h-[44px]');
    click(b);
    expect(open).toHaveBeenCalledTimes(1);
    expect(tab.opener).toBeNull();
    await flush();
    expect(methods()).toEqual(['GET', 'POST']);
    expect(tab.location.replace).toHaveBeenCalledWith(SIGNIN_URL);
    expect(c.innerHTML).not.toContain('ticket');
  });

  it('máy chủ báo lỗi: đóng tab trống, nói lý do, bấm lại được', async () => {
    serve(true, { status: 503, body: { message: FAILED } });
    const c = await mount();
    click(c.querySelector('button'));
    await flush();
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[role="alert"]')!.textContent).toBe(FAILED);
    expect(c.querySelector('button')!.disabled).toBe(false);
  });

  it('trình duyệt chặn tab mới: báo và không lấy vé', async () => {
    serve(true);
    open.mockReturnValue(null);
    const c = await mount();
    click(c.querySelector('button'));
    await flush();
    expect(methods()).toEqual(['GET']);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('chặn');
  });

  it('bấm hai lần liền: một tab, một vé', async () => {
    serve(true);
    const c = await mount();
    const b = c.querySelector('button');
    click(b);
    click(b);
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(methods()).toEqual(['GET', 'POST']);
  });
});
