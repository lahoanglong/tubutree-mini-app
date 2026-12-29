// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { WinbackPreview } from '@/lib/admin-client';
import { GrowthWinback, winbackLine } from './growth-winback';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const base: WinbackPreview = { enabled: true, cap: null, eligible: 1200, blockedByCap: false, days: 60, amount: 50000 };

async function show(body: WinbackPreview | null, status = 200) {
  const f = mockFetch({ '/admin/winback-preview': { status, body: body ?? { message: 'lỗi' } } });
  vi.stubGlobal('fetch', f.fn);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(<QueryClientProvider client={qc}><GrowthWinback /></QueryClientProvider>);
  mounted.push(r);
  await flush();
  await flush();
  return r;
}

describe('thẻ win-back "Lần chạy tới"', () => {
  it('winbackLine: số khách, mức mã, và trần hoặc chưa đặt trần', () => {
    expect(winbackLine(base)).toBe('Lần chạy tới (2 giờ sáng): ~1.200 khách chưa có mã tháng này (quá 60 ngày chưa đặt lại), mã 50.000đ, chưa đặt trần.');
    expect(winbackLine({ ...base, cap: 500 })).toContain('trần 500 khách mỗi lượt');
  });

  it('bật, dưới trần: hiện dòng tóm tắt, không có cảnh báo', async () => {
    const r = await show({ ...base, cap: 2000 });
    expect(r.container.querySelector('[data-growth-winback]')!.textContent).toContain('~1.200 khách');
    expect(r.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('vượt trần: cảnh báo nói rõ lượt tới không cấp mã nào', async () => {
    const r = await show({ ...base, cap: 500, blockedByCap: true });
    expect(r.container.querySelector('[role="alert"]')!.textContent).toContain('KHÔNG cấp mã nào');
  });

  it('lỗi tải: nói chưa đọc được và cho thử lại, không trông như đang tắt', async () => {
    const card = (await show(null, 500)).container.querySelector('[data-growth-winback]');
    expect(card?.querySelector('[role="alert"]')?.textContent).toContain('Chưa đọc được số khách sẽ nhận mã');
    expect(card?.querySelector('button')?.textContent).toContain('Thử lại');
  });

  it('công tắc tắt: không hiện thẻ', async () => {
    expect((await show({ ...base, enabled: false })).container.querySelector('[data-growth-winback]')).toBeNull();
  });
});
