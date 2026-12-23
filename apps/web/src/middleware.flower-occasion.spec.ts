// @vitest-environment node
import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { OCCASION_KEYS, resetOccasionRedirectForTest } from '@/lib/flower-occasion-route';
import { middleware } from './middleware';

const visit = async (path: string, init: { method?: string; host?: string } = {}) => {
  const host = init.host ?? 'tubutree.com';
  return middleware(new NextRequest(`https://${host}${path}`, { headers: { host }, method: init.method ?? 'GET' }), { waitUntil: vi.fn() } as unknown as NextFetchEvent);
};
const fetchMock = vi.fn();
/** Mã mà chính trang dịp đang trả (kể cả bản 404 còn lưu). */
const pageAnswers = (status: number) => fetchMock.mockImplementation(async () => new Response(null, { status }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T00:00:00Z') });
  vi.stubEnv('PORT', '3000');
  resetOccasionRedirectForTest();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('middleware: /hoa-tuoi?dip=<dịp> sang trang dịp', () => {
  it('chỉ có dip và trang dịp trả 200: 301 một chặng, giữ tham số đo lường, trình duyệt chỉ nhớ 60 giây', async () => {
    pageAnswers(200);
    for (const p of ['/hoa-tuoi?dip=sinh-nhat&utm_source=zalo', '/hoa-tuoi/?dip=sinh-nhat&utm_source=zalo']) {
      const res = await visit(p);
      expect(res.status).toBe(301);
      expect(res.headers.get('location')).toBe('https://tubutree.com/hoa-tuoi/sinh-nhat?utm_source=zalo');
      expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:3000/hoa-tuoi/sinh-nhat', expect.objectContaining({ method: 'HEAD', redirect: 'manual', cache: 'no-store' }));
  });
  it('trang dịp còn trả 404 (thiếu mẫu, khu tắt, hoặc bản 404 còn lưu dù vừa đủ mẫu): giữ trang lọc, không đưa khách tới 404', async () => {
    pageAnswers(404);
    expect((await visit('/hoa-tuoi?dip=tet')).status).toBe(200);
    vi.advanceTimersByTime(60_001);
    pageAnswers(200);
    expect((await visit('/hoa-tuoi?dip=tet')).status).toBe(301);
  });
  it('nhiều lượt cùng lúc dùng chung một phép hỏi', async () => {
    pageAnswers(200);
    const all = await Promise.all(Array.from({ length: 5 }, () => visit('/hoa-tuoi?dip=noel')));
    expect(all.map((r) => r.status)).toEqual([301, 301, 301, 301, 301]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('kèm bộ lọc khác, trang 2 trở đi, dịp lạ, trang khác, POST, tên miền gian hàng: không chuyển, không hỏi', async () => {
    pageAnswers(200);
    for (const p of ['/hoa-tuoi', '/hoa-tuoi?dip=tet&gia=tren-1tr', '/hoa-tuoi?dip=tet&loai=bo-hoa', '/hoa-tuoi?dip=tet&trang=2', '/hoa-tuoi?dip=la', '/hoa-tuoi?dip=toString', '/san-pham?dip=tet', '/hoa-tuoi/tet?dip=tet']) {
      expect((await visit(p)).status, p).toBe(200);
    }
    expect((await visit('/hoa-tuoi?dip=tet', { method: 'POST' })).status).toBe(200);
    expect((await visit('/hoa-tuoi?dip=tet', { host: 'ctv-an.tubutree.com' })).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('không hỏi được hoặc trang lỗi 5xx: giữ trang lọc, 10 giây sau hỏi lại; kết quả tốt nhớ 60 giây', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
    pageAnswers(200);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
    vi.advanceTimersByTime(10_001);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(301);
    pageAnswers(500);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(301);
    vi.advanceTimersByTime(60_001);
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
  });
  it('không biết cổng của chính mình: giữ trang lọc', async () => {
    vi.stubEnv('PORT', '');
    expect((await visit('/hoa-tuoi?dip=noel')).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('danh sách dịp rút gọn của middleware khớp danh sách thật', () => {
    expect(OCCASION_KEYS).toEqual(FLOWER_OCCASIONS.map((o) => o.key));
  });
});

describe('middleware: /hoa-tuoi/<dịp lạ>', () => {
  it('trả 404 ngay, không để Next dựng và lưu một bản cho mỗi đường dẫn rác; dịp thật thì đi tiếp', async () => {
    for (const p of ['/hoa-tuoi/la-hoac', '/hoa-tuoi/toString', '/hoa-tuoi/__proto__']) expect((await visit(p)).status, p).toBe(404);
    for (const o of FLOWER_OCCASIONS) expect((await visit(`/hoa-tuoi/${o.key}`)).status, o.key).toBe(200);
  });
});
