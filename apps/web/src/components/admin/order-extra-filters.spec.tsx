// @vitest-environment jsdom
import { act, useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { OrderExtraFilters, orderFilterTags } from './order-extra-filters';
import { byText, click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { listOrders, downloadOrdersCsv, type OrderListExtra } from '@/lib/admin-client';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
const sel = (c: HTMLElement, label: string) => c.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);

describe('OrderExtraFilters (D1-17)', () => {
  it('chọn loại đơn, thanh toán, nền tảng và thứ tự gọi onChange với giá trị API', () => {
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{}} onChange={onChange} />);
    selectValue(sel(container, 'Lọc đơn theo loại đơn'), 'dealer');
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'dealer' });
    selectValue(sel(container, 'Lọc đơn theo tình trạng thanh toán'), 'PAID');
    expect(onChange).toHaveBeenLastCalledWith({ payment: 'PAID' });
    selectValue(sel(container, 'Lọc đơn theo nền tảng đặt'), 'web');
    expect(onChange).toHaveBeenLastCalledWith({ platform: 'web' });
    selectValue(sel(container, 'Thứ tự sắp xếp theo ngày đặt'), 'asc');
    expect(onChange).toHaveBeenLastCalledWith({ order: 'asc' });
  });

  it('có đủ năm loại đơn bằng tiếng Việt và bốn tình trạng thanh toán; chọn "tất cả" bỏ lọc', () => {
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{ kind: 'ctv', payment: 'UNPAID' }} onChange={onChange} />);
    const kind = sel(container, 'Lọc đơn theo loại đơn')!;
    expect(Array.from(kind.options).map((o) => o.textContent)).toEqual([
      'Mọi loại đơn',
      'Đơn lẻ',
      'Qua CTV',
      'Đơn đại lý',
      'CTV lên đơn hộ',
      'Qua gian hàng',
    ]);
    expect(kind.value).toBe('ctv');
    const pay = sel(container, 'Lọc đơn theo tình trạng thanh toán')!;
    expect(Array.from(pay.options).map((o) => o.textContent)).toEqual(['Mọi tình trạng thanh toán', 'Chưa thanh toán', 'Đã thanh toán', 'Đã hoàn tiền', 'Thanh toán thất bại']);
    selectValue(kind, '');
    expect(onChange).toHaveBeenLastCalledWith({ payment: 'UNPAID' });
  });

  it('gian hàng: nhập slug rồi bấm Lọc; để trống rồi bấm Lọc thì bỏ lọc', () => {
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{}} onChange={onChange} />);
    typeInto(container.querySelector('input[aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"]'), '  Tubu-Hoa ');
    click(byText(container, 'button', 'Lọc gian hàng'));
    expect(onChange).toHaveBeenLastCalledWith({ storefront: 'Tubu-Hoa' });
    typeInto(container.querySelector('input[aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"]'), '');
    click(byText(container, 'button', 'Lọc gian hàng'));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('gian hàng: gõ rồi rời ô (bấm "Xem đơn" ở chân ngăn) là áp luôn; không đổi gì thì không gọi', () => {
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{ kind: 'ctv' }} onChange={onChange} />);
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"]')!;
    const leave = () => {
      act(() => input.focus());
      act(() => input.blur());
    };
    leave();
    expect(onChange).not.toHaveBeenCalled();
    typeInto(input, ' An Nhien ');
    leave();
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'ctv', storefront: 'An Nhien' });
  });

  it('CTV: gõ SĐT/tên tìm khách, chọn một người thì lọc theo id người đó', async () => {
    const api = mockFetch({
      '/admin/users': { body: { data: [{ id: 'u-ctv', fullName: 'Chị Hoa', phone: '0911222333', role: 'AFFILIATE' }], meta: { page: 1, limit: 8, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{ kind: 'ctv' }} onChange={onChange} />);
    typeInto(container.querySelector('input[aria-label="Lọc đơn theo CTV giới thiệu"]'), '0911');
    // Ô chọn trì hoãn 250ms trước khi gọi API.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    await flush();
    expect(api.calls.some((c) => c.url.includes('/admin/users') && c.url.includes('search=0911'))).toBe(true);
    click(container.querySelector('[role="option"]'));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'ctv', referrerUserId: 'u-ctv' }, expect.stringContaining('Chị Hoa'));
  });

  it('orderFilterTags: mỗi bộ lọc đang bật có một câu nói rõ đang lọc gì; không lọc thì rỗng', () => {
    const tags = (v: OrderListExtra) => orderFilterTags(v, { referrerLabel: 'Chị Hoa', entrySources: [{ value: 'fb', label: 'Facebook', count: 1 }] }).map((t) => t.text);
    expect(tags({})).toEqual([]);
    expect(tags({ order: 'desc' })).toEqual([]);
    expect(tags({ kind: 'dealer', payment: 'PAID', platform: 'web', flash: 'only', entrySource: 'fb', guest: 'web', referrerUserId: 'u1', storefront: 's', order: 'asc' })).toEqual([
      'Khách vãng lai', 'Đơn đại lý', 'Đã thanh toán', 'Đặt trên Web', 'Đơn Giờ vàng', 'Nguồn: Facebook', 'CTV: Chị Hoa', 'Gian hàng: s', 'Cũ nhất trước',
    ]);
    expect(tags({ entrySource: '_none' })).toEqual(['Nguồn: Không rõ nguồn']);
  });

  it('orderFilterTags: câu của hàng đợi nói đúng thứ tự đang xếp, không lặp thêm mục thứ tự', () => {
    const tags = (v: OrderListExtra) => orderFilterTags(v, {}).map((t) => t.text);
    expect(tags({ queue: 'to_pack', order: 'asc' })).toEqual(['Đơn cần đóng gói, cũ nhất trước']);
    expect(tags({ queue: 'to_pack', order: 'desc' })).toEqual(['Đơn cần đóng gói, mới nhất trước']);
  });

  describe('Nguồn khách', () => {
    const LABEL = 'Lọc đơn theo nguồn khách';
    const SOURCES = [
      { value: '_none', label: 'Không rõ nguồn', count: 7 },
      { value: 'shopee', label: 'Shopee', count: 2 },
    ];
    const texts = (el: HTMLSelectElement | null) => Array.from(el!.options).map((o) => o.textContent);

    it('liệt kê nguồn kèm số đơn; chọn thì lọc, chọn "Mọi nguồn khách" thì bỏ lọc', () => {
      const onChange = vi.fn();
      const a = mount(<OrderExtraFilters value={{ kind: 'retail' }} entrySources={SOURCES} onChange={onChange} />);
      expect(texts(sel(a.container, LABEL))).toEqual(['Mọi nguồn khách', 'Không rõ nguồn (7)', 'Shopee (2)']);
      selectValue(sel(a.container, LABEL), 'shopee');
      expect(onChange).toHaveBeenLastCalledWith({ kind: 'retail', entrySource: 'shopee' });
      const b = mount(<OrderExtraFilters value={{ entrySource: '_none' }} entrySources={SOURCES} onChange={onChange} />);
      selectValue(sel(b.container, LABEL), '');
      expect(onChange).toHaveBeenLastCalledWith({});
    });

    it('API cũ không trả danh sách: ẩn ô; đang lọc nguồn không còn trong danh sách: vẫn hiện để bỏ được', () => {
      expect(sel(mount(<OrderExtraFilters value={{}} onChange={() => undefined} />).container, LABEL)).toBeNull();
      const el = sel(mount(<OrderExtraFilters value={{ entrySource: 'fb' }} entrySources={SOURCES} onChange={() => undefined} />).container, LABEL)!;
      expect(el.value).toBe('fb');
      expect(texts(el)).toContain('fb');
    });

    it('danh sách gửi entrySource xuống API', async () => {
      const api = mockFetch({ '/admin/orders': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } } });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      await listOrders(1, undefined, undefined, undefined, 20, undefined, undefined, undefined, undefined, { entrySource: '_none' });
      expect(api.calls[0]!.url).toContain('entrySource=_none');
    });
  });

  it('mọi ô chọn có vùng chạm ≥ 44px trên điện thoại', () => {
    const { container } = mount(<OrderExtraFilters value={{ kind: 'dealer' }} onChange={() => undefined} />);
    container.querySelectorAll('select, button, input').forEach((el) => expect(el.className).toContain('min-h-[44px]'));
  });

  it('mỗi loại đơn có một dòng giải thích khi đang chọn (CTV nói rõ gồm cả khách chia sẻ link)', () => {
    const { container } = mount(<OrderExtraFilters value={{ kind: 'ctv' }} onChange={() => undefined} />);
    expect(container.textContent).toMatch(/mã người giới thiệu/);
  });
});

