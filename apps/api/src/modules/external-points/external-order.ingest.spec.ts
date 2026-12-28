import { ingestExternalOrder } from './external-order.ingest';
import { DEFAULT_ORDER_SOURCE_MAP } from './external-order.config';
import { RECIPIENT_PAYLOAD_KEY } from './claim-trust-signals';

/**
 * P-T-TG-EXT-POINTS: ingestExternalOrder trên prisma giả (race-spec external-order-ingest.race-spec.ts phủ hai webhook song song trên Postgres thật; file này
 * chưa có spec riêng). Điểm/tiền: đơn sàn tạo claim cộng điểm từ `status`, `deliveredAt`, `goodsValue`, nên ghi sai trạng thái/mốc là cộng sai hoặc không đảo.
 * Fixture tự dựng (mã đơn giả, SĐT 090000xxxx), không dữ liệu thật.
 */
const MAP = DEFAULT_ORDER_SOURCE_MAP;
const NOW = new Date('2026-12-07T05:00:00.000Z');

const shopee = (over: Record<string, unknown> = {}) => ({ id: 'SPXABC12345678', marketplace_id: -3, is_from_ecommerce: true, status: 1, updated_at: '2026-12-06T10:00:00Z', inserted_at: '2026-12-01T10:00:00Z', ...over });
const item = (qty: number, price: number) => ({ quantity: qty, variation_info: { retail_price: price } });

function setup(opts: { created?: number; updated?: number; prevPayload?: unknown } = {}) {
  const createMany = jest.fn(async () => ({ count: opts.created ?? 1 }));
  const updateMany = jest.fn(async () => ({ count: opts.updated ?? 1 }));
  const findUnique = jest.fn(async () => (opts.prevPayload === undefined ? null : { lastPayload: opts.prevPayload }));
  const prisma = { externalOrder: { createMany, updateMany, findUnique } };
  return { prisma: prisma as never, createMany, updateMany, findUnique };
}
const created = (t: ReturnType<typeof setup>) => (t.createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[]; skipDuplicates: boolean }])[0];
const patch = (t: ReturnType<typeof setup>, i = 0) => (t.updateMany.mock.calls[i] as unknown as [{ where: Record<string, unknown>; data: Record<string, unknown> }])[0];

describe('đơn không thuộc diện ghi', () => {
  it('không có id (thiếu, null, rỗng): NOT_EXTERNAL, không chạm DB; có order_id thì dùng order_id', async () => {
    for (const data of [{}, { id: null }, { id: '' }, { order_id: undefined }]) {
      const t = setup();
      expect(await ingestExternalOrder(t.prisma, data as never, MAP, NOW)).toEqual({ result: 'NOT_EXTERNAL', kind: null });
      expect(t.createMany).not.toHaveBeenCalled();
    }
    const t = setup();
    await ingestExternalOrder(t.prisma, shopee({ id: undefined, order_id: 'ORDXYZ1234567' }) as never, MAP, NOW);
    expect(created(t).data[0]).toMatchObject({ pancakeOrderId: 'ORDXYZ1234567' });
  });

  it('đơn app (mã TUBU ở custom_id) dù gắn nguồn sàn: NOT_EXTERNAL, không ghi', async () => {
    const t = setup();
    expect(await ingestExternalOrder(t.prisma, shopee({ custom_id: 'TUBU20261001' }) as never, MAP, NOW)).toEqual({ result: 'NOT_EXTERNAL', kind: null });
    expect(t.createMany).not.toHaveBeenCalled();
    expect(t.updateMany).not.toHaveBeenCalled();
  });
});

