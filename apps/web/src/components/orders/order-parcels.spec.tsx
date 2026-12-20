// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { OrderParcels } from './order-parcels';

// Các kiện của lần đặt tách theo nơi giao ở Chi tiết đơn web: cùng luật và chữ với Mini OrderParcels.

// 10:00 giờ Việt Nam ngày 2026-12-16
const NOW = Date.parse('2026-12-16T03:00:00Z');
const order = {
  code: 'TB100',
  status: 'SHIPPING',
  parcel: { kind: 'tubu' as const, deliveryDate: null, slot: null },
  siblings: [
    { code: 'TB102', status: 'CONFIRMED', parcel: { kind: 'flower' as const, deliveryDate: '2026-12-16', slot: '10:00-12:00' } },
    { code: 'TB101', status: 'CONFIRMED', parcel: { kind: 'food' as const, deliveryDate: '2026-12-17', slot: null } },
  ],
};

let view: Rendered | null = null;
function mount(o: Parameters<typeof OrderParcels>[0]['order'] = order, eta: string | null = 'Dự kiến giao 18/12') {
  view = render(<OrderParcels order={o} now={NOW} currentTubuEta={eta} />);
  return view.container;
}

afterEach(() => {
  view?.unmount();
  view = null;
});

describe('OrderParcels (web)', () => {
  it('đơn không tách thì không vẽ gì', () => {
    const el = mount({ ...order, siblings: [] });
    expect(el.querySelector('[data-testid="order-parcels"]')).toBeNull();
  });

  it('mỗi kiện một dòng theo thứ tự Tubu, Thực phẩm, Hoa; kiện đang xem không có liên kết, kiện khác dẫn sang đơn đó', () => {
    const el = mount();
    const items = [...el.querySelectorAll('li[data-kind]')];
    expect(items.map((li) => li.getAttribute('data-kind'))).toEqual(['tubu', 'food', 'flower']);
    expect(items.map((li) => li.querySelector('[data-testid="parcel-title"]')?.textContent)).toEqual(['Kiện Tubu Tree', 'Kiện Thực phẩm', 'Kiện Hoa']);
    expect(items[0]!.getAttribute('aria-current')).toBe('true');
    expect(items[0]!.textContent).toContain('Đang xem');
    expect(items[0]!.querySelector('a')).toBeNull();
    expect(items[1]!.querySelector('a[href="/tai-khoan/don-hang/TB101"]')?.getAttribute('aria-label')).toBe('Xem kiện TB101');
  });

  it('mỗi kiện hiện lịch giao riêng, Hoa hôm nay không hứa hoả tốc', () => {
    const el = mount();
    const etas = [...el.querySelectorAll('[data-testid="parcel-eta"]')].map((n) => n.textContent);
    expect(etas).toEqual(['Dự kiến giao 18/12', 'Dự kiến giao 17/12', 'Giao hôm nay, khung 10:00–12:00']);
  });

  it('không nhồi nút: không có nút hỏi hỗ trợ riêng từng kiện (trang đã có khối Hỗ trợ), không vẽ lại tiến trình', () => {
    const el = mount();
    const section = el.querySelector('[data-testid="order-parcels"]')!;
    expect(section.querySelector('[data-testid="parcel-support"]')).toBeNull();
    expect(section.querySelectorAll('button')).toHaveLength(0);
    expect(section.querySelector('ol')).toBeNull();
  });

  it('kiện đã huỷ không có lịch giao; điều khiển có tên và đủ vùng chạm', () => {
    const el = mount({ ...order, siblings: [{ ...order.siblings[1]!, status: 'CANCELLED' }] });
    expect(el.querySelectorAll('[data-testid="parcel-eta"]')).toHaveLength(1);
    expect(unnamedControls(el)).toEqual([]);
    expect(smallTouchTargets(el)).toEqual([]);
  });
});
