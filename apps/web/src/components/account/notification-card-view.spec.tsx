// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { notificationCardView } from '@tubutree/app-core/notification-card';
import { render, type Rendered } from '@/test-utils/dom';
import { NotificationCardView } from './notification-card-view';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});
const mount = (raw: unknown) => {
  const r = render(<NotificationCardView card={notificationCardView(raw)!} />);
  mounted.push(r);
  return r.container;
};

describe('NotificationCardView (web)', () => {
  it('vẽ con số lớn và chi tiết, không ảnh, không link', () => {
    const c = mount({ kind: 'points', state: 'expiring', title: 'T', points: '50', days: '7', date: '12/12/2026' });
    expect(c.textContent).toContain('50 điểm');
    expect(c.textContent).toContain('Trong 7 ngày tới, sớm nhất hết hạn 12/12/2026');
    expect(c.querySelector('img, a, button')).toBeNull();
    expect(c.querySelector('[data-testid="notification-card"]')?.getAttribute('data-card-kind')).toBe('points');
  });
  it('thẻ đơn không có dòng phụ', () => {
    const c = mount({ kind: 'order', state: 'packed', title: 'T', orderCode: 'TT1' });
    expect(c.textContent).toBe('Đơn TT1');
  });
});