describe('đơn mới', () => {
  it('createMany bỏ qua dòng trùng, ghi loại/kênh/khoá, mã đơn sàn là mã vận đơn chính, trạng thái OPEN, chưa có mốc giao/đóng', async () => {
    const t = setup();
    const out = await ingestExternalOrder(t.prisma, shopee() as never, MAP, NOW);
    expect(out).toEqual({ result: 'STORED', kind: 'MARKETPLACE' });
    expect(created(t).skipDuplicates).toBe(true);
    expect(created(t).data[0]).toMatchObject({
      source: 'MARKETPLACE', channel: 'shopee', pancakeOrderId: 'SPXABC12345678', trackingCode: 'SPXABC12345678', trackingCodes: ['SPXABC12345678'], pancakeStatus: 1, status: 'OPEN',
      deliveredAt: null, closedAt: null,
    });
    expect(t.updateMany).not.toHaveBeenCalled();
  });

  it('đơn đã giao (status 3) lúc mới thấy: deliveredAt là mốc payload nếu có, không thì "bây giờ"; đơn huỷ: closedAt = bây giờ', async () => {
    const hist = { status_history: [{ status: 3, updated_at: '2026-12-05T08:00:00Z' }] };
    const a = setup();
    await ingestExternalOrder(a.prisma, shopee({ status: 3, ...hist }) as never, MAP, NOW);
    expect(created(a).data[0]!.deliveredAt).toEqual(new Date('2026-12-05T08:00:00Z'));
    const b = setup();
    await ingestExternalOrder(b.prisma, shopee({ status: 3 }) as never, MAP, NOW);
    expect(created(b).data[0]!.deliveredAt).toEqual(NOW);
    for (const status of [5, 6, 7]) {
      const c = setup();
      await ingestExternalOrder(c.prisma, shopee({ status }) as never, MAP, NOW);
      expect(created(c).data[0]).toMatchObject({ closedAt: NOW, deliveredAt: null });
    }
  });

  it('tiền hàng tính từ dòng hàng (số lượng × giá gốc − giảm); không có dòng hàng thì null; lưu payload đã lọc, không giữ tên/SĐT/địa chỉ', async () => {
    const t = setup();
    await ingestExternalOrder(t.prisma, shopee({ total_price: 250000, items: [item(2, 100000), item(1, 50000)], bill_full_name: 'Tên Thật', bill_phone_number: '0900000001', shipping_address: { full_address: 'địa chỉ thật', phone_number: '0900000001' } }) as never, MAP, NOW);
    const row = created(t).data[0]!;
    expect(row.goodsValue).toBe(250000);
    expect(row.phone).toBe('0900000001');
    expect(row.phoneLast3).toBe('001');
    const stored = JSON.stringify(row.lastPayload);
    for (const pii of ['Tên Thật', 'địa chỉ thật', 'bill_full_name', 'full_address']) expect(stored).not.toContain(pii);
    const none = setup();
    await ingestExternalOrder(none.prisma, shopee() as never, MAP, NOW);
    expect(created(none).data[0]!.goodsValue).toBeNull();
    // Dòng hàng lệch tổng tiền Pancake báo (quá dung sai): không tin, goodsValue null để claim không cộng theo số sai.
    const off = setup();
    await ingestExternalOrder(off.prisma, shopee({ total_price: 90000, items: [item(1, 250000)] }) as never, MAP, NOW);
    expect(created(off).data[0]!.goodsValue).toBeNull();
  });

  it('đơn không xếp là đơn sàn (marketplace_id lạ, loại UNKNOWN): `id` nội bộ của Pancake KHÔNG thành mã vận đơn hay mã đơn sàn', async () => {
    const t = setup();
    const out = await ingestExternalOrder(t.prisma, { id: 'PANCAKEINT12345', marketplace_id: -77, status: 1, updated_at: '2026-12-06T10:00:00Z' } as never, MAP, NOW);
    expect(out).toEqual({ result: 'STORED', kind: 'UNKNOWN' });
    expect(created(t).data[0]).toMatchObject({ source: 'UNKNOWN', trackingCode: null, trackingCodes: [], marketplaceOrderSn: null });
  });

  it('SĐT che (có dấu *): không lưu vào phone, lưu mẫu che và 3 số cuối khi đủ', async () => {
    const t = setup();
    await ingestExternalOrder(t.prisma, shopee({ bill_phone_number: '******1234' }) as never, MAP, NOW);
    const row = created(t).data[0]!;
    expect(row.phone).toBeNull();
    expect(row.phoneMask).toEqual(expect.stringContaining('1234'));
    expect(String(row.phoneMask)).toContain('*');
    expect(row.phoneLast3).toBe('234');
  });
});

