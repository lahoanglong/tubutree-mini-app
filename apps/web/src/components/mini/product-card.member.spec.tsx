// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import type { FlashItem } from '@/lib/flash-price';
import { resetFlashSales } from '@/lib/use-flash-sales';

const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, askedFor: [] as (string | undefined)[] }));
vi.mock('@/lib/shop-client', () => ({ getActiveFlashSales: async () => [] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: async () => ({}), post: async () => ({}), delete: async () => ({}) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/lib/member-prices', async (orig) => ({
  ...(await orig<typeof import('@/lib/member-prices')>()),
  useMemberPrice: (id: string | undefined) => {
    state.askedFor.push(id);
    return state.member;
  },
}));

import { ProductCard } from './product-card';

const PRODUCT = {
  id: 'p1', slug: 'nuoc-rua-chen', brand: 'Fuwa3e', name: 'Nước rửa chén sinh học 1L', thumbnail: null,
  basePrice: 120000, salePrice: null, repVariationId: 'v1', isFeatured: false, inStock: true,
};
const MEMBER = { productId: 'p1', variationId: 'v1', price: 108000, retailPrice: 120000, voucher: { code: 'GIAM12' }, label: 'AFTER_VOUCHER', autoApply: true };
const FLASH: FlashItem = {
  itemId: 'f1', variationId: 'v1', productSlug: 'nuoc-rua-chen', flashPrice: 79000, retailPrice: 120000,
  salePrice: null, soldCount: 3, quota: 20, endAt: '2099-10-14T16:00:00.000Z',
};

let mounted: Rendered[] = [];
const card = (props: Record<string, unknown> = {}, product: Record<string, unknown> = {}) => {
  const r = render(
    <QueryClientProvider client={new QueryClient()}>
      <ProductCard product={{ ...PRODUCT, ...product } as never} {...({ variant: 'grid', ...props } as { variant: 'grid' })} />
    </QueryClientProvider>,
  );
  mounted.push(r);
  return r;
};
const priceText = (r: Rendered) => r.container.querySelector('[data-ds-part="price"]')!.textContent ?? '';
const strikes = (r: Rendered) => r.container.querySelectorAll('[data-ds-part="price"] [style*="line-through"]').length;
const description = (r: Rendered) => r.container.querySelector('[data-ds="product-tile"]')!.textContent ?? '';

