// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUM_OFF, getRumConfig, parseRumConfig } from './rum-config';

/** P-T-TG-WEB-VITALS: cờ đo tốc độ đọc ở máy chủ (môi trường node: không có window, như lúc layout dựng trang). */
describe('parseRumConfig: biên tỉ lệ lấy mẫu', () => {
  it('tỉ lệ vượt 100 bị kẹp về 100; số lẻ dương được giữ', () => {
    expect(parseRumConfig({ perfRum: { enabled: true, samplePct: 250 } })).toEqual({ enabled: true, samplePct: 100 });
    expect(parseRumConfig({ perfRum: { enabled: true, samplePct: 0.5 } })).toEqual({ enabled: true, samplePct: 0.5 });
    expect(parseRumConfig({ perfRum: { enabled: true, samplePct: 100 } }).samplePct).toBe(100);
  });
  it('tỉ lệ âm, 0, NaN, Infinity, chuỗi, null, thiếu → tắt', () => {
    for (const pct of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY, '50', null, undefined]) {
      expect(parseRumConfig({ perfRum: { enabled: true, samplePct: pct } })).toEqual(RUM_OFF);
    }
  });
  it('enabled khác đúng boolean true (1, "true", false, thiếu) → tắt; perfRum không phải đối tượng → tắt', () => {
    for (const enabled of [1, 'true', false, undefined]) expect(parseRumConfig({ perfRum: { enabled, samplePct: 50 } })).toEqual(RUM_OFF);
    for (const json of [undefined, 5, 'x', [], { perfRum: null }, { perfRum: 'on' }]) expect(parseRumConfig(json)).toEqual(RUM_OFF);
  });
});

describe('getRumConfig', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.THROTTLE_BYPASS_TOKEN;
  });
  const ok = (json: unknown) => ({ ok: true, json: async () => json });

  it('đọc /config/public với hạn làm mới 1 giờ và trả cờ đã kiểm', async () => {
    fetchMock.mockResolvedValue(ok({ perfRum: { enabled: true, samplePct: 20 } }));
    expect(await getRumConfig()).toEqual({ enabled: true, samplePct: 20 });
    const [url, init] = fetchMock.mock.calls[0] as [string, { next: { revalidate: number }; headers?: unknown }];
    expect(url).toMatch(/\/config\/public$/);
    expect(init.next).toEqual({ revalidate: 3600 });
  });

  it('có THROTTLE_BYPASS_TOKEN ở máy chủ: gửi header x-throttle-bypass; không có: không gửi header nào', async () => {
    fetchMock.mockResolvedValue(ok({}));
    process.env.THROTTLE_BYPASS_TOKEN = 'tok-test';
    await getRumConfig();
    expect((fetchMock.mock.calls[0]![1] as { headers: Record<string, string> }).headers).toEqual({ 'x-throttle-bypass': 'tok-test' });
    delete process.env.THROTTLE_BYPASS_TOKEN;
    await getRumConfig();
    expect(fetchMock.mock.calls[1]![1]).not.toHaveProperty('headers');
  });

  it('máy chủ trả lỗi (không ok), fetch ném lỗi, hoặc JSON hỏng → tắt (không ném)', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ perfRum: { enabled: true, samplePct: 100 } }) });
    expect(await getRumConfig()).toEqual(RUM_OFF);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await getRumConfig()).toEqual(RUM_OFF);
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError('bad json'); } });
    expect(await getRumConfig()).toEqual(RUM_OFF);
  });
});
