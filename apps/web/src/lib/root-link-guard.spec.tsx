// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('@/lib/route-map', async (orig) => ({ ...(await orig<object>()), isWebRouteReady: () => true }));

import { rootLinkSteps, smartPush, useRootLinkGuard } from './root-link-guard';

const prevIs = (...paths: string[]) => (to: string) => (paths[0] === to ? 1 : paths[1] === to ? 2 : 0) as 0 | 1 | 2;

describe('rootLinkSteps: link giữa hai tab gốc', () => {
  it('đích là tab ngay trước: lùi 1; là tab trước nữa: lùi 2', () => {
    expect(rootLinkSteps({ from: '/uu-dai', to: '/', decorated: false }, prevIs('/'))).toBe(1);
    expect(rootLinkSteps({ from: '/san-pham', to: '/', decorated: false }, prevIs('/uu-dai', '/'))).toBe(2);
  });

  it('đích chưa có trong hai mục trước: để link đẩy như thường', () => {
    expect(rootLinkSteps({ from: '/', to: '/uu-dai', decorated: false }, prevIs())).toBe(0);
  });

  it('link kèm query/hash là một trạng thái cụ thể của tab: không lùi thay', () => {
    expect(rootLinkSteps({ from: '/', to: '/uu-dai', decorated: true }, prevIs('/uu-dai'))).toBe(0);
  });

  it('một trong hai đầu không phải tab gốc, hoặc cùng trang: không can thiệp', () => {
    expect(rootLinkSteps({ from: '/gio-hang', to: '/', decorated: false }, prevIs('/'))).toBe(0);
    expect(rootLinkSteps({ from: '/', to: '/gio-hang', decorated: false }, prevIs('/gio-hang'))).toBe(0);
    expect(rootLinkSteps({ from: '/', to: '/', decorated: false }, prevIs('/'))).toBe(0);
  });
});

function Guard() {
  useRootLinkGuard();
  return null;
}

describe('useRootLinkGuard: bắt click ở pha capture', () => {
  let mounted: Rendered | null = null;
  const link = (href: string, attrs: Record<string, string> = {}) => {
    const a = document.createElement('a');
    a.href = href;
    for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
    // jsdom không điều hướng; chặn mặc định ở pha bubble chỉ để khỏi cảnh báo "not implemented".
    a.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(a);
    return a;
  };
  const press = (a: HTMLAnchorElement, init: MouseEventInit = {}) => {
    let prevented = false;
    const probe = (e: Event) => {
      prevented = e.defaultPrevented;
    };
    // Đọc `defaultPrevented` ngay sau pha capture của document, trước listener của chính link.
    a.addEventListener('click', probe, true);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
    a.remove();
    return prevented;
  };
  const setup = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    window.history.replaceState({ __NA: true }, '', '/');
    window.history.pushState({ __NA: true }, '', '/uu-dai');
    mounted = render(createElement(Guard));
    return vi.spyOn(window.history, 'go').mockImplementation(() => {});
  };
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    vi.restoreAllMocks();
  });

  it('điện thoại: link về tab gốc ngay trước thì chặn điều hướng và lùi một mục', () => {
    const go = setup(375);
    expect(press(link('/'))).toBe(true);
    expect(go).toHaveBeenCalledWith(-1);
  });

  it('từ md trở lên không can thiệp', () => {
    const go = setup(1024);
    expect(press(link('/'))).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it('bỏ qua link trong thanh đáy, link mở tab khác, và click kèm phím bổ trợ', () => {
    const go = setup(375);
    const nav = document.createElement('div');
    nav.setAttribute('data-bottom-nav', '');
    document.body.appendChild(nav);
    const inNav = link('/');
    nav.appendChild(inNav);
    expect(press(inNav)).toBe(false);
    nav.remove();
    expect(press(link('/', { target: '_blank' }))).toBe(false);
    expect(press(link('/'), { metaKey: true })).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });
});

describe('smartPush: lối đi tới tab gốc từ nút, thẻ, sheet', () => {
  const enterAt = (path: string) => Object.getPrototypeOf(window.history).replaceState.call(window.history, { __NA: true }, '', path);
  const router = () => ({ back: vi.fn(), push: vi.fn() });

  it('đang ở tab gốc, đích là tab gốc trần ngay trước: lùi thật một mục, không đẩy bản sao', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/');
    window.history.pushState({ __NA: true }, '', '/uu-dai');
    const r = router();
    smartPush(r, '/');
    expect(go).toHaveBeenCalledWith(-1);
    expect(r.push).not.toHaveBeenCalled();
    go.mockRestore();
  });

  it('đích chưa có trong lịch sử: đẩy như thường', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/');
    const r = router();
    smartPush(r, '/san-pham');
    expect(r.push).toHaveBeenCalledWith('/san-pham');
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });

  it('từ trang con về đúng trang ngay trước: back(), không đẩy', () => {
    enterAt('/san-pham');
    window.history.pushState({ __NA: true }, '', '/quet-ma/ket-qua');
    const r = router();
    smartPush(r, '/san-pham');
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.push).not.toHaveBeenCalled();
  });

  it('đích kèm query là một trạng thái cụ thể: đẩy, không lùi thay', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/uu-dai');
    window.history.pushState({ __NA: true }, '', '/');
    const r = router();
    smartPush(r, '/uu-dai?tab=ma');
    expect(go).not.toHaveBeenCalled();
    expect(r.push).toHaveBeenCalledWith('/uu-dai?tab=ma');
    go.mockRestore();
  });
});
