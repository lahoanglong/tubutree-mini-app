// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

/**
 * uiux-p0: khách chưa đăng nhập mở /thanh-toan khi giỏ khách trống (đặt xong rồi bấm Back, hoặc vào thẳng link) phải thấy "Giỏ hàng đang trống" như khách
 * đã đăng nhập (page.tsx cartEmpty), không phải biểu mẫu 0đ với nút Đặt hàng.
 */
const m = vi.hoisted(() => ({ replace: vi.fn(), quote: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace, push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({}) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/view', () => ({ guestCartView: () => ({ rows: [], subtotal: 0, tubuSubtotal: 0, hasMerchant: false, settled: true }) }));
vi.mock('@/lib/guest-checkout/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/guest-checkout/api')>()), guestQuote: (...a: unknown[]) => m.quote(...a) }));

import { GuestCheckout } from './guest-checkout';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  m.replace.mockReset();
  m.quote.mockReset();
});

describe('GuestCheckout giỏ trống', () => {
  it('hiện trạng thái giỏ trống (cùng chữ với khách đăng nhập), không có biểu mẫu và nút Đặt hàng, không gọi báo giá', async () => {
    mounted = render(<GuestCheckout welcomeAmount={30000} />);
    await flush(4);
    const c = mounted.container;
    expect(c.textContent).toContain('Giỏ hàng đang trống');
    expect(c.querySelector('[data-testid="guest-place-order"]')).toBeNull();
    expect(c.querySelector('input')).toBeNull();
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('nút trong trạng thái trống đưa khách về /san-pham', async () => {
    mounted = render(<GuestCheckout welcomeAmount={null} />);
    await flush(4);
    const cta = Array.from(mounted.container.querySelectorAll('button')).find((b) => b.textContent === 'Khám phá ngay');
    expect(cta).toBeTruthy();
    click(cta!);
    expect(m.replace).toHaveBeenCalledWith('/san-pham');
  });
});
