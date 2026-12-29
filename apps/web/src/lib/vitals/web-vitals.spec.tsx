// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/client-api', () => ({ apiFetch: vi.fn(), hasSessionMarker: () => session.on }));

import { BEACON_URL } from '@/lib/analytics';
import { parseRumConfig } from './rum-config';
import { markLab } from '../../../../../scripts/perf/lab-mark.mjs';
import { onRouterTransitionStart } from '../../instrumentation-client';
import { LAB_KEY, __resetWebVitalsForTest, netType, startWebVitals, vitalEvent, type VitalMetric, type WebVitalsLib } from './web-vitals';
import { WebVitalsReporter } from './web-vitals-reporter';

type Cb = (m: VitalMetric) => void;
function fakeLib() {
  const cbs: Record<string, Cb> = {};
  const on = (name: string) => (cb: Cb) => {
    cbs[name] = cb;
  };
  const lib: WebVitalsLib = { onLCP: on('LCP'), onCLS: on('CLS'), onINP: on('INP'), onFCP: on('FCP'), onTTFB: on('TTFB') };
  return { lib, emit: (name: string, value: number, navigationType = 'navigate') => cbs[name]!({ name, value, navigationType }) };
}

const hide = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const beaconPayload = (call: unknown[]) => JSON.parse((call[1] as URLSearchParams).get('payload')!) as { events: Array<Record<string, unknown> & { props: Record<string, unknown> }> };

let sendBeacon: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  session.on = false;
  __resetWebVitalsForTest();
  sendBeacon = vi.fn(() => true);
  fetchMock = vi.fn(async () => new Response(null));
  Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
  Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
  Object.defineProperty(navigator, 'webdriver', { value: false, configurable: true });
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  window.history.replaceState(null, '', '/san-pham/nuoc-giat-cho-be-pineboo-2-1l-22a73c?utm_source=zalo');
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebVitalsReporter', () => {
  it('cờ tắt: không tải thư viện đo, không một request nào', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => root.render(<WebVitalsReporter enabled={false} samplePct={100} />));
    hide();
    await flush();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => root.unmount());
    // Lượt tải này chưa từng bắt đầu đo: bật lại sau đó vẫn đo được.
    const { lib } = fakeLib();
    const load = vi.fn(async () => lib);
    startWebVitals(100, { load });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

/**
 * Thư viện giống bản thật ở chỗ quan trọng: không có `reportAllChanges` thì LCP/CLS/INP chỉ được báo trong trình nghe ẩn trang của chính thư viện,
 * và trình nghe đó của CLS chỉ được gắn khi FCP xảy ra (sau khi bộ thu đã gắn trình nghe của nó).
 */
function realisticLib(): WebVitalsLib {
  const late = (name: string, value: number) => (cb: (m: VitalMetric) => void, opts?: { reportAllChanges?: boolean }) => {
    if (opts?.reportAllChanges) cb({ name, value });
    else if (name === 'CLS') setTimeout(() => document.addEventListener('visibilitychange', () => cb({ name, value }), true), 0);
    else document.addEventListener('visibilitychange', () => cb({ name, value }), true);
  };
  return {
    onFCP: (cb) => cb({ name: 'FCP', value: 800 }),
    onTTFB: (cb) => cb({ name: 'TTFB', value: 90 }),
    onLCP: late('LCP', 1900),
    onINP: late('INP', 220),
    onCLS: late('CLS', 0.04),
  };
}

