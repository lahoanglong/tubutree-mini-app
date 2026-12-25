// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { QueryClient, QueryObserver, useQuery } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ up: vi.fn(), path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.path }));
vi.mock('@/lib/use-chunk-recovery', () => ({ serverAnswers: mocks.up }));

import { DATA_SLOW_MS, NAV_SLOW_MS, NAV_STUCK_MS, NOTICE_MS, NavProgress } from './nav-progress';
import { onRouterTransitionStart } from '../instrumentation-client';
import { announceNotice, NAV_FAILED_EVENT } from '@/lib/notice';

let r: Rendered | null = null;
const html = document.documentElement;
const pending = () => html.hasAttribute('data-nav-pending');
const note = () => r!.container.querySelector('[data-testid="nav-note"]')!.textContent;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const nav = new EventTarget();

beforeEach(() => {
  vi.useFakeTimers();
  mocks.up.mockReset().mockResolvedValue(false);
  mocks.path = '/';
  window.history.replaceState({}, '', '/');
  (window as { navigation?: EventTarget }).navigation = nav;
  r = render(<NavProgress />);
});
afterEach(() => {
  r?.unmount();
  r = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.querySelectorAll('a').forEach((a) => a.remove());
});

const hardNavigate = (path: string) => {
  const e = Object.assign(new Event('navigate', { cancelable: true }), { hashChange: false, downloadRequest: null, destination: { url: window.location.origin + path, sameDocument: false } });
  act(() => void nav.dispatchEvent(e));
  return e;
};

