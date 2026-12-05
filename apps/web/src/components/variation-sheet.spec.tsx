// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, render, type Rendered } from '@/test-utils/dom';
import { VariationSheet, type VariationOption } from './variation-sheet';

const OVER_5 = 'Giờ vàng tối đa 3 sản phẩm mỗi khách. Mua 5 thì cả dòng tính giá thường.';

const variations: VariationOption[] = [
  { id: 'v1', sku: 'S1', name: 'Gói 80 tờ', retailPrice: 35_000, salePrice: null, stock: 245 },
  { id: 'v2', sku: 'S2', name: 'Combo 3 gói', retailPrice: 90_000, salePrice: null, stock: 0 },
  { id: 'v3', sku: 'S3', name: 'Gói 40 tờ', retailPrice: 20_000, salePrice: null, stock: 8 },
];
const flash = (extra: Record<string, unknown> = {}) => [{ productSlug: 'khan-uot', variationId: 'v1', flashPrice: 26_000, perUserLimit: 3, ...extra }];

type Props = Parameters<typeof VariationSheet>[0];
let mounted: Rendered[] = [];
const baseProps = (over: Partial<Props> = {}): Props => ({
  open: true, onClose: () => undefined, mode: 'buy', productName: 'Khăn ướt', thumbnail: null, variations, flash: flash(),
  initialId: 'v1', initialQty: 3, cartLines: undefined, onConfirm: () => undefined, ...over,
});
function mountSheet(over: Partial<Props> = {}) {
  const r = render(<VariationSheet {...baseProps(over)} />);
  mounted.push(r);
  return r;
}
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

const dialog = () => document.body.querySelector('[role="dialog"]') as HTMLElement;
const buy = () => byText(dialog(), 'button', /^(Mua ngay|Thêm vào giỏ|Tạm hết hàng)/) as HTMLButtonElement;
const plus = () => dialog().querySelector('button[aria-label="Tăng số lượng"]');
const minus = () => dialog().querySelector('button[aria-label="Giảm số lượng"]');
const status = () => dialog().querySelector('[role="status"]');

