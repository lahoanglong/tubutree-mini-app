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

  it('chưa có số đo phần trên (cờ tắt hay API cũ không trả `top`): không hiện cột Mở trang/Bật camera', async () => {
    const { r } = mount();
    open(r);
    await flush();
    expect(r.container.querySelector('[data-top-col]')).toBeNull();
    expect(r.container.querySelector('[data-top-note]')).toBeNull();
    const { r: r2 } = mount({ ...BODY, days: BODY.days.map(({ date }) => ({ date, submissions: 1, matched: 1, review: 0, errors: {}, photoSubmitted: 0, photoApproved: 0, photoRejected: 0 })) });
    open(r2);
    await flush();
    expect(r2.container.querySelector('[data-top-col]')).toBeNull();
  });

  it('có số đo phần trên: thêm 5 cột theo thứ tự phễu và dòng chú thích ẩn danh', async () => {
    const top = { view: 40, form: 30, camera: 12, manual: 9, decoded: 8 };
    const { r } = mount({ ...BODY, days: [day('2026-12-13', { submissions: 8, top }), day('2026-12-12')] });
    open(r);
    await flush();
    expect([...r.container.querySelectorAll('[data-top-col]')].map((x) => x.getAttribute('data-top-col'))).toEqual(['view', 'form', 'camera', 'manual', 'decoded']);
    const first = r.container.querySelector('[data-daily-row="2026-12-13"]')!;
    expect([...first.querySelectorAll('td')].slice(0, 5).map((x) => x.textContent)).toEqual(['40', '30', '12', '9', '8']);
    const second = r.container.querySelector('[data-daily-row="2026-12-12"]')!;
    expect([...second.querySelectorAll('td')].slice(0, 5).map((x) => x.textContent)).toEqual(['0', '0', '0', '0', '0']);
    expect(r.container.querySelector('[data-top-note]')?.textContent).toContain('ẩn danh');
  });

  it('có số đo mua sau quét: thêm 3 cột cuối; ngày thiếu `shop` hiện 0', async () => {
    const { r } = mount({ ...BODY, days: [day('2026-12-13', { shop: { shelf: 6, add: 3, order: 1 } }), day('2026-12-12')] });
    open(r);
    await flush();
    expect([...r.container.querySelectorAll('[data-shop-col]')].map((x) => x.textContent)).toEqual(['Thấy kệ hàng', 'Thêm giỏ từ kệ', 'Đặt đơn']);
    const cells = (d: string) => [...r.container.querySelectorAll(`[data-daily-row="${d}"] td`)].slice(-3).map((x) => x.textContent);
    expect(cells('2026-12-13')).toEqual(['6', '3', '1']);
    expect(cells('2026-12-12')).toEqual(['0', '0', '0']);
    const { r: r2 } = mount();
    open(r2);
    await flush();
    expect(r2.container.querySelector('[data-shop-col]')).toBeNull();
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
