import { assertMirrorKeysAllowed, buildMirrorBody, MIRROR_MAX_ITEMS, MIRROR_TOP_KEYS, MssMirrorBodyError, type MirrorOrderInput } from './mss-order-mirror-body';

const order = (over: Partial<MirrorOrderInput> = {}): MirrorOrderInput => ({
  code: 'TUBU2026111912345',
  createdAt: new Date('2026-12-05T01:00:00.000Z'),
  updatedAt: new Date('2026-12-05T02:00:00.000Z'),
  platform: 'miniapp',
  source: 'checkout',
  type: 'RETAIL',
  status: 'CONFIRMED',
  paymentMethod: 'BANK_TRANSFER',
  paymentStatus: 'PAID',
  subtotal: 240000,
  discount: 10000,
  shippingFee: 20000,
  total: 250000,
  pancakeOrderId: 'PK123',
  guestPhone: null,
  placedForCustomer: false,
  endCustomerKey: null,
  shippingAddress: { recipient: 'Nguyễn Văn A', phone: '0909111222', street: '1 Đường A', ward: 'P1', district: 'Q1', province: 'HCM', provinceCode: '79' },
  user: { phone: '0901234567', phoneVerifiedAt: new Date(), fullName: 'Nguyễn Văn A' },
  items: [{ productName: 'Rau cải', variationName: '500g', unitPrice: 120000, quantity: 2 }],
  ...over,
});
const build = (o: MirrorOrderInput = order(), seq = 3) => {
  const r = buildMirrorBody(o, seq);
  if (!r.ok) throw new Error(r.reason);
  return JSON.parse(r.json) as Record<string, any>;
};

describe('buildMirrorBody', () => {
  it('dựng đúng thân hợp đồng, sequence là số của dòng outbox', () => {
    expect(build()).toEqual({
      order_code: 'TUBU2026111912345',
      sequence: 3,
      updated_at: '2026-12-05T02:00:00.000Z',
      placed_at: '2026-12-05T01:00:00.000Z',
      platform: 'miniapp',
      source: 'checkout',
      order_type: 'RETAIL',
      status: 'CONFIRMED',
      payment: { method: 'BANK_TRANSFER', status: 'PAID' },
      amounts: { subtotal: 240000, discount: 10000, shipping_fee: 20000, total: 250000, prepaid: 250000, cod: 0 },
      pancake_order_id: 'PK123',
      customer: { phone: expect.any(String), name: 'Nguyễn Văn A' },
      shipping: { full_name: 'Nguyễn Văn A', phone: '0909111222', address: '1 Đường A, P1, Q1, HCM' },
      items: [{ name: 'Rau cải 500g', quantity: 2, unit_price: 120000 }],
    });
  });

  it('tên món không lặp khi phân loại trùng tên món; phân loại trống hay khác tên giữ như cũ', () => {
    const line = (variationName: string) => ({ productName: 'Rau cải', variationName, unitPrice: 120000, quantity: 1 });
    expect(build(order({ items: [line('rau  cải'), line(''), line('500g')] })).items.map((i: { name: string }) => i.name)).toEqual(['Rau cải', 'Rau cải', 'Rau cải 500g']);
  });

  it('thân chỉ có khoá trong danh sách cho phép (cột lạ của Order không chảy sang MSS)', () => {
    const b = build(order({ ...({ note: 'khách dặn gọi trước', couponCode: 'X', referrerUserId: 'r1', shippingCode: 'VD1', guestTokenHash: 'h' } as object) }));
    expect(Object.keys(b).sort()).toEqual([...MIRROR_TOP_KEYS].sort());
    const text = JSON.stringify(b);
    for (const leak of ['khách dặn', 'couponCode', 'r1', 'VD1', 'guestTokenHash', '"note"', '"tags"']) expect(text).not.toContain(leak);
  });

  it('nền tảng lạ/null → system; nguồn lạ → null', () => {
    expect(build(order({ platform: null })).platform).toBe('system');
    expect(build(order({ platform: 'zalo-oa' })).platform).toBe('system');
    expect(build(order({ source: 'whatever' })).source).toBeNull();
  });

  it('COD chưa trả: cod = tổng, prepaid 0; COD đã thu: cả hai 0', () => {
    expect(build(order({ paymentMethod: 'COD', paymentStatus: 'UNPAID' })).amounts).toMatchObject({ prepaid: 0, cod: 250000 });
    expect(build(order({ paymentMethod: 'COD', paymentStatus: 'PAID' })).amounts).toMatchObject({ prepaid: 0, cod: 0 });
  });

  it('SĐT: tài khoản → khách vãng lai → SĐT giao; không có số nào hợp lệ → no_phone', () => {
    expect(buildMirrorBody(order({ user: { phone: null, phoneVerifiedAt: null, fullName: null }, guestPhone: '0912345678' }), 1).ok).toBe(true);
    const none = buildMirrorBody(order({ user: { phone: null, phoneVerifiedAt: null, fullName: null }, shippingAddress: { recipient: 'A', phone: 'abc' } }), 1);
    expect(none).toEqual({ ok: false, reason: 'no_phone' });
  });

  it('không món / quá 200 món / số tiền không hợp lệ: không gửi, có lý do', () => {
    expect(buildMirrorBody(order({ items: [] }), 1)).toEqual({ ok: false, reason: 'no_items' });
    const many = Array.from({ length: MIRROR_MAX_ITEMS + 1 }, () => ({ productName: 'a', variationName: 'b', unitPrice: 1, quantity: 1 }));
    expect(buildMirrorBody(order({ items: many }), 1)).toEqual({ ok: false, reason: 'too_many_items' });
    expect(buildMirrorBody(order({ total: -1 }), 1)).toEqual({ ok: false, reason: 'bad_amount' });
    expect(buildMirrorBody(order({ items: [{ productName: 'a', variationName: 'b', unitPrice: 1.5, quantity: 1 }] }), 1)).toEqual({ ok: false, reason: 'bad_amount' });
  });

  it('chuỗi dài bị cắt đúng giới hạn hợp đồng', () => {
    const b = build(order({ items: [{ productName: 'x'.repeat(300), variationName: 'y', unitPrice: 1, quantity: 1 }], user: { phone: '0901234567', phoneVerifiedAt: null, fullName: 'n'.repeat(200) } }));
    expect(b.items[0].name.length).toBe(200);
    expect(b.customer.name.length).toBe(100);
  });

  it('pancake_order_id sai dạng → null', () => {
    expect(build(order({ pancakeOrderId: 'có dấu!' })).pancake_order_id).toBeNull();
  });
});

