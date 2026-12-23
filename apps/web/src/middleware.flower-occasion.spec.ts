// @vitest-environment node
import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { flowerFilterQuery } from '@tubutree/app-core/zone-filters';
import { OCCASION_TAGS, resetOccasionRedirectForTest } from '@/lib/flower-occasion-route';
import { middleware } from './middleware';

const visit = async (path: string, init: { method?: string; host?: string } = {}) => {
  const host = init.host ?? 'tubutree.com';
  return middleware(new NextRequest(`https://${host}${path}`, { headers: { host }, method: init.method ?? 'GET' }), { waitUntil: vi.fn() } as unknown as NextFetchEvent);
};
const fetchMock = vi.fn();
const serve = (total: number, flowerZoneEnabled = true) =>
  fetchMock.mockImplementation(async (url: string) => new Response(JSON.stringify(url.includes('/config/public') ? { flowerZoneEnabled } : { data: [], meta: { total } })));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T00:00:00Z') });
  resetOccasionRedirectForTest();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('middleware: /hoa-tuoi?dip=<dịp> sang trang dịp', () => {
  it('chỉ có dip và trang dịp tồn tại: 301 một chặng, giữ tham số đo lường, trình duyệt chỉ nhớ 60 giây', async () => {
    serve(8);
    for (const p of ['/hoa-tuoi?dip=sinh-nhat&utm_source=zalo', '/hoa-tuoi/?dip=sinh-nhat&utm_source=zalo']) {
      const res = await visit(p);
      expect(res.status).toBe(301);
      expect(res.headers.get('location')).toBe('https://tubutree.com/hoa-tuoi/sinh-nhat?utm_source=zalo');
      expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60');
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('dưới 8 mẫu hoặc khu tắt: giữ trang lọc', async () => {
    serve(7);
    expect((await visit('/hoa-tuoi?dip=tet')).status).toBe(200);
    resetOccasionRedirectForTest();
    serve(100, false);
    expect((await visit('/hoa-tuoi?dip=tet')).status).toBe(200);
  });
  it('kèm bộ lọc khác, trang 2 trở đi, dịp lạ, trang khác, POST, tên miền gian hàng: không chuyển, không hỏi API', async () => {
    serve(100);
    for (const p of ['/hoa-tuoi', '/hoa-tuoi?dip=tet&gia=tren-1tr', '/hoa-tuoi?dip=tet&loai=bo-hoa', '/hoa-tuoi?dip=tet&trang=2', '/hoa-tuoi?dip=la', '/hoa-tuoi?dip=toString', '/san-pham?dip=tet', '/hoa-tuoi/tet?dip=tet']) {
      expect((await visit(p)).status, p).toBe(200);
    }
    expect((await visit('/hoa-tuoi?dip=tet', { method: 'POST' })).status).toBe(200);
    expect((await visit('/hoa-tuoi?dip=tet', { host: 'ctv-an.tubutree.com' })).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('API lỗi: giữ trang lọc, 10 giây sau hỏi lại; kết quả tốt nhớ 60 giây', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
    serve(48);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
    vi.advanceTimersByTime(10_001);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(301);
    serve(2);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(301);
    vi.advanceTimersByTime(60_001);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
  });
  it('bảng thẻ rút gọn của middleware khớp bộ lọc dịp thật', () => {
    expect(OCCASION_TAGS).toEqual(Object.fromEntries(FLOWER_OCCASIONS.map((o) => [o.key, flowerFilterQuery({ occasion: o.key, band: null, kind: null }).tags])));
  });
});
