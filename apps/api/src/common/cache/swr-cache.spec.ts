import { SwrCache, stableQueryKey } from './swr-cache';

const flush = () => new Promise((r) => setImmediate(r));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const make = (extra: Partial<ConstructorParameters<typeof SwrCache<string>>[0]> = {}) =>
  new SwrCache<string>({ name: 't', freshMs: 10_000, staleMs: 60_000, maxEntries: 3, ...extra });

describe('SwrCache', () => {
  it('còn tươi: không gọi lại hàm dựng', async () => {
    const c = make();
    const load = jest.fn().mockResolvedValue('v1');
    expect(await c.get('k', load, 0)).toBe('v1');
    expect(await c.get('k', load, 9_999)).toBe('v1');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('đã cũ trong hạn dùng tạm: trả bản cũ NGAY, dựng lại ở nền đúng một lần, lần sau thấy bản mới', async () => {
    const c = make();
    await c.get('k', async () => 'v1', 0);
    const next = deferred<string>();
    const load = jest.fn(() => next.promise);
    // Lượt dựng chưa xong mà get đã trả: khách không chờ.
    expect(await c.get('k', load, 10_000)).toBe('v1');
    expect(await c.get('k', load, 10_001)).toBe('v1');
    expect(load).toHaveBeenCalledTimes(1);
    next.resolve('v2');
    await flush();
    expect(await c.get('k', load, 10_002)).toBe('v2');
    expect(c.stats()).toMatchObject({ fresh: 1, stale: 2, miss: 1 });
  });

  it('quá hạn dùng tạm: chờ dựng, không trả bản quá cũ', async () => {
    const c = make();
    await c.get('k', async () => 'v1', 0);
    expect(await c.get('k', async () => 'v2', 60_000)).toBe('v2');
  });

  it('nhiều request đồng thời lúc chưa có bản: một lượt dựng', async () => {
    const c = make();
    const d = deferred<string>();
    const load = jest.fn(() => d.promise);
    const all = Promise.all([c.get('k', load, 0), c.get('k', load, 0), c.get('k', load, 0)]);
    d.resolve('v');
    expect(await all).toEqual(['v', 'v', 'v']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('lượt dựng chờ lỗi: ném cho người gọi, không nhớ lỗi, lần sau dựng lại', async () => {
    const c = make();
    await expect(c.get('k', async () => { throw new Error('db'); }, 0)).rejects.toThrow('db');
    expect(await c.get('k', async () => 'v', 1)).toBe('v');
  });

  it('hàm dựng ném lỗi ĐỒNG BỘ (không phải async): không kẹt lời hứa hỏng, lần sau dựng lại', async () => {
    const c = make();
    const boom = (() => { throw new Error('sync'); }) as unknown as () => Promise<string>;
    await expect(c.get('k', boom, 0)).rejects.toThrow('sync');
    expect(await c.get('k', async () => 'v', 1)).toBe('v');
  });

  it('dựng lại ở nền lỗi: giữ bản cũ, không thử lại trước retryMs', async () => {
    const c = make({ retryMs: 5_000 });
    await c.get('k', async () => 'v1', 0);
    const failing = jest.fn().mockRejectedValue(new Error('db'));
    expect(await c.get('k', failing, 10_000)).toBe('v1');
    await flush();
    expect(await c.get('k', failing, 12_000)).toBe('v1');
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await c.get('k', async () => 'v2', 15_000)).toBe('v1');
    await flush();
    expect(await c.get('k', async () => 'v3', 15_001)).toBe('v2');
    expect(c.stats().refreshFailed).toBe(1);
  });

  it('bản thiếu khối không thay bản đủ đang có; chưa có bản đủ thì chỉ nhớ ngắn, không dùng tạm', async () => {
    const c = make({ isDegraded: (v) => v.startsWith('partial'), degradedFreshMs: 3_000 });
    await c.get('ok', async () => 'full', 0);
    expect(await c.get('ok', async () => 'partial-1', 10_000)).toBe('full');
    await flush();
    expect(await c.get('ok', async () => 'partial-2', 13_000)).toBe('full');

    expect(await c.get('cold', async () => 'partial-a', 0)).toBe('partial-a');
    expect(await c.get('cold', async () => 'partial-b', 2_999)).toBe('partial-a');
    // Qua 3 giây: không trả bản thiếu khối cũ, chờ dựng lại.
    expect(await c.get('cold', async () => 'full', 3_000)).toBe('full');
  });

  it('invalidate: lượt dựng đang bay từ trước không ghi bản cũ trở lại', async () => {
    const c = make();
    const d = deferred<string>();
    const pending = c.get('k', () => d.promise, 0);
    c.invalidate();
    d.resolve('old');
    expect(await pending).toBe('old');
    expect(await c.get('k', async () => 'new', 1)).toBe('new');
  });

  it('invalidate một khoá chỉ bỏ khoá đó', async () => {
    const c = make();
    await c.get('a', async () => 'a1', 0);
    await c.get('b', async () => 'b1', 0);
    c.invalidate('a');
    expect(await c.get('a', async () => 'a2', 1)).toBe('a2');
    expect(await c.get('b', async () => 'b2', 1)).toBe('b1');
  });

  it('có trần số khoá: bỏ khoá lâu không dùng nhất', async () => {
    const c = make({ maxEntries: 2 });
    await c.get('a', async () => 'a', 0);
    await c.get('b', async () => 'b', 0);
    await c.get('a', async () => 'x', 1);
    await c.get('c', async () => 'c', 2);
    expect(c.stats().size).toBe(2);
    expect(await c.get('a', async () => 'a2', 3)).toBe('a');
    expect(await c.get('b', async () => 'b2', 3)).toBe('b2');
  });

  it('cấu hình sai thì báo ngay lúc dựng', () => {
    expect(() => make({ freshMs: 10, staleMs: 5 })).toThrow();
    expect(() => make({ maxEntries: 0 })).toThrow();
  });
});

describe('stableQueryKey', () => {
  it('không phụ thuộc thứ tự trường, bỏ trường undefined', () => {
    expect(stableQueryKey({ b: 2, a: 1, c: undefined })).toBe(stableQueryKey({ a: 1, b: 2 }));
    expect(stableQueryKey({ a: 1 })).not.toBe(stableQueryKey({ a: '1' }));
  });
});
