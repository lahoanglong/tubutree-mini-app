// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { CouponsTab } from './coupons-tab';
import { FlashSalesTab } from './flash-sales-tab';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const coupon = (over: Record<string, unknown> = {}) => ({
  id: 'c1', code: 'SUMMER10', type: 'PERCENT', value: 10, minOrder: 199000, maxDiscount: 50000, startAt: '2026-01-01T00:00:00.000Z', endAt: '2099-12-31T16:59:59.000Z',
  usageLimit: 100, perUserLimit: 1, scope: 'CLAIM', isActive: true, redeemedCount: 7, claimedCount: 42, newCustomerOnly: true, listed: false, title: null, batch: null,
  ordersCount: 4, gmv: 1_000_000, discountCost: 80_000, avgOrderValue: 250_000, ...over,
});
const hour = 3600e3;
const sale = (over: Record<string, unknown> = {}) => ({
  id: 's1', title: 'Đợt trưa', startAt: new Date(Date.now() + 24 * hour).toISOString(), endAt: new Date(Date.now() + 26 * hour).toISOString(), isActive: true, itemCount: 2, ...over,
});
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const button = (root: ParentNode, name: string) => ([...root.querySelectorAll('button')].find((b) => b.textContent === name) ?? null);

async function mount(ui: React.ReactElement, routes: Parameters<typeof mockFetch>[0]) {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(ui);
  mounted.push(r);
  await flush();
  return { c: r.container, api };
}
const patches = (api: ReturnType<typeof mockFetch>) => api.calls.filter((x) => x.init?.method === 'PATCH');

