// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ReviewReminderCard } from '@tubutree/shared-types';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { ReviewReminderCardView } from './review-reminder-card';

const CARD: ReviewReminderCard = {
  orderId: 'o1',
  orderCode: 'TB2345',
  deliveredAt: '2026-12-01T03:00:00.000Z',
  items: [
    { productId: 'p1', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', variationName: '500ml', thumbnail: null },
    { productId: 'p2', slug: 'dau-goi', name: 'Dầu gội', variationName: '', thumbnail: null },
  ],
  more: 0,
};

let mounted: Rendered[] = [];
const mount = (card: ReviewReminderCard) => {
  const r = render(<ReviewReminderCardView card={card} />);
  mounted.push(r);
  return r.container;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('thẻ nhắc đánh giá: phân loại đặt bằng tên món', () => {
  it('không lặp tên', () => {
    const c = mount({ ...CARD, items: [{ ...CARD.items[0]!, name: 'Hoa ly trắng', variationName: 'Hoa ly trắng' }] });
    expect(c.textContent!.split('Hoa ly trắng')).toHaveLength(2);
  });
});

describe('ReviewReminderCardView (web, hộp thông báo)', () => {
  it('nêu tiêu đề, số món chưa đánh giá kèm mã đơn; mỗi món là một liên kết tới đúng form đánh giá của đơn đó', () => {
    const c = mount(CARD);
    expect(c.textContent).toContain('Đánh giá món đã mua');
    expect(c.textContent).toContain('2 món của đơn TB2345 chưa có đánh giá');
    const links = [...c.querySelectorAll<HTMLAnchorElement>('[data-review-item]')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/san-pham/nuoc-rua-chen?danh-gia=o1#danh-gia', '/san-pham/dau-goi?danh-gia=o1#danh-gia']);
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Nước rửa chén · 500ml, viết đánh giá', 'Dầu gội, viết đánh giá']);
  });

  it('tên biến thể chỉ hiện khi có; không có dòng "và N món khác" khi mọi món đã nêu tên', () => {
    const c = mount(CARD);
    expect(c.textContent).toContain('Nước rửa chén · 500ml');
    expect(c.textContent).not.toContain('Dầu gội ·');
    expect(c.querySelector('[data-review-more]')).toBeNull();
  });

  it('tên đọc của từng món bắt đầu bằng đúng chữ nhìn thấy (WCAG 2.5.3 Label in Name)', () => {
    const c = mount({ ...CARD, more: 2 });
    for (const a of c.querySelectorAll<HTMLAnchorElement>('[data-review-item]')) {
      const visible = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
      expect(visible.length).toBeGreaterThan(0);
      expect(a.getAttribute('aria-label')!.startsWith(visible)).toBe(true);
    }
  });

  it('tiêu đề thẻ là h2; điều khiển có tên, vùng chạm 44px; tên món dài cắt hai dòng (line-clamp-2) chứ không mất chữ sau dấu ba chấm', () => {
    const c = mount({ ...CARD, more: 1 });
    expect(c.querySelector('h2')?.textContent).toBe('Đánh giá món đã mua');
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    const name = c.querySelector('[data-review-item] span.min-w-0')!;
    expect(name.className).toContain('line-clamp-2');
    expect(name.className).not.toContain('truncate');
  });

  it('món gộp: tổng gồm cả phần gộp; dòng "và N món khác" dẫn tới chi tiết đơn với ?review=1', () => {
    const c = mount({ ...CARD, more: 2 });
    expect(c.textContent).toContain('4 món của đơn TB2345');
    const more = c.querySelector<HTMLAnchorElement>('[data-review-more]')!;
    expect(more.textContent).toBe('và 2 món khác trong đơn');
    expect(more.getAttribute('href')).toBe('/tai-khoan/don-hang/TB2345?review=1');
  });
});
