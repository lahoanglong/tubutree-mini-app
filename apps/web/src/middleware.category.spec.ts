// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { middleware } from './middleware';
import { resetCategorySlugCache } from './lib/category-redirect';

const TREE = [
  { id: 'c-nha', slug: 'nha-cua', name: 'Nhà cửa', children: [{ id: 'c-rua', slug: 'rua-chen', name: 'Rửa chén' }] },
  { id: 'c-la', slug: 'slug có dấu', name: 'Lạ' },
];
const fetchMock = vi.fn();
const visit = async (path: string, host = 'tubutree.com') => middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }));
const locationOf = (res: Response) => {
  const l = res.headers.get('location');
  if (!l) return null;
  const u = new URL(l, 'https://tubutree.com');
  return u.pathname + u.search;
};

beforeEach(() => {
  resetCategorySlugCache();
  fetchMock.mockReset().mockImplementation(async () => Response.json(TREE));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('middleware: /san-pham?category=<id> đứng một mình', () => {
  it('301 thẳng sang /danh-muc/<slug>, cả danh mục con', async () => {
    const res = await visit('/san-pham?category=c-nha');
    expect(res.status).toBe(301);
    expect(locationOf(res)).toBe('/danh-muc/nha-cua');
    expect(locationOf(await visit('/san-pham?category=c-rua'))).toBe('/danh-muc/rua-chen');
  });

  it('giữ utm_*, ref, src và mọi tham số lạ đúng thứ tự', async () => {
    const res = await visit('/san-pham?utm_source=zalo&category=c-nha&utm_campaign=tet&ref=AN1&src=qr&l=Ab3_');
    expect(res.status).toBe(301);
    expect(locationOf(res)).toBe('/danh-muc/nha-cua?utm_source=zalo&utm_campaign=tet&ref=AN1&src=qr&l=Ab3_');
  });

  it('chỉ chuyển hướng lượt đọc: HEAD có, POST thì đi tiếp', async () => {
    const send = (method: string) => middleware(new NextRequest('https://tubutree.com/san-pham?category=c-nha', { method, headers: { host: 'tubutree.com' } }));
    expect((await send('HEAD')).status).toBe(301);
    expect(locationOf(await send('POST'))).toBeNull();
  });

  it('banner cũ ghi slug thay cho id vẫn tới đúng trang', async () => {
    expect(locationOf(await visit('/san-pham?category=nha-cua'))).toBe('/danh-muc/nha-cua');
  });

  it('kèm bộ lọc, sắp xếp, từ khoá, trang 2: đi tiếp như cũ và không hỏi API', async () => {
    for (const qs of ['category=c-nha&sort=newest', 'category=c-nha&inStock=1', 'category=c-nha&q=x', 'category=c-nha&page=2', 'category=c-nha&brand=Tubu', 'q=x', 'category=']) {
      const res = await visit(`/san-pham?${qs}`);
      expect(res.status, qs).toBe(200);
      expect(locationOf(res), qs).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('id không có trong cây, slug không mở được: đi tiếp, không chuyển hướng', async () => {
    for (const id of ['khong-co', 'c-la']) expect(locationOf(await visit(`/san-pham?category=${id}`)), id).toBeNull();
  });

  it('API lỗi hay trả sai dạng: đi tiếp để trang tự xử lý; lượt sau có dữ liệu thì chuyển', async () => {
    vi.useFakeTimers();
    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect(locationOf(await visit('/san-pham?category=c-nha'))).toBeNull();
    vi.advanceTimersByTime(60_000);
    fetchMock.mockImplementationOnce(async () => Response.json({ message: 'x' }));
    expect(locationOf(await visit('/san-pham?category=c-nha'))).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(locationOf(await visit('/san-pham?category=c-nha'))).toBe('/danh-muc/nha-cua');
  });

  it('cây danh mục được nhớ: nhiều lượt cùng lúc và liên tiếp chỉ một lần gọi API; hết hạn mà API lỗi thì dùng bản cũ', async () => {
    vi.useFakeTimers();
    await Promise.all([visit('/san-pham?category=c-nha'), visit('/san-pham?category=c-rua')]);
    await visit('/san-pham?category=c-nha');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(6 * 60_000);
    fetchMock.mockRejectedValue(new Error('down'));
    expect(locationOf(await visit('/san-pham?category=c-nha'))).toBe('/danh-muc/nha-cua');
  });
});

describe('middleware: /danh-muc/<slug>', () => {
  it('slug không thể có thật: 404 ngay, không chạm trang; slug hợp khuôn đi tiếp', async () => {
    for (const p of ['/danh-muc/%3Cx%3E', '/danh-muc/co%20dau', `/danh-muc/${'a'.repeat(121)}`]) expect((await visit(p)).status, p).toBe(404);
    expect((await visit('/danh-muc/nha-cua')).status).toBe(200);
  });
});
