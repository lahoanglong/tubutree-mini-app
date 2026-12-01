// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('./content-stats-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./content-stats-api')>()), fetchContentStats: mocks.fetch }));

import { ContentStatsCard } from './content-stats-card';
import { statsRangeFor } from './content-stats-api';

const STATS = {
  from: '2026-11-02',
  to: '2026-12-01',
  items: [
    { contentType: 'VIDEO', contentId: 'v1', title: 'Mẹo rửa chén giữ da tay', views: 1200, completes: 300, productTaps: 90, addToCarts: 40, orders: 2, revenue: 350_000 },
    { contentType: 'ARTICLE', contentId: 'a1', title: 'Cách rửa rau củ sạch', views: 800, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 },
  ],
  totals: { views: 2000, completes: 300, productTaps: 90, addToCarts: 40, orders: 2, revenue: 350_000 },
};

let mounted: Rendered | null = null;
const mount = () => (mounted = render(<ContentStatsCard />, newTestClient()));

beforeEach(() => {
  mocks.fetch.mockReset().mockResolvedValue(STATS);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ContentStatsCard (admin Hiệu quả)', () => {
  it('liệt kê từng bài/video với số xem, bấm sản phẩm, thêm giỏ, đơn, doanh thu; có dòng tổng', async () => {
    mount();
    await flush();
    const text = mounted!.container.textContent!;
    expect(text).toContain('Mẹo rửa chén giữ da tay');
    expect(text).toContain('Cách rửa rau củ sạch');
    expect(text).toContain('350.000đ');
    expect(text).toContain('1.200');
    const rows = mounted!.container.querySelectorAll('[data-testid="content-stats-list"] > li');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Video');
    expect(rows[0]!.textContent).toContain('Xem 3 giây');
    expect(rows[1]!.textContent).toContain('Bài');
    expect(mounted!.container.querySelector('[data-testid="content-stats-totals"]')!.textContent).toContain('02/11/2026 đến 01/12/2026');
  });

  it('mặc định 30 ngày; chọn 7 ngày gọi lại với khoảng ngắn hơn', async () => {
    mount();
    await flush();
    const first = mocks.fetch.mock.calls[0]!;
    click(byText(mounted!.container, 'button', '7 ngày'));
    await flush();
    const second = mocks.fetch.mock.calls[mocks.fetch.mock.calls.length - 1]!;
    expect(Date.parse(first[1]) - Date.parse(first[0])).toBe(29 * 24 * 3600_000);
    expect(Date.parse(second[1]) - Date.parse(second[0])).toBe(6 * 24 * 3600_000);
  });

  it('chưa có dữ liệu: câu rõ ràng, không bảng trống', async () => {
    mocks.fetch.mockResolvedValue({ ...STATS, items: [], totals: { views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 } });
    mount();
    await flush();
    expect(mounted!.container.textContent).toContain('Chưa có lượt xem hay đơn nào');
    expect(mounted!.container.querySelector('[data-testid="content-stats-list"]')).toBeNull();
  });

  it('lỗi tải: báo lỗi và có nút Thử lại', async () => {
    mocks.fetch.mockRejectedValue(new Error('boom'));
    mount();
    await flush();
    expect(byText(mounted!.container, 'button', /Thử lại/)).not.toBeNull();
  });

  it('mọi nút có tên đọc được', async () => {
    mount();
    await flush();
    expect(unnamedControls(mounted!.container)).toEqual([]);
  });
});

describe('statsRangeFor', () => {
  it('tính ngày giờ Việt Nam, tính cả hôm nay', () => {
    expect(statsRangeFor(30, new Date('2026-12-01T03:00:00.000Z'))).toEqual({ from: '2026-11-02', to: '2026-12-01' });
    expect(statsRangeFor(7, new Date('2026-12-01T03:00:00.000Z'))).toEqual({ from: '2026-11-25', to: '2026-12-01' });
  });

  it('18:00 UTC đã sang ngày kế bên Việt Nam', () => {
    expect(statsRangeFor(1, new Date('2026-12-01T18:00:00.000Z'))).toEqual({ from: '2026-12-02', to: '2026-12-02' });
  });
});
