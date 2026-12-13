// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigRow } from '@/lib/admin-client';
import { FEATURE_FLAGS } from '@/lib/admin-feature-flags';
import { render, flush, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { PendingFeaturesCard } from './pending-features-card';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

function open(r: Rendered) {
  const d = r.container.querySelector('details') as HTMLDetailsElement;
  d.open = true;
  d.dispatchEvent(new Event('toggle'));
}

describe('PendingFeaturesCard', () => {
  it('đóng sẵn: chưa dựng danh sách', () => {
    const r = render(<PendingFeaturesCard rows={[]} />);
    mounted.push(r);
    expect(r.container.querySelector('[data-pending-zone]')).toBeNull();
  });

  it('mở: nhóm theo khu, cờ khu thực phẩm có "Khách sẽ thấy" và "Còn thiếu", không có công tắc nào', async () => {
    const r = render(<PendingFeaturesCard rows={[]} />);
    mounted.push(r);
    open(r);
    await flush();
    const zones = [...r.container.querySelectorAll('[data-pending-zone]')].map((e) => e.getAttribute('data-pending-zone'));
    expect(zones.slice(0, 2)).toEqual(['Thực phẩm', 'Hoa & Quà']);
    const food = r.container.querySelector('[data-pending-flag="zones.food_enabled"]');
    expect(food?.textContent).toContain('Khách sẽ thấy:');
    expect(food?.textContent).toContain('Còn thiếu:');
    expect(r.container.querySelector('[role="switch"], button, input')).toBeNull();
    expect(smallTouchTargets(r.container)).toEqual([]);
  });

  it('cờ đã bật trong cấu hình thì biến mất khỏi danh sách', async () => {
    const rows = [{ key: 'zones.food_enabled', value: true }] as unknown as ConfigRow[];
    const r = render(<PendingFeaturesCard rows={rows} />);
    mounted.push(r);
    open(r);
    await flush();
    expect(r.container.querySelector('[data-pending-flag="zones.food_enabled"]')).toBeNull();
    expect(r.container.querySelector('[data-pending-flag="zones.flower_enabled"]')).not.toBeNull();
  });

  it('chưa tải cấu hình: báo đang tải, không liệt kê', async () => {
    const r = render(<PendingFeaturesCard rows={undefined} />);
    mounted.push(r);
    open(r);
    await flush();
    expect(r.container.textContent).toContain('Đang tải');
  });

  it('đếm khớp tổng số cờ khi chưa bật cờ nào mặc định tắt', async () => {
    const r = render(<PendingFeaturesCard rows={[]} />);
    mounted.push(r);
    open(r);
    await flush();
    const n = r.container.querySelectorAll('[data-pending-flag]').length;
    expect(n).toBe(FEATURE_FLAGS.filter((f) => !f.fallback).length);
  });
});