describe('admin-client — truyền bộ lọc mới xuống API', () => {
  it('listOrders thêm kind, payment, platform, referrerUserId, storefront, order vào query; bộ lọc cũ giữ nguyên', async () => {
    const api = mockFetch({ '/admin/orders': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    await listOrders(2, 'CONFIRMED', 'abc', undefined, 20, undefined, undefined, undefined, undefined, {
      kind: 'ctv_assisted',
      payment: 'PAID',
      platform: 'web',
      referrerUserId: 'u 1',
      storefront: 'Tubu Hoa',
      order: 'asc',
    });
    const url = api.calls[0]!.url;
    expect(url).toContain('page=2');
    expect(url).toContain('status=CONFIRMED');
    expect(url).toContain('search=abc');
    expect(url).toContain('kind=ctv_assisted');
    expect(url).toContain('payment=PAID');
    expect(url).toContain('platform=web');
    expect(url).toContain('referrerUserId=u%201');
    expect(url).toContain('storefront=Tubu%20Hoa');
    expect(url).toContain('order=asc');
  });

  it('listOrders không gửi tham số mới khi không chọn', async () => {
    const api = mockFetch({ '/admin/orders': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    await listOrders(1);
    expect(api.calls[0]!.url).not.toMatch(/kind=|payment=|platform=|referrerUserId=|storefront=|order=/);
  });

  it('downloadOrdersCsv chuyển cùng bộ lọc (CSV = tập đang xem)', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response('x', { status: 200, headers: { 'content-type': 'text/csv' } });
      }),
    );
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await downloadOrdersCsv({ kind: 'dealer', payment: 'PAID', platform: 'web', referrerUserId: 'u1', storefront: 'a' }).catch(() => undefined);
    expect(urls[0]).toContain('/admin/orders/export');
    expect(urls[0]).toMatch(/kind=dealer/);
    expect(urls[0]).toMatch(/storefront=a/);
  });

  it('QTDON-04: tên file CSV dự phòng theo ngày giờ Việt Nam (6:30 sáng 03/11 giờ VN vẫn là 2026-11-03)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T23:30:00.000Z'));
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 200, headers: { 'content-type': 'text/csv' } })));
      URL.createObjectURL = vi.fn(() => 'blob:x');
      URL.revokeObjectURL = vi.fn();
      const out = await downloadOrdersCsv({});
      expect(out.filename).toBe('don-hang-2026-11-03.csv');
    } finally {
      vi.useRealTimers();
    }
  });

  it('QTDON-06: ô gian hàng theo bộ lọc đang áp, không giữ chữ cũ khi cha bỏ lọc (vd. Xem tất cả đơn từ hồ sơ khách)', () => {
    const storeLabel = 'input[aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"]';
    function Harness() {
      const [v, setV] = useState<OrderListExtra>({ storefront: 'shop-a' });
      return (
        <>
          <OrderExtraFilters value={v} onChange={setV} />
          <button type="button" onClick={() => setV({ userId: 'u9', order: 'desc' })}>
            Xem đơn khách
          </button>
        </>
      );
    }
    const { container } = mount(<Harness />);
    expect(container.querySelector<HTMLInputElement>(storeLabel)!.value).toBe('shop-a');
    click(byText(container, 'button', 'Xem đơn khách'));
    expect(container.querySelector<HTMLInputElement>(storeLabel)!.value).toBe('');
  });

  it('QTDON-06: có referrerUserId mà component gắn lại (ngăn kéo điện thoại) thì ô CTV vẫn hiện nhãn cha giữ', () => {
    const { container } = mount(<OrderExtraFilters value={{ referrerUserId: 'u1' }} referrerLabel="CTV Lan" onChange={vi.fn()} />);
    expect(container.textContent).toContain('CTV Lan');
  });
});