describe('VariationSheet web: giá Giờ vàng và tiền dòng theo luật máy chủ', () => {
  it('phân loại đang Giờ vàng: nhãn "Giờ vàng", giới hạn "Tối đa 3/khách" có câu đọc riêng, giá màu deal', () => {
    mountSheet();
    const info = dialog().querySelector('[data-testid="variation-sheet-flash"]')!;
    expect(info.textContent).toContain('Giờ vàng');
    expect(byText(info as HTMLElement, '[aria-hidden="true"]', 'Tối đa 3/khách')).toBeTruthy();
    expect(info.textContent).toContain('Tối đa 3 sản phẩm mỗi khách');
    const price = Array.from(dialog().querySelectorAll<HTMLElement>('[data-testid="variation-sheet-price"] span')).find((x) => x.textContent === '26.000đ')!;
    expect(price.getAttribute('style')).toContain('--color-text-price-deal');
  });

  it('qty = limit: nút ghi 3 × giá Giờ vàng, chưa có ghi chú; limit + 1 và 5: cả dòng giá thường và có câu ghi chú', () => {
    mountSheet({ initialQty: 3 });
    expect(buy().textContent).toBe('Mua ngay · 78.000đ');
    expect(status()!.textContent).toBe('');
    click(plus());
    expect(buy().textContent).toBe('Mua ngay · 140.000đ');
    click(plus());
    expect(buy().textContent).toBe('Mua ngay · 175.000đ');
    expect(status()!.textContent).toBe(OVER_5);
    click(minus());
    click(minus());
    expect(buy().textContent).toBe('Mua ngay · 78.000đ');
    expect(status()!.textContent).toBe('');
  });

  it('ghi chú có chỗ giữ cố định: vùng thông báo có sẵn khi chưa vượt', () => {
    mountSheet({ initialQty: 1 });
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
    expect(status()!.children).toHaveLength(0);
  });

  it('Thêm vào giỏ cũng ghi tổng đúng: mode add, qty 5', () => {
    mountSheet({ mode: 'add', initialQty: 5 });
    expect(buy().textContent).toBe('Thêm vào giỏ · 175.000đ');
  });

  it('bấm nút xác nhận gửi đúng phân loại và số lượng khách chọn (không kẹp theo giới hạn)', () => {
    const onConfirm = vi.fn();
    mountSheet({ initialQty: 5, onConfirm });
    click(buy());
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ id: 'v1' }), 5);
  });

  it('API cũ không gửi giới hạn: giá Giờ vàng mọi số lượng, không ghi chú lẫn dòng giới hạn', () => {
    mountSheet({ flash: flash({ perUserLimit: undefined }), initialQty: 5 });
    expect(buy().textContent).toBe('Mua ngay · 130.000đ');
    expect(status()!.textContent).toBe('');
    expect(dialog().textContent).not.toContain('Tối đa');
  });

  it('đợt gần hết suất (còn 2 suất, giới hạn khách 5): qty 3 ghi cả dòng giá thường 105.000đ và câu nói số suất còn, nhãn giới hạn vẫn là "Tối đa 5/khách"', () => {
    mountSheet({ flash: flash({ quota: 10, soldCount: 8, perUserLimit: 5 }), initialQty: 2 });
    expect(buy().textContent).toBe('Mua ngay · 52.000đ');
    expect(status()!.textContent).toBe('');
    click(plus());
    expect(buy().textContent).toBe('Mua ngay · 105.000đ');
    expect(status()!.textContent).toBe('Giờ vàng còn 2 suất. Mua 3 thì cả dòng tính giá thường.');
    expect(dialog().querySelector('[data-testid="variation-sheet-flash"]')!.textContent).toContain('Tối đa 5/khách');
  });

  it('hết giờ khi khách đang mở bảng (flash rỗng): giá thường, không nhãn Giờ vàng, không ghi chú', () => {
    const r = mountSheet({ initialQty: 5 });
    expect(status()!.textContent).toBe(OVER_5);
    act(() => r.root.render(<VariationSheet {...baseProps({ flash: [], initialQty: 5 })} />));
    expect(buy().textContent).toBe('Mua ngay · 175.000đ');
    expect(dialog().querySelector('[data-testid="variation-sheet-flash"]')).toBeNull();
    expect(status()!.textContent).toBe('');
  });

  it('chọn phân loại không phải Giờ vàng thì nhãn và ghi chú biến mất', () => {
    mountSheet({ initialQty: 5 });
    click(byText(dialog(), 'button', /Gói 40 tờ/));
    expect(dialog().querySelector('[data-testid="variation-sheet-flash"]')).toBeNull();
    expect(buy().textContent).toBe('Mua ngay · 100.000đ');
  });
});

