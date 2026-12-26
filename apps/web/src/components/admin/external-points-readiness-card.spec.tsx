// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExternalPointsReadiness } from '@/lib/admin-client';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { ExternalPointsReadinessCard, readinessCheckText } from './external-points-readiness-card';

const READY: ExternalPointsReadiness = {
  claimEnabled: false,
  earnPct: 5,
  pendingDays: 14,
  marketplaceOrders: 1234,
  lastSyncedAt: '2026-12-11T04:00:00.000Z',
  reviewCount: 0,
  staffMapCount: 3,
  mssZaloEnabled: false,
  mssConfigured: false,
  checks: [
    { key: 'pancake_sync', ok: true, blocking: true },
    { key: 'sync_fresh', ok: true, blocking: true },
    { key: 'earn_pct', ok: true, blocking: true },
    { key: 'staff_map', ok: true, blocking: true },
    { key: 'review_backlog', ok: true, blocking: false },
  ],
  ready: true,
};

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

function mountWith(body: unknown, status = 200, place: 'top' | 'bottom' = 'top') {
  const m = mockFetch({ '/admin/external-claims/readiness': { status, body } });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  const r = render(<ExternalPointsReadinessCard place={place} />);
  mounted.push(r);
  return { r, m };
}

describe('ExternalPointsReadinessCard', () => {
  it('đủ điều kiện: kết luận xanh, đủ cờ, tỉ lệ, ngày giữ, số đơn, staff map, MSS; không có vùng chạm nhỏ', async () => {
    const { r, m } = mountWith(READY, 200, 'bottom');
    await flush();
    const text = r.container.textContent ?? '';
    expect(m.calls.map((c) => c.url)).toEqual([expect.stringContaining('/admin/external-claims/readiness')]);
    expect(r.container.querySelector('[data-readiness-verdict]')?.getAttribute('data-readiness-verdict')).toBe('ready');
    expect(text).toContain('Đủ điều kiện bật');
    expect(text).toContain('Tích điểm đơn sàn với khách: đang tắt');
    expect(text).toContain('Đã đủ điều kiện: bật ở Bật/tắt tính năng khi sẵn sàng.');
    expect(text).toContain('5%');
    expect(text).toContain('14 ngày sau khi giao');
    expect(text).toContain('1.234 đơn');
    expect(text).toContain('3 người');
    expect(text).toContain('mss.external_points_zalo_enabled');
    expect(text).not.toContain('Chưa đạt');
    expect(smallTouchTargets(r.container)).toEqual([]);
  });

  it('chưa đủ: kết luận đỏ, dòng hỏng có câu sửa; hàng chờ duyệt chỉ là lưu ý', async () => {
    const bad: ExternalPointsReadiness = {
      ...READY,
      staffMapCount: 0,
      reviewCount: 7,
      mssZaloEnabled: true,
      checks: READY.checks.map((c) => (c.key === 'staff_map' || c.key === 'review_backlog' ? { ...c, ok: false } : c)),
      ready: false,
    };
    const { r } = mountWith(bad);
    await flush();
    const text = r.container.textContent ?? '';
    expect(r.container.querySelector('[data-readiness-verdict]')?.getAttribute('data-readiness-verdict')).toBe('not-ready');
    expect(text).toContain('Chưa đủ điều kiện');
    expect(text).toContain(readinessCheckText('staff_map', bad).fix);
    expect(text).toContain('Lưu ý');
    expect(text).toContain('Cờ bật nhưng máy chủ thiếu biến MSS');
  });

  it('chỉ thiếu cấu hình nhắn Zalo: vẫn hiện ở đầu, không ghi "Đủ điều kiện bật" cạnh "Chưa đạt"', async () => {
    const { r } = mountWith({ ...READY, mssZaloEnabled: true });
    await flush();
    const summary = r.container.querySelector('summary')!.textContent;
    expect(summary).toContain('Chưa đạt: Nhắn Zalo qua MSS');
    expect(summary).not.toContain('Đủ điều kiện bật');
  });

  it('mỗi trạng thái chỉ hiện ở một chỗ: đạt hết thì chỗ trên trống, có mục hỏng hoặc lỗi tải thì chỗ dưới trống', async () => {
    const bad = { ...READY, ready: false, checks: READY.checks.map((c) => (c.key === 'sync_fresh' ? { ...c, ok: false } : c)) };
    for (const [body, status, place] of [[READY, 200, 'top'], [bad, 200, 'bottom'], [{ message: 'x' }, 500, 'bottom']] as const) {
      const { r } = mountWith(body, status, place);
      await flush();
      await flush();
      expect(r.container.textContent).toBe('');
    }
  });

  it('lỗi tải: báo lỗi có nút thử lại', async () => {
    const { r } = mountWith({ message: 'x' }, 500);
    await flush();
    await flush();
    expect(r.container.textContent).toContain('Không tải được trạng thái sẵn sàng.');
  });
});
