// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import type { StorefrontEdit } from '@tubutree/app-core/api/storefront';
import { StorefrontPreview } from './storefront-preview';

vi.mock('@/lib/shop-client', () => ({ getActiveFlashSales: async () => [] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: async () => ({}), post: async () => ({}), delete: async () => ({}) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

let mounted: Rendered | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const sf = {
  title: 'Shop An', slug: 'shop-an', headerNote: null, coverUrl: null, avatarUrl: null,
  collections: [{ id: 'c1', items: [{ id: 'i1', isHidden: false, hiddenReason: null, product: { id: 'p1', name: 'Kem', slug: 'kem', basePrice: 1000, salePrice: null } }] }],
} as unknown as StorefrontEdit;

describe('StorefrontPreview', () => {
  it('cả khung preview là inert: link và nút bên trong không nhận Tab/Enter', async () => {
    mounted = render(<StorefrontPreview sf={sf} />);
    await flush();
    const frame = mounted.container.querySelector('[data-testid="storefront-preview"]')!;
    expect(frame.hasAttribute('inert')).toBe(true);
    const focusables = frame.querySelectorAll('a[href], button');
    expect(focusables.length).toBeGreaterThan(0);
    // Chủ chưa phải khách: thẻ xem trước không có tim.
    expect(frame.querySelector('button[aria-label^="Yêu thích"]')).toBeNull();
    for (const el of Array.from(focusables)) expect(el.closest('[inert]')).toBe(frame);
  });

  // Khung xem trước rộng 22rem cạnh danh sách khối: lưới theo bề rộng cửa sổ (md/lg/xl) bóp thẻ còn một chữ cái.
  it.each(['GRID', 'STACK'])('khối %s: lưới xem trước không đổi số cột theo bề rộng cửa sổ', async (layout) => {
    const col = { ...sf.collections[0]!, title: 'Bán chạy', kind: 'NORMAL' as const, layout: layout as 'GRID' | 'STACK' };
    mounted = render(<StorefrontPreview sf={{ ...sf, collections: [col] }} />);
    await flush();
    const grid = mounted.container.querySelector('[data-testid="catalog-grid"]')!;
    expect(grid.className).toContain(layout === 'GRID' ? 'grid-cols-2' : 'grid-cols-1');
    expect(grid.className).not.toMatch(/(sm|md|lg|xl):grid-cols/);
    // Bước duyệt của luồng đăng ký vẽ khung này trong trang rộng: khung giữ bề rộng điện thoại.
    expect(mounted.container.querySelector('[data-testid="storefront-preview"]')!.className).toContain('max-w-sm');
  });
});