beforeEach(() => {
  resetFlashSales();
  state.member = null;
  state.askedFor = [];
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('ProductCard: giá thành viên', () => {
  it('không có giá thành viên (cờ tắt / chưa đăng nhập / khách mới): giá lẻ, KHÔNG gạch giá', () => {
    const r = card();
    expect(priceText(r)).toContain('120.000đ');
    expect(priceText(r)).not.toContain('108.000');
    expect(strikes(r)).toBe(0);
    expect(description(r)).not.toContain('Giá sau voucher');
  });

  it('có giá thành viên: giá thành viên nổi bật, giá lẻ gạch nhỏ, nhãn cấu hình trong chữ đọc', () => {
    state.member = MEMBER;
    const r = card();
    const text = priceText(r);
    expect(text).toContain('108.000đ');
    expect(text).toContain('120.000đ');
    expect(strikes(r)).toBeGreaterThan(0);
    expect(text.indexOf('108.000đ')).toBeLessThan(text.indexOf('120.000đ'));
    expect(description(r)).toContain('Giá sau voucher 108.000đ, giá gốc 120.000đ');
  });

  it('nhãn NHÌN THẤY được trên thẻ (không chỉ chữ đọc): "Giá sau voucher · GIAM12" ở khe nhãn đầu tên', () => {
    state.member = MEMBER;
    const r = card();
    const link = r.container.querySelector('a[aria-label]')!;
    expect(link.textContent).toContain('Giá sau voucher · GIAM12');
    expect(r.container.textContent).toContain('Giá sau voucher · GIAM12');
  });

  it('mã quá dài không vừa khe nhãn: chỉ ghi nhãn (không để nhãn bị cắt mất mã), mã có ở trang sản phẩm và giỏ', () => {
    state.member = { ...MEMBER, voucher: { code: 'TUBUTHANHVIEN50K' } };
    const r = card();
    expect(r.container.textContent).not.toContain('TUBUTHANHVIEN50K');
    expect(r.container.textContent).toContain('Giá sau voucher');
    expect(description(r)).toContain('Giá sau voucher 108.000đ');
  });

  it('nhãn thay nhãn cũ: "Miễn phí giao hàng" tính trên giá lẻ không đứng cạnh giá thấp hơn', () => {
    state.member = MEMBER;
    const r = card({}, { isFeatured: true });
    expect(r.container.textContent).not.toMatch(/Nổi bật/);
    expect(r.container.textContent).toContain('Giá sau voucher · GIAM12');
  });

  it.each(['rail-sm', 'rank', 'line', 'flash'] as const)('biến thể %s không có khe nhãn: KHÔNG phủ giá (không hiện giá cần mã mà thiếu điều kiện)', (variant) => {
    state.member = MEMBER;
    const r = card({ variant });
    expect(priceText(r)).toContain('120.000đ');
    expect(priceText(r)).not.toContain('108.000');
    expect(strikes(r)).toBe(0);
  });

  it('rail-md có khe nhãn nên được phủ', () => {
    state.member = MEMBER;
    expect(priceText(card({ variant: 'rail-md' }))).toContain('108.000đ');
  });

  it('hết hàng: không phủ giá thành viên, không gạch giá', () => {
    state.member = MEMBER;
    const r = card({}, { inStock: false });
    expect(priceText(r)).toContain('120.000đ');
    expect(strikes(r)).toBe(0);
  });

  it('hidePrice: không hỏi API giá cho thẻ này (hook nhận undefined)', () => {
    card({ hidePrice: true });
    expect(state.askedFor).toEqual([undefined]);
  });

  it('nhãn MEMBER của cấu hình đổi chữ đọc thành "Giá thành viên"', () => {
    state.member = { ...MEMBER, label: 'MEMBER' };
    expect(description(card())).toContain('Giá thành viên 108.000đ');
  });

  it('khung giá giữ chỗ như cũ: giá thành viên chỉ thêm hàng nhãn đầu tên, các khe khác giữ nguyên', () => {
    const parts = () => Array.from(card().container.querySelectorAll('[data-ds-part]'), (el) => el.getAttribute('data-ds-part'));
    const before = parts();
    state.member = MEMBER;
    const after = parts();
    expect(before).not.toContain('label');
    expect(after.filter((p) => p === 'label')).toHaveLength(1);
    expect(after.filter((p) => p !== 'label')).toEqual(before);
  });

  it.each([
    ['phân loại khác thẻ đang nói', { variationId: 'v-khac' }],
    ['giá lẻ máy chủ lệch giá thẻ', { retailPrice: 125000 }],
  ])('%s: giữ giá thẻ, không phủ', (_n, over) => {
    state.member = { ...MEMBER, ...over };
    const r = card();
    expect(priceText(r)).toContain('120.000đ');
    expect(priceText(r)).not.toContain('108.000');
    expect(strikes(r)).toBe(0);
  });

  it('thẻ ghim phân loại: so với phân loại ghim, không phải phân loại đại diện', () => {
    state.member = { ...MEMBER, variationId: 'v-pin' };
    expect(priceText(card({}, { pinnedVariationId: 'v-pin' }))).toContain('108.000đ');
    expect(priceText(card({}, { pinnedVariationId: 'v-khac' }))).not.toContain('108.000');
  });

  it('Giờ vàng thắng: giá thành viên không phủ lên giá flash', () => {
    state.member = MEMBER;
    const r = card({ flash: FLASH });
    expect(priceText(r)).toContain('79.000đ');
    expect(priceText(r)).not.toContain('108.000');
  });

  it('hidePrice: không in giá, kể cả giá thành viên', () => {
    state.member = MEMBER;
    const r = card({ hidePrice: true });
    expect(priceText(r)).not.toContain('108.000');
    expect(description(r)).not.toContain('108.000');
  });

  it('sản phẩm đang sale: giá gạch là giá lẻ đang bán, chỉ một giá gạch', () => {
    state.member = { ...MEMBER, price: 90000, retailPrice: 100000 };
    const r = card({}, { basePrice: 120000, salePrice: 100000 });
    expect(priceText(r)).toContain('90.000đ');
    expect(priceText(r)).toContain('100.000đ');
    expect(priceText(r)).not.toContain('120.000đ');
    expect(strikes(r)).toBe(1);
  });

  it('nhãn "-x%" của giá sale bị bỏ khi phủ giá thành viên (số % ấy không còn nói về giá đang hiện)', () => {
    const sale = { basePrice: 120000, salePrice: 100000 };
    const control = card({}, sale);
    expect(control.container.textContent).toMatch(/\d+\s?%/);
    state.member = { ...MEMBER, price: 90000, retailPrice: 100000 };
    expect(card({}, sale).container.textContent).not.toMatch(/\d+\s?%/);
  });
});
