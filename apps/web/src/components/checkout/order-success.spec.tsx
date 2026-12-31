// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderDTO as ShopOrderDTO } from '@/lib/shop-client';

type OrderDTO = ShopOrderDTO & { pointsEarned?: number };
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

// Màn "Đặt hàng thành công" của web ở điện thoại: cùng chữ và cùng điều kiện hiện từng dòng với OrderSuccess của Mini App; bố cục gọn ở 375×812
// (nút chính ngay dưới thẻ mã đơn, 3 bước một hàng, gợi ý phụ gom dưới cùng) là của web từ tubu-w18-03, Mini App chưa theo.

const push = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace }) }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/client-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/client-api')>()), apiFetch }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ subscribeDiscountPct: 0.12, isLoaded: true }) }));
vi.mock('@/app/san-pham/[slug]/subscribe-sheet', () => ({
  SubscribeSheet: (p: { visible: boolean; variationId: string; quantity: number }) =>
    p.visible ? <div data-testid="sub-sheet" data-variation={p.variationId} data-qty={p.quantity} /> : null,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, replace, ...rest }: { href: string; children: React.ReactNode; replace?: boolean }) => (
    <a href={href} data-replace={replace ? 'true' : undefined} {...rest}>{children}</a>
  ),
}));
const copyText = vi.hoisted(() => vi.fn());
vi.mock('@/lib/copy-text', () => ({ copyText }));

import { OrderSuccess } from './order-success';
// Ô đăng ký nhận tin (tubu-w142) cần phiên đăng nhập và QueryClient; spec này không dựng chúng và có spec riêng (newsletter-optin.spec).
vi.mock('@/components/newsletter-optin', () => ({ NewsletterOptIn: () => null }));

const order = (over: Partial<OrderDTO> = {}): OrderDTO =>
  ({
    id: 'o1', code: 'TB-9', status: 'CONFIRMED', subtotal: 100000, discount: 0, shippingFee: 30000, total: 130000, pointsEarned: 0,
    paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', createdAt: '2026-10-19T00:00:00Z', items: [], ...over,
  }) as OrderDTO;

let mounted: Rendered[] = [];
const mount = (o: OrderDTO, etaLabel: string | null = null, continueHref = '/', tierOverview?: React.ComponentProps<typeof OrderSuccess>['tierOverview']) => {
  const r = render(<OrderSuccess order={o} etaLabel={etaLabel} continueHref={continueHref} tierOverview={tierOverview} />);
  mounted.push(r);
  return r.container.querySelector<HTMLElement>('[data-testid="order-success-mobile"]')!;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  copyText.mockReset();
  push.mockReset();
  replace.mockReset();
  apiFetch.mockReset();
});

const SPLIT = [
  { code: 'TB-1', total: 100000, fulfillerName: 'Tubu', pointsEarned: 100 },
  { code: 'TB-2', total: 50000, fulfillerName: 'Shop A', pointsEarned: 50 },
] as unknown as OrderDTO['splitOrders'];

// Phần tử lá có chữ khớp, và tổ tiên gần nhất được gán tabular-nums (KeyValueRow của web đặt ở dòng vì thuộc tính này kế thừa).
// Khớp nguyên văn trước ("50.000đ" không rơi vào ô "150.000đ"), chỉ khi không có mới khớp một phần (dòng điểm ở desktop là một câu).
const leaf = (root: ParentNode, text: string) => {
  const leaves = Array.from(root.querySelectorAll<HTMLElement>('*')).filter((e) => e.children.length === 0);
  return leaves.find((e) => e.textContent?.trim() === text) ?? leaves.find((e) => e.textContent?.includes(text)) ?? null;
};
const nums = (el: Element | null) => el?.closest<HTMLElement>('[style*="tabular-nums"]') ?? null;

