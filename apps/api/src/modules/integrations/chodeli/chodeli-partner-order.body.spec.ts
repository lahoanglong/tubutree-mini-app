import { buildPartnerB2cOrderBody, isPushableOrderCode, PARTNER_B2C_ORDER_SCHEMA, type PartnerOrderSource } from './chodeli-partner-order.body';

const line = (sku: string, over: object = {}) => ({ sku, productName: `Món ${sku}`, variationName: '1kg', unitPrice: 50000, quantity: 2, total: 100000, ...over });
const order = (items: PartnerOrderSource['items'], over: Partial<PartnerOrderSource> = {}): PartnerOrderSource => ({
  code: 'TB9',
  note: 'Gọi trước khi giao',
  paymentMethod: 'COD',
  paymentStatus: 'PENDING',
  subtotal: 100000,
  discount: 0,
  shippingFee: 15000,
  total: 115000,
  createdAt: new Date('2026-12-17T01:00:00Z'),
  shippingAddress: { recipient: 'Lan', phone: '0901234567', street: '1 Lê Lợi', ward: 'Bến Nghé', district: 'Quận 1', province: 'TP.HCM' },
  guestPhone: null,
  user: { fullName: 'Tài khoản', phone: '0900000000' },
  items,
  ...over,
});

describe('buildPartnerB2cOrderBody', () => {
  const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };

  it('đơn toàn hàng Chợ Deli: item_id = Product.id (bỏ CDL-), kind theo cờ isBuyForMe, ngày giao từ máy chủ', () => {
    const src = order([line('CDL-cm5rau01a1b2c3d4e5f6g7h8'), line('CDL-cm5gao02a1b2c3d4e5f6g7h8', { isBuyForMe: true })]);
    src.shippingAddress = { ...(src.shippingAddress as object), ...FOOD };
    const body = buildPartnerB2cOrderBody(src)!;
    expect(body.schema).toBe(PARTNER_B2C_ORDER_SCHEMA);
    expect(body.order).toMatchObject({ external_ref: 'TB9', partial: false, created_at: '2026-12-17T01:00:00.000Z', payment: { method: 'COD', status: 'PENDING' }, amounts: { total: 115000, shipping_fee: 15000 } });
    expect(body.order.delivery).toEqual({ date: '2026-12-18', cutoff: '21:00', after_cutoff: false, note: 'Gọi trước khi giao' });
    expect(body.order.recipient).toEqual({ name: 'Lan', phone: '0901234567', address: '1 Lê Lợi, Bến Nghé, Quận 1, TP.HCM' });
    expect(body.order.lines.map((l) => [l.item_id, l.kind, l.line_total])).toEqual([['cm5rau01a1b2c3d4e5f6g7h8', 'fresh', 100000], ['cm5gao02a1b2c3d4e5f6g7h8', 'mua_ho', 100000]]);
  });

  it('kind không đoán từ mã: tiền tố MH không đủ; cờ chưa đồng bộ (thiếu/null/false) thì fresh', () => {
    const kinds = buildPartnerB2cOrderBody(order([line('CDL-MH02'), line('CDL-A', { isBuyForMe: null }), line('CDL-B', { isBuyForMe: false }), line('CDL-C', { isBuyForMe: true })]))!.order.lines.map((l) => l.kind);
    expect(kinds).toEqual(['fresh', 'fresh', 'fresh', 'mua_ho']);
  });

  it('không rò nhãn thương hiệu bên gửi và không gửi dữ liệu thừa', () => {
    const json = JSON.stringify(buildPartnerB2cOrderBody(order([line('CDL-RAU01')])));
    expect(json).not.toMatch(/tubu/i);
    expect(json).not.toMatch(/email|user_?id|zalo|points/i);
  });

  it('đơn lẫn hàng khác: chỉ gửi dòng Chợ Deli, partial=true', () => {
    const body = buildPartnerB2cOrderBody(order([line('CDL-RAU01'), line('TUBU-001')]))!;
    expect(body.order.partial).toBe(true);
    expect(body.order.lines.map((l) => l.item_id)).toEqual(['RAU01']);
  });

  it('không có dòng Chợ Deli (hoặc SKU rỗng/thiếu hậu tố) thì null', () => {
    expect(buildPartnerB2cOrderBody(order([line('TUBU-001'), line(''), line('CDL-')]))).toBeNull();
  });

  it('mã đơn cũ có chữ TUBU không được gửi', () => {
    expect(buildPartnerB2cOrderBody(order([line('CDL-A1')], { code: 'TUBU1234567' }))).toBeNull();
    expect(isPushableOrderCode('TB1234567')).toBe(true);
  });

  it('người nhận lùi về tên/SĐT khách khi địa chỉ thiếu, ngày giao null khi không có', () => {
    const body = buildPartnerB2cOrderBody(order([line('CDL-A1')], { shippingAddress: null, guestPhone: '0911111111' }))!;
    expect(body.order.recipient).toEqual({ name: 'Tài khoản', phone: '0911111111', address: null });
    expect(body.order.delivery.date).toBeNull();
  });
});
