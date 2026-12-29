// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CouponList } from './coupon-list';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import type { AdminCoupon } from '@/lib/admin-client';
import { vnTodayKey } from '@/lib/admin-reports';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const coupon = (over: Partial<AdminCoupon> = {}): AdminCoupon => ({
  id: 'c1',
  code: 'SUMMER10',
  type: 'PERCENT',
  value: 10,
  minOrder: 199000,
  maxDiscount: 50000,
  startAt: '2026-01-01T00:00:00.000Z',
  endAt: '2099-12-31T16:59:59.000Z',
  usageLimit: 100,
  perUserLimit: 1,
  scope: 'PUBLIC',
  isActive: true,
  redeemedCount: 7,
  ...over,
});

/** Bấm "Sửa" ở dòng thứ i, trả về ngăn sửa (vẽ thẳng vào body, ngoài container). */
const openEdit = async (r: Rendered, i = 0) => {
  click([...r.container.querySelectorAll('li button')].filter((b) => b.textContent === 'Sửa')[i]!);
  await flush();
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
};

describe('CouponList — xem, tắt, gia hạn mã (ADMINOPS-8)', () => {
  // Ô hạn khoá ngày trước hôm nay (giờ VN) mà các ca gõ ngày cố định 01/01/2027 và 05/01/2027: ghim đồng hồ để ngày đó luôn ở tương lai.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T03:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hiện mã kèm giá trị, điều kiện và số lượt đã dùng', async () => {
    const api = mockFetch({ '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const text = r.container.textContent ?? '';
    expect(text).toContain('Mã đã tạo (1)');
    expect(text).toContain('SUMMER10');
    expect(text).toContain('Đang chạy');
    expect(text).toContain('Đã dùng 7/100 lượt');
    expect(text).toContain('đơn từ 199.000');
  });

  it('mã không giới hạn lượt ghi rõ không giới hạn, ở danh sách và ngăn sửa', async () => {
    const api = mockFetch({ '/admin/coupons': { body: { data: [coupon({ usageLimit: null, redeemedCount: 0 })], meta: { page: 1, limit: 20, total: 1 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Đã dùng 0 lượt (không giới hạn)');
    expect((await openEdit(r)).textContent).toContain('Đã dùng 0 lượt (không giới hạn)');
  });

  it('hiệu quả tiền (trong ngăn sửa): mã có đơn hiện đơn, doanh thu, tiền giảm, trung bình; mã chưa có đơn một câu ngắn; máy chủ cũ không trả số liệu thì không có dòng', async () => {
    const api = mockFetch({
      '/admin/coupons': {
        body: {
          data: [
            coupon({ id: 'a', code: 'CODEA', ordersCount: 4, gmv: 1_000_000, discountCost: 80_000, avgOrderValue: 250_000 }),
            coupon({ id: 'b', code: 'CODEB', ordersCount: 0, gmv: 0, discountCost: 0, avgOrderValue: 0 }),
            coupon({ id: 'c', code: 'CODEC' }),
          ],
          meta: { page: 1, limit: 20, total: 3 },
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const lines: (string | null | undefined)[] = [];
    for (const i of [0, 1, 2]) {
      const d = await openEdit(r, i);
      lines.push(d.querySelector('[data-testid="coupon-roi"]')?.textContent);
      click(d.querySelector('button[aria-label="Đóng"]'));
      await flush();
    }
    expect(lines).toEqual(['4 đơn · doanh thu 1.000.000đ · giảm 80.000đ · trung bình 250.000đ/đơn', 'Chưa có đơn dùng mã', undefined]);
  });

  it('mã ẩn thẻ hộp hàng: nhãn "Ẩn · thẻ in", "Chỉ khách mới" và số khách đã nhận (D2-03)', async () => {
    const api = mockFetch({
      '/admin/coupons': {
        body: { data: [coupon({ code: 'SHOPEETHANG11', scope: 'CLAIM', newCustomerOnly: true, claimedCount: 42, redeemedCount: 9, usageLimit: 300 })], meta: { page: 1, limit: 20, total: 1 } },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const text = (await openEdit(r)).textContent ?? '';
    expect(text).toContain('Ẩn · thẻ in');
    expect(text).toContain('Chỉ khách mới');
    expect(text).toContain('Đã nhận 42 · Đã dùng 9/300 lượt');
  });

  it('Tắt mã: hỏi xác nhận rồi PATCH isActive=false; huỷ thì không gửi gì', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon({ isActive: false }) },
      '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    click(byText(d, 'button', 'Tắt mã'));
    await flush();
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(false);
    await flush();
    expect(api.calls.some((c) => c.init?.method === 'PATCH')).toBe(false);

    click(byText(d, 'button', 'Tắt mã'));
    await flush();
    answerConfirm(true);
    await flush();
    const patch = api.calls.find((c) => c.init?.method === 'PATCH');
    expect(patch?.url).toContain('/admin/coupons/c1');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ isActive: false });
    expect(d.textContent).toContain('Đã tắt mã SUMMER10.');
  });

  it('mã đã tắt hiện nhãn "Đã tắt" và nút "Bật lại" (không cần xác nhận)', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon() },
      '/admin/coupons': { body: { data: [coupon({ isActive: false })], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Đã tắt');
    click(byText(await openEdit(r), 'button', 'Bật lại'));
    await flush();
    expect(confirmDialog()).toBeNull();
    const patch = api.calls.find((c) => c.init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ isActive: true });
  });

  it('đổi hạn: gửi cuối ngày đã chọn theo giờ Việt Nam và hiện ngày dạng dd/MM/yyyy', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon({ endAt: '2027-01-05T16:59:59.000Z' }) },
      '/admin/coupons': { body: { data: [coupon({ startAt: '2026-01-04T17:00:00.000Z' })], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('05/01/2026 – 31/12/2099');
    const d = await openEdit(r);
    typeInto(d.querySelector<HTMLInputElement>('input[type="date"]'), '2027-01-05');
    await flush();
    click(byText(d, 'button', 'Lưu hạn'));
    await flush();
    answerConfirm(true);
    await flush();
    const patch = api.calls.find((c) => c.init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ endAt: '2027-01-05T16:59:59.000Z' });
    expect(d.textContent).toContain('Đã đổi hạn mã SUMMER10 đến hết 05/01/2027.');
  });

  it('QTUI-03: ngày sớm hơn hạn hiện tại → hỏi "Rút ngắn hạn" (danger); huỷ thì không gửi; gia hạn dài hơn thì không hỏi', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon() },
      '/admin/coupons': { body: { data: [coupon({ endAt: '2030-06-01T16:59:59.000Z' })], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    const dateInput = () => d.querySelector<HTMLInputElement>('input[type="date"]');
    typeInto(dateInput(), '2029-01-05');
    await flush();
    click(byText(d, 'button', 'Lưu hạn'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Rút ngắn hạn: mã hết hạn sớm với cả khách đã nhận');
    answerConfirm(false);
    await flush();
    expect(api.calls.some((c) => c.init?.method === 'PATCH')).toBe(false);

    typeInto(dateInput(), '2031-01-05');
    await flush();
    click(byText(d, 'button', 'Lưu hạn'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(api.calls.some((c) => c.init?.method === 'PATCH')).toBe(true);
  });

  it('QTUI-03: ô ngày có min = hôm nay giờ VN; ngày đã qua thì khoá "Lưu hạn"', async () => {
    const api = mockFetch({ '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    const input = d.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(input.min).toBe(vnTodayKey());
    typeInto(input, '2020-01-05');
    await flush();
    expect((byText(d, 'button', 'Lưu hạn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('ô ngày gõ dở thì "Lưu hạn" khoá, không gửi PATCH', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon() },
      '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    const field = d.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
    typeInto(field, '05/01/2027');
    await flush();
    const save = byText(d, 'button', 'Lưu hạn') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    typeInto(field, '05/01/202');
    await flush();
    expect(save.disabled).toBe(true);
    expect(api.calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
  });

  it('gõ ngày dở dang không gửi gì: chỉ gửi một lần, với ngày cuối cùng, khi bấm "Lưu hạn"', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon({ endAt: '2027-01-05T16:59:59.000Z' }) },
      '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    const input = d.querySelector<HTMLInputElement>('input[type="date"]')!;
    const save = byText(d, 'button', 'Lưu hạn') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    for (const partial of ['0002-01-05', '0020-01-05', '0202-01-05', '2027-01-05']) {
      typeInto(input, partial);
      await flush();
    }
    expect(input.value).toBe('2027-01-05');
    expect(api.calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
    expect(save.disabled).toBe(false);

    click(save);
    await flush();
    answerConfirm(true);
    await flush();
    const patches = api.calls.filter((c) => c.init?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0]!.init?.body))).toEqual({ endAt: '2027-01-05T16:59:59.000Z' });
    expect(input.value).toBe('');
  });

  it('lỗi từ server khi đổi hạn (ngày kết thúc trước ngày bắt đầu) hiện nguyên văn tiếng Việt', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { status: 400, body: { message: 'Ngày kết thúc phải sau ngày bắt đầu.' } },
      '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    typeInto(d.querySelector<HTMLInputElement>('input[type="date"]'), '2027-01-01');
    await flush();
    click(byText(d, 'button', 'Lưu hạn'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(d.textContent).toContain('Ngày kết thúc phải sau ngày bắt đầu.');
  });
});

describe('CouponList — phân trang dùng AdminPagination (W142B)', () => {
  const mountPaged = async (total: number) => {
    const api = mockFetch({ '/admin/coupons': { body: { data: [coupon()], meta: { page: 1, limit: 20, total } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    return { r, api };
  };

  it('một trang: không vẽ thanh phân trang', async () => {
    const { r } = await mountPaged(5);
    expect(r.container.textContent).not.toContain('Tổng số:');
    expect(byText(r.container, 'button', 'Trang sau →')).toBeFalsy();
  });

  it('nhiều trang: hiện tổng số mã, Trang sau gọi page=2, Trang trước mở khoá', async () => {
    const { r, api } = await mountPaged(45);
    expect(r.container.textContent).toContain('Tổng số: 45 mã');
    expect(r.container.textContent).toContain('/ 3');
    expect((byText(r.container, 'button', '← Trang trước') as HTMLButtonElement).disabled).toBe(true);
    click(byText(r.container, 'button', 'Trang sau →'));
    await flush();
    expect(api.calls.some((c) => c.url.includes('page=2'))).toBe(true);
  });
});

describe('CouponList — trạng thái theo ngày và bộ lọc (W13)', () => {
  const day = 86_400_000;
  const at = (n: number) => new Date(Date.now() + n * day).toISOString();
  const mount = async (data: AdminCoupon[]) => {
    const api = mockFetch({ '/admin/coupons': { body: { data, meta: { page: 1, limit: 20, total: data.length } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    return { r, api };
  };

  it('nhãn: Đang chạy, Sắp diễn ra, Đã hết hạn, Đã tắt, Hết lượt', async () => {
    const { r } = await mount([
      coupon({ id: 'a', code: 'RUN', startAt: at(-2), endAt: at(2) }),
      coupon({ id: 'b', code: 'SOON', startAt: at(3), endAt: at(9) }),
      coupon({ id: 'c', code: 'OLD', startAt: at(-9), endAt: at(-2) }),
      coupon({ id: 'd', code: 'OFF', startAt: at(-2), endAt: at(2), isActive: false }),
      coupon({ id: 'e', code: 'FULL', startAt: at(-2), endAt: at(2), usageLimit: 7, redeemedCount: 7 }),
    ]);
    const badge = (code: string) => {
      const li = [...r.container.querySelectorAll('li')].find((x) => x.textContent?.includes(code))!;
      return [...li.querySelectorAll('span')].map((x) => x.textContent).filter((t) => /^(Đang chạy|Sắp diễn ra|Đã hết hạn|Đã tắt|Hết lượt)$/.test(t ?? ''));
    };
    expect(badge('RUN')).toEqual(['Đang chạy']);
    expect(badge('SOON')).toEqual(['Sắp diễn ra']);
    expect(badge('OLD')).toEqual(['Đã hết hạn']);
    expect(badge('OFF')).toEqual(['Đã tắt']);
    expect(badge('FULL')).toEqual(['Hết lượt']);
  });

  it('chip lọc gồm Sắp diễn ra và Đã hết hạn, mỗi chip gửi đúng status lên máy chủ', async () => {
    const { r, api } = await mount([coupon()]);
    const chips = [...r.container.querySelectorAll('[role="group"][aria-label="Lọc trạng thái mã"] button')].map((b) => b.textContent);
    expect(chips).toEqual(['Tất cả (1)','Đang chạy', 'Sắp diễn ra', 'Đã tắt', 'Đã hết hạn']);
    for (const [label, status] of [['Sắp diễn ra', 'upcoming'], ['Đã hết hạn', 'expired'], ['Đang chạy', 'active'], ['Đã tắt', 'inactive']] as const) {
      click(byText(r.container, 'button', label));
      await flush();
      expect(api.calls.at(-1)?.url, label).toContain(`status=${status}`);
    }
  });
});

describe('CouponList — hiện ở mục Nhận mã', () => {
  const listBody = (c: AdminCoupon) => ({ '/admin/coupons': { body: { data: [c], meta: { page: 1, limit: 20, total: 1 } } } });

  it('mã CLAIM đang hiện ở kho: nhãn "Hiện ở mục Nhận mã" thay cho "Ẩn · thẻ in", kèm tên hiển thị', async () => {
    const api = mockFetch(listBody(coupon({ scope: 'CLAIM', listed: true, title: 'Mừng bạn mới' })));
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    expect([...d.querySelectorAll('span')].some((b) => b.textContent === 'Hiện ở mục Nhận mã')).toBe(true);
    expect(d.textContent).not.toContain('Ẩn · thẻ in');
    expect(d.querySelector<HTMLInputElement>('input[aria-label="Tên hiển thị mã SUMMER10"]')!.value).toBe('Mừng bạn mới');
  });

  it('bật hiện + đặt tên rồi Lưu: PATCH { listed: true, title } và báo đã hiện', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { body: coupon({ scope: 'CLAIM', listed: true, title: 'Mừng bạn mới' }) },
      ...listBody(coupon({ scope: 'CLAIM' })),
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    click(d.querySelector('input[type="checkbox"]'));
    typeInto(d.querySelector('input[aria-label="Tên hiển thị mã SUMMER10"]'), 'Mừng bạn mới');
    click([...d.querySelectorAll('button')].find((b) => b.textContent === 'Lưu')!);
    await flush();
    const call = api.calls.find((c) => c.init?.method === 'PATCH')!;
    expect(call.url).toContain('/admin/coupons/c1');
    expect(JSON.parse(String(call.init!.body))).toEqual({ listed: true, title: 'Mừng bạn mới' });
    expect(d.textContent).toContain('Mã SUMMER10 sẽ hiện ở mục Nhận mã của khách.');
  });

  it('máy chủ từ chối (mã lô thẻ in): hiện đúng lời từ chối, không báo thành công', async () => {
    const api = mockFetch({
      '/admin/coupons/c1': { status: 400, body: { message: 'Mã thuộc lô thẻ in là mã riêng từng thẻ, không hiện ở mục Nhận mã được.' } },
      ...listBody(coupon({ scope: 'CLAIM' })),
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const r = render(<CouponList />);
    mounted.push(r);
    await flush();
    const d = await openEdit(r);
    click(d.querySelector('input[type="checkbox"]'));
    click([...d.querySelectorAll('button')].find((b) => b.textContent === 'Lưu')!);
    await flush();
    expect(d.textContent).toContain('Mã thuộc lô thẻ in là mã riêng từng thẻ');
  });
});