describe('tab Mã giảm giá: danh sách gọn, sửa và tạo trong ngăn bên', () => {
  const list = (data = [coupon()]) => ({ '/admin/coupons': { body: { data, meta: { page: 1, limit: 20, total: data.length } } } });

  it('mỗi mã một nút "Sửa", không ô nhập; dòng có mã, mức giảm, hạn, lượt dùng, trạng thái', async () => {
    const { c } = await mount(<CouponsTab />, list([coupon(), coupon({ id: 'c2', code: 'TAT5', isActive: false })]));
    const rows = [...c.querySelectorAll('li')];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Sửa']);
      expect(row.querySelectorAll('input, select')).toHaveLength(0);
    }
    const text = rows[0]!.textContent ?? '';
    for (const part of ['SUMMER10', 'Giảm 10%, tối đa 50.000đ', '01/01/2026 – 31/12/2099', 'Đã dùng 7/100 lượt', 'Đang chạy']) expect(text).toContain(part);
    expect(button(rows[0]!, 'Sửa')!.getAttribute('aria-label')).toBe('Sửa mã SUMMER10');
  });

  it('ngăn sửa giữ đủ phần rời khỏi dòng: lượt/khách, đã nhận, hiệu quả, nhãn, đổi hạn, tên hiển thị, hiện ở Nhận mã, tắt mã', async () => {
    const { c } = await mount(<CouponsTab />, list());
    expect(dialog()).toBeNull();
    click(button(c, 'Sửa'));
    const text = dialog()!.textContent ?? '';
    for (const part of ['SUMMER10', '1 lượt/khách', 'Đã nhận 42', '4 đơn · doanh thu 1.000.000đ', 'Chỉ khách mới', 'Ẩn · thẻ in', 'Đổi hạn đến', 'Tên hiển thị', 'Hiện ở mục Nhận mã', 'Tắt mã']) {
      expect(text, part).toContain(part);
    }
  });

  it('tắt mã khi đang lọc "Đang chạy": mã rời danh sách nhưng ngăn còn mở và đổi sang "Bật lại"', async () => {
    let active = true;
    const { c, api } = await mount(<CouponsTab />, {
      '/admin/coupons/c1': () => {
        active = false;
        return { body: {} };
      },
      '/admin/coupons': () => ({ body: { data: active ? [coupon()] : [], meta: { page: 1, limit: 20, total: active ? 1 : 0 } } }),
    });
    click(button(c, 'Sửa'));
    click(button(dialog()!, 'Tắt mã'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(patches(api)).toHaveLength(1);
    expect(c.querySelectorAll('li')).toHaveLength(0);
    expect(dialog()!.textContent).toContain('Đã tắt mã SUMMER10.');
    expect(button(dialog()!, 'Bật lại')).not.toBeNull();
  });

  it('gõ dở tên hiển thị rồi đóng: hỏi trước; "Tiếp tục sửa" giữ chữ', async () => {
    const { c, api } = await mount(<CouponsTab />, list());
    click(button(c, 'Sửa'));
    const title = () => dialog()!.querySelector<HTMLInputElement>('input[aria-label="Tên hiển thị mã SUMMER10"]')!;
    typeInto(title(), 'Mừng hè');
    click(dialog()!.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(false);
    await flush();
    expect(title().value).toBe('Mừng hè');
    expect(patches(api)).toHaveLength(0);
  });

  it('lưu lỗi: lời lỗi nằm trong ngăn, ngăn còn mở', async () => {
    const { c } = await mount(<CouponsTab />, { '/admin/coupons/c1': { status: 400, body: { message: 'Không đổi được mã này.' } }, ...list() });
    click(button(c, 'Sửa'));
    typeInto(dialog()!.querySelector('input[aria-label="Tên hiển thị mã SUMMER10"]'), 'Mừng hè');
    click(button(dialog()!, 'Lưu'));
    await flush();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('Không đổi được mã này.');
  });

  it('đang lưu thì chưa đóng được ngăn', async () => {
    let release!: () => void;
    const { c } = await mount(<CouponsTab />, list());
    click(button(c, 'Sửa'));
    typeInto(dialog()!.querySelector('input[aria-label="Tên hiển thị mã SUMMER10"]'), 'Mừng hè');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = () => resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })); })));
    click(button(dialog()!, 'Lưu'));
    await flush();
    click(dialog()!.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(dialog()).not.toBeNull();
    expect(confirmDialog()).toBeNull();
    release();
    await flush();
  });

  it('"Tạo mã" mở ngăn; tạo xong ngăn đóng, có lời báo và danh sách tải lại', async () => {
    const { c, api } = await mount(<CouponsTab />, list());
    expect(c.querySelector('[data-testid="coupon-create-form"]')).toBeNull();
    click(button(c, 'Tạo mã'));
    typeInto(dialog()!.querySelector('input[aria-label="Mã giảm giá"]'), 'he 2027');
    const before = api.calls.length;
    click(button(dialog()!, 'Tạo mã giảm giá'));
    await flush();
    const after = api.calls.slice(before);
    expect(JSON.parse(String(after.find((x) => x.init?.method === 'POST')!.init!.body))).toMatchObject({ code: 'HE2027', type: 'PERCENT', value: 10, perUserLimit: 1, scope: 'PUBLIC' });
    expect(dialog()).toBeNull();
    expect(c.textContent).toContain('Đã tạo mã giảm giá!');
    expect(after.some((x) => (x.init?.method ?? 'GET') === 'GET' && x.url.includes('/admin/coupons'))).toBe(true);
  });

  it('"Thẻ in tặng mã" thay cả danh sách, có nút quay lại', async () => {
    const { c } = await mount(<CouponsTab />, { '/admin/coupon-batches': { body: [] }, ...list() });
    click(c.querySelector('button[aria-label="Thẻ in tặng mã"]'));
    await flush();
    expect(c.querySelectorAll('li')).toHaveLength(0);
    click(button(c, '← Mã đã tạo'));
    await flush();
    expect(c.textContent).toContain('SUMMER10');
  });

  it('điện thoại lọc bằng một ô chọn gửi đúng trạng thái; nút kính lúp mở ô tìm', async () => {
    const { c, api } = await mount(<CouponsTab />, list());
    typeInto(c.querySelector('select[aria-label="Trạng thái mã"]'), 'expired');
    await flush();
    expect(api.calls.at(-1)!.url).toContain('status=expired');
    const toggle = c.querySelector('button[aria-label="Tìm mã"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(c.querySelector('input[type="search"]'));
  });
});

