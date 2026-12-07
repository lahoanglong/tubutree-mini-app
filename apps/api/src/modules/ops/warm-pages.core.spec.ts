import { DEFAULT_COUNT, fetchBestSellerSlugs, formatRows, getOnly, isFailed, isSlow, pageUrls, parseWarmArgs, warmAll, warmOne, type FetchLike } from './warm-pages.core';

const body = (chunks: number) => {
  let left = chunks;
  return { getReader: () => ({ read: async () => (left-- > 0 ? { done: false, value: new Uint8Array(1) } : { done: true }) }) };
};
const res = (status: number, json: unknown = {}, chunks = 2) => ({ status, ok: status >= 200 && status < 300, body: body(chunks), json: async () => json });

describe('warm-pages: chỉ GET', () => {
  it('getOnly cho GET (kể cả không khai method) và ném với mọi phương thức khác, không gọi fetch bên trong', () => {
    const inner = jest.fn(async () => res(200));
    const f = getOnly(inner as unknown as FetchLike);
    void f('https://x/a');
    void f('https://x/b', { method: 'get' });
    expect(inner.mock.calls.map((c) => (c as unknown as [string, { method: string }])[1].method)).toEqual(['GET', 'GET']);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) expect(() => f('https://x/c', { method: m })).toThrow(/chỉ gửi GET/);
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it('toàn bộ chuỗi (lấy danh sách rồi làm ấm) chỉ phát ra GET', async () => {
    const methods: string[] = [];
    const inner: FetchLike = async (url, init) => {
      methods.push(init?.method ?? 'GET');
      return url.includes('/products?') ? res(200, { data: [{ slug: 'sp-a' }, { slug: 'sp-b' }] }) : res(200);
    };
    const f = getOnly(inner);
    const slugs = await fetchBestSellerSlugs(f, 'https://api.example/api/', 20);
    await warmAll(f, pageUrls('https://web.example/', slugs), () => 0);
    expect(methods.length).toBe(1 + 4);
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});

describe('warm-pages: danh sách trang', () => {
  it('trang chủ, Danh mục rồi từng sản phẩm; bỏ trùng, bỏ slug lạ, cắt đúng số lượng, gọi API đúng đường dẫn', async () => {
    const calls: string[] = [];
    const inner: FetchLike = async (url) => {
      calls.push(url);
      return res(200, { data: [{ slug: 'a-1' }, { slug: 'a-1' }, { slug: '../etc' }, { slug: 'B C' }, { slug: 5 }, { slug: 'b-2' }, { slug: 'c-3' }] });
    };
    const slugs = await fetchBestSellerSlugs(inner, 'https://api.example/api/', 2);
    expect(calls).toEqual(['https://api.example/api/products?limit=2&sort=best_seller']);
    expect(slugs).toEqual(['a-1', 'b-2']);
    expect(pageUrls('https://web.example/', slugs)).toEqual(['https://web.example/', 'https://web.example/san-pham', 'https://web.example/san-pham/a-1', 'https://web.example/san-pham/b-2']);
  });

  it('API trả lỗi thì ném, không làm ấm lung tung', async () => {
    await expect(fetchBestSellerSlugs(async () => res(503), 'https://api.example/api', 20)).rejects.toThrow('503');
  });
});

describe('warm-pages: đo và in', () => {
  it('TTFB đo tới khi có đầu phản hồi, tổng đo tới khi đọc hết thân', async () => {
    let t = 0;
    const clock = () => t;
    const inner: FetchLike = async () => {
      t += 120;
      const b = { getReader: () => ({ read: async () => { t += 50; return { done: t > 270 } as { done: boolean }; } }) };
      return { status: 200, ok: true, body: b, json: async () => ({}) };
    };
    const row = await warmOne(inner, 'https://x/', clock);
    expect(row).toMatchObject({ status: 200, ttfbMs: 120 });
    expect(row.totalMs).toBeGreaterThan(row.ttfbMs);
  });

  it('ném khi gửi: dòng LỖI status 0, các trang khác vẫn chạy', async () => {
    const inner: FetchLike = async (url) => {
      if (url.endsWith('/bad')) throw new Error('mạng');
      return res(200);
    };
    const rows = await warmAll(inner, ['https://x/ok', 'https://x/bad', 'https://x/ok2'], () => 0);
    expect(rows.map((r) => r.status)).toEqual([200, 0, 200]);
    expect(rows.filter(isFailed)).toHaveLength(1);
  });

  it('chậm = TTFB > ngưỡng (đúng ngưỡng thì chưa chậm); lỗi không tính là chậm; bảng ghi dấu', () => {
    const rows = [
      { url: 'https://x/a', status: 200, ttfbMs: 300, totalMs: 310 },
      { url: 'https://x/b', status: 200, ttfbMs: 301, totalMs: 320 },
      { url: 'https://x/c', status: 500, ttfbMs: 999, totalMs: 999 },
    ];
    expect(rows.map((r) => isSlow(r, 300))).toEqual([false, true, false]);
    const t = formatRows(rows, 300);
    expect(t.split('\n')).toHaveLength(4);
    expect(t).toContain('<- chậm (>300 ms)');
    expect(t).toContain('<- LỖI');
    expect(t.split('\n')[1]).not.toContain('<-');
  });

  it('tham số: mặc định, ép về khoảng hợp lệ, --strict', () => {
    expect(parseWarmArgs([])).toEqual({ web: 'https://tubutree.com', api: 'https://api.tubutree.com/api', count: DEFAULT_COUNT, runs: 2, maxMs: 300, strict: false });
    expect(parseWarmArgs(['--count=5', '--runs=3', '--max-ms=250', '--strict', '--web=http://localhost:3112'])).toMatchObject({ count: 5, runs: 3, maxMs: 250, strict: true, web: 'http://localhost:3112' });
    expect(parseWarmArgs(['--count=0', '--runs=99', '--max-ms=abc'])).toMatchObject({ count: DEFAULT_COUNT, runs: 2, maxMs: 300 });
  });
});