describe('NavProgress', () => {
  it('bắt đầu chuyển trang: thanh hiện ngay, nút vừa chạm báo chờ; địa chỉ đổi thì cả hai tắt', async () => {
    const btn = document.createElement('button');
    document.body.append(btn);
    btn.click();
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    expect(pending()).toBe(true);
    expect(btn.hasAttribute('data-tap-wait')).toBe(true);
    window.history.pushState({}, '', '/uu-dai');
    await wait(100);
    expect(pending()).toBe(false);
    expect(btn.hasAttribute('data-tap-wait')).toBe(false);
    btn.remove();
  });

  it('lùi trang, đổi về đúng địa chỉ đang đứng, địa chỉ ngoài: không bật thanh', () => {
    act(() => onRouterTransitionStart('/uu-dai', 'traverse'));
    act(() => onRouterTransitionStart('/', 'push'));
    act(() => onRouterTransitionStart('https://zalo.me/x', 'push'));
    expect(pending()).toBe(false);
  });

  it('đang chờ trang khác mà bấm về đúng trang đang đứng: lượt cũ thôi, không báo chậm và không mời thử lại', async () => {
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    await wait(1_000);
    act(() => onRouterTransitionStart('/', 'push'));
    expect(pending()).toBe(false);
    await wait(NAV_STUCK_MS + 1_000);
    expect(note()).toBe('');
  });

  it('chậm thì nói đang chậm, quá lâu thì cho thử lại', async () => {
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    await wait(NAV_SLOW_MS - 200);
    expect(note()).toBe('');
    await wait(400);
    expect(note()).toBe('Mạng chậm, vẫn đang tải…');
    await wait(NAV_STUCK_MS - NAV_SLOW_MS);
    expect(note()).toBe('Tải chậm quá, thử lại nhé.Thử lại');
    expect(pending(), 'yêu cầu vẫn đang chạy').toBe(true);
  });

  it('trang về muộn sau 15 giây, chỉ đổi phần lọc trên địa chỉ: câu lỗi và thanh đều tắt', async () => {
    window.history.replaceState({}, '', '/san-pham');
    act(() => onRouterTransitionStart('/san-pham?loc=a', 'push'));
    await wait(NAV_STUCK_MS + 5_000);
    expect(note()).toContain('Tải chậm quá');
    window.history.pushState({}, '', '/san-pham?loc=a');
    await wait(200);
    expect(note()).toBe('');
    expect(pending()).toBe(false);
  });

  it('yêu cầu hỏng sau 15 giây: vẫn chặn được trang lỗi trống', async () => {
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    await wait(NAV_STUCK_MS + 5_000);
    expect(hardNavigate('/uu-dai').defaultPrevented).toBe(true);
    await wait(10);
    expect(note()).toContain('Thử lại');
    expect(pending()).toBe(false);
  });

  it('chuyển trang hỏng: báo cho nút đang khoá chờ rời trang biết để nhả', async () => {
    const heard = vi.fn();
    window.addEventListener(NAV_FAILED_EVENT, heard);
    act(() => onRouterTransitionStart('/thanh-toan', 'push'));
    hardNavigate('/thanh-toan');
    await wait(10);
    window.removeEventListener(NAV_FAILED_EVENT, heard);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('mất mạng: chặn lượt chuyển của trình duyệt (ra trang lỗi trống), giữ khách lại kèm Thử lại', async () => {
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    const e = hardNavigate('/uu-dai');
    expect(e.defaultPrevented).toBe(true);
    await wait(10);
    expect(mocks.up).toHaveBeenCalledOnce();
    expect(note()).toContain('Thử lại');
    expect(pending()).toBe(false);
  });

  it('không chặn lượt chuyển trình duyệt nào khác (đăng nhập Zalo, link thường)', () => {
    expect(hardNavigate('/dang-nhap').defaultPrevented).toBe(false);
    act(() => onRouterTransitionStart('/uu-dai', 'push'));
    expect(hardNavigate('/dang-nhap').defaultPrevented).toBe(false);
  });

  it('máy báo mất mạng: hỏi máy chủ rồi mới chặn hẳn, link không đưa khách ra trang trắng', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const a = document.createElement('a');
    a.href = '/uu-dai';
    document.body.append(a);
    const e = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => void a.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    await wait(10);
    expect(note()).toBe('Có vẻ mất mạng. Kiểm tra kết nối rồi thử lại nhé.Thử lại');
  });

  it('khối chờ dữ liệu lần đầu quá 5 giây: nói đang chậm; dữ liệu về thì tắt', async () => {
    r!.unmount();
    let done!: (v: string) => void;
    const Block = () => <i>{useQuery({ queryKey: ['x'], queryFn: () => new Promise<string>((res) => (done = res)) }).data}</i>;
    r = render(
      <>
        <NavProgress />
        <Block />
      </>,
      new QueryClient(),
    );
    await wait(DATA_SLOW_MS - 100);
    expect(note()).toBe('');
    await wait(200);
    expect(note()).toBe('Mạng chậm, vẫn đang tải…');
    done('xong');
    await wait(10);
    expect(note()).toBe('');
  });

  it('dữ liệu đi về dưới 5 giây: khung trang không vẽ lại lần nào, kẻo cắt ngang lượt vẽ trang đang dở', async () => {
    r!.unmount();
    let commits = 0;
    const client = new QueryClient();
    r = render(
      <Profiler id="nav" onRender={() => (commits += 1)}>
        <NavProgress />
      </Profiler>,
      client,
    );
    const mounted = commits;
    const stops = [1_000, 2_000, 3_000].map((ms) =>
      new QueryObserver(client, { queryKey: ['khối', ms], queryFn: () => new Promise((done) => setTimeout(() => done(ms), ms)) }).subscribe(() => {}),
    );
    await wait(4_000);
    expect(client.isFetching()).toBe(0);
    expect(commits).toBe(mounted);
    stops.forEach((stop) => stop());
  });

  it('vùng báo có ở mọi trang nên không nhận role status của câu trạng thái riêng từng màn; trình đọc màn hình vẫn được báo', () => {
    const el = r!.container.querySelector('[data-testid="nav-note"]')!;
    expect(r!.container.querySelector('[role="status"]')).toBeNull();
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.getAttribute('aria-atomic')).toBe('true');
  });

  it('câu báo chung tự tắt', async () => {
    act(() => announceNotice('Máy chủ đang bận, thử lại nhé.'));
    expect(note()).toBe('Máy chủ đang bận, thử lại nhé.');
    await wait(NOTICE_MS + 10);
    expect(note()).toBe('');
  });
});