describe('VariationSheet web: giỏ đã có sẵn cùng phân loại (thêm giỏ cộng dồn, máy chủ giá cả dòng)', () => {
  const inCart2 = [{ variationId: 'v1', quantity: 2 }];
  const IN_CART_NOTE = 'Giỏ đã có 2. Thêm 2 thì cả 4 sản phẩm tính giá thường.';

  it('ví dụ reviewer (giới hạn 3, giỏ có 2, chọn 2): Mua ngay ghi cả dòng 140.000đ, Thêm vào giỏ ghi phần giỏ tăng 88.000đ, ghi chú nói theo giỏ', () => {
    const r = mountSheet({ mode: 'buy', initialQty: 2, cartLines: inCart2 });
    expect(buy().textContent).toBe('Mua ngay · 140.000đ');
    expect(status()!.textContent).toBe(IN_CART_NOTE);
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'add', initialQty: 2, cartLines: inCart2 });
    expect(buy().textContent).toBe('Thêm vào giỏ · 88.000đ');
    expect(status()!.textContent).toBe(IN_CART_NOTE);
  });

  it('giảm về qty 1 (tổng 3 = limit): Mua ngay 3 × giá Giờ vàng, hết mất giá nên chỉ còn câu "Mua ngay thanh toán cả dòng" (không có ở bảng Thêm vào giỏ)', () => {
    const r = mountSheet({ mode: 'buy', initialQty: 2, cartLines: inCart2 });
    click(minus());
    expect(buy().textContent).toBe('Mua ngay · 78.000đ');
    expect(status()!.textContent).toBe('Mua ngay sẽ thanh toán cả 3 sản phẩm trong giỏ.');
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'add', initialQty: 2, cartLines: inCart2 });
    click(minus());
    expect(buy().textContent).toBe('Thêm vào giỏ · 26.000đ');
    expect(status()!.textContent).toBe('');
  });

  it('giỏ đã vượt suất từ trước (5 > 3): câu nói dòng giỏ đang tính giá thường, không đổ cho phần thêm; Thêm vào giỏ ghi 1 × giá thường', () => {
    const r = mountSheet({ mode: 'add', initialQty: 1, cartLines: [{ variationId: 'v1', quantity: 5 }] });
    expect(buy().textContent).toBe('Thêm vào giỏ · 35.000đ');
    expect(status()!.textContent).toBe('Giỏ có 5, quá 3 suất Giờ vàng nên cả dòng tính giá thường.');
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'buy', initialQty: 1, cartLines: [{ variationId: 'v1', quantity: 5 }] });
    expect(buy().textContent).toBe('Mua ngay · 210.000đ');
  });

  it('sản phẩm không Giờ vàng, giỏ có 2 chọn 1: Mua ngay ghi cả 3 và có câu giải thích, vùng ghi chú giữ chỗ từ lúc mở; Thêm vào giỏ không có vùng', () => {
    const r = mountSheet({ mode: 'buy', initialQty: 1, flash: [], cartLines: inCart2 });
    expect(buy().textContent).toBe('Mua ngay · 105.000đ');
    expect(status()!.textContent).toBe('Mua ngay sẽ thanh toán cả 3 sản phẩm trong giỏ.');
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'add', initialQty: 1, flash: [], cartLines: inCart2 });
    expect(buy().textContent).toBe('Thêm vào giỏ · 35.000đ');
    expect(status()).toBeNull();
  });

  it('giỏ chỉ có phân loại khác (hoặc không truyền cartLines): số như khi giỏ rỗng', () => {
    const r = mountSheet({ mode: 'buy', initialQty: 2, cartLines: [{ variationId: 'v3', quantity: 9 }] });
    expect(buy().textContent).toBe('Mua ngay · 52.000đ');
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'buy', initialQty: 2 });
    expect(buy().textContent).toBe('Mua ngay · 52.000đ');
  });

  it('Mua ngay mở trước khi GET /cart về (khách đã đăng nhập, giỏ chưa tới): vùng ghi chú đã có chỗ từ lúc mở, giỏ về sau chỉ điền chữ, bảng không cao thêm', () => {
    let setLines: (lines: Props['cartLines']) => void = () => undefined;
    function Harness() {
      const [lines, set] = useState<Props['cartLines']>(undefined);
      setLines = set;
      return <VariationSheet {...baseProps({ mode: 'buy', initialQty: 1, flash: [], cartLines: lines })} />;
    }
    mounted.push(render(<Harness />));
    const region = status() as HTMLElement;
    expect(region).not.toBeNull();
    expect(region.style.minHeight).not.toBe('');
    expect(region.textContent).toBe('');
    act(() => setLines(inCart2));
    expect(status()).toBe(region);
    expect(region.textContent).toBe('Mua ngay sẽ thanh toán cả 3 sản phẩm trong giỏ.');
  });

  it('Mua ngay giỏ về rỗng: vùng giữ chỗ vẫn còn (không co lại dưới ngón tay)', () => {
    mountSheet({ mode: 'buy', initialQty: 1, flash: [], cartLines: [] });
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
  });

  it('vùng ghi chú vẫn có chỗ giữ cố định khi giỏ có sẵn (ô Số lượng không nhảy)', () => {
    mountSheet({ mode: 'buy', initialQty: 1, cartLines: inCart2 });
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
  });

  it('khách chưa đăng nhập (cartMayArrive=false, giỏ không bao giờ về): Mua ngay không có dải ghi chú trống (L5 2)', () => {
    mountSheet({ mode: 'buy', initialQty: 1, flash: [], cartLines: undefined, cartMayArrive: false });
    expect(status()).toBeNull();
  });

  it('khách chưa đăng nhập nhưng phân loại có giới hạn Giờ vàng: vẫn giữ chỗ vì câu mất giá có thể hiện không liên quan giỏ (L5 2)', () => {
    mountSheet({ mode: 'buy', initialQty: 1, cartLines: undefined, cartMayArrive: false });
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
  });

  it('cartMayArrive=false mà giỏ đã có trong cache: vẫn giữ chỗ và ghi câu giỏ có sẵn (L5 2)', () => {
    mountSheet({ mode: 'buy', initialQty: 1, flash: [], cartLines: inCart2, cartMayArrive: false });
    expect((status() as HTMLElement).style.minHeight).not.toBe('');
    expect(status()!.textContent).toBe('Mua ngay sẽ thanh toán cả 3 sản phẩm trong giỏ.');
  });

  // Harness giữ `cartMayArrive` và `open` trong state để đổi khi bảng còn mở (phiên đổi trạng thái giữa chừng).
  function mountMayArrive(initial: boolean) {
    let setMay: (v: boolean) => void = () => undefined;
    let setOpen: (v: boolean) => void = () => undefined;
    function Harness() {
      const [may, m] = useState(initial);
      const [open, o] = useState(true);
      setMay = m;
      setOpen = o;
      return <VariationSheet {...baseProps({ mode: 'buy', initialQty: 1, flash: [], cartLines: undefined, cartMayArrive: may, open })} />;
    }
    mounted.push(render(<Harness />));
    return { setMay: (v: boolean) => act(() => setMay(v)), setOpen: (v: boolean) => act(() => setOpen(v)) };
  }

  it('cartMayArrive đổi khi bảng còn mở: chốt theo lúc mở, dải trống không hiện rồi ẩn dưới ngón tay (L5 2)', () => {
    const guest = mountMayArrive(false);
    expect(status()).toBeNull();
    guest.setMay(true);
    expect(status()).toBeNull();
    guest.setMay(false);
    expect(status()).toBeNull();
    mounted.pop()!.unmount();
    const member = mountMayArrive(true);
    const region = status() as HTMLElement;
    expect(region.style.minHeight).not.toBe('');
    member.setMay(false);
    expect(status()).toBe(region);
  });

  it('đóng rồi mở lại: cartMayArrive lấy lại theo giá trị lúc mở lần mới (L5 2)', () => {
    const view = mountMayArrive(true);
    expect(status()).not.toBeNull();
    view.setMay(false);
    view.setOpen(false);
    view.setOpen(true);
    expect(status()).toBeNull();
  });

  it('cartMayArrive=true (đã đăng nhập) hoặc không truyền: vẫn giữ chỗ khi giỏ chưa về; chế độ add không có vùng dù cartMayArrive (L5 2)', () => {
    const r = mountSheet({ mode: 'buy', initialQty: 1, flash: [], cartLines: undefined, cartMayArrive: true });
    expect(status()).not.toBeNull();
    r.unmount();
    mounted = [];
    mountSheet({ mode: 'add', initialQty: 1, flash: [], cartLines: undefined, cartMayArrive: true });
    expect(status()).toBeNull();
  });
});

