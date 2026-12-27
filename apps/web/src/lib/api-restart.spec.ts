import { createServer, get as httpGet, ServerResponse, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiUnavailableError, getProduct } from './api';
import { API_RESTART_WAIT_MS, clearApiDown, markApiDown } from './api-restart';
import { answerApiRestartWith503 } from './api-restart-server';
import { takeRenderedDuringRestart } from '../../isr-cache-handler.mjs';

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refused = () => new TypeError('fetch failed');

beforeEach(() => clearApiDown());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getProduct khi API đang khởi động lại', () => {
  beforeEach(() => void vi.useFakeTimers());

  it.each([
    ['mất kết nối', () => Promise.reject(refused())],
    ['502', async () => reply(502)],
    ['503', async () => reply(503)],
    ['504', async () => reply(504)],
  ])('%s vài giây rồi API lên: trả món, không ném', async (_name, down) => {
    const upAt = Date.now() + 9_000;
    vi.stubGlobal('fetch', vi.fn(() => (Date.now() < upAt ? down() : Promise.resolve(reply(200, { slug: 'a' })))));
    const seen = vi.fn();
    void getProduct('a').then(seen, seen);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ slug: 'a' }));
  });

  it('API lên rồi báo 404: vẫn là không có món', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(refused()).mockResolvedValue(reply(404)));
    const seen = vi.fn();
    void getProduct('khong-co').then(seen, seen);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen).toHaveBeenCalledWith(null);
  });

  it('API không lên: ném ApiUnavailableError đúng lúc hết trần, không gọi thêm sau đó', async () => {
    const fetchMock = vi.fn().mockRejectedValue(refused());
    vi.stubGlobal('fetch', fetchMock);
    const done = vi.fn();
    void getProduct('a').catch(done);
    await vi.advanceTimersByTimeAsync(API_RESTART_WAIT_MS - 1_000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done.mock.calls[0]![0]).toBeInstanceOf(ApiUnavailableError);
    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  // Đo trên máy tạm 27/12: trang ném lỗi thì Next dựng thêm một lượt cho trang lỗi, gọi lại getProduct, khách chờ 24 giây thay vì 12.
  it('món vừa hết trần: lượt dựng kế tiếp không chờ thêm một trần nữa; món khác vẫn được chờ', async () => {
    const fetchMock = vi.fn().mockRejectedValue(refused());
    vi.stubGlobal('fetch', fetchMock);
    const first = vi.fn();
    void getProduct('a').catch(first);
    await vi.advanceTimersByTimeAsync(API_RESTART_WAIT_MS);
    expect(first).toHaveBeenCalledTimes(1);

    const again = vi.fn();
    const other = vi.fn();
    void getProduct('a').catch(again);
    void getProduct('b').catch(other);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(again.mock.calls[0]?.[0]).toBeInstanceOf(ApiUnavailableError);
    expect(other).not.toHaveBeenCalled();
  });

  it('API nhận kết nối mà treo ngay từ lượt gọi đầu: cũng dừng ở trần, lượt dựng trang lỗi chỉ thêm 1 giây', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<never>(() => undefined)));
    const first = vi.fn();
    void getProduct('a').catch(first);
    await vi.advanceTimersByTimeAsync(API_RESTART_WAIT_MS);
    expect(first.mock.calls[0]?.[0]).toBeInstanceOf(ApiUnavailableError);
    const again = vi.fn();
    void getProduct('a').catch(again);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(again.mock.calls[0]?.[0]).toBeInstanceOf(ApiUnavailableError);
  });

  it('món có khách vào liên tục: lượt hỏng nhanh không gia hạn dấu, vài giây sau khách mới lại được chờ', async () => {
    let up = false;
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!up) throw refused();
      return reply(200, { slug: 'a' });
    }));
    void getProduct('a').catch(() => undefined);
    await vi.advanceTimersByTimeAsync(API_RESTART_WAIT_MS);
    for (let i = 0; i < 2; i++) {
      void getProduct('a').catch(() => undefined);
      await vi.advanceTimersByTimeAsync(3_000);
    }
    const seen = vi.fn();
    void getProduct('a').then(seen, seen);
    await vi.advanceTimersByTimeAsync(3_000);
    up = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ slug: 'a' }));
  });

  // Trong lúc món đang chờ, chân trang và cấu hình đã hỏng và rơi về giá trị dự phòng: trang đó trả cho khách được nhưng không được lưu.
  it('phải chờ mới lấy được món: báo cho lớp cache; lấy được ngay thì không', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(refused()).mockImplementation(async () => reply(200, { slug: 'a' })));
    void getProduct('a').catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    void getProduct('b').catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(takeRenderedDuringRestart('/san-pham/a')).toBe(true);
    expect(takeRenderedDuringRestart('/san-pham/a')).toBe(false);
    expect(takeRenderedDuringRestart('/san-pham/b')).toBe(false);
  });

  it('lượt thử lại bị treo cũng dừng ở trần', async () => {
    const hang = () => new Promise<never>(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(refused()).mockImplementation(hang));
    const done = vi.fn();
    void getProduct('a').catch(done);
    await vi.advanceTimersByTimeAsync(API_RESTART_WAIT_MS + 100);
    expect(done).toHaveBeenCalledTimes(1);
  });

  // React và Next gộp các fetch giống hệt nhau trong một lượt dựng: gọi lại không kèm `signal` thì nhận đúng lời hứa đã hỏng của lượt đầu.
  it('lượt đầu không có signal, các lượt thử lại có signal', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(refused()).mockResolvedValue(reply(200, { slug: 'a' }));
    vi.stubGlobal('fetch', fetchMock);
    void getProduct('a').catch(() => undefined);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![1]).not.toHaveProperty('signal');
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ signal: expect.any(AbortSignal), next: { revalidate: 300 } });
  });

  it.each([429, 500])('%i không phải API khởi động lại: ném ngay, không thử lại', async (status) => {
    const fetchMock = vi.fn(async () => reply(status));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getProduct('a')).rejects.toThrow(String(status));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('lúc next build không chờ', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    const fetchMock = vi.fn().mockRejectedValue(refused());
    vi.stubGlobal('fetch', fetchMock);
    await expect(getProduct('a')).rejects.toBeInstanceOf(ApiUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('mã trả về của trang món khi hết trần chờ', () => {
  let server: Server;
  let restore: () => void;
  const ask = (path: string) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      httpGet({ port: (server.address() as AddressInfo).port, path }, (res) => resolve(res.resume())).on('error', reject);
    });

  beforeEach(async () => {
    restore = answerApiRestartWith503();
    server = createServer((req, res) => {
      res.statusCode = Number(new URL(req.url!, 'http://x').searchParams.get('ma') ?? 500);
      res.setHeader('cache-control', 's-maxage=300');
      res.end('x');
    });
    await new Promise<void>((r) => void server.listen(0, r));
  });
  afterEach(async () => {
    restore();
    await new Promise((r) => server.close(r));
  });

  it('500 vì API vắng mặt: thành 503, có Retry-After, không cho lưu', async () => {
    markApiDown('a');
    const res = await ask('/san-pham/a?utm_source=x');
    expect(res.statusCode).toBe(503);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  // Bản build tách trang và instrumentation thành hai gói, mỗi gói một bản mô-đun.
  it('dấu ghi từ một bản mô-đun khác vẫn thấy', async () => {
    vi.resetModules();
    const otherCopy = await import('./api-restart');
    expect(otherCopy.markApiDown).not.toBe(markApiDown);
    otherCopy.markApiDown('a');
    expect((await ask('/san-pham/a')).statusCode).toBe(503);
  });

  it('instrumentation gắn phần đổi mã khi máy chủ khởi động', async () => {
    restore();
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SENTRY_DSN', '');
    vi.doMock('./guide-warmer', () => ({ startGuideWarmer: () => undefined }));
    const before = ServerResponse.prototype.writeHead;
    try {
      await (await import('../instrumentation')).register();
      markApiDown('a');
      expect((await ask('/san-pham/a')).statusCode).toBe(503);
    } finally {
      ServerResponse.prototype.writeHead = before;
      vi.doUnmock('./guide-warmer');
    }
  });

  it.each([
    ['500 do lỗi mã, API vẫn chạy', '/san-pham/a', false, 500],
    ['500 của món khác món vừa hết trần', '/san-pham/b', true, 500],
    ['404', '/san-pham/a?ma=404', true, 404],
    ['200', '/san-pham/a?ma=200', true, 200],
    ['trang khác', '/cam-nang/a', true, 500],
    ['danh sách sản phẩm', '/san-pham', true, 500],
  ])('%s: giữ nguyên', async (_name, path, down, status) => {
    if (down) markApiDown('a');
    const res = await ask(path);
    expect(res.statusCode).toBe(status);
    expect(res.headers['retry-after']).toBeUndefined();
  });
});
