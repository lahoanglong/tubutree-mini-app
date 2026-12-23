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

  it('lần đọc đầu có thể là bản cũ: đọc lại rồi mới vào từng trang chủ đề và trang bài có trên bản mới, mỗi trang một lần', async () => {
    let guideReads = 0;
    const get = vi.fn(async (url: string) => {
      if (!url.endsWith('/cam-nang')) return html('');
      guideReads += 1;
      return html(
        guideReads === 1
          ? '<a href="/cam-nang/bai-cu">x</a>'
          : '<a href="/cam-nang/chu-de/me-va-be">a</a><a href="/cam-nang/chu-de/me-va-be">b</a><a href="/cam-nang/chu-de/gia-dinh?x=1">c</a><a href="/cam-nang/bai-hen">d</a><a href="/cam-nang/bai-hen">d</a><a href="/cam-nang/video/abc">v</a><a href="/cam-nang/video">v</a>',
      );
    });
    await warmGuidePages(BASE, get, 0);
    expect(get.mock.calls.map(([u]) => u.slice(BASE.length))).toEqual(['/cam-nang', '/sitemap.xml', '/cam-nang', '/cam-nang/chu-de/me-va-be', '/cam-nang/chu-de/gia-dinh', '/cam-nang/bai-hen']);
  });

  it('một trang lỗi không chặn trang khác và không ném', async () => {
    const get = vi.fn(async (url: string) => {
      if (url.endsWith('/cam-nang')) throw new Error('ECONNREFUSED');
      return html('');
    });
    await expect(warmGuidePages(BASE, get, 0)).resolves.toBeUndefined();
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