describe('VariationSheet web: nhãn tồn kho thông minh (stockText), tồn thấp nhấn bằng màu cảnh báo (L4 5)', () => {
  const withStock = (stock: number): VariationOption[] => [{ ...variations[0]!, stock }, ...variations.slice(1)];
  const stockNode = () => dialog().querySelector<HTMLElement>('[data-testid="variation-sheet-stock"]')!;

  it('tồn 3 (thấp): "Gói 80 tờ · Chỉ còn 3 sản phẩm", phần tồn có màu cảnh báo', () => {
    mountSheet({ variations: withStock(3), flash: [] });
    expect(stockNode().textContent).toBe('Chỉ còn 3 sản phẩm');
    expect(stockNode().parentElement!.textContent).toBe('Gói 80 tờ · Chỉ còn 3 sản phẩm');
    expect(stockNode().style.color).toBe('var(--color-status-warning-fg)');
  });

  it('tồn 21 và 245: "Còn hàng" không số, không màu cảnh báo; tồn 20 vẫn là mức thấp', () => {
    mountSheet({ variations: withStock(21), flash: [] });
    expect(stockNode().textContent).toBe('Còn hàng');
    expect(stockNode().style.color).toBe('');
    mounted.pop()!.unmount();
    mountSheet({ variations: withStock(245), flash: [] });
    expect(stockNode().textContent).toBe('Còn hàng');
    mounted.pop()!.unmount();
    mountSheet({ variations: withStock(20), flash: [] });
    expect(stockNode().textContent).toBe('Chỉ còn 20 sản phẩm');
    expect(stockNode().style.color).toBe('var(--color-status-warning-fg)');
  });

  it('tồn ảo 99.999.988 (Pancake): "Còn hàng — Sẵn sàng giao ngay", không lộ con số, không màu cảnh báo', () => {
    mountSheet({ variations: withStock(99_999_988), flash: [] });
    expect(stockNode().textContent).toBe('Còn hàng — Sẵn sàng giao ngay');
    expect(stockNode().parentElement!.textContent).not.toMatch(/99/);
    expect(stockNode().style.color).toBe('');
  });
});

