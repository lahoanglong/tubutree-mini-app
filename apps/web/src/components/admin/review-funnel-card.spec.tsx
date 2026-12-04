// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewFunnelCard, weekLabel } from './review-funnel-card';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const step = (over: Record<string, unknown> = {}) => ({ delivered: 10, eligible: 8, invited: 6, reviewed: 3, withMedia: 1, invitedPct: 75, reviewedPct: 30, mediaPct: 33.3, ...over });
const ENABLED = {
  enabled: true,
  windowWeeks: 8,
  weeks: [{ week: '2026-11-30', ...step() }],
  total: step(),
  products: [{ productId: 'p1', name: 'Nước rửa chén Lá Sả', lines: 12, reviewed: 2, missing: 10, reviewedPct: 16.7 }],
};

function mountWith(body: unknown) {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  const r = render(<ReviewFunnelCard />);
  mounted.push(r);
  return { ...r, urls };
}

describe('ReviewFunnelCard (W206)', () => {
  it('cờ tắt thì không vẽ gì', async () => {
    const { container } = mountWith({ enabled: false });
    await flush();
    expect(container.querySelector('[data-testid="review-funnel"]')).toBeNull();
  });

  it('cờ bật: hiện tóm tắt, bảng theo tuần và món cần nhắc', async () => {
    const { container, urls } = mountWith(ENABLED);
    await flush();
    expect(urls[0]).toContain('/admin/reports/review-funnel?weeks=8');
    expect(container.textContent).toContain('30% đơn đã giao có đánh giá');
    expect(container.textContent).toContain('30/11');
    expect(container.textContent).toContain('Nước rửa chén Lá Sả');
    expect(container.textContent).toContain('thiếu 10');
  });

  it('đổi số tuần gọi lại với weeks mới', async () => {
    const { container, urls } = mountWith(ENABLED);
    await flush();
    click(byText(container, 'button', '26 tuần'));
    await flush();
    expect(urls.at(-1)).toContain('weeks=26');
  });

  it('tỉ lệ null hiện gạch, danh sách món rỗng có câu giải thích', async () => {
    const { container } = mountWith({ ...ENABLED, total: step({ reviewedPct: null }), products: [] });
    await flush();
    expect(container.textContent).toContain('– đơn đã giao có đánh giá');
    expect(container.textContent).toContain('Chưa có món nào đủ số đơn');
  });

  it('weekLabel gọn ngày/tháng', () => {
    expect(weekLabel('2026-12-07')).toBe('7/12');
  });
});
