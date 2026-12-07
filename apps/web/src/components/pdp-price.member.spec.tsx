// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ getActiveFlashSales: vi.fn(), member: null as null | Record<string, unknown> }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ status: 'idle', initialized: true, user: null }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getActiveFlashSales: mocks.getActiveFlashSales,
}));
vi.mock('@/lib/member-prices', async (orig) => ({
  ...(await orig<typeof import('@/lib/member-prices')>()),
  useMemberPrice: () => mocks.member,
}));

import { PdpPrice } from './flash-price';
import { PdpSelectionProvider } from './pdp-selection';
import { resetFlashSales } from '@/lib/use-flash-sales';

const VARIATIONS = [
  { id: 'v1', name: '50ml', retailPrice: 460000, salePrice: null, stock: 5 },
  { id: 'v2', name: '30ml', retailPrice: 320000, salePrice: 289000, stock: 9 },
];
const PRODUCT = { id: 'p-serum', slug: 'serum', basePrice: 320000, salePrice: 289000, variations: VARIATIONS };
const MEMBER = { productId: 'p-serum', variationId: 'v2', price: 260000, retailPrice: 289000, voucher: { code: 'GIAM29' }, label: 'AFTER_VOUCHER', autoApply: true };

let mounted: Rendered[] = [];
const mount = async (selected: string | null = 'v2') => {
  const r = render(
    selected === null ? (
      <PdpPrice product={PRODUCT} />
    ) : (
      <PdpSelectionProvider initialId={selected}>
        <PdpPrice product={PRODUCT} />
      </PdpSelectionProvider>
    ),
  );
  mounted.push(r);
  await flush();
  return r.container;
};
const q = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`);

beforeEach(() => {
  resetFlashSales();
  mocks.member = null;
  mocks.getActiveFlashSales.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpPrice: giá thành viên', () => {
  it('không có giá thành viên (cờ tắt / chưa đăng nhập / khách mới): y như hiện nay', async () => {
    const c = await mount();
    expect(q(c, 'pdp-price')!.textContent).toBe('289.000đ');
    expect(q(c, 'pdp-member-price')).toBeNull();
    expect(q(c, 'pdp-member-note')).toBeNull();
    expect(c.querySelectorAll('.line-through').length).toBe(1);
  });

  it('có giá thành viên: giá của máy chủ nổi bật, giá lẻ gạch, nhãn + mã + điều kiện một mã mỗi đơn', async () => {
    mocks.member = MEMBER;
    const c = await mount();
    expect(q(c, 'pdp-price')!.textContent).toBe('260.000đ');
    expect(q(c, 'pdp-member-retail')!.textContent).toBe('289.000đ');
    expect(c.querySelectorAll('.line-through').length).toBe(1);
    expect(q(c, 'pdp-member-note')!.textContent).toBe('Giá sau voucher · mã GIAM29 tự áp khi thêm vào giỏ nếu là mã tiết kiệm nhất của bạn (mỗi đơn dùng 1 mã)');
    expect(q(c, 'pdp-sale-badge')).toBeNull();
  });

  it('máy chủ báo giỏ KHÔNG tự áp (đã có mã khác / khách đã gỡ): không hứa "tự áp", nói dùng mã ở giỏ', async () => {
    mocks.member = { ...MEMBER, autoApply: false };
    const note = q(await mount(), 'pdp-member-note')!.textContent!;
    expect(note).toBe('Giá sau voucher · dùng mã GIAM29 ở giỏ hàng (mỗi đơn dùng 1 mã)');
    expect(note).not.toContain('tự áp');
  });

  it('mã perOrder: điều kiện nói "1 sản phẩm, 1 mã mỗi đơn"; mã phần trăm thì không nói "1 sản phẩm"', async () => {
    mocks.member = { ...MEMBER, voucher: { ...MEMBER.voucher, perOrder: true } };
    expect(q(await mount(), 'pdp-member-note')!.textContent).toContain('(1 sản phẩm, 1 mã mỗi đơn)');
  });

  it('nhãn MEMBER của cấu hình đổi chữ', async () => {
    mocks.member = { ...MEMBER, label: 'MEMBER' };
    expect(q(await mount(), 'pdp-member-note')!.textContent).toMatch(/^Giá thành viên · /);
  });

  it.each([
    ['phân loại đang chọn khác phân loại máy chủ tính', { variationId: 'v1' }],
    ['giá lẻ máy chủ lệch giá đang hiện', { retailPrice: 300000 }],
  ])('%s: giữ giá thường', async (_n, over) => {
    mocks.member = { ...MEMBER, ...over };
    const c = await mount();
    expect(q(c, 'pdp-price')!.textContent).toBe('289.000đ');
    expect(q(c, 'pdp-member-price')).toBeNull();
  });

  it('chưa chọn phân loại: vẫn "Từ" giá thấp nhất, không phủ', async () => {
    mocks.member = MEMBER;
    const c = await mount(null);
    expect(q(c, 'pdp-price')!.textContent).toBe('Từ 289.000đ');
    expect(q(c, 'pdp-member-price')).toBeNull();
  });

  it('Giờ vàng thắng: không phủ giá thành viên', async () => {
    mocks.member = MEMBER;
    mocks.getActiveFlashSales.mockResolvedValue([
      { itemId: 'f1', variationId: 'v2', productSlug: 'serum', flashPrice: 200000, retailPrice: 320000, salePrice: 289000, soldCount: 1, quota: 10, endAt: '2099-01-01T00:00:00.000Z' },
    ]);
    const c = await mount();
    expect(q(c, 'pdp-member-price')).toBeNull();
  });
});