describe('OrderSuccess khổ điện thoại', () => {
  it('lời cảm ơn, mã đơn, tổng thanh toán và hai nút như Mini App', () => {
    const m = mount(order());
    expect(m.querySelector('h1')?.textContent).toBe('Cảm ơn bạn đã chọn Tubu');
    expect(m.textContent).toContain('Đơn hàng của bạn đã được ghi nhận');
    expect(m.textContent).toContain('Mã đơn hàng');
    expect(m.textContent).toContain('TB-9');
    expect(m.textContent).toContain('Tổng cộng');
    expect(m.textContent).toContain('130.000');
    click(byText(m, 'button', 'Theo dõi đơn'));
    expect(replace).toHaveBeenLastCalledWith('/tai-khoan/don-hang/TB-9');
    click(byText(m, 'button', 'Tiếp tục mua sắm'));
    expect(replace).toHaveBeenLastCalledWith('/');
    expect(push).not.toHaveBeenCalled();
  });

  it('Tiếp tục mua sắm về đúng gian hàng khách đã vào (CTV, nhãn hàng) hoặc trang chủ', () => {
    click(byText(mount(order(), null, '/s/abc'), 'button', 'Tiếp tục mua sắm'));
    expect(replace).toHaveBeenLastCalledWith('/s/abc');
    click(byText(mount(order(), null, '/brand/xyz'), 'button', 'Tiếp tục mua sắm'));
    expect(replace).toHaveBeenLastCalledWith('/brand/xyz');
  });

  it('khối mobile chỉ ẩn bằng class md:hidden, không có display inline đè lên', () => {
    const m = mount(order());
    expect(m.className).toContain('md:hidden');
    expect(m.style.display).toBe('');
  });

  it('3 bước tiếp theo', () => {
    const m = mount(order());
    for (const t of ['Tiếp theo', 'Xác nhận đơn', 'Đóng gói', 'Giao hàng']) expect(m.textContent).toContain(t);
  });

  it('COD: nhắc chuẩn bị tiền mặt; chuyển khoản thì không', () => {
    expect(mount(order({ paymentMethod: 'COD' })).textContent).toContain('Chuẩn bị tiền mặt khi nhận hàng');
    expect(mount(order()).textContent).not.toContain('Chuẩn bị tiền mặt');
  });

  const NEXT = { id: 'loc', name: 'Lộc Biếc', minPoints: 30_000, minSpending: 1_500_000, pointsToGo: 30_000, spendingToGo: 900_000 };

  it('W121: có tổng quan hạng kế thì nói đơn này đưa khách tới gần hạng kế bao nhiêu khi giao xong (cả khổ điện thoại lẫn máy tính)', () => {
    mount(order({ total: 400_000 }), null, '/', { nextTier: NEXT });
    const lines = document.querySelectorAll('[data-testid="order-tier-line"]');
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.textContent).toBe('Giao xong đơn này, bạn còn 500.000đ mua hàng để lên hạng Lộc Biếc');
  });

  it('W121: đơn đủ lấp phần còn thiếu thì nói sẽ lên hạng; không có tổng quan, hạng cao nhất hoặc đơn trả bằng XU thì không có dòng', () => {
    const tierLines = () => document.querySelectorAll('[data-testid="order-tier-line"]').length;
    expect(mount(order({ total: 900_000 }), null, '/', { nextTier: NEXT }).textContent).toContain('Giao xong đơn này, bạn lên hạng Lộc Biếc');
    for (const [o, overview] of [
      [order({ total: 400_000 }), undefined],
      [order({ total: 400_000 }), { nextTier: null }],
      [order({ total: 400_000, paymentMethod: 'XU' }), { nextTier: NEXT }],
    ] as const) {
      mounted.forEach((m) => m.unmount());
      mounted = [];
      mount(o, null, '/', overview);
      expect(tierLines()).toBe(0);
    }
  });

  it('Điểm Xanh sẽ nhận chỉ khi pointsEarned > 0', () => {
    expect(mount(order()).textContent).not.toContain('Điểm Xanh sẽ nhận');
    const m = mount(order({ pointsEarned: 1300 }));
    expect(m.textContent).toContain('Điểm Xanh sẽ nhận');
    expect(m.textContent).toContain('+1.300 điểm');
    expect(m.textContent).toContain('+1.300 điểm, về khi đơn giao xong');
    expect(m.textContent).not.toContain('sẽ về tay');
  });

  it('Giao dự kiến chỉ khi có nhãn ngày', () => {
    expect(mount(order()).textContent).not.toContain('Giao dự kiến');
    const m = mount(order(), '02/10 – 04/10');
    expect(m.textContent).toContain('Giao dự kiến');
    expect(m.textContent).toContain('02/10 – 04/10');
  });

  it('đơn tách: đủ mã, tổng cả lần đặt, điểm cộng dồn, từng đơn dẫn tới chi tiết', () => {
    const m = mount(
      order({
        total: 100000, pointsEarned: 100,
        splitOrders: [
          { code: 'TB-1', total: 100000, fulfillerName: 'Tubu', pointsEarned: 100 },
          { code: 'TB-2', total: 50000, fulfillerName: 'Shop A', pointsEarned: 50 },
        ],
      } as unknown as Partial<OrderDTO>),
    );
    expect(m.textContent).toContain('Tổng 2 đơn');
    expect(m.textContent).toContain('150.000');
    expect(m.textContent).toContain('+150 điểm');
    expect(m.textContent).toContain('Hàng do 2 nơi giao nên được tách thành 2 đơn');
    expect(m.textContent).toContain('Mỗi đơn có mã, phí giao và lộ trình riêng.');
    const row = m.querySelector<HTMLElement>('button[aria-label="Xem đơn TB-2, Shop A giao, 50.000đ"]');
    expect(row).not.toBeNull();
    click(row);
    expect(replace).toHaveBeenLastCalledWith('/tai-khoan/don-hang/TB-2');
  });

  it('đơn tách thiếu pointsEarned ở một đơn thì dùng điểm của cả lần đặt, không cộng thiếu', () => {
    const m = mount(
      order({
        pointsEarned: 100,
        splitOrders: [
          { code: 'TB-1', total: 100000, fulfillerName: 'Tubu', pointsEarned: 100 },
          { code: 'TB-2', total: 50000, fulfillerName: 'Shop A' },
        ],
      } as unknown as Partial<OrderDTO>),
    );
    expect(m.textContent).toContain('+100 điểm');
    expect(m.textContent).not.toContain('+150 điểm');
  });

  it('sao chép mã: báo đã chép, hoặc báo mã để khách tự chép khi trình duyệt chặn', async () => {
    copyText.mockResolvedValueOnce(true);
    const m = mount(order());
    click(m.querySelector('button[aria-label="Sao chép mã đơn TB-9"]'));
    await flush();
    expect(copyText).toHaveBeenCalledWith('TB-9');
    expect(m.textContent).toContain('Đã sao chép mã đơn');
    copyText.mockResolvedValueOnce(false);
    click(m.querySelector('button[aria-label="Sao chép mã đơn TB-9"]'));
    await flush();
    expect(m.textContent).toContain('Không sao chép được. Mã đơn: TB-9');
    expect(byText(m, 'button', 'Sao chép mã đơn')).toBeNull();
  });

  it('nút sao chép đọc rõ mã nào sẽ chép: nhãn kèm mã đơn, đơn tách thì kèm đủ danh sách (W52A)', () => {
    const m = mount(order());
    expect(m.querySelector('button[aria-label="Sao chép mã đơn TB-9"]')).not.toBeNull();
    expect(m.querySelector('button[aria-label="Sao chép mã đơn"]')).toBeNull();
    const s = mount(order({ splitOrders: SPLIT }));
    expect(s.querySelector('button[aria-label="Sao chép mã đơn TB-1, TB-2"]')).not.toBeNull();
  });

  it('số đều (tabular-nums) cho tổng thanh toán, điểm sẽ nhận và tiền từng đơn tách (W52A)', () => {
    const m = mount(order({ pointsEarned: 150, splitOrders: SPLIT }));
    for (const text of ['150.000đ', '+150 điểm, về khi đơn giao xong', '100.000đ', '50.000đ']) {
      expect(nums(leaf(m, text)), text).not.toBeNull();
    }
  });
});