describe('VariationSheet web: hết hàng ghi "Tạm hết hàng" nhất quán', () => {
  it('chip hết hàng có chữ "Tạm hết hàng", chip còn hàng có giá và dấu Giờ vàng', () => {
    mountSheet();
    const out = byText(dialog(), 'button', /Combo 3 gói/) as HTMLButtonElement;
    expect(out.disabled).toBe(true);
    expect(out.textContent).toContain('Tạm hết hàng');
    const flashChip = byText(dialog(), 'button', /Gói 80 tờ/)!;
    expect(flashChip.textContent).toContain('26.000đ');
    expect(flashChip.textContent).toContain('Giờ vàng');
    expect(flashChip.querySelector('svg')).not.toBeNull();
    expect(byText(dialog(), 'button', /Gói 40 tờ/)!.textContent).toContain('20.000đ');
  });

  it('chip hai dòng ở điện thoại: tên theo body-sm (dòng 22px) và giá theo caption (13px, dòng 20px) như chip Mini, để hai app cùng cao', () => {
    mountSheet();
    const chip = byText(dialog(), 'button', /Gói 40 tờ/) as HTMLElement;
    const [name, , price] = Array.from(chip.children) as HTMLElement[];
    expect(name!.className).toContain('max-md:leading-[var(--type-body-sm-lh)]');
    expect(price!.className).toContain('max-md:text-[length:var(--type-caption-size)]');
    expect(price!.className).toContain('max-md:leading-[var(--type-caption-lh)]');
  });

  it('chú thích dưới giá và nút khi phân loại đang chọn hết hàng đều ghi "Tạm hết hàng"', () => {
    const allOut: VariationOption[] = [
      { id: 'v1', sku: 'S1', name: 'Gói 80 tờ', retailPrice: 35_000, salePrice: null, stock: 0 },
      { id: 'v2', sku: 'S2', name: 'Gói 40 tờ', retailPrice: 20_000, salePrice: null, stock: 0 },
    ];
    mountSheet({ variations: allOut, flash: [], initialId: null, initialQty: 1 });
    expect(dialog().textContent).toContain('Gói 40 tờ · Tạm hết hàng');
    const btn = byText(dialog(), 'button', /^Tạm hết hàng$/) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});

describe('VariationSheet web: khoá đổi phân loại và số lượng khi busy hoặc hết hàng', () => {
  const selectedLabel = () => dialog().querySelector('[data-testid="variation-sheet-stock"]')!.parentElement!.textContent;
  const chipOf = (name: RegExp) => byText(dialog(), 'button', name) as HTMLButtonElement;

  function mountBusy(initial: boolean, over: Partial<Props> = {}) {
    let setBusy!: (v: boolean) => void;
    function Harness() {
      const [busy, set] = useState(initial);
      setBusy = set;
      return <VariationSheet {...baseProps({ ...over, busy })} />;
    }
    mounted.push(render(<Harness />));
    return { setBusy: (v: boolean) => act(() => setBusy(v)) };
  }

  it('busy: nút xác nhận quay (aria-busy), bấm không gọi onConfirm', () => {
    const onConfirm = vi.fn();
    mountSheet({ busy: true, onConfirm });
    expect(buy().getAttribute('aria-busy')).toBe('true');
    expect(buy().getAttribute('aria-disabled')).toBe('true');
    click(buy());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('không truyền busy (mặc định false): nút không quay, bấm gọi onConfirm đúng phân loại và số lượng', () => {
    const onConfirm = vi.fn();
    mountSheet({ onConfirm });
    expect(buy().hasAttribute('aria-busy')).toBe(false);
    click(buy());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ id: 'v1' }), 3);
  });

  it('onConfirm trả Promise: nút giữ khoá tới khi Promise xong, bấm đúp chỉ gửi một lần', async () => {
    let finish!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    mountSheet({ onConfirm });
    click(buy());
    click(buy());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    click(buy());
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('busy: bấm chip khác không đổi phân loại, bấm − / + không đổi số lượng và tiền nút', () => {
    mountSheet({ busy: true });
    expect(selectedLabel()).toContain('Gói 80 tờ');
    click(chipOf(/Gói 40 tờ/));
    expect(selectedLabel()).toContain('Gói 80 tờ');
    expect(buy().textContent).toBe('Mua ngay · 78.000đ');
    click(plus());
    click(minus());
    expect(buy().textContent).toBe('Mua ngay · 78.000đ');
    expect(plus()!.getAttribute('aria-disabled')).toBe('true');
    expect(minus()!.getAttribute('aria-disabled')).toBe('true');
  });

  it('busy hết thì mở khoá lại: đổi chip và bấm + chạy như bình thường', () => {
    const view = mountBusy(true);
    click(chipOf(/Gói 40 tờ/));
    expect(selectedLabel()).toContain('Gói 80 tờ');
    view.setBusy(false);
    click(chipOf(/Gói 40 tờ/));
    expect(selectedLabel()).toContain('Gói 40 tờ');
    expect(plus()!.getAttribute('aria-disabled')).toBe('false');
    click(plus());
    expect(buy().textContent).toBe('Mua ngay · 80.000đ');
  });

  it('không busy: − / + đổi số lượng, không bị khoá', () => {
    mountSheet({ initialQty: 3 });
    expect(plus()!.getAttribute('aria-disabled')).toBe('false');
    click(plus());
    expect(buy().textContent).toBe('Mua ngay · 140.000đ');
  });

  it('phân loại đang chọn hết hàng: bộ chọn số lượng khoá cả − lẫn +, nút ghi "Tạm hết hàng"', () => {
    const allOut: VariationOption[] = [
      { id: 'v1', sku: 'S1', name: 'Gói 80 tờ', retailPrice: 35_000, salePrice: null, stock: 0 },
      { id: 'v2', sku: 'S2', name: 'Gói 40 tờ', retailPrice: 20_000, salePrice: null, stock: 0 },
    ];
    mountSheet({ variations: allOut, flash: [], initialId: null, initialQty: 1 });
    expect(plus()!.getAttribute('aria-disabled')).toBe('true');
    expect(minus()!.getAttribute('aria-disabled')).toBe('true');
    expect((byText(dialog(), 'button', /^Tạm hết hàng$/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('tồn của phân loại đang chọn về 0 khi bảng còn mở (số lượng 3): − bị khoá, bấm không đổi số', () => {
    let setStock!: (n: number) => void;
    function Harness() {
      const [stock, set] = useState(245);
      setStock = set;
      return <VariationSheet {...baseProps({ flash: [], variations: [{ ...variations[0]!, stock }, ...variations.slice(1)] })} />;
    }
    mounted.push(render(<Harness />));
    expect(minus()!.getAttribute('aria-disabled')).toBe('false');
    act(() => setStock(0));
    expect(minus()!.getAttribute('aria-disabled')).toBe('true');
    click(minus());
    expect(minus()!.nextElementSibling!.textContent).toBe('3');
  });
});

describe('VariationSheet web: số đều (tabular-nums) cho tồn kho, giới hạn Giờ vàng, số lượng và ghi chú', () => {
  const stockNode = () => dialog().querySelector<HTMLElement>('[data-testid="variation-sheet-stock"]')!;

  it('tồn kho: tabular-nums ở mọi mức tồn, tồn thấp vẫn giữ màu cảnh báo', () => {
    mountSheet({ flash: [] });
    expect(stockNode().style.fontVariantNumeric).toBe('tabular-nums');
    expect(stockNode().style.color).toBe('');
    mounted.pop()!.unmount();
    mountSheet({ flash: [], variations: [{ ...variations[0]!, stock: 3 }, ...variations.slice(1)] });
    expect(stockNode().style.fontVariantNumeric).toBe('tabular-nums');
    expect(stockNode().style.color).toBe('var(--color-status-warning-fg)');
  });

  it('nhãn giới hạn "Tối đa 3/khách" và số lượng ở bộ chọn dùng số đều', () => {
    mountSheet();
    const info = dialog().querySelector('[data-testid="variation-sheet-flash"]') as HTMLElement;
    const limit = byText(info, '[aria-hidden="true"]', 'Tối đa 3/khách')!.firstElementChild as HTMLElement;
    expect(limit.style.fontVariantNumeric).toBe('tabular-nums');
    const qtyText = plus()!.previousElementSibling as HTMLElement;
    expect(qtyText.textContent).toBe('3');
    expect(qtyText.style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('vùng ghi chú (role=status) dùng số đều, có chữ hay chưa', () => {
    mountSheet({ initialQty: 3 });
    expect(status()!.textContent).toBe('');
    expect((status() as HTMLElement).style.fontVariantNumeric).toBe('tabular-nums');
    click(plus());
    click(plus());
    expect(status()!.textContent).toBe(OVER_5);
    expect((status() as HTMLElement).style.fontVariantNumeric).toBe('tabular-nums');
  });
});

describe('VariationSheet web: phân loại không có tên (86/154 phân loại trên PROD)', () => {
  const stockLine = () => dialog().querySelector<HTMLElement>('[data-testid="variation-sheet-stock"]')!.parentElement!;
  const chipTexts = () => Array.from(dialog().querySelectorAll<HTMLElement>('[role="group"][aria-label="Phân loại"] button')).map((b) => b.textContent);
  const blankFirst = (over: Partial<VariationOption> = {}): VariationOption[] => [{ ...variations[0]!, name: '', ...over }, ...variations.slice(1)];

  it('nhiều phân loại, phân loại đang chọn tên trống: dòng tồn mở bằng "Mặc định", chip cũng ghi "Mặc định"', () => {
    mountSheet({ variations: blankFirst(), flash: [] });
    expect(stockLine().textContent).toBe('Mặc định · Còn hàng');
    expect(chipTexts()[0]).toBe('Mặc định · 35.000đ');
    expect(chipTexts()[1]).toBe('Combo 3 gói · Tạm hết hàng');
  });

  it('tên toàn khoảng trắng cũng là tên trống', () => {
    mountSheet({ variations: blankFirst({ name: '   ' }), flash: [] });
    expect(stockLine().textContent).toBe('Mặc định · Còn hàng');
  });

  it('chỉ một phân loại tên trống: dòng tồn không mở bằng " · ", chip chỉ còn giá', () => {
    mountSheet({ variations: [blankFirst()[0]!], flash: [] });
    expect(stockLine().textContent).toBe('Còn hàng');
    expect(dialog().textContent).not.toContain('Mặc định');
    expect(chipTexts()).toEqual(['35.000đ']);
  });

  it('có tên: dòng tồn vẫn "Tên · tồn" như trước', () => {
    mountSheet({ flash: [] });
    expect(stockLine().textContent).toBe('Gói 80 tờ · Còn hàng');
  });
});

describe('VariationSheet web: chip Refill cùng lưới (W301b, cờ catalog.refill_variant_ui_enabled)', () => {
  const chipBtn = () => byText(dialog(), 'button', /Túi Refill 10L/) as HTMLButtonElement | null;

  it('không truyền refillChip: lưới y như bản Mini App, không chip Refill', () => {
    mountSheet();
    expect(chipBtn()).toBeNull();
  });

  it('có refillChip: chip nằm trong lưới Phân loại; bấm thì gọi onPick với phân loại chai đang chọn trong bảng (không phải phân loại lúc mở)', () => {
    const onPick = vi.fn();
    mountSheet({ refillChip: { label: 'Túi Refill 10L', price: 890_000, onPick } });
    expect(dialog().querySelector('[role="group"][aria-label="Phân loại"]')!.contains(chipBtn())).toBe(true);
    click(byText(dialog(), 'button', /Gói 40 tờ/));
    click(chipBtn());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('v3');
  });

  it('đang gửi yêu cầu (busy): bấm chip không làm gì', () => {
    const onPick = vi.fn();
    mountSheet({ busy: true, refillChip: { label: 'Túi Refill 10L', price: 890_000, onPick } });
    click(chipBtn());
    expect(onPick).not.toHaveBeenCalled();
  });
});