describe('đơn CTV lên hộ và cỡ thân', () => {
  it('customer là khách cuối (endCustomerKey + tên người nhận), không phải CTV', () => {
    const b = build(order({ placedForCustomer: true, endCustomerKey: '0912345678', user: { phone: '0901111111', phoneVerifiedAt: null, fullName: 'CTV Lan' } }));
    expect(JSON.stringify(b)).not.toContain('0901111111');
    expect(JSON.stringify(b)).not.toContain('CTV Lan');
    expect(b.customer.name).toBe('Nguyễn Văn A');
    expect(b.customer.phone).toContain('912345678');
  });

  it('đơn CTV lên hộ không có SĐT khách cuối: no_phone (không dùng số CTV)', () => {
    const r = buildMirrorBody(order({ placedForCustomer: true, endCustomerKey: null, shippingAddress: { recipient: 'A' } }), 1);
    expect(r).toEqual({ ok: false, reason: 'no_phone' });
  });

  it('thân quá 60 000 byte: too_large, không gửi', () => {
    const items = Array.from({ length: 200 }, () => ({ productName: 'Ă'.repeat(120), variationName: 'Ơ'.repeat(70), unitPrice: 1, quantity: 1 }));
    expect(buildMirrorBody(order({ items }), 1)).toEqual({ ok: false, reason: 'too_large' });
  });
});

describe('assertMirrorKeysAllowed', () => {
  it('khoá lạ ở thân, ở khối con hoặc ở món: ném MssMirrorBodyError', () => {
    const ok = build();
    expect(() => assertMirrorKeysAllowed(ok)).not.toThrow();
    expect(() => assertMirrorKeysAllowed({ ...ok, note: 'x' })).toThrow(MssMirrorBodyError);
    expect(() => assertMirrorKeysAllowed({ ...ok, customer: { ...ok.customer, email: 'a@b.c' } })).toThrow(MssMirrorBodyError);
    expect(() => assertMirrorKeysAllowed({ ...ok, items: [{ ...ok.items[0], sku: 's' }] })).toThrow(MssMirrorBodyError);
  });

  it('SĐT lấy từ địa chỉ giao (tài khoản không có SĐT): tên đi cùng là tên người nhận, không phải tên tài khoản', () => {
    const b = build(order({ user: { phone: null, phoneVerifiedAt: null, fullName: 'Chủ tài khoản' }, shippingAddress: { recipient: 'Trần Thị B', phone: '0909111222', street: '1 A' } }));
    expect(b.customer).toEqual({ phone: expect.any(String), name: 'Trần Thị B' });
  });

  it('SĐT của tài khoản: tên vẫn là tên tài khoản', () => {
    const b = build(order({ user: { phone: '0901234567', phoneVerifiedAt: null, fullName: 'Chủ tài khoản' }, shippingAddress: { recipient: 'Người khác', phone: '0909111222' } }));
    expect(b.customer.name).toBe('Chủ tài khoản');
  });
});