describe('OrderSuccess khổ điện thoại gọn ở 375×812 (w18-03)', () => {
  const after = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const buttonNamed = (root: ParentNode, name: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name) ?? null;

  it('thứ tự: lời cảm ơn, thẻ mã đơn + tiền (tổng, tiền mặt COD, điểm, Giao dự kiến), rồi ngay hai nút; Tiếp theo và gợi ý phụ nằm dưới nút', async () => {
    apiFetch.mockResolvedValue({ variations: [{ id: 'v1', stock: 5 }] });
    const m = mount(
      order({ paymentMethod: 'COD', pointsEarned: 20, items: [{ productSlug: 'a', variationId: 'v1', quantity: 1, productName: 'SP a' }] } as unknown as Partial<OrderDTO>),
      '02/10 – 04/10',
    );
    await flush();
    const h1 = m.querySelector('h1')!;
    const code = leaf(m, 'TB-9')!;
    const track = buttonNamed(m, 'Theo dõi đơn')!;
    const keep = buttonNamed(m, 'Tiếp tục mua sắm')!;
    const steps = m.querySelector('section[aria-label="Tiếp theo"]')!;
    const extras = m.querySelector('section[aria-label="Thêm cho đơn này"]')!;
    expect(after(h1, code) && after(code, track) && after(track, keep) && after(keep, steps) && after(steps, extras)).toBe(true);
    for (const text of ['Tổng cộng', 'Chuẩn bị tiền mặt khi nhận hàng', '+20 điểm, về khi đơn giao xong', '02/10 – 04/10']) {
      expect(after(leaf(m, text)!, track), text).toBe(true);
    }
    const subscribe = Array.from(m.querySelectorAll('button')).filter((b) => b.textContent?.includes('Đặt định kỳ'));
    expect(subscribe).toHaveLength(1);
    expect(extras.contains(subscribe[0]!)).toBe(true);
  });

  it('đơn tách: danh sách từng đơn nằm dưới hai nút, mã và tổng cả lần đặt vẫn ở thẻ đầu', () => {
    const m = mount(order({ code: 'TB-1', splitOrders: SPLIT }));
    const track = buttonNamed(m, 'Theo dõi đơn')!;
    const list = m.querySelector('section[aria-label="Đơn cùng lần đặt"]')!;
    expect(after(track, list)).toBe(true);
    expect(after(leaf(m, 'Tổng 2 đơn')!, track)).toBe(true);
    expect(after(leaf(m, 'TB-2')!, track)).toBe(true);
  });

  it('3 bước Tiếp theo thành một hàng: số và tên bước hiện, câu giải thích chỉ cho trình đọc màn hình', () => {
    const m = mount(order());
    const items = Array.from(m.querySelectorAll('section[aria-label="Tiếp theo"] li'));
    expect(items).toHaveLength(3);
    expect(m.querySelector('section[aria-label="Tiếp theo"] ol')?.className).toContain('grid-cols-3');
    expect(items.map((li) => li.querySelector('.sr-only')?.textContent)).toEqual([
      ': Tubu kiểm tra và xác nhận đơn của bạn.',
      ': Sản phẩm được đóng gói cẩn thận.',
      ': Đơn vị vận chuyển giao tới địa chỉ của bạn.',
    ]);
  });

  it('không nút nào trùng tên; không có gợi ý phụ thì nhóm gợi ý rỗng và tự ẩn', () => {
    const m = mount(order({ code: 'TB-1', splitOrders: SPLIT, paymentMethod: 'COD' }));
    const names = Array.from(m.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(new Set(names).size).toBe(names.length);
    const extras = m.querySelector('section[aria-label="Thêm cho đơn này"]')!;
    expect(extras.childElementCount).toBe(0);
    expect(extras.className).toContain('empty:hidden');
  });
});

describe('OrderSuccess từ md giữ màn máy tính, thêm các dòng thông tin', () => {
  const desktop = (o: OrderDTO, etaLabel: string | null = null) => {
    const r = render(<OrderSuccess order={o} etaLabel={etaLabel} continueHref="/" />);
    mounted.push(r);
    return r.container.querySelector<HTMLElement>('[data-testid="order-success-desktop"]')!;
  };

  it('chữ giống Mini App, kèm dòng tiền mặt, điểm và Giao dự kiến', () => {
    const d = desktop(order({ paymentMethod: 'COD', pointsEarned: 20 }), '02/10');
    expect(d.querySelector('h2')?.textContent).toBe('Cảm ơn bạn đã chọn Tubu');
    expect(d.textContent).toContain('Đơn hàng của bạn đã được ghi nhận');
    expect(d.textContent).toContain('Mã đơn hàng');
    expect(d.textContent).toContain('Tổng cộng');
    expect(d.querySelector('a[href="/tai-khoan/don-hang/TB-9"]')?.textContent).toBe('Theo dõi đơn');
    expect(d.textContent).toContain('Chuẩn bị tiền mặt khi nhận hàng');
    expect(d.textContent).toContain('+20 điểm');
    expect(d.textContent).toContain('Giao dự kiến');
    expect(d.textContent).toContain('02/10');
  });

  it('hàng nút nằm trước 3 bước Tiếp theo (nút chính trong màn đầu 1280×800); điểm ghi một lần như khổ điện thoại', () => {
    const d = desktop(order({ paymentMethod: 'COD', pointsEarned: 20 }));
    const track = byText(d, 'a', 'Theo dõi đơn')!;
    const steps = d.querySelector('section[aria-label="Tiếp theo"]')!;
    expect(track.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(d.textContent).toContain('Điểm Xanh sẽ nhận: +20 điểm, về khi đơn giao xong');
    expect(d.textContent).not.toContain('sẽ về tay');
  });

  it('đơn tách dùng chữ Mini App', () => {
    const d = desktop(
      order({ splitOrders: [{ code: 'TB-1', total: 1, fulfillerName: 'Tubu' }, { code: 'TB-2', total: 2, fulfillerName: 'A' }] } as unknown as Partial<OrderDTO>),
    );
    expect(d.textContent).toContain('Hàng do 2 nơi giao nên được tách thành 2 đơn');
    expect(d.textContent).toContain('Mỗi đơn có mã, phí giao và lộ trình riêng.');
  });

  it('Theo dõi đơn, đơn tách và Tiếp tục mua sắm đều thay trang hiện tại, Back không về lại màn đặt hàng', () => {
    const r = render(
      <OrderSuccess
        order={order({ splitOrders: [{ code: 'TB-1', total: 1, fulfillerName: 'Tubu' }, { code: 'TB-2', total: 2, fulfillerName: 'A' }] } as unknown as Partial<OrderDTO>)}
        etaLabel={null}
        continueHref="/"
      />,
    );
    mounted.push(r);
    const d = r.container.querySelector<HTMLElement>('[data-testid="order-success-desktop"]')!;
    expect(byText(d, 'a', 'Theo dõi đơn')?.getAttribute('data-replace')).toBe('true');
    expect(byText(d, 'a', 'Tiếp tục mua sắm')?.getAttribute('data-replace')).toBe('true');
    expect(d.querySelector('a[href$="TB-1"]')?.getAttribute('data-replace')).toBe('true');
    expect(d.querySelector('a[href$="TB-2"]')?.getAttribute('data-replace')).toBe('true');
  });

  it('có 3 bước Tiếp theo như Mini App và khổ điện thoại (W52A)', () => {
    const d = desktop(order());
    const section = d.querySelector<HTMLElement>('section[aria-label="Tiếp theo"]');
    expect(section).not.toBeNull();
    expect(Array.from(section!.querySelectorAll('li')).map((li) => li.querySelector('div')?.firstElementChild?.textContent)).toEqual([
      'Xác nhận đơn', 'Đóng gói', 'Giao hàng',
    ]);
  });

  it('nút sao chép mã đơn có nhãn kèm mã; báo kết quả bằng role="status" (W52A)', async () => {
    copyText.mockResolvedValueOnce(true);
    const d = desktop(order());
    expect(d.querySelector('button[aria-label="Sao chép mã đơn"]')).toBeNull();
    expect(d.querySelector('[role="status"]')).toBeNull();
    click(d.querySelector('button[aria-label="Sao chép mã đơn TB-9"]'));
    await flush();
    expect(copyText).toHaveBeenCalledWith('TB-9');
    expect(d.querySelector('[role="status"]')?.textContent).toBe('Đã sao chép mã đơn');
    copyText.mockResolvedValueOnce(false);
    click(d.querySelector('button[aria-label="Sao chép mã đơn TB-9"]'));
    await flush();
    expect(d.querySelector('[role="status"]')?.textContent).toBe('Không sao chép được. Mã đơn: TB-9');
  });

  it('đơn tách: nút sao chép chép đủ mọi mã, nhãn liệt kê đủ mã, danh sách đơn vẫn còn (W52A)', async () => {
    copyText.mockResolvedValueOnce(true);
    const d = desktop(order({ splitOrders: SPLIT }));
    click(d.querySelector('button[aria-label="Sao chép mã đơn TB-1, TB-2"]'));
    await flush();
    expect(copyText).toHaveBeenCalledWith('TB-1, TB-2');
    expect(d.querySelector('a[href$="TB-1"]')).not.toBeNull();
    expect(d.querySelector('a[href$="TB-2"]')).not.toBeNull();
  });

  it('số đều (tabular-nums) cho tổng thanh toán, điểm sẽ nhận và tiền từng đơn tách (W52A)', () => {
    const d = desktop(order({ pointsEarned: 150, splitOrders: SPLIT }));
    for (const text of ['150.000đ', '+150 điểm', '100.000đ', '50.000đ']) {
      expect(nums(leaf(d, text)), text).not.toBeNull();
    }
  });

  it('Tiếp tục mua sắm theo gian hàng', () => {
    const r = render(<OrderSuccess order={order()} etaLabel={null} continueHref="/s/abc" />);
    mounted.push(r);
    const d = r.container.querySelector<HTMLElement>('[data-testid="order-success-desktop"]')!;
    expect(byText(d, 'a', 'Tiếp tục mua sắm')?.getAttribute('href')).toBe('/s/abc');
  });
});

describe('OrderSuccess gợi ý Đặt định kỳ', () => {
  const withItems = (items: unknown[]) => order({ items } as unknown as Partial<OrderDTO>);
  const item = (slug: string, variationId = 'v1') => ({ productSlug: slug, variationId, quantity: 2, productName: `SP ${slug}` });
  const product = (over: Record<string, unknown> = {}) => ({ variations: [{ id: 'v1', stock: 5 }], ...over });

  it('món còn hàng, không phải hàng đối tác: hiện thẻ với đúng phần trăm và mở sheet đúng biến thể', async () => {
    apiFetch.mockResolvedValue(product());
    const m = mount(withItems([item('a')]));
    await flush();
    expect(m.textContent).toContain('Đặt định kỳ SP a');
    expect(m.textContent).toContain('Tự động giao lại theo chu kỳ, tiết kiệm 12% mỗi đơn.');
    click(byText(m, 'button', 'Đặt định kỳ'));
    const sheet = document.querySelector('[data-testid="sub-sheet"]');
    expect(sheet?.getAttribute('data-variation')).toBe('v1');
    expect(sheet?.getAttribute('data-qty')).toBe('2');
  });

  it('quà tặng 0đ của sự kiện: đơn chỉ có quà thì ẩn, quà trùng món thì gợi ý theo dòng hàng mua', async () => {
    apiFetch.mockResolvedValue(product());
    const gift = { ...item('a'), productName: 'Quà tặng sự kiện: SP a', quantity: 1, isGift: true };
    const only = mount(withItems([gift]));
    await flush();
    expect(only.textContent).not.toContain('Đặt định kỳ');
    const both = mount(withItems([gift, item('a')]));
    await flush();
    expect(both.textContent).toContain('Đặt định kỳ SP a');
    expect(both.textContent).not.toContain('Đặt định kỳ Quà tặng');
  });

  it('hàng chỉ bán lẻ thì ẩn', async () => {
    apiFetch.mockResolvedValue(product({ partnerOwned: true }));
    const m = mount(withItems([item('a')]));
    await flush();
    expect(m.textContent).not.toContain('Đặt định kỳ');
  });

  it('biến thể hết hàng thì ẩn', async () => {
    apiFetch.mockResolvedValue(product({ variations: [{ id: 'v1', stock: 0 }] }));
    const m = mount(withItems([item('a')]));
    await flush();
    expect(m.textContent).not.toContain('Đặt định kỳ');
  });
});
