// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/client-api', () => ({ apiFetch: vi.fn(), hasSessionMarker: () => false }));

import { BEACON_URL } from '@/lib/analytics';
import { __resetWebVitalsForTest, startWebVitals, type VitalMetric, type WebVitalsLib } from './web-vitals';

/** P-T-TG-WEB-VITALS: bù ranh giới của bộ thu số đo: lấy mẫu, tên và giá trị hợp lệ, "số mới nhất thắng", một gói duy nhất, lỗi tải thư viện, tuỳ chọn báo mọi lần đổi. */
type Cb = (m: VitalMetric) => void;
function fakeLib() {
  const cbs: Record<string, Cb> = {};
  const opts: Record<string, unknown> = {};
  const on = (name: string) => (cb: Cb, o?: unknown) => {
    cbs[name] = cb;
    opts[name] = o;
  };
  const lib: WebVitalsLib = { onLCP: on('LCP'), onCLS: on('CLS'), onINP: on('INP'), onFCP: on('FCP'), onTTFB: on('TTFB') };
  return {
    lib,
    opts,
    emit: (name: string, value: number, navigationType = 'navigate') => cbs[name]!({ name, value, navigationType }),
    /** Báo một số đo mang tên bất kỳ qua trình nghe đã đăng ký của chỉ số khác (thư viện lạ báo tên không có trong danh sách). */
    emitAs: (viaCallback: string, name: string, value: number) => cbs[viaCallback]!({ name, value, navigationType: 'navigate' }),
  };
}
const setVisibility = (v: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
const hide = () => setVisibility('hidden');
const flush = () => new Promise((r) => setTimeout(r, 0));
const payload = (call: unknown[]) => JSON.parse((call[1] as URLSearchParams).get('payload')!) as { events: { props: Record<string, unknown> }[] };

let sendBeacon: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  __resetWebVitalsForTest();
  sendBeacon = vi.fn(() => true);
  fetchMock = vi.fn(async () => new Response(null));
  Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
  Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
  vi.stubGlobal('fetch', fetchMock);
  setVisibility('visible');
  window.history.replaceState(null, '', '/');
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe('lấy mẫu', () => {
  it('chọn mẫu khi rand*100 < tỉ lệ (nghiêm ngặt): rand 0,0999 với 10% được chọn, rand 0,1 thì không; 100% luôn chọn; 0% không bao giờ', async () => {
    const run = async (pct: number, rand: number) => {
      __resetWebVitalsForTest();
      const load = vi.fn(async () => fakeLib().lib);
      startWebVitals(pct, { load, rand: () => rand });
      await flush();
      return load.mock.calls.length;
    };
    expect(await run(10, 0.0999)).toBe(1);
    expect(await run(10, 0.1)).toBe(0);
    expect(await run(100, 0.999999)).toBe(1);
    expect(await run(0, 0)).toBe(0);
  });
});

describe('số đo hợp lệ và gói gửi', () => {
  it('tên lạ (FID) và giá trị không hữu hạn (NaN, Infinity) bị bỏ; gói chỉ có số hợp lệ', async () => {
    const { lib, emit, emitAs } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('FCP', 800);
    emit('LCP', Number.NaN);
    emit('INP', Number.POSITIVE_INFINITY);
    emitAs('LCP', 'FID', 12);
    hide();
    const names = payload(sendBeacon.mock.calls[0]!).events.map((e) => e.props.name);
    expect(names).toEqual(['FCP', 'BLOCK']);
  });

  it('cùng một chỉ số báo nhiều lần: giá trị MỚI NHẤT thắng, mỗi chỉ số một dòng', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('CLS', 0.05);
    emit('CLS', 0.2);
    emit('TTFB', 100);
    hide();
    const events = payload(sendBeacon.mock.calls[0]!).events;
    expect(events.map((e) => e.props.name)).toEqual(['CLS', 'TTFB', 'BLOCK']);
    expect(events.find((e) => e.props.name === 'CLS')!.props.value).toBe(0.2);
  });

  it('gửi xong thì số đo đến sau bị bỏ và không có gói thứ hai (ẩn tiếp, pagehide)', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('FCP', 700);
    hide();
    emit('LCP', 3000);
    setVisibility('visible');
    hide();
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(payload(sendBeacon.mock.calls[0]!).events.map((e) => e.props.name)).toEqual(['FCP', 'BLOCK']);
  });

  it('trang còn hiện thì không gửi; chỉ pagehide cũng gửi được một gói', async () => {
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('FCP', 700);
    setVisibility('visible');
    expect(sendBeacon).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon.mock.calls[0]![0]).toBe(BEACON_URL);
  });

  it('sendBeacon ném lỗi: lùi về fetch keepalive không kèm cookie (no-cors)', async () => {
    sendBeacon.mockImplementation(() => {
      throw new Error('blocked');
    });
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('FCP', 700);
    hide();
    expect(fetchMock).toHaveBeenCalledWith(BEACON_URL, expect.objectContaining({ method: 'POST', keepalive: true, credentials: 'omit', mode: 'no-cors' }));
  });

  it('fetch dự phòng lỗi thì không ném (lời hứa bị nuốt)', async () => {
    sendBeacon.mockReturnValue(false);
    fetchMock.mockRejectedValue(new Error('net'));
    const { lib, emit } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    emit('FCP', 700);
    expect(() => hide()).not.toThrow();
    await flush();
  });
});

describe('thư viện đo', () => {
  it('LCP, CLS, INP đăng ký với reportAllChanges: true; FCP và TTFB không có tuỳ chọn', async () => {
    const { lib, opts } = fakeLib();
    startWebVitals(100, { load: async () => lib, rand: () => 0 });
    await flush();
    for (const n of ['LCP', 'CLS', 'INP']) expect(opts[n]).toEqual({ reportAllChanges: true });
    for (const n of ['FCP', 'TTFB']) expect(opts[n]).toBeUndefined();
  });

  it('tải thư viện lỗi: không ném, không gửi gì', async () => {
    startWebVitals(100, { load: async () => { throw new Error('chunk 404'); }, rand: () => 0 });
    await flush();
    hide();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
