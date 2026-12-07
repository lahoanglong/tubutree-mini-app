// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const strike = vi.hoisted(() => ({ show: true }));
vi.mock('@/lib/use-show-strike-price', () => ({ useShowStrikePrice: () => strike.show }));
import { mount } from './harness';
import { PriceTag } from './price-tag';

const root = (c: HTMLElement) => c.firstElementChild as HTMLElement;
const struck = (c: HTMLElement) => Array.from(c.querySelectorAll('span')).find((e) => e.style.textDecoration === 'line-through') as HTMLElement;

describe('PriceTag: giá gạch trên một triệu không bao giờ bị cắt giữa số', () => {
  it('can 10L: 1.285.000đ hiện đủ chữ số, không có ellipsis ở giá gạch', () => {
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} size="tile" />).container;
    const compare = struck(c);
    expect(compare.textContent).toBe('1.285.000đ');
    expect(compare.style.textOverflow).toBe('');
    expect(compare.style.overflow).toBe('');
    expect(compare.style.whiteSpace).toBe('nowrap');
  });

  it('hàng ngang cho giá gạch xuống dòng thứ hai rồi cắt nguyên dòng: chiều cao tối đa bằng dòng giá, không cắt chữ', () => {
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} size="tile" />).container;
    expect(root(c).style.flexWrap).toBe('wrap');
    expect(root(c).style.overflow).toBe('hidden');
    // --type-*-lh là hệ số không đơn vị (vd 1.25): `max-height: var(--type-price-tile-lh)` hợp lệ về cú pháp nhưng vô hiệu lúc tính, nên phải nhân với cỡ chữ.
    expect(root(c).style.maxHeight).toBe('calc(var(--type-price-tile-size) * var(--type-price-tile-lh))');
    expect(root(c).style.maxHeight).not.toBe('var(--type-price-tile-lh)');
  });

  it.each([1_285_000, 1_120_000, 1_080_000, 1_020_000])('%s: giá gạch giữ trọn số trong DOM', (compareAt) => {
    const c = mount(<PriceTag value={compareAt - 100_000} compareAt={compareAt} size="tile" />).container;
    expect(struck(c).textContent).toBe(`${new Intl.NumberFormat('vi-VN').format(compareAt)}đ`);
  });

  it('layout="stack" vẫn xếp giá gạch dưới giá và không dùng vỏ cắt dòng', () => {
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} layout="stack" />).container;
    expect(root(c).style.flexDirection).toBe('column');
    expect(root(c).style.maxHeight).toBe('');
    expect(struck(c).textContent).toBe('1.285.000đ');
  });
});

describe('PriceTag: giá gạch theo đăng nhập (UX-01)', () => {
  it('chưa đăng nhập: chỉ giá đang bán, không giá gạch và không chữ đọc "giá gốc"', () => {
    strike.show = false;
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} size="tile" standing />).container;
    expect(struck(c)).toBeUndefined();
    expect(c.textContent).toContain('990.000đ');
    expect(c.textContent).not.toContain('1.285.000');
    strike.show = true;
  });
  it('chưa đăng nhập, giá tham chiếu không phải giá bán thường trực (combo, gói mua kèm, phí ship): vẫn gạch', () => {
    strike.show = false;
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} size="tile" />).container;
    expect(struck(c).textContent).toBe('1.285.000đ');
    strike.show = true;
  });
  it('chưa đăng nhập nhưng đang Giờ vàng: giữ giá gạch (đợt có thời hạn)', () => {
    strike.show = false;
    const c = mount(<PriceTag value={990_000} compareAt={1_285_000} flash={{ price: 800_000 }} size="tile" standing />).container;
    expect(struck(c).textContent).toBe('1.285.000đ');
    strike.show = true;
  });
});