describe('OrderExtraFilters — ô lọc Giờ vàng (W289)', () => {
  it('cờ tắt/API cũ (không có số đếm): không có ô Giờ vàng', () => {
    const { container } = mount(<OrderExtraFilters value={{}} onChange={vi.fn()} />);
    expect(sel(container, 'Lọc đơn Giờ vàng')).toBeNull();
    const off = mount(<OrderExtraFilters value={{}} flashOrders={null} onChange={vi.fn()} />);
    expect(sel(off.container, 'Lọc đơn Giờ vàng')).toBeNull();
  });

  it('cờ bật: ô hiện số đơn; chọn gọi onChange {flash:"only"}, chọn "Mọi đơn" bỏ khoá', () => {
    const onChange = vi.fn();
    const { container } = mount(<OrderExtraFilters value={{ order: 'asc' }} flashOrders={12} onChange={onChange} />);
    const el = sel(container, 'Lọc đơn Giờ vàng')!;
    expect(Array.from(el.options).map((o) => o.textContent)).toEqual(['Mọi đơn', 'Chỉ đơn Giờ vàng (12)']);
    selectValue(el, 'only');
    expect(onChange).toHaveBeenLastCalledWith({ order: 'asc', flash: 'only' });
    const on = mount(<OrderExtraFilters value={{ flash: 'only' }} flashOrders={12} onChange={onChange} />);
    selectValue(sel(on.container, 'Lọc đơn Giờ vàng'), '');
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('đang lọc mà cờ vừa tắt: ô vẫn hiện để bỏ lọc được', () => {
    const { container } = mount(<OrderExtraFilters value={{ flash: 'only' }} flashOrders={null} onChange={vi.fn()} />);
    expect(sel(container, 'Lọc đơn Giờ vàng')).not.toBeNull();
    expect(container.textContent).toContain('Đang xem đơn có món Giờ vàng');
  });
});
