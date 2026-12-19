// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Nút "Định kỳ" của hàng gian hàng đối tác chỉ hiện khi chương trình của gian hàng đó đang mở; hàng Tubu giữ % của thang bậc.

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  push: vi.fn(),
  getProductStock: vi.fn(),
  config: { subscribeDiscountPct: 0.12, isLoaded: true } as Record<string, unknown>,
  sheetOffer: null as unknown,
  sheetMoney: null as unknown,
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getProductStock: mocks.getProductStock,
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.config }));
vi.mock('@/lib/analytics', () => ({ trackWebEvent: vi.fn() }));
vi.mock('./subscribe-sheet', () => ({
  SubscribeSheet: (p: {
    visible: boolean;
    offer?: unknown;
    unitPrice?: number;
    shipping?: unknown;
  }) => {
    mocks.sheetOffer = p.offer;
    mocks.sheetMoney = { unitPrice: p.unitPrice, shipping: p.shipping };
    return p.visible ? <div data-testid="sub-sheet" /> : null;
  },
}));

import { PdpSelectionProvider } from '@/components/pdp-selection';
import { PdpBuyModeStrip } from './pdp-buy-mode-strip';

const VARIATIONS = [
  { id: 'v1', stock: 0 },
  { id: 'v2', stock: 4 },
];
const FOOD = { food: { pct: 0.05, weeks: [1, 2, 4] } };
const FLOWER = { flower: { pct: 0.08, weeks: [2, 4] } };

beforeAll(async () => {
  await import('./subscribe-sheet');
});

let mounted: Rendered[] = [];
const mount = (props: Partial<Parameters<typeof PdpBuyModeStrip>[0]> = {}, initialId = 'v2') => {
  const r = render(
    <PdpSelectionProvider initialId={initialId}>
      <PdpBuyModeStrip slug="rau-cai" variations={VARIATIONS} refill={null} retailOnly {...props} />
    </PdpSelectionProvider>,
  );
  mounted.push(r);
  return r;
};
const modeButton = (c: HTMLElement) =>
  c.querySelector<HTMLButtonElement>('[data-mode="subscribe"]');

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.push.mockReset();
  mocks.sheetOffer = null;
  mocks.getProductStock.mockReset().mockResolvedValue({ v1: 0, v2: 4 });
  mocks.config = { subscribeDiscountPct: 0.12, isLoaded: true };
  window.history.replaceState(null, '', '/san-pham/rau-cai');
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpBuyModeStrip: hàng gian hàng đối tác', () => {
  it('chương trình Thực phẩm đang mở: nút Định kỳ hiện với % của chương trình, chạm mở tấm với lời mời của chương trình', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: FOOD };
    const { container } = mount({ subscribeProgram: 'food' });
    await flush();
    const mode = modeButton(container)!;
    expect(mode.textContent).toBe('Định kỳ Tiết kiệm 5%');
    click(mode);
    const open = container.querySelector<HTMLButtonElement>('[data-testid="pdp-subscribe-open"]')!;
    expect(open.textContent).toBe('Đặt định kỳ — giảm 5% từ đơn 2');
    click(open);
    await flush();
    expect(container.ownerDocument.querySelector('[data-testid="sub-sheet"]')).not.toBeNull();
    expect(mocks.sheetOffer).toEqual({ program: 'food', pct: 0.05, weeks: [1, 2, 4] });
  });

  it('U1: tấm nhận giá bán của phân loại đang chọn và phí giao gian hàng để hiện tiền hàng + phí giao mỗi kỳ', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: FOOD };
    const shipping = { shippingFee: 30000, freeShipFrom: 300000 };
    const { container } = mount({
      subscribeProgram: 'food',
      programShipping: shipping,
      variations: [
        { id: 'v1', stock: 0, retailPrice: 40000, salePrice: null },
        { id: 'v2', stock: 4, retailPrice: 40000, salePrice: 35000 },
      ],
    });
    await flush();
    click(modeButton(container)!);
    click(container.querySelector<HTMLButtonElement>('[data-testid="pdp-subscribe-open"]')!);
    await flush();
    expect(mocks.sheetMoney).toEqual({ unitPrice: 35000, shipping });
  });

  it('chương trình Hoa đang mở: nút nói % của Hoa, không lẫn % của Thực phẩm', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: { ...FOOD, ...FLOWER } };
    const { container } = mount({ subscribeProgram: 'flower' });
    await flush();
    expect(modeButton(container)!.textContent).toBe('Định kỳ Tiết kiệm 8%');
  });

  it('chương trình của gian hàng này đang tắt (chỉ chương trình kia mở, hoặc không chương trình nào): không có nút Định kỳ', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: FLOWER };
    expect(mount({ subscribeProgram: 'food' }).container.innerHTML).toBe('');
    mocks.config = { ...mocks.config, subscribePrograms: {} };
    expect(mount({ subscribeProgram: 'food' }).container.innerHTML).toBe('');
    mocks.config = { subscribeDiscountPct: 0.12, isLoaded: true };
    expect(mount({ subscribeProgram: 'flower' }).container.innerHTML).toBe('');
  });

  it('hàng không thuộc chương trình nào (không có subscribeProgram): ẩn dù chương trình khác đang mở', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: { ...FOOD, ...FLOWER } };
    expect(mount({ subscribeProgram: null }).container.innerHTML).toBe('');
    expect(mount({}).container.innerHTML).toBe('');
  });

  it('phân loại đang chọn hết hàng: ẩn dù chương trình đang mở', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: FOOD };
    expect(mount({ subscribeProgram: 'food' }, 'v1').container.innerHTML).toBe('');
    mocks.getProductStock.mockResolvedValue({ v1: 0, v2: 0 });
    const { container } = mount({ subscribeProgram: 'food' });
    await flush();
    expect(container.innerHTML).toBe('');
  });

  it('cấu hình tải ở trình duyệt chưa có: dùng bản máy chủ dựng sẵn trong HTML', async () => {
    mocks.config = { subscribeDiscountPct: 0.12, isLoaded: false };
    const { container } = mount({
      subscribeProgram: 'food',
      initialConfig: { subscribePrograms: FOOD } as never,
    });
    await flush();
    expect(modeButton(container)!.textContent).toBe('Định kỳ Tiết kiệm 5%');
  });
});

describe('PdpBuyModeStrip: hàng Tubu giữ hành vi cũ', () => {
  it('không chỉ bán lẻ: nút Định kỳ với % thang bậc, không mang lời mời chương trình', async () => {
    mocks.config = { ...mocks.config, subscribePrograms: FOOD };
    const { container } = mount({ retailOnly: false, subscribeProgram: 'food' });
    await flush();
    expect(modeButton(container)!.textContent).toBe('Định kỳ Tiết kiệm 12%');
    click(modeButton(container)!);
    click(container.querySelector('[data-testid="pdp-subscribe-open"]'));
    await flush();
    expect(mocks.sheetOffer).toBeNull();
  });

  it('hàng chỉ bán lẻ không thuộc chương trình nào: vẫn không có nút Định kỳ', async () => {
    expect(mount({ retailOnly: true }).container.innerHTML).toBe('');
  });
});
