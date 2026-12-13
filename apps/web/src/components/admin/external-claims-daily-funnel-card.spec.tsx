// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { ExternalClaimsDailyFunnelCard, dayLabel, errorLabel } from './external-claims-daily-funnel-card';

const day = (date: string, over: object = {}) => ({ date, submissions: 0, matched: 0, review: 0, errors: {}, photoSubmitted: 0, photoApproved: 0, photoRejected: 0, ...over });
const BODY = {
  from: '2026-11-29T17:00:00.000Z',
  to: '2026-12-13T05:00:00.000Z',
  days: [day('2026-12-12', { submissions: 3, matched: 3, photoSubmitted: 2, photoApproved: 1, photoRejected: 1 }), day('2026-12-13', { submissions: 8, matched: 5, review: 2, errors: { UNMATCHED: 2, REJECTED_PHONE_MISMATCH: 1, REJECTED_NEW: 4 } })],
};

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

function mount(body: unknown = BODY, status = 200) {
  const m = mockFetch({ '/admin/external-claims/funnel-daily': { status, body } });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  const r = render(<ExternalClaimsDailyFunnelCard />);
  mounted.push(r);
  return { r, m };
}

function open(r: Rendered) {
  const d = r.container.querySelector('details') as HTMLDetailsElement;
  d.open = true;
  d.dispatchEvent(new Event('toggle'));
}

describe('ExternalClaimsDailyFunnelCard', () => {
  it('đóng sẵn: chưa gọi API', async () => {
    const { m } = mount();
    await flush();
    expect(m.calls).toHaveLength(0);
  });

  it('mở: hàng mới nhất trước, tổng lỗi, lý do (mã lạ hiện nguyên mã), không vùng chạm nhỏ', async () => {
    const { r, m } = mount();
    open(r);
    await flush();
    expect(m.calls).toHaveLength(1);
    const rows = [...r.container.querySelectorAll('[data-daily-row]')];
    expect(rows.map((x) => x.getAttribute('data-daily-row'))).toEqual(['2026-12-13', '2026-12-12']);
    expect(rows[0]?.textContent).toContain('13/12');
    expect(rows[0]?.textContent).toContain('7');
    const reasons = r.container.querySelector('[data-daily-reasons]')?.textContent ?? '';
    expect(reasons).toContain('Chưa thấy đơn');
    expect(reasons).toContain('SĐT lệch');
    expect(reasons).toContain('REJECTED_NEW');
    expect(smallTouchTargets(r.container)).toEqual([]);
  });

  it('lỗi tải: có nút thử lại', async () => {
    const { r } = mount({ message: 'x' }, 500);
    open(r);
    await flush();
    expect(r.container.textContent).toContain('Không tải được số liệu');
  });

  it('nhãn', () => {
    expect(dayLabel('2026-12-05')).toBe('05/12');
    expect(errorLabel('UNMATCHED')).toBe('Chưa thấy đơn');
  });
});
