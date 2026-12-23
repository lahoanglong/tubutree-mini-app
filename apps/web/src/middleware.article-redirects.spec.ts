// @vitest-environment node
import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetArticleRedirectsForTest } from '@/lib/article-redirects';
import { middleware } from './middleware';

const waitUntil = vi.fn();
const visit = async (path: string, init: { method?: string; host?: string } = {}) => {
  const host = init.host ?? 'tubutree.com';
  return middleware(new NextRequest(`https://${host}${path}`, { headers: { host }, method: init.method ?? 'GET' }), { waitUntil } as unknown as NextFetchEvent);
};
const rows = (r: unknown, status = 200) => new Response(JSON.stringify(r), { status });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T00:00:00Z') });
  resetArticleRedirectsForTest();
  waitUntil.mockReset();
  fetchMock.mockReset().mockImplementation(async () => rows([{ from: 'bai-a', to: 'bai-b' }]));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('middleware: chuyển hướng bài Cẩm nang đã gộp hoặc đổi slug', () => {
  it('slug cũ: 301 thật, giữ query, cache ngắn để còn hoàn tác được', async () => {
    const res = await visit('/cam-nang/bai-a?utm_source=zalo');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://tubutree.com/cam-nang/bai-b?utm_source=zalo');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
  });

  it('có dấu / cuối vẫn một chặng', async () => {
    const res = await visit('/cam-nang/bai-a/');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://tubutree.com/cam-nang/bai-b');
  });

  it('bài khác đi thẳng; nhiều lượt trong một phút chỉ hỏi API một lần', async () => {
    const all = await Promise.all([visit('/cam-nang/bai-b'), visit('/cam-nang/bai-c'), visit('/cam-nang/bai-a')]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 301]);
    await visit('/cam-nang/bai-b');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('trang khác, trang con của Cẩm nang và POST không hỏi API', async () => {
    for (const p of ['/', '/san-pham/bai-a', '/cam-nang', '/cam-nang/video', '/cam-nang/chu-de/bai-a']) await visit(p);
    await visit('/cam-nang/bai-a', { method: 'POST' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('API lỗi hoặc bản cũ chưa có endpoint: trang vẫn mở, không hỏi dồn dập', async () => {
    const bad: (() => Promise<Response>)[] = [
      async () => Promise.reject(new Error('down')),
      async () => rows({ message: 'x' }, 500),
      async () => rows({ message: 'x' }, 404),
      async () => rows({ la: 1 }),
    ];
    for (const impl of bad) {
      resetArticleRedirectsForTest();
      fetchMock.mockReset().mockImplementation(impl);
      expect((await visit('/cam-nang/bai-a')).status).toBe(200);
      expect((await visit('/cam-nang/bai-a')).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('hết hạn: trả bảng đang có rồi làm mới phía sau', async () => {
    await visit('/cam-nang/bai-a');
    vi.setSystemTime(Date.now() + 61_000);
    fetchMock.mockImplementation(async () => rows([]));
    expect((await visit('/cam-nang/bai-a')).status).toBe(301);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0]![0];
    expect((await visit('/cam-nang/bai-a')).status).toBe(200);
  });

  it('bảng quá cũ (trên 5 phút) thì chờ bảng mới; API hỏng vẫn dùng bảng cũ', async () => {
    await visit('/cam-nang/bai-a');
    vi.setSystemTime(Date.now() + 301_000);
    fetchMock.mockImplementation(async () => rows([{ from: 'bai-a', to: 'bai-c' }]));
    expect((await visit('/cam-nang/bai-a')).headers.get('location')).toContain('/cam-nang/bai-c');
    vi.setSystemTime(Date.now() + 301_000);
    fetchMock.mockImplementation(async () => Promise.reject(new Error('down')));
    expect((await visit('/cam-nang/bai-a')).headers.get('location')).toContain('/cam-nang/bai-c');
  });

  it('dòng hỏng (thiếu trường, tự trỏ vào mình, slug lạ) bị bỏ', async () => {
    fetchMock.mockImplementation(async () => rows([null, { from: 'bai-a' }, { from: 'bai-a', to: 'bai-a' }, { from: 'bai-a', to: '/evil.com' }]));
    expect((await visit('/cam-nang/bai-a')).status).toBe(200);
  });

  it('host cũ app.*: vẫn chuyển, kèm noindex', async () => {
    const res = await visit('/cam-nang/bai-a', { host: 'app.tubutree.com' });
    expect(res.status).toBe(301);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});
