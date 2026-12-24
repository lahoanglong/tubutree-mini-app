import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const body = {
  items: [
    {
      id: 'p1',
      slug: 'gel',
      name: 'Gel',
      brand: 'Fuwa3e',
      shortDesc: null,
      description: 'Mô tả',
      thumbnail: '/public-image/product/p1/0?v=1',
      images: [],
      variations: [{ sku: 'S1', name: '', retailPrice: 50_000, salePrice: null, stock: 1, imageUrl: null }],
    },
  ],
};
const json = (status: number, data: unknown = {}) => new Response(JSON.stringify(data), { status });
const MIN = 60_000;

describe('GET /feed/san-pham.xml', () => {
  const api = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  let GET: () => Promise<Response>;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-23T00:00:00Z') });
    vi.stubGlobal('fetch', api);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.mockReset();
    vi.resetModules();
    ({ GET } = await import('./route'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('cờ tắt (API 404): 404, và loạt lượt đọc sau không gọi API lại trong 1 phút', async () => {
    api.mockImplementation(async () => json(404));
    expect((await GET()).status).toBe(404);
    expect((await GET()).status).toBe(404);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('cờ bật: XML, ảnh API phục vụ thành URL tuyệt đối; đọc lại và đọc đồng thời dùng chung một lượt gọi API', async () => {
    api.mockImplementation(async () => json(200, body));
    const [a, b] = await Promise.all([GET(), GET()]);
    expect(a.status).toBe(200);
    expect(a.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    const xml = await a.text();
    expect(xml).toMatch(/<g:image_link>https?:\/\/[^<]+\/public-image\/product\/p1\/0\?v=1<\/g:image_link>/);
    expect(await b.text()).toBe(xml);
    vi.advanceTimersByTime(14 * MIN);
    await GET();
    expect(api).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * MIN);
    await GET();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('tắt cờ sau khi đã có bản nhớ: hết hạn nhớ thì 404, không giữ bản cũ', async () => {
    api.mockImplementationOnce(async () => json(200, body)).mockImplementation(async () => json(404));
    expect((await GET()).status).toBe(200);
    vi.advanceTimersByTime(16 * MIN);
    expect((await GET()).status).toBe(404);
  });

  it('API lỗi: giữ bản tốt gần nhất tới 6 giờ rồi 503', async () => {
    api.mockImplementationOnce(async () => json(200, body)).mockImplementation(async () => json(500));
    const good = await (await GET()).text();
    vi.advanceTimersByTime(16 * MIN);
    expect(await (await GET()).text()).toBe(good);
    await GET();
    expect(api).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(6 * 60 * MIN);
    const down = await GET();
    expect(down.status).toBe(503);
    expect(down.headers.get('cache-control')).toBe('no-store');
  });

  it('API lỗi khi chưa có bản nào: 503, và loạt lượt đọc sau không gọi API lại trong 1 phút', async () => {
    api.mockImplementation(async () => json(500));
    for (let i = 0; i < 3; i++) expect((await GET()).status).toBe(503);
    expect(api).toHaveBeenCalledTimes(1);
    api.mockImplementation(async () => json(200, body));
    vi.advanceTimersByTime(MIN + 1);
    expect((await GET()).status).toBe(200);
  });

  it('API treo: bỏ cuộc theo hạn chờ rồi trả bản tốt gần nhất', async () => {
    const hang = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(hang.signal);
    api
      .mockImplementationOnce(async () => json(200, body))
      .mockImplementation((_url, init) => new Promise((_ok, fail) => init?.signal?.addEventListener('abort', () => fail(new Error('hết hạn chờ')))));
    const good = await (await GET()).text();
    vi.advanceTimersByTime(16 * MIN);
    const pending = GET();
    hang.abort();
    expect(await (await pending).text()).toBe(good);
    expect(timeout.mock.lastCall![0]).toBeLessThanOrEqual(20_000);
  });

  describe('Giờ vàng hết khi XML còn đang được nhớ', () => {
    // Đợt hết sau 5 phút, trong hạn nhớ 15 phút.
    const flash = [{ flashPrice: 30_000, startAt: '2026-12-22T23:00:00.000Z', endAt: '2026-12-23T00:05:00.000Z' }];
    const withFlash = { items: [{ ...body.items[0]!, variations: [{ ...body.items[0]!.variations[0]!, id: 'v1', flash }] }] };

    it('đúng giờ kết thúc là về giá thường, không gọi lại API', async () => {
      api.mockImplementation(async () => json(200, withFlash));
      const running = await (await GET()).text();
      expect(running).toContain('<g:sale_price>30000 VND</g:sale_price>');
      expect(running).toContain('<g:sale_price_effective_date>2026-12-23T06:00+0700/2026-12-23T07:05+0700</g:sale_price_effective_date>');
      vi.advanceTimersByTime(5 * MIN - 1);
      expect(await (await GET()).text()).toBe(running);
      vi.advanceTimersByTime(1);
      const ended = await (await GET()).text();
      expect(ended).toContain('<g:price>50000 VND</g:price>');
      expect(ended).not.toContain('sale_price');
      expect(api).toHaveBeenCalledTimes(1);
    });

    it('API lỗi sau khi đợt hết: bản cũ trả ra cũng đã về giá thường', async () => {
      api.mockImplementationOnce(async () => json(200, withFlash)).mockImplementation(async () => json(500));
      expect(await (await GET()).text()).toContain('sale_price');
      vi.advanceTimersByTime(16 * MIN);
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain('sale_price');
    });
  });

  it('danh mục rỗng khi cờ bật: 503 thay vì feed rỗng làm Google và Meta gỡ hết món', async () => {
    api.mockImplementation(async () => json(200, { items: [] }));
    expect((await GET()).status).toBe(503);
  });
});
