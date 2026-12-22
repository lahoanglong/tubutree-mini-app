// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseFunnelBySourceDTO } from '@tubutree/shared-types';
import { click, flush, mockFetch, render } from '@/test-utils/dom';
import { PurchaseFunnelSourceBlock, orderRatePct, sourceLabel } from './purchase-funnel-source-block';

const steps = (pv: number, ab: number, cs: number, poc: number, op: number) => ({ product_viewed: pv, add_or_buy: ab, checkout_started: cs, place_order_click: poc, order_placed: op });
const dto = (by: 'source' | 'campaign'): PurchaseFunnelBySourceDTO => ({
  generatedAt: '2026-12-03T07:00:00.000Z',
  window: 'd7',
  dimension: by,
  rows:
    by === 'source'
      ? [
          { key: 'ctv', sessions: 200, steps: steps(150, 60, 30, 20, 12) },
          { key: '(không rõ)', sessions: 100, steps: steps(80, 20, 5, 2, 1) },
          { key: 'game:sort', sessions: 0, steps: steps(0, 0, 0, 0, 0) },
        ]
      : [{ key: 'tet', sessions: 40, steps: steps(30, 12, 6, 4, 2) }],
  other: by === 'source' ? { key: '(nguồn khác)', sessions: 10, steps: steps(8, 2, 1, 0, 0) } : null,
});

afterEach(() => vi.unstubAllGlobals());

const mount = async (routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<PurchaseFunnelSourceBlock win="d7" />);
  await flush();
  return { api, ...r };
};

describe('PurchaseFunnelSourceBlock', () => {
  it('helper: nhãn nguồn quen, nguồn lạ giữ nguyên mã; % đơn / phiên, null khi 0 phiên', () => {
    expect(sourceLabel('ctv')).toBe('CTV giới thiệu');
    expect(sourceLabel('game:sort')).toBe('game:sort');
    expect(orderRatePct(dto('source').rows[0]!)).toBe(6);
    expect(orderRatePct(dto('source').rows[2]!)).toBeNull();
  });

  it.each([
    ['google', 'Google'],
    ['coccoc', 'Cốc Cốc'],
    ['bing', 'Bing'],
    ['facebook', 'Facebook'],
    ['fb', 'Facebook (link gắn mã fb)'],
    ['instagram', 'Instagram'],
    ['zalo', 'Zalo'],
    ['tiktok', 'TikTok'],
    ['youtube', 'YouTube'],
    ['chatgpt', 'ChatGPT'],
    ['perplexity', 'Perplexity'],
    ['blog', 'Blog Tubu Tree'],
    ['web-khac', 'Trang web khác'],
  ])('nguồn suy ra từ trang giới thiệu: %s hiện "%s"', (key, label) => {
    expect(sourceLabel(key)).toBe(label);
  });

  it('gọi đúng cửa sổ và cách chia; vẽ từng kênh kèm dòng "Các nguồn còn lại"', async () => {
    const { api, container } = await mount({ '/admin/analytics/funnel-by-source': (init) => ({ body: dto('source') }) });
    expect(api.calls[0]!.url).toContain('/admin/analytics/funnel-by-source?window=d7&by=source');
    const rows = Array.from(container.querySelectorAll('tbody tr'));
    expect(rows.map((r) => r.querySelector('th')!.textContent)).toEqual(['CTV giới thiệu', 'Không rõ nguồn', 'game:sort', 'Các nguồn còn lại']);
    expect(Array.from(rows[0]!.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['200', '150', '60', '30', '12', '6%']);
  });

  it('đổi sang "Theo chiến dịch" gọi lại với by=campaign', async () => {
    const { api, container } = await mount({
      '/admin/analytics/funnel-by-source': (init) => ({ body: dto('campaign') }),
    });
    const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Theo chiến dịch')!;
    click(btn);
    await flush();
    expect(api.calls.some((c) => c.url.includes('by=campaign'))).toBe(true);
    expect(container.querySelector('th[scope="col"]')!.textContent).toBe('Chiến dịch');
  });

  it('không có phiên: báo rỗng; lỗi: có nút thử lại', async () => {
    const empty = await mount({ '/admin/analytics/funnel-by-source': { body: { ...dto('source'), rows: [], other: null } } });
    expect(empty.container.textContent).toContain('Chưa có phiên nào');
    empty.unmount();
    const bad = await mount({ '/admin/analytics/funnel-by-source': { status: 500, body: { message: 'x' } } });
    expect(bad.container.textContent).toContain('Không tải được phễu theo kênh');
  });
});