describe('startWebVitals — thứ tự trình nghe như thư viện thật', () => {
  it('ẩn trang mà khách chưa bấm gì: gói vẫn có LCP, CLS và INP (không chỉ TTFB, FCP)', async () => {
    startWebVitals(100, { load: async () => realisticLib(), rand: () => 0 });
    await flush();
    await flush();
    hide();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const names = beaconPayload(sendBeacon.mock.calls[0]!).events.map((e) => e.props.name).sort();
    expect(names).toEqual(['BLOCK', 'CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
  });
});

describe('startWebVitals: lần khoá dài nhất và dấu đăng nhập', () => {
  const watch = (ms: number) => () => ({ longest: () => ms, stop: vi.fn() });

  it('gói có BLOCK và mọi số đo mang auth true/false; không có mã khách nào', async () => {
    for (const on of [true, false]) {
      session.on = on;
      __resetWebVitalsForTest();
      sendBeacon.mockClear();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      const { lib, emit } = fakeLib();
      startWebVitals(100, { load: async () => lib, watch: watch(5_321.4) });
      await flush();
      emit('FCP', 700);
      hide();
      const { events } = beaconPayload(sendBeacon.mock.calls[0]!);
      expect(events.map((e) => [e.props.name, e.props.auth])).toEqual([['FCP', on], ['BLOCK', on]]);
      expect(events[1]!.props).toEqual({ name: 'BLOCK', value: 5321, rating: 'poor', route: '/san-pham/:slug', vp: 's', et: 'unknown', auth: on });
      for (const e of events) expect(Object.keys(e).sort()).toEqual(['eventId', 'eventName', 'occurredAt', 'platform', 'props']);
    }
  });

  it('khách thoát khi thư viện đo chưa tải xong: vẫn gửi nếu máy đã khoá quá 2 giây, khoá ngắn thì không gửi và vẫn chờ đo tiếp', async () => {
    startWebVitals(100, { load: () => new Promise(() => undefined), watch: watch(2_001) });
    hide();
    expect(beaconPayload(sendBeacon.mock.calls[0]!).events.map((e) => e.props.name)).toEqual(['BLOCK']);

    __resetWebVitalsForTest();
    sendBeacon.mockClear();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, watch: watch(2_000) });
    hide();
    expect(sendBeacon).not.toHaveBeenCalled();
    await flush();
    emit('FCP', 900);
    hide();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('gửi xong thì thôi đo; không được chọn mẫu hay Do Not Track thì không đo', async () => {
    const stop = vi.fn();
    const spy = vi.fn(() => ({ longest: () => 3_000, stop }));
    startWebVitals(100, { load: async () => fakeLib().lib, watch: spy });
    hide();
    expect(stop).toHaveBeenCalledTimes(1);
    spy.mockClear();
    __resetWebVitalsForTest();
    startWebVitals(10, { load: async () => fakeLib().lib, rand: () => 0.5, watch: spy });
    __resetWebVitalsForTest();
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    startWebVitals(100, { load: async () => fakeLib().lib, watch: spy });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('startWebVitals', () => {
  it('trình duyệt tự động (navigator.webdriver): không theo dõi luồng chính, ẩn trang không gửi gì', async () => {
    Object.defineProperty(navigator, 'webdriver', { value: true, configurable: true });
    const watch = vi.fn(() => ({ longest: () => 9_000, stop: vi.fn() }));
    startWebVitals(100, { load: async () => fakeLib().lib, rand: () => 0, watch });
    await flush();
    hide();
    expect(watch).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gửi đúng MỘT gói khi trang ẩn: mẫu route, nhóm khung nhìn, không mã khách, không URL thật', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0.5 });
    await flush();
    emit('TTFB', 120.4);
    emit('FCP', 900.6);
    emit('LCP', 2100.2);
    emit('LCP', 2600.7);
    emit('CLS', 0.123456);
    emit('INP', 180);
    hide();
    hide();
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon.mock.calls[0]![0]).toBe(BEACON_URL);
    const { events } = beaconPayload(sendBeacon.mock.calls[0]!);
    expect(events).toHaveLength(6);
    for (const e of events.filter((x) => x.props.name !== 'BLOCK')) {
      expect(e).toEqual(expect.objectContaining({ eventName: 'web_vital', platform: 'web' }));
      expect(e).not.toHaveProperty('anonymousId');
      expect(e).not.toHaveProperty('sessionId');
      expect(e.props).toEqual(expect.objectContaining({ route: '/san-pham/:slug', vp: 's', nav: 'navigate' }));
      expect(JSON.stringify(e)).not.toContain('pineboo');
      expect(JSON.stringify(e)).not.toContain('utm_source');
    }
    const byName = Object.fromEntries(events.map((e) => [e.props.name, e.props]));
    expect(byName.LCP).toEqual(expect.objectContaining({ value: 2601, rating: 'needs-improvement' }));
    expect(byName.CLS).toEqual(expect.objectContaining({ value: 0.1235, rating: 'needs-improvement' }));
    expect(byName.TTFB).toEqual(expect.objectContaining({ value: 120, rating: 'good' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('không được chọn mẫu thì không tải thư viện, không gửi', async () => {
    const load = vi.fn(async () => fakeLib().lib);
    startWebVitals(10, { load, rand: () => 0.5 });
    hide();
    await flush();
    expect(load).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('Do Not Track: không đo', async () => {
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    const load = vi.fn(async () => fakeLib().lib);
    startWebVitals(100, { load });
    expect(load).not.toHaveBeenCalled();
  });

  it('chưa có số đo nào thì không gửi gói rỗng; sendBeacon từ chối thì lùi về fetch keepalive không kèm cookie', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib });
    await flush();
    hide();
    expect(sendBeacon).not.toHaveBeenCalled();
    __resetWebVitalsForTest();
    sendBeacon.mockReturnValue(false);
    const second = fakeLib();
    startWebVitals(100, { load: async () => second.lib });
    await flush();
    second.emit('FCP', 1000);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    hide();
    expect(fetchMock).toHaveBeenCalledWith(BEACON_URL, expect.objectContaining({ keepalive: true, credentials: 'omit' }));
    void emit;
  });

  it('chỉ gọi một lần mỗi lượt tải trang', async () => {
    const load = vi.fn(async () => fakeLib().lib);
    startWebVitals(100, { load });
    startWebVitals(100, { load });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('startWebVitals: từ chạm tới trang mới (NAV)', () => {
  const settle = () => new Promise((r) => setTimeout(r, 80));
  const go = async (path: string) => {
    onRouterTransitionStart(path, 'push');
    window.history.pushState(null, '', path);
    await settle();
  };
  const again = () => Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  const sent = () => sendBeacon.mock.calls.flatMap((c) => beaconPayload(c).events);
  beforeEach(() => {
    document.body.innerHTML = '<div id="main-content"><h1>Trang</h1></div>';
    localStorage.clear();
  });

  it('gửi lúc ẩn trang cùng địa chỉ và cùng khuôn với các số đo khác: mẫu đường dẫn của trang tới, loại máy, không mã khách, không địa chỉ thật', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib });
    await flush();
    emit('FCP', 700);
    session.on = true;
    await go('/san-pham/nuoc-rua-chen-22a73c?ref=CTV01');
    hide();
    for (const c of sendBeacon.mock.calls) expect(c[0]).toBe(BEACON_URL);
    const nav = sent().filter((e) => e.props.name === 'NAV');
    expect(nav).toHaveLength(1);
    expect(Object.keys(nav[0]!).sort()).toEqual(['eventId', 'eventName', 'occurredAt', 'platform', 'props']);
    expect(nav[0]!.props).toEqual({ name: 'NAV', value: expect.any(Number), rating: 'good', route: '/san-pham/:slug', vp: 's', et: 'unknown', auth: true, done: true });
    expect(JSON.stringify(nav)).not.toMatch(/nuoc-rua-chen|CTV01/);
  });

  it('lượt chuyển trang sau lần ẩn trang đầu vẫn được gửi ở lần ẩn sau; số đo của lượt tải không gửi lại', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib });
    await flush();
    emit('FCP', 700);
    hide();
    again();
    sendBeacon.mockClear();
    await go('/gio-hang');
    hide();
    hide();
    expect(sent().map((e) => e.props.name)).toEqual(['NAV']);
  });

  it('không xong: done=false và xếp loại kém dù mới chờ một chút', async () => {
    startWebVitals(100, { load: async () => fakeLib().lib });
    onRouterTransitionStart('/uu-dai', 'push');
    window.dispatchEvent(new Event('pagehide'));
    expect(sent().map((e) => e.props)).toEqual([expect.objectContaining({ name: 'NAV', route: '/uu-dai', done: false, rating: 'poor' })]);
  });

  it('đủ 8 lượt (trần một lô của máy chủ) thì gửi ngay, không chờ ẩn trang', async () => {
    startWebVitals(100, { load: async () => fakeLib().lib });
    for (let i = 0; i < 9; i += 1) await go(i % 2 ? '/gio-hang' : '/uu-dai');
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(8);
    hide();
    expect(sent().filter((e) => e.props.name === 'NAV')).toHaveLength(9);
  });

  it('không được chọn mẫu hay Do Not Track: không đo', async () => {
    startWebVitals(10, { load: async () => fakeLib().lib, rand: () => 0.5 });
    await go('/gio-hang');
    hide();
    again();
    __resetWebVitalsForTest();
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    startWebVitals(100, { load: async () => fakeLib().lib });
    await go('/uu-dai');
    hide();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('máy đo của mình (có dấu tubu_lab): đo như khách nhưng không gửi gì; không có dấu thì gửi', async () => {
    const load = vi.fn(async () => fakeLib().lib);
    localStorage.setItem(LAB_KEY, '1');
    startWebVitals(100, { load, watch: () => ({ longest: () => 9_000, stop: vi.fn() }) });
    expect(load).toHaveBeenCalled();
    await go('/gio-hang');
    hide();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    again();
    localStorage.clear();
    await go('/uu-dai');
    hide();
    expect(sent().map((e) => e.props.route)).toEqual(['/uu-dai']);
  });

  it('script đo dùng đúng dấu mà web đọc', async () => {
    const run = vi.fn();
    await markLab({ addInitScript: run } as never);
    (run.mock.calls[0]![0] as (k: string) => void)(run.mock.calls[0]![1] as string);
    expect(localStorage.getItem(LAB_KEY)).toBe('1');
  });
});

describe('vitalEvent / netType / parseRumConfig', () => {
  it('làm tròn ms, CLS 4 số lẻ; navigationType lạ bị bỏ', () => {
    const e = vitalEvent({ name: 'INP', value: 499.6, navigationType: 'weird' }, { route: '/', vp: 'l', et: '4g', auth: false }, 'id', 'at');
    expect(e.props).toEqual({ name: 'INP', value: 500, rating: 'needs-improvement', route: '/', vp: 'l', et: '4g', auth: false });
  });

  it('loại mạng ngoài danh sách là unknown', () => {
    expect(netType({ connection: { effectiveType: '4g' } } as unknown as Navigator)).toBe('4g');
    expect(netType({ connection: { effectiveType: '5g' } } as unknown as Navigator)).toBe('unknown');
    expect(netType(undefined)).toBe('unknown');
  });

  it('cờ chỉ bật khi enabled true và tỉ lệ > 0', () => {
    expect(parseRumConfig({ perfRum: { enabled: true, samplePct: 100 } })).toEqual({ enabled: true, samplePct: 100 });
    expect(parseRumConfig({ perfRum: { enabled: true, samplePct: 0 } }).enabled).toBe(false);
    expect(parseRumConfig({ perfRum: { enabled: 'true', samplePct: 100 } }).enabled).toBe(false);
    expect(parseRumConfig({})).toEqual({ enabled: false, samplePct: 0 });
    expect(parseRumConfig(null).enabled).toBe(false);
  });
});
