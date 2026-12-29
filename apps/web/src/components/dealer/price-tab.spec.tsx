// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PriceTab } from './price-tab';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  push.mockReset();
  vi.unstubAllGlobals();
});

const ROW = { variationId: 'v1', sku: 'S1', product: 'Phân A', brand: 'Tubu', variation: '1kg', retailPrice: 100_000, dealerPrice: 80_000, discountPct: 20, stock: 9 };

async function placeWith(button: 'Trả trước' | 'Ghi công nợ', order: Record<string, unknown>) {
  const { fn } = mockFetch({
    '/dealer/pricelist': { body: [ROW] },
    '/dealer/templates': { body: [] },
    '/dealer/orders': { body: order },
  });
  vi.stubGlobal('fetch', fn);
  mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
  await flush();
  click(mounted.container.querySelector('[aria-label^="Tăng số lượng"]'));
  await flush();
  click(byText(mounted.container, 'button', button));
  await flush();
  return mounted.container.textContent ?? '';
}

describe('PriceTab: dòng món có ảnh', () => {
  it('ảnh bên trái, tên 2 dòng, không in mã SKU thô, nút số lượng ở hàng giá', async () => {
    const { fn } = mockFetch({ '/dealer/pricelist': { body: [{ ...ROW, thumbnail: 'https://img/a.jpg' }] }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    const li = mounted.container.querySelector('li')!;
    expect(li.querySelector('img')).not.toBeNull();
    expect(li.textContent).not.toContain('S1');
    const foot = li.querySelector('[data-testid="dealer-row-foot"]')!;
    expect(foot.querySelector('[aria-label^="Tăng số lượng"]')).not.toBeNull();
    expect(foot.textContent).toContain('80.000');
    expect(foot.textContent).not.toContain('Phân A');
  });
});

describe('PriceTab: phân loại không tên', () => {
  it('cùng một món có hai phân loại không tên thì in SKU để phân biệt', async () => {
    const body = [{ ...ROW, variation: '', sku: 'A-500' }, { ...ROW, variationId: 'v2', variation: '', sku: 'A-1L' }];
    const { fn } = mockFetch({ '/dealer/pricelist': { body }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    const rows = Array.from(mounted.container.querySelectorAll('li')).map((li) => li.textContent);
    expect(rows[0]).toContain('A-500');
    expect(rows[1]).toContain('A-1L');
  });
});

describe('PriceTab: đơn của lần đặt trước trả lại do cùng Idempotency-Key', () => {
  it('bấm Ghi công nợ mà đơn trả về còn chờ chuyển khoản: báo hình thức Trả trước và mở trang chuyển khoản', async () => {
    const text = await placeWith('Ghi công nợ', { code: 'TUBU6', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', items: [{ variationId: 'v1', quantity: 1, backorderedQty: 0 }] });
    expect(text).toMatch(/TUBU6 đã tạo ở lần trước theo hình thức Trả trước, cần chuyển khoản/);
    expect(text).not.toMatch(/Đã tạo đơn đại lý!/);
    expect(push).toHaveBeenCalledWith(expect.stringContaining('TUBU6'));
  });

  it('bấm Trả trước mà đơn trả về đã CONFIRMED: báo hình thức Ghi công nợ, không mở trang chuyển khoản', async () => {
    const text = await placeWith('Trả trước', { code: 'TUBU4', status: 'CONFIRMED', paymentMethod: 'BANK_TRANSFER', items: [{ variationId: 'v1', quantity: 1, backorderedQty: 0 }] });
    expect(text).toMatch(/TUBU4 đã tạo ở lần trước theo hình thức Ghi công nợ, không cần chuyển khoản/);
    expect(push).not.toHaveBeenCalled();
  });

  it('đặt bình thường: báo thành công, Trả trước mở trang chuyển khoản', async () => {
    const text = await placeWith('Trả trước', { code: 'TUBU3', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', items: [{ variationId: 'v1', quantity: 1, backorderedQty: 0 }] });
    expect(text).toMatch(/Đã tạo đơn đại lý!/);
    expect(push).toHaveBeenCalledWith(expect.stringContaining('TUBU3'));
  });
});

describe('PriceTab: tạm dừng nhận chuyển khoản', () => {
  async function show(creditLimit: number, config: Record<string, unknown>) {
    const { fn } = mockFetch({ '/config/public': { body: config }, '/dealer/pricelist': { body: [ROW] }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={creditLimit} debt={0} />);
    await flush();
    click(mounted.container.querySelector('[aria-label^="Tăng số lượng"]'));
    await flush();
    return mounted.container;
  }

  it('cờ bật: không còn nút Trả trước; vượt hạn mức thì chỉ mời giảm số lượng', async () => {
    const c = await show(1, { bankTransferPaused: true });
    expect(byText(c, 'button', 'Trả trước')).toBeNull();
    expect(byText(c, 'button', 'Ghi công nợ')).not.toBeNull();
    expect(c.textContent).toContain('Vượt hạn mức công nợ');
    expect(c.textContent).not.toContain('Trả trước');
  });

  it('cờ tắt: vẫn mời Trả trước khi vượt hạn mức', async () => {
    const c = await show(1, {});
    expect(byText(c, 'button', 'Trả trước')).not.toBeNull();
    expect(c.textContent).toContain('Vượt hạn mức công nợ — chọn Trả trước hoặc giảm số lượng.');
  });

  it('không có hạn mức công nợ: mời Trả trước, không bảo giảm số lượng; tạm dừng chuyển khoản thì mời liên hệ', async () => {
    let c = await show(0, {});
    expect(c.textContent).toContain('Bạn chưa có hạn mức công nợ. Bạn chọn Trả trước nhé.');
    expect(c.textContent).not.toContain('giảm số lượng');
    mounted?.unmount();
    c = await show(0, { bankTransferPaused: true });
    expect(c.textContent).toContain('Bạn chưa có hạn mức công nợ. Bạn liên hệ Tubu Tree nhé.');
    expect(c.textContent).not.toContain('Trả trước');
  });
});

describe('PriceTab: dòng phân loại của từng mặt hàng', () => {
  async function showRow(variation: string) {
    const { fn } = mockFetch({ '/dealer/pricelist': { body: [{ ...ROW, variation }] }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    const c = mounted.container;
    const variationLines = Array.from(c.querySelectorAll('span')).filter((d) => d.className.includes('font-[700]'));
    return { text: c.textContent ?? '', variationLines, qtyLabel: c.querySelector('[aria-label^="Tăng số lượng"]')?.getAttribute('aria-label') ?? '' };
  }

  it('tên bình thường vẫn hiện ở dòng riêng và đi vào nhãn đọc của ô số lượng', async () => {
    const r = await showRow('1kg');
    expect(r.variationLines.map((d) => d.textContent)).toEqual(['1kg']);
    expect(r.qtyLabel).toContain('Phân A 1kg');
  });

  it('"[object Object]" dính sau tên thật bị gỡ khỏi cả dòng hiện lẫn nhãn đọc', async () => {
    const r = await showRow('Can 5L [object Object]');
    expect(r.variationLines.map((d) => d.textContent)).toEqual(['Can 5L']);
    expect(r.text).not.toContain('[object Object]');
    expect(r.qtyLabel).toContain('Phân A Can 5L');
    expect(r.qtyLabel).not.toContain('object');
  });

  it('chỉ còn "[object Object]" hoặc toàn khoảng trắng: không có dòng phân loại, nhãn đọc chỉ còn tên sản phẩm', async () => {
    for (const name of ['[object Object]', '   ']) {
      mounted?.unmount();
      const r = await showRow(name);
      expect(r.variationLines).toHaveLength(0);
      expect(r.text).not.toContain('[object Object]');
      expect(r.qtyLabel).toContain('Phân A');
      expect(r.qtyLabel).not.toContain('object');
    }
  });
});

describe('PriceTab: lọc thương hiệu, còn hàng, tải CSV và chép báo giá', () => {
  const ROWS = [
    { ...ROW, variationId: 'v1', sku: 'S1', product: 'Nước rửa chén', brand: 'Tubu', stock: 9 },
    { ...ROW, variationId: 'v2', sku: 'S2', product: 'Nước giặt', brand: 'Fuwa', stock: 0 },
    { ...ROW, variationId: 'v3', sku: 'S3', product: '=HYPERLINK("x")', brand: 'fuwa', stock: 3 },
  ];
  const names = () => Array.from(mounted!.container.querySelectorAll('li .line-clamp-2')).map((d) => d.textContent);
  const chip = (label: string) => byText(mounted!.container, 'button[aria-pressed]', label);

  async function show() {
    const { fn } = mockFetch({ '/dealer/pricelist': { body: ROWS }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
  }

  it('chip thương hiệu gộp hoa/thường, lọc đúng dòng; "Còn hàng sẵn" bỏ dòng hết hàng; chạm lại thì bỏ lọc', async () => {
    await show();
    expect(names()).toHaveLength(3);
    expect(mounted!.container.textContent).toContain('3 mặt hàng');
    click(chip('Fuwa'));
    await flush();
    expect(names()).toEqual(['Nước giặt', '=HYPERLINK("x")']);
    expect(chip('Fuwa')?.getAttribute('aria-pressed')).toBe('true');
    click(chip('Còn hàng sẵn'));
    await flush();
    expect(names()).toEqual(['=HYPERLINK("x")']);
    click(chip('Fuwa'));
    await flush();
    expect(names()).toEqual(['Nước rửa chén', '=HYPERLINK("x")']);
    expect(chip('Mọi thương hiệu')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('một thương hiệu thì không vẽ chip thương hiệu, vẫn có chip còn hàng', async () => {
    const { fn } = mockFetch({ '/dealer/pricelist': { body: [ROW] }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    expect(chip('Còn hàng sẵn')).not.toBeNull();
    expect(chip('Mọi thương hiệu')).toBeNull();
  });

  const fromMore = async (label: string) => {
    click(byText(mounted!.container, 'button', 'Thêm'));
    await flush();
    click(byText(document.querySelector<HTMLElement>('[role="dialog"]')!, 'button', label));
  };

  it('lọc hết dòng: báo không tìm thấy, ẩn nút Thêm', async () => {
    const { fn } = mockFetch({ '/dealer/pricelist': { body: [ROWS[1]] }, '/dealer/templates': { body: [] } });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    const text = () => mounted!.container.textContent ?? '';
    expect(byText(mounted.container, 'button', 'Thêm')).not.toBeNull();
    expect(text()).not.toContain('Chép báo giá');
    click(chip('Còn hàng sẵn'));
    await flush();
    expect(text()).toContain('Không tìm thấy sản phẩm');
    expect(byText(mounted.container, 'button', 'Thêm')).toBeNull();
  });

  it('Tải tệp Excel: tệp theo ngày, chỉ các dòng đang lọc, ô bắt đầu bằng "=" được chặn công thức', async () => {
    const blobs: Blob[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:csv';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toMatch(/^bang-gia-dai-ly-tubu-\d{4}-\d{2}-\d{2}\.csv$/);
    });
    try {
      await show();
      click(chip('Fuwa'));
      await flush();
      await fromMore('Tải tệp Excel');
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(blobs).toHaveLength(1);
      const csv = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.readAsText(blobs[0]!);
      });
      const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain('"SKU"');
      expect(lines[1]).toContain('"Nước giặt"');
      expect(lines[2]).toContain(`"'=HYPERLINK(""x"")"`);
      expect(csv).not.toContain('Nước rửa chén');
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('Chép báo giá: chép đúng các dòng đang lọc và báo số mặt hàng; chép hỏng thì báo lỗi, gợi ý tải CSV', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      await show();
      click(chip('Tubu'));
      await flush();
      await fromMore('Chép báo giá');
      await flush();
      expect(writeText).toHaveBeenCalledTimes(1);
      const quote = writeText.mock.calls[0]![0] as string;
      expect(quote).toMatch(/^Báo giá đại lý Tubu Tree \(\d{2}\/\d{2}\/\d{4}\)\n- Nước rửa chén · 1kg \(S1\): 80\.000/);
      expect(quote).not.toContain('Nước giặt');
      expect(mounted!.container.textContent).toContain('Đã chép báo giá 1 mặt hàng');
      writeText.mockRejectedValueOnce(new Error('bị chặn'));
      document.execCommand = vi.fn(() => false);
      await fromMore('Chép báo giá');
      await flush();
      expect(mounted!.container.querySelector('[role="alert"]')?.textContent).toBe('Chưa chép được báo giá, hãy thử lại hoặc tải tệp Excel.');
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});

describe('C-T-DEALER-TPL-CLAMP: áp mẫu đơn kẹp số lượng', () => {
  it('mẫu cũ lưu số lượng vượt trần (20000) → áp mẫu rồi đặt: đơn gửi lên đúng 9999, không bị máy chủ từ chối cả đơn', async () => {
    const { fn, calls } = mockFetch({
      '/dealer/pricelist': { body: [{ ...ROW, stock: 99999 }] },
      '/dealer/templates': { body: [{ id: 't1', name: 'Mẫu cũ', items: [{ variationId: 'v1', quantity: 20_000 }] }] },
      '/dealer/orders': { body: { code: 'TUBU9', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', items: [{ variationId: 'v1', quantity: 9999, backorderedQty: 0 }] } },
    });
    vi.stubGlobal('fetch', fn);
    mounted = render(<PriceTab creditLimit={50_000_000} debt={0} />);
    await flush();
    click(byText(mounted.container, 'button', 'Mẫu cũ'));
    await flush();
    click(byText(mounted.container, 'button', 'Trả trước'));
    await flush();
    const post = calls.find((c) => c.init?.method === 'POST' && c.url.includes('/dealer/orders'));
    const body = JSON.parse(String(post?.init?.body ?? '{}')) as { items: { quantity: number }[] };
    expect(body.items).toEqual([expect.objectContaining({ variationId: 'v1', quantity: 9999 })]);
  });
});