describe('tab Mã giảm giá: ngăn theo dữ liệu mới', () => {
  const body = (data: unknown[]) => ({ body: { data, meta: { page: 1, limit: 20, total: data.length } } });

  it('danh sách tải lại thấy mã đã bị người khác tắt: ngăn đang mở đổi theo', async () => {
    let saved = false;
    const { c } = await mount(<CouponsTab />, {
      '/admin/coupons/c1': () => {
        saved = true;
        return { body: {} };
      },
      '/admin/coupons': () => body([coupon(saved ? { isActive: false, title: 'Mừng hè' } : {})]),
    });
    click(button(c, 'Sửa'));
    typeInto(dialog()!.querySelector('input[aria-label="Tên hiển thị mã SUMMER10"]'), 'Mừng hè');
    click(button(dialog()!, 'Lưu'));
    await flush();
    expect(c.querySelector('li')!.textContent).toContain('Đã tắt');
    expect(button(dialog()!, 'Bật lại')).not.toBeNull();
  });

  it('tạo mã bị trùng, danh sách còn đang tải lại: vẫn đóng được ngăn (có hỏi)', async () => {
    let posted = false;
    const { c, api } = await mount(<CouponsTab />, { '/admin/coupons': () => body([coupon()]) });
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted = true;
        return Promise.resolve(new Response(JSON.stringify({ message: 'Mã đã tồn tại' }), { status: 409, headers: { 'content-type': 'application/json' } }));
      }
      return posted && String(url).includes('/admin/coupons') ? new Promise<Response>(() => {}) : api.fn(url, init);
    }));
    click(button(c, 'Tạo mã'));
    typeInto(dialog()!.querySelector('input[aria-label="Mã giảm giá"]'), 'HE2027');
    click(button(dialog()!, 'Tạo mã giảm giá'));
    await flush();
    expect(dialog()!.textContent).toContain('Mã đã tồn tại');
    click(dialog()!.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(true);
    await flush();
    expect(dialog()).toBeNull();
  });

  it('gõ từ khoá ở máy tính rồi thu nhỏ màn: ô tìm vẫn mở, không lọc ngầm', async () => {
    const { c } = await mount(<CouponsTab />, { '/admin/coupons': () => body([coupon()]) });
    typeInto(c.querySelector('input[type="search"]'), 'SUM');
    await flush();
    expect(c.querySelector('button[aria-label="Tìm mã"]')!.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('tab Giờ vàng: ngăn theo dữ liệu mới và trông chừng ô thứ tự', () => {
  const item = { id: 'i1', variationId: 'v1', flashPrice: 59000, quota: 20, soldCount: 3, perUserLimit: 2, sortOrder: 0 };
  const close = async () => {
    click(dialog()!.querySelector('button[aria-label="Đóng"]'));
    await flush();
  };

  it('sửa xong đợt rời bộ lọc: ngăn hiện giá trị mới, báo đã lưu, đóng không hỏi', async () => {
    let gone = false;
    const { c } = await mount(<FlashSalesTab />, {
      '/admin/flash-sales/s1': (init) => {
        if (init?.method === 'PATCH') gone = true;
        return { body: { ...sale(), items: [] } };
      },
      '/admin/flash-sales': () => ({ body: { items: gone ? [] : [sale()], nextCursor: null } }),
    });
    click(button(c, 'Sửa'));
    await flush();
    typeInto(dialog()!.querySelector('input[maxlength="200"]'), 'Đợt tối');
    click(button(dialog()!, 'Lưu thay đổi'));
    await flush();
    expect(c.querySelectorAll('[data-flash-sale-row]')).toHaveLength(0);
    expect(dialog()!.textContent).toContain('Đã lưu đợt giờ vàng.');
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Đợt tối');
    expect(button(dialog()!, 'Lưu thay đổi')!.disabled).toBe(true);
    click(button(dialog()!, 'Tắt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(button(dialog()!, 'Bật')).not.toBeNull();
    await close();
    expect(confirmDialog()).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('gõ dở thứ tự của món rồi đóng: hỏi trước; đang lưu thứ tự thì chưa đóng được', async () => {
    const { c } = await mount(<FlashSalesTab />, {
      '/admin/flash-sales/s1': { body: { ...sale(), items: [item] } },
      '/admin/flash-sales': { body: { items: [sale()], nextCursor: null } },
    });
    click(button(c, 'Sửa'));
    await flush();
    typeInto(dialog()!.querySelector('input[aria-label^="Thứ tự của"]'), '5');
    await close();
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(false);
    await flush();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    click(dialog()!.querySelector('button[aria-label^="Lưu thứ tự của"]'));
    await flush();
    await close();
    expect(dialog()).not.toBeNull();
    expect(confirmDialog()).toBeNull();
  });

  it('xoá đợt xong không hỏi lại chi tiết của đợt vừa xoá', async () => {
    const { c, api } = await mount(<FlashSalesTab />, {
      '/admin/flash-sales/s1': { body: { ...sale(), items: [item] } },
      '/admin/flash-sales': { body: { items: [sale()], nextCursor: null } },
    });
    click(button(c, 'Sửa'));
    await flush();
    click(button(dialog()!, 'Xoá đợt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(api.calls.filter((x) => (x.init?.method ?? 'GET') === 'GET' && x.url.includes('/flash-sales/s1'))).toHaveLength(1);
  });
});

describe('tab Giờ vàng: danh sách đợt trước, tạo và sửa trong ngăn bên', () => {
  const items = { id: 's1', title: 'Đợt trưa', startAt: '', endAt: '', isActive: true, items: [] };
  const routes = (data = [sale()]) => ({ '/admin/flash-sales/s1': { body: items }, '/admin/flash-sales': { body: { items: data, nextCursor: null } } });

  it('mở tab: không có biểu mẫu hay khung giờ mặc định trên danh sách; mỗi đợt một nút "Sửa"', async () => {
    const { c } = await mount(<FlashSalesTab />, routes());
    expect(c.querySelectorAll('input, select')).toHaveLength(0);
    expect(c.textContent).not.toContain('Khung giờ mặc định');
    const row = c.querySelector('[data-flash-sale-row]')!;
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Sửa']);
    expect(row.textContent).toContain('2 sản phẩm');
    expect(row.textContent).toContain('Sắp chạy');
  });

  it('ngăn "Tạo đợt" có cả biểu mẫu và khung giờ mặc định; tạo khung xong thì đóng, báo số khung, tải lại danh sách', async () => {
    const { c, api } = await mount(<FlashSalesTab />, { '/admin/flash-sales/generate-slots': { body: { created: 3, skipped: 1 } }, ...routes() });
    click(button(c, 'Tạo đợt'));
    expect(dialog()!.textContent).toContain('Tên đợt');
    expect(dialog()!.textContent).toContain('Khung giờ mặc định');
    const before = api.calls.length;
    click(button(dialog()!, 'Tạo khung giờ 2 ngày tới'));
    await flush();
    expect(dialog()).toBeNull();
    expect(c.textContent).toContain('Đã tạo 3 khung, bỏ qua 1.');
    expect(api.calls.slice(before).some((x) => (x.init?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('đang gõ dở tên đợt mà tạo khung giờ: ngăn còn mở, chữ còn nguyên', async () => {
    const { c } = await mount(<FlashSalesTab />, { '/admin/flash-sales/generate-slots': { body: { created: 3, skipped: 1 } }, ...routes() });
    click(button(c, 'Tạo đợt'));
    const name = () => dialog()!.querySelector<HTMLInputElement>('input[placeholder^="vd Giờ vàng"]')!;
    typeInto(name(), 'Đợt tối');
    click(button(dialog()!, 'Tạo khung giờ 2 ngày tới'));
    await flush();
    expect(name().value).toBe('Đợt tối');
    expect(dialog()!.textContent).toContain('Đã tạo 3 khung, bỏ qua 1.');
  });

  it('"Sửa" mở ngăn có đủ: tên và giờ, sản phẩm, Tắt, Xoá đợt', async () => {
    const { c } = await mount(<FlashSalesTab />, routes());
    click(button(c, 'Sửa'));
    await flush();
    const d = dialog()!;
    expect(d.querySelector<HTMLInputElement>('input[maxlength="200"]')!.value).toBe('Đợt trưa');
    expect(d.textContent).toContain('Sản phẩm trong đợt (0)');
    for (const name of ['Lưu thay đổi', 'Tắt', 'Xoá đợt', 'Thêm SP']) expect(button(d, name), name).not.toBeNull();
  });

  it('xoá đợt xong thì ngăn đóng', async () => {
    let gone = false;
    const { c } = await mount(<FlashSalesTab />, {
      '/admin/flash-sales/s1': (init) => {
        if (init?.method === 'DELETE') gone = true;
        return { body: items };
      },
      '/admin/flash-sales': () => ({ body: { items: gone ? [] : [sale()], nextCursor: null } }),
    });
    click(button(c, 'Sửa'));
    await flush();
    click(button(dialog()!, 'Xoá đợt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(gone).toBe(true);
    expect(dialog()).toBeNull();
    expect(c.querySelectorAll('[data-flash-sale-row]')).toHaveLength(0);
  });

  it('gõ dở giá sản phẩm rồi đóng ngăn: hỏi trước', async () => {
    const { c } = await mount(<FlashSalesTab />, routes());
    click(button(c, 'Sửa'));
    await flush();
    typeInto(dialog()!.querySelector('input[placeholder="vd 59000"]'), '59000');
    click(dialog()!.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(true);
    await flush();
    expect(dialog()).toBeNull();
  });
});
