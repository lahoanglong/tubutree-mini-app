// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { tileBodyHeight } from '@tubutree/app-core/commerce/tile-metrics';
import { AuthWaitSkeleton, LineItemSkeleton, ProductCardSkeleton, ProductGridSkeleton, RowListSkeleton, Skeleton } from './skeleton';

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('Skeleton', () => {
  it('ẩn khỏi trình đọc màn hình, theo kích thước, tắt animation khi giảm chuyển động', () => {
    const el = mount(<Skeleton width={56} height={12} />).container.firstElementChild as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.style.width).toBe('56px');
    expect(el.style.height).toBe('12px');
    expect(el.className).toContain('motion-reduce:animate-none');
  });

  it('lưới có đúng số thẻ, mặc định 6', () => {
    expect(mount(<ProductGridSkeleton />).container.querySelectorAll('[data-testid="catalog-tile-skeleton"]').length).toBe(6);
    expect(mount(<ProductGridSkeleton count={2} />).container.querySelectorAll('[data-testid="catalog-tile-skeleton"]').length).toBe(2);
  });

  it('thẻ sản phẩm và dòng hàng dựng được', () => {
    const card = mount(<ProductCardSkeleton />).container;
    expect(card.querySelectorAll('.tubu-skeleton').length).toBe(5);
    // Cùng số đo với thẻ thật (app-core), không phải số riêng của khung chờ.
    expect((card.querySelector('[data-testid="catalog-tile-skeleton-body"]') as HTMLElement).style.height).toBe(`${tileBodyHeight('grid', { brand: true })}px`);
    expect(mount(<LineItemSkeleton />).container.querySelectorAll('[data-skeleton]').length).toBe(4);
  });
});

describe('RowListSkeleton và AuthWaitSkeleton', () => {
  it('RowListSkeleton: vùng status đọc đúng nhãn, đủ số dòng, mỗi khung ẩn khỏi trình đọc', () => {
    const { container } = mount(<RowListSkeleton label="Đang tải địa chỉ…" count={3} rowHeight={84} />);
    const root = container.querySelector('[data-testid="row-list-skeleton"]') as HTMLElement;
    expect(root.getAttribute('role')).toBe('status');
    expect(root.textContent).toBe('Đang tải địa chỉ…');
    const rows = root.querySelectorAll('[data-skeleton]');
    expect(rows.length).toBe(3);
    expect((rows[0] as HTMLElement).style.height).toBe('84px');
    expect(rows[0]?.getAttribute('aria-hidden')).toBe('true');
  });

  it('AuthWaitSkeleton: không còn chữ tải thô, chỉ chữ đọc cho trình đọc màn hình', () => {
    const { container } = mount(<AuthWaitSkeleton />);
    const root = container.querySelector('[data-testid="auth-wait-skeleton"]') as HTMLElement;
    expect(root.getAttribute('role')).toBe('status');
    expect(root.querySelector('.sr-only')?.textContent).toBe('Đang tải…');
    expect(root.querySelectorAll('[data-skeleton]').length).toBe(2);
  });
});