describe('buildMirrorBody: tài khoản đã ẩn danh (W343e)', () => {
  const anon = { phone: null, phoneVerifiedAt: null, fullName: 'Người dùng đã xoá', metadata: { anonymizedAt: '2026-12-05T01:00:00.000Z' } };

  it('guestPhone còn trên đơn của tài khoản đã ẩn danh KHÔNG được gửi: no_phone', () => {
    expect(buildMirrorBody(order({ user: anon, guestPhone: '0912345678', shippingAddress: { recipient: 'A', phone: '' } }), 1)).toEqual({ ok: false, reason: 'no_phone' });
  });

  it('đơn CTV lên hộ: endCustomerKey (SĐT khách cuối) của CTV đã ẩn danh KHÔNG được gửi', () => {
    expect(buildMirrorBody(order({ user: anon, placedForCustomer: true, endCustomerKey: '0912345678', shippingAddress: { recipient: 'A', phone: '' } }), 1)).toEqual({ ok: false, reason: 'no_phone' });
  });

  it('SĐT trong địa chỉ giao còn sót cũng không được gửi khi tài khoản đã ẩn danh', () => {
    expect(buildMirrorBody(order({ user: anon, shippingAddress: { recipient: 'A', phone: '0909111222' } }), 1)).toEqual({ ok: false, reason: 'no_phone' });
  });

  it('tài khoản bình thường (hoặc metadata không có anonymizedAt): guestPhone vẫn được dùng như trước', () => {
    const b = build(order({ user: { phone: null, phoneVerifiedAt: null, fullName: 'A', metadata: { other: 1 } }, guestPhone: '0912345678', shippingAddress: { recipient: 'A' } }));
    expect(b.customer.phone).toContain('912345678');
    const c = build(order({ user: { phone: null, phoneVerifiedAt: null, fullName: 'A', metadata: null }, guestPhone: '0912345678', shippingAddress: { recipient: 'A' } }));
    expect(c.customer.phone).toContain('912345678');
  });
});

describe('buildMirrorBody: băm trường được phản chiếu (W343e)', () => {
  const hashOf = (o: MirrorOrderInput, seq = 1): string => {
    const r = buildMirrorBody(o, seq);
    if (!r.ok) throw new Error(r.reason);
    return r.hash;
  };

  it('băm không đổi khi chỉ sequence hoặc updatedAt đổi (ghi cột không phản chiếu)', () => {
    const h = hashOf(order());
    expect(hashOf(order(), 99)).toBe(h);
    expect(hashOf(order({ updatedAt: new Date('2026-12-06T00:00:00.000Z') }))).toBe(h);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['trạng thái', { status: 'SHIPPING' }],
    ['thanh toán', { paymentStatus: 'UNPAID' }],
    ['tổng tiền', { total: 260000, subtotal: 250000 }],
    ['mã Pancake', { pancakeOrderId: 'PK999' }],
    ['địa chỉ giao', { shippingAddress: { recipient: 'Nguyễn Văn A', phone: '0909111222', street: '2 Đường B', ward: 'P1', district: 'Q1', province: 'HCM' } }],
    ['món hàng', { items: [{ productName: 'Rau cải', variationName: '500g', unitPrice: 120000, quantity: 3 }] }],
  ] as const)('băm đổi khi %s đổi', (_n, over) => {
    expect(hashOf(order(over as Partial<MirrorOrderInput>))).not.toBe(hashOf(order()));
  });

  it('thân gửi đi không chứa băm', () => {
    const r = buildMirrorBody(order(), 1);
    if (!r.ok) throw new Error(r.reason);
    expect(r.json).not.toContain(r.hash);
  });
});