describe('đơn đã có — cập nhật có điều kiện', () => {
  it('bản cũ hơn đã lưu (updateMany không khớp dòng nào): STALE, không đặt thêm mốc', async () => {
    const t = setup({ created: 0, updated: 0 });
    expect(await ingestExternalOrder(t.prisma, shopee({ status: 3 }) as never, MAP, NOW)).toEqual({ result: 'STALE', kind: 'MARKETPLACE' });
    expect(t.updateMany).toHaveBeenCalledTimes(1);
  });

  it('điều kiện thời gian: có updated_at thì chỉ áp lên dòng chưa có mốc hoặc mốc không mới hơn; không có updated_at thì chỉ áp lên dòng chưa có mốc', async () => {
    const a = setup({ created: 0 });
    await ingestExternalOrder(a.prisma, shopee() as never, MAP, NOW);
    expect(patch(a).where).toEqual({ pancakeOrderId: 'SPXABC12345678', OR: [{ pancakeUpdatedAt: null }, { pancakeUpdatedAt: { lte: new Date('2026-12-06T10:00:00Z') } }] });
    const b = setup({ created: 0 });
    await ingestExternalOrder(b.prisma, shopee({ updated_at: undefined }) as never, MAP, NOW);
    expect(patch(b).where).toEqual({ pancakeOrderId: 'SPXABC12345678', pancakeUpdatedAt: null });
  });

  it('webhook một phần ({id, status, updated_at}, phân UNKNOWN): không đè loại/kênh/khoá nguồn/tiền hàng/payload bằng thứ rỗng', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, { id: 'SPXABC12345678', status: 3, updated_at: '2026-12-07T01:00:00Z' } as never, MAP, NOW);
    const data = patch(t).data;
    for (const k of ['source', 'channel', 'sourceKey', 'goodsValue', 'lastPayload', 'trackingCode', 'trackingCodes', 'phone', 'phoneMask']) expect(data).not.toHaveProperty(k);
    expect(data).toMatchObject({ pancakeStatus: 3, status: 'DELIVERED' });
  });

  it('webhook đầy đủ nguồn đè loại/kênh; có dòng hàng thì ghi tiền hàng và payload; có SĐT đầy đủ thì xoá mẫu che', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ total_price: 70000, total_price_after_sub_discount: 70000, items: [item(1, 70000)], bill_phone_number: '0900000002' }) as never, MAP, NOW);
    expect(patch(t).data).toMatchObject({ source: 'MARKETPLACE', channel: 'shopee', goodsValue: 70000, phone: '0900000002', phoneMask: null, phoneLast3: '002' });
    expect(patch(t).data).toHaveProperty('lastPayload');
  });

  it('bản đầy đủ mới hơn mà tiền hàng nay không tin được (sàn trừ hết còn số âm): xoá số cũ để claim về chờ kiểm, không cộng theo số cao đã lưu', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ total_price: 70000, total_price_after_sub_discount: -5000, items: [item(1, 70000)] }) as never, MAP, NOW);
    expect(patch(t).data).toHaveProperty('goodsValue', null);
  });

  it('dòng hàng thiếu giá, thiếu total_price hoặc giảm giá không đọc được: chưa đủ để kết luận, giữ tiền hàng đã biết', async () => {
    for (const over of [{ items: [item(1, 70000)] }, { total_price: 70000, items: [{ quantity: 1 }] }, { total_price: 70000, items: [{ ...item(1, 70000), discount_each_product: '20.000đ' }] }]) {
      const t = setup({ created: 0 });
      await ingestExternalOrder(t.prisma, shopee(over) as never, MAP, NOW);
      expect(t.updateMany).toHaveBeenCalledTimes(1);
      expect(patch(t).data).not.toHaveProperty('goodsValue');
    }
  });

  it('đơn sàn thiếu total_price_after_sub_discount: chỉ được hạ số đã lưu, không nâng lên số cao hơn', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ total_price: 70000, items: [item(1, 70000)] }) as never, MAP, NOW);
    expect(patch(t).data).not.toHaveProperty('goodsValue');
    expect(patch(t, 1)).toEqual({
      where: { pancakeOrderId: 'SPXABC12345678', pancakeUpdatedAt: new Date('2026-12-06T10:00:00Z'), goodsValue: { gt: 70000 } },
      data: { goodsValue: 70000 },
    });
  });

  it('đơn sàn thiếu total_price_after_sub_discount mà tiền món đã về 0: xoá số cũ, không cộng theo số cũ', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ total_price: 70000, items: [{ ...item(1, 70000), discount_each_product: 70000 }] }) as never, MAP, NOW);
    expect(patch(t).data).toHaveProperty('goodsValue', null);
  });

  it('không có trạng thái Pancake (status thiếu): không đổi pancakeStatus/status và không mở lại đơn đã đóng', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ status: undefined }) as never, MAP, NOW);
    expect(patch(t).data).not.toHaveProperty('pancakeStatus');
    expect(patch(t).data).not.toHaveProperty('status');
    expect(patch(t).data).not.toHaveProperty('closedAt');
  });

  it('đơn đang mở (status OPEN/giao dở) làm closedAt về null; đơn đóng thì không đụng closedAt trong lần ghi chính', async () => {
    const open = setup({ created: 0 });
    await ingestExternalOrder(open.prisma, shopee({ status: 1 }) as never, MAP, NOW);
    expect(patch(open).data).toHaveProperty('closedAt', null);
    const closed = setup({ created: 0 });
    await ingestExternalOrder(closed.prisma, shopee({ status: 6 }) as never, MAP, NOW);
    expect(patch(closed).data).not.toHaveProperty('closedAt');
  });

  it('chuyển sang DELIVERED mà payload không có mốc giao: đặt "lần đầu thấy" CHỈ khi deliveredAt đang null (hai webhook song song giữ mốc đầu)', async () => {
    const t = setup({ created: 0 });
    await ingestExternalOrder(t.prisma, shopee({ status: 3 }) as never, MAP, NOW);
    expect(patch(t, 1)).toEqual({ where: { pancakeOrderId: 'SPXABC12345678', deliveredAt: null }, data: { deliveredAt: NOW } });
    const withTime = setup({ created: 0 });
    await ingestExternalOrder(withTime.prisma, shopee({ status: 3, status_history: [{ status: 3, updated_at: '2026-12-05T08:00:00Z' }] }) as never, MAP, NOW);
    expect(withTime.updateMany).toHaveBeenCalledTimes(1);
    expect(patch(withTime).data).toMatchObject({ deliveredAt: new Date('2026-12-05T08:00:00Z') });
  });

  it('đơn đóng (huỷ/hoàn/xoá): đặt closedAt CHỈ khi đang null; đơn mở thì không có lệnh đóng', async () => {
    for (const status of [5, 6, 7]) {
      const t = setup({ created: 0 });
      await ingestExternalOrder(t.prisma, shopee({ status }) as never, MAP, NOW);
      expect(patch(t, 1)).toEqual({ where: { pancakeOrderId: 'SPXABC12345678', closedAt: null }, data: { closedAt: NOW } });
    }
    const open = setup({ created: 0 });
    await ingestExternalOrder(open.prisma, shopee({ status: 1 }) as never, MAP, NOW);
    expect(open.updateMany).toHaveBeenCalledTimes(1);
  });

  it('giữ dấu vân tay tên người nhận đã lưu khi payload mới có giỏ hàng mà thiếu tên; payload mới có tên thì dùng bản mới; không có giỏ thì không đọc bản cũ', async () => {
    const keep = setup({ created: 0, prevPayload: { [RECIPIENT_PAYLOAD_KEY]: ['ab12'] } });
    await ingestExternalOrder(keep.prisma, shopee({ items: [item(1, 1000)] }) as never, MAP, NOW);
    expect((patch(keep).data.lastPayload as Record<string, unknown>)[RECIPIENT_PAYLOAD_KEY]).toEqual(['ab12']);
    const noItems = setup({ created: 0, prevPayload: { [RECIPIENT_PAYLOAD_KEY]: ['ab12'] } });
    await ingestExternalOrder(noItems.prisma, shopee() as never, MAP, NOW);
    expect(noItems.findUnique).not.toHaveBeenCalled();
    const arrayPrev = setup({ created: 0, prevPayload: [1, 2] });
    await ingestExternalOrder(arrayPrev.prisma, shopee({ items: [item(1, 1000)] }) as never, MAP, NOW);
    expect((patch(arrayPrev).data.lastPayload as Record<string, unknown>)[RECIPIENT_PAYLOAD_KEY]).toBeUndefined();
  });
});
