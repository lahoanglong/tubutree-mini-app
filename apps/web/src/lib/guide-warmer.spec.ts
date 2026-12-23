import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_REVALIDATE_S, startGuideWarmer, WARM_EVERY_MS, warmGuidePages } from './guide-warmer';

const BASE = 'http://127.0.0.1:3000';
const html = (body: string, status = 200) => new Response(body, { status });

afterEach(() => {
  vi.useRealTimers();
});

describe('làm ấm trang Cẩm nang', () => {
  it('bài hẹn giờ lên trang không trễ quá 10 phút: hạn cache cộng một nhịp gọi dưới 600 giây', () => {
    for (const page of ['cam-nang/page.tsx', 'cam-nang/chu-de/[slug]/page.tsx']) {
      expect(readFileSync(join(__dirname, '../app', page), 'utf8')).toContain(`export const revalidate = ${GUIDE_REVALIDATE_S};`);
    }
    expect(GUIDE_REVALIDATE_S + WARM_EVERY_MS / 1000).toBeLessThan(600);
  });

  it('gọi trang Cẩm nang, sitemap và mỗi trang chủ đề có trên trang đúng một lần', async () => {
    const get = vi.fn(async (url: string) =>
      html(url.endsWith('/cam-nang') ? '<a href="/cam-nang/chu-de/me-va-be">a</a><a href="/cam-nang/chu-de/me-va-be">b</a><a href="/cam-nang/chu-de/gia-dinh?x=1">c</a><a href="/cam-nang/bai-1">d</a>' : ''),
    );
    await warmGuidePages(BASE, get);
    expect(get.mock.calls.map(([u]) => u).sort()).toEqual([`${BASE}/cam-nang`, `${BASE}/cam-nang/chu-de/gia-dinh`, `${BASE}/cam-nang/chu-de/me-va-be`, `${BASE}/sitemap.xml`]);
  });

  it('một trang lỗi không chặn trang khác và không ném', async () => {
    const get = vi.fn(async (url: string) => {
      if (url.endsWith('/cam-nang')) throw new Error('ECONNREFUSED');
      return html('');
    });
    await expect(warmGuidePages(BASE, get)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledWith(`${BASE}/sitemap.xml`);
  });

  it('không chạy chồng: lượt trước chưa xong thì bỏ nhịp', async () => {
    vi.useFakeTimers();
    const get = vi.fn(() => new Promise<Response>(() => {}));
    const stop = startGuideWarmer(BASE, get);
    await vi.advanceTimersByTimeAsync(WARM_EVERY_MS);
    const first = get.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(WARM_EVERY_MS);
    expect(get.mock.calls.length).toBe(first);
    stop();
  });
});
