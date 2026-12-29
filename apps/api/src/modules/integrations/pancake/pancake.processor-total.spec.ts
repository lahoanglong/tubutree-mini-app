import { PancakeProcessor } from './pancake.processor';
import {
  ATTENTION_COD_RETURN_UNVERIFIED,
  ATTENTION_CUSTOMER_EDIT_MONEY_CHECK,
  ATTENTION_PARTIAL_RETURN_HELD_REASONS,
  ATTENTION_TOTAL_MISMATCH,
  ATTENTION_UNDERPAID,
} from './pancake-attention';
import { PANCAKE_ALERT_TEMPLATE } from '../gomdon/gomdon-alert.service';
import { fakeOrderDb } from '../../../../test/fakes/pancake-order.fake';

/** Payload "Đơn hàng" Pancake sau khi nhân viên THÊM một món 50.000 vào đơn TUBU20260001 (Tubu đẩy 269.000). */
const EDITED = {
  id: 7001,
  status: 1,
  custom_id: 'TUBU20260001',
  total_price: 330_000,
  total_price_after_sub_discount: 300_000,
  total_discount: 30_000,
  shipping_fee: 19_000,
  cod: 319_000,
  prepaid: 0,
};
const UNTOUCHED = { ...EDITED, total_price: 280_000, total_price_after_sub_discount: 250_000, cod: 269_000 };

/** Đơn 269.000: 150.000 hàng kho Tubu, 100.000 hàng đối tác tự giao, 19.000 phí giao. Phần qua Pancake là 169.000. */
const MIXED = [
  { pancakeId: 'pv1', fulfilment: 'TUBU', price: 150_000 },
  { pancakeId: null, fulfilment: 'MERCHANT', price: 100_000 },
];
const TUBU_PART = { ...EDITED, total_price: 150_000, total_discount: 0, total_price_after_sub_discount: 150_000, cod: 169_000 };

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  code: 'TUBU20260001',
  userId: 'u1',
  status: 'CONFIRMED',
  fulfiller: 'TUBU',
  total: 269_000,
  discount: 0,
  shippingFee: 19_000,
  pancakeOrderId: '7001',
  pancakeAttention: null,
  ...over,
});

type Opts = { lines?: { pancakeId: string | null; fulfilment: string | null; price?: number }[]; config?: unknown; itemsFail?: boolean };

function setup(o: Record<string, unknown>, opts: Opts = {}) {
  const lines = opts.lines ?? [{ pancakeId: 'pv1', fulfilment: 'TUBU' }];
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const update = jest.fn().mockResolvedValue({});
  const orderItemFindMany = opts.itemsFail
    ? jest.fn().mockRejectedValue(new Error('db down'))
    : jest.fn().mockResolvedValue(lines.map((l, i) => ({ variationId: `v${i}`, unitPrice: l.price ?? 125_000, quantity: 1 })));
  const prisma = {
    order: { findFirst: jest.fn().mockResolvedValue(o), findUnique: jest.fn().mockResolvedValue({ pancakeAttention: o['pancakeAttention'] ?? null }), updateMany, update },
    orderItem: { findMany: orderItemFindMany },
    variation: {
      findMany: jest.fn().mockResolvedValue(lines.map((l, i) => ({ id: `v${i}`, pancakeId: l.pancakeId, product: { fulfilment: l.fulfilment } }))),
    },
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  const config =
    opts.config === 'throws'
      ? { get: jest.fn().mockRejectedValue(new Error('config down')) }
      : { get: jest.fn((_k: string, d: unknown) => Promise.resolve(opts.config === undefined ? d : opts.config)) };
  const proc = new PancakeProcessor(prisma as never, {} as never, {} as never, alerts as never, config as never) as unknown as {
    onOrderEvent(d: Record<string, unknown>): Promise<void>;
    onStatusUpdated: jest.Mock;
    onPaymentReconcile: jest.Mock;
    onShippingUpdated: jest.Mock;
  };
  proc.onStatusUpdated = jest.fn().mockResolvedValue(undefined);
  proc.onPaymentReconcile = jest.fn().mockResolvedValue(null);
  proc.onShippingUpdated = jest.fn().mockResolvedValue(undefined);
  return { proc, prisma, updateMany, update, alerts, config };
}

/** Như `setup` nhưng ô "Cần xử lý" được ghi thật vào bảng giả, để xem kết quả sau nhiều webhook. */
function live(o: Record<string, unknown> = {}, opts: Opts = {}) {
  const t = setup(order(), opts);
  const db = fakeOrderDb([order(o)]);
  Object.assign(t.prisma.order, db.prisma.order);
  return { ...t, row: db.row };
}
const cellParts = (row: Record<string, unknown>) => ((row.pancakeAttention as string | null) ?? '').split(' | ');

type Call = { where: Record<string, unknown>; data: Record<string, unknown> };
const calls = (m: jest.Mock) => m.mock.calls.map(([a]) => a as Call);
const flagged = (m: jest.Mock) =>
  calls(m)
    .filter((c) => typeof c.data.pancakeAttention === 'string')
    .map((c) => c.data.pancakeAttention as string);
const cleared = (m: jest.Mock) => calls(m).filter((c) => c.data.pancakeAttention === null);

describe('PancakeProcessor — so tổng tiền Pancake với order.total (D1-03)', () => {
  it('đơn bị sửa trên Pancake (thêm món 50.000): đưa vào "Cần xử lý Pancake" kèm hai số và chênh lệch, báo ADMIN', async () => {
    const { proc, updateMany, alerts } = setup(order());
    await proc.onOrderEvent(EDITED);
    const [reason] = flagged(updateMany);
    expect(reason).toContain(ATTENTION_TOTAL_MISMATCH);
    expect(reason).toContain('Pancake ghi 319.000đ');
    expect(reason).toContain('Tubu ghi 269.000đ');
    expect(reason).toContain('+50.000đ');
    expect(reason).toMatch(/huỷ đơn rồi đặt lại/);
    expect(alerts.alert).toHaveBeenCalledWith('TUBU20260001', reason, PANCAKE_ALERT_TEMPLATE);
  });

  it('bớt món: chênh lệch ghi dấu âm', async () => {
    const { proc, updateMany } = setup(order());
    await proc.onOrderEvent({ ...EDITED, total_price: 130_000, total_price_after_sub_discount: 100_000 });
    expect(flagged(updateMany)[0]).toContain('-150.000đ');
  });

  it('giảm giá mất đúng bằng phí giao: tổng đọc trùng nhau nhưng COD thu dư, vẫn báo kèm số phải thu', async () => {
    const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }));
    await proc.onOrderEvent({ ...EDITED, total_price: 269_000, total_discount: 0, total_price_after_sub_discount: 269_000, cod: 288_000 });
    expect(flagged(updateMany)[0]).toContain('SỐ PHẢI THU KHI GIAO: 269.000đ, COD trên Pancake 288.000đ');
  });

  it('đơn trả trước đã báo sang Pancake mà Pancake vẫn thu: báo phải thu 0đ', async () => {
    const { proc, updateMany } = setup(order({ paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', pancakePaymentSynced: true }));
    await proc.onOrderEvent({ ...UNTOUCHED, cod: 11_250 });
    expect(flagged(updateMany)[0]).toContain('SỐ PHẢI THU KHI GIAO: 0đ, COD trên Pancake 11.250đ');
  });

  it('khách chuyển trước một phần, COD thấp hơn tổng: không báo', async () => {
    const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }));
    await proc.onOrderEvent({ ...UNTOUCHED, cod: 100_000 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('KHÔNG tự sửa đơn: không có lệnh ghi nào ngoài hai cột hàng đợi Pancake', async () => {
    const { proc, updateMany, update } = setup(order());
    await proc.onOrderEvent(EDITED);
    expect(update).not.toHaveBeenCalled();
    for (const c of calls(updateMany)) expect(Object.keys(c.data).sort()).toEqual(['pancakeAttention', 'pancakeAttentionAt']);
  });

  it('đơn nguyên vẹn: không báo gì, không đụng cơ sở dữ liệu', async () => {
    const { proc, updateMany, alerts } = setup(order());
    await proc.onOrderEvent(UNTOUCHED);
    expect(updateMany).not.toHaveBeenCalled();
    expect(alerts.alert).not.toHaveBeenCalled();
  });

  it('nhân viên đã sửa lại đúng số: lời nhắc lệch tổng tự gỡ khỏi hàng đợi', async () => {
    const { proc, updateMany } = setup(order({ pancakeAttention: `${ATTENTION_TOTAL_MISMATCH}: cũ` }));
    await proc.onOrderEvent(UNTOUCHED);
    expect(cleared(updateMany)).toEqual([
      expect.objectContaining({ where: { id: 'o1', pancakeAttention: `${ATTENTION_TOTAL_MISMATCH}: cũ` } }),
    ]);
  });

  describe('W44: ô có phần kiểm tiền sau khi khách sửa địa chỉ', () => {
    const MONEY = `${ATTENTION_CUSTOMER_EDIT_MONEY_CHECK} (#7001): cod 230.000đ→0đ.`;

    it('ô chỉ có phần kiểm tiền mà tổng lệch → vẫn gắn lý do lệch tổng', async () => {
      const { proc, updateMany } = setup(order({ pancakeAttention: MONEY }));
      await proc.onOrderEvent(EDITED);
      expect(flagged(updateMany)[0]).toEqual(expect.stringContaining(ATTENTION_TOTAL_MISMATCH));
    });

    it('"lệch tổng | kiểm tiền" mà nhân viên đã sửa đúng số → gỡ lệch tổng, giữ phần kiểm tiền', async () => {
      const cell = `${ATTENTION_TOTAL_MISMATCH}: cũ | ${MONEY}`;
      const { proc, updateMany } = setup(order({ pancakeAttention: cell }));
      await proc.onOrderEvent(UNTOUCHED);
      expect(calls(updateMany)).toEqual([{ where: { id: 'o1', pancakeAttention: cell }, data: { pancakeAttention: MONEY } }]);
    });

    it('"lý do khác | kiểm tiền" mà tổng lệch → lệch tổng vào giữa, hai phần kia ở lại', async () => {
      const { proc, row } = live({ pancakeAttention: `${ATTENTION_UNDERPAID}: 1/2 | ${MONEY}` });
      await proc.onOrderEvent(EDITED);
      expect(cellParts(row())).toEqual([`${ATTENTION_UNDERPAID}: 1/2`, expect.stringContaining(ATTENTION_TOTAL_MISMATCH), MONEY]);
    });
  });

  it('khớp mà đơn đang chờ lý do KHÁC (khách chuyển thiếu): không gỡ lý do đó', async () => {
    const { proc, updateMany } = setup(order({ pancakeAttention: `${ATTENTION_UNDERPAID}: 1/2` }));
    await proc.onOrderEvent(UNTOUCHED);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['COD thu dư', 'SỐ PHẢI THU KHI GIAO: 269.000đ, COD trên Pancake 319.000đ.'],
    ['COD cả đơn của đơn lẫn món đối tác', 'COD 319.000đ là cả đơn.'],
    ['chưa đọc lại được đơn', ' hoặc chưa kiểm được: SỐ PHẢI THU KHI GIAO: 269.000đ, không đọc lại được đơn.'],
  ])('webhook không mang ô COD: tổng khớp chưa đủ để gỡ lời nhắc về COD (%s)', async (_n, text) => {
    const cell = `${ATTENTION_TOTAL_MISMATCH}${text.startsWith(' ') ? '' : ': '}${text}`;
    const { proc, row } = live({ pancakeAttention: cell });
    await proc.onOrderEvent({ ...UNTOUCHED, cod: undefined });
    expect(row().pancakeAttention).toBe(cell);
    await proc.onOrderEvent(UNTOUCHED);
    expect(row().pancakeAttention).toBeNull();
  });

  it('đã sửa đúng số khi ô còn việc khác: chỉ gỡ phần lệch tiền', async () => {
    const { proc, row } = live({ pancakeAttention: `Việc khác | ${ATTENTION_TOTAL_MISMATCH}: cũ` });
    await proc.onOrderEvent(UNTOUCHED);
    expect(row().pancakeAttention).toBe('Việc khác');
  });

  it('lệch mà đơn đang chờ lý do KHÁC: lý do đó ở lại, số phải thu nối sau; webhook gửi lại cùng số không báo lặp', async () => {
    const { proc, row, alerts } = live({ pancakeAttention: `${ATTENTION_UNDERPAID}: 1/2` });
    await proc.onOrderEvent(EDITED);
    await proc.onOrderEvent(EDITED);
    expect(cellParts(row())).toEqual([`${ATTENTION_UNDERPAID}: 1/2`, expect.stringContaining('SỐ PHẢI THU KHI GIAO: 269.000đ')]);
    expect(alerts.alert).toHaveBeenCalledTimes(1);
    expect(alerts.alert).toHaveBeenCalledWith('TUBU20260001', expect.stringContaining('SỐ PHẢI THU KHI GIAO: 269.000đ'), PANCAKE_ALERT_TEMPLATE);
  });

  it('đơn có dòng đối tác tự giao, ô đang giữ việc khác: Pancake thu đúng phần kho Tubu giao thì không báo', async () => {
    const { proc, alerts } = setup(order({ pancakeAttention: `${ATTENTION_UNDERPAID}: 1/2` }), { lines: MIXED });
    await proc.onOrderEvent(TUBU_PART);
    expect(alerts.alert).not.toHaveBeenCalled();
  });

  describe('khách đã chuyển một phần: số phải thu trừ phần đã chuyển', () => {
    it('đơn bị sửa trên Pancake: tin báo ghi phần còn lại, không ghi cả đơn', async () => {
      const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }));
      await proc.onOrderEvent({ ...EDITED, prepaid: 50_000 });
      expect(flagged(updateMany)[0]).toContain('SỐ PHẢI THU KHI GIAO: 219.000đ, COD trên Pancake 319.000đ');
    });

    it('tổng đúng mà COD chưa trừ phần đã chuyển: shipper sẽ thu dư, phải báo', async () => {
      const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }));
      await proc.onOrderEvent({ ...UNTOUCHED, bank_payment: 50_000 });
      expect(flagged(updateMany)[0]).toContain('SỐ PHẢI THU KHI GIAO: 219.000đ, COD trên Pancake 269.000đ');
    });

    it('đơn chuyển khoản vừa nhận đủ tiền, job thanh toán chưa kịp đưa COD về 0: không báo', async () => {
      const { proc, updateMany } = setup(order({ paymentMethod: 'BANK_TRANSFER' }));
      await proc.onOrderEvent({ ...UNTOUCHED, bank_payment: 269_000 });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('hãng đã giao và Pancake ghi tiền thu hộ vào prepaid: không phải khách chuyển trước, không báo', async () => {
      const { proc, updateMany } = setup(order({ paymentMethod: 'COD', status: 'DELIVERED' }));
      await proc.onOrderEvent({ ...UNTOUCHED, status: 3, prepaid: 269_000 });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('COD đã trừ đúng phần đã chuyển: không báo', async () => {
      const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }));
      await proc.onOrderEvent({ ...UNTOUCHED, prepaid: 50_000, cod: 219_000 });
      expect(updateMany).not.toHaveBeenCalled();
    });
  });

  it('đã báo COD thấp hơn số phải thu: webhook cùng số không gỡ lời nhắc; Pancake ghi khách đã chuyển phần còn lại thì gỡ', async () => {
    const cell = `${ATTENTION_TOTAL_MISMATCH}: COD thấp`;
    const short = setup(order({ paymentMethod: 'COD', pancakeAttention: cell }));
    await short.proc.onOrderEvent({ ...UNTOUCHED, cod: 0 });
    expect(short.updateMany).not.toHaveBeenCalled();

    const paid = setup(order({ paymentMethod: 'COD', pancakeAttention: cell }));
    await paid.proc.onOrderEvent({ ...UNTOUCHED, cod: 169_000, prepaid: 100_000 });
    expect(calls(paid.updateMany)[0]!.data).toMatchObject({ pancakeAttention: null });
  });

  it('phí giao Tubu gửi lên chỉnh 2đ để tổng khớp, Pancake gộp phí giao vào tổng: không báo lệch 2đ', async () => {
    const { proc, updateMany } = setup(order({ total: 200_000, shippingFee: 0 }));
    await proc.onOrderEvent({ ...UNTOUCHED, total_price: 210_000, total_discount: 0, total_price_after_sub_discount: 200_000, shipping_fee: 2, cod: 200_000 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('ghi lý do bằng MỘT câu updateMany có điều kiện: chỉ ghi khi ô lý do trống hoặc đang là lý do lệch tổng (không đè lý do job khác ghi chen vào)', async () => {
    const { proc, updateMany } = setup(order());
    await proc.onOrderEvent(EDITED);
    const write = calls(updateMany).find((c) => typeof c.data.pancakeAttention === 'string')!;
    expect(write.where).toEqual({
      id: 'o1',
      AND: [
        { OR: [{ pancakeAttention: null }, { pancakeAttention: { not: write.data.pancakeAttention } }] },
        { OR: [{ pancakeAttention: null }, { NOT: { pancakeAttention: { contains: ATTENTION_COD_RETURN_UNVERIFIED } } }] },
        { OR: [{ pancakeAttention: null }, { NOT: { OR: ATTENTION_PARTIAL_RETURN_HELD_REASONS.map((held) => ({ pancakeAttention: { contains: held } })) } }] },
        { OR: [{ pancakeAttention: null }, { NOT: { pancakeAttention: { contains: ATTENTION_CUSTOMER_EDIT_MONEY_CHECK } } }] },
        { OR: [{ pancakeAttention: null }, { pancakeAttention: { startsWith: ATTENTION_TOTAL_MISMATCH }, NOT: { pancakeAttention: { contains: ' | ' } } }] },
      ],
    });
  });

  it('đơn freeship (ship Tubu 0) mà Pancake thêm ship 30.000: báo lệch +30.000', async () => {
    const { proc, updateMany } = setup(order({ shippingFee: 0 }));
    await proc.onOrderEvent({ ...EDITED, total_price: 299_000, total_price_after_sub_discount: 269_000, shipping_fee: 30_000 });
    const [reason] = flagged(updateMany);
    expect(reason).toContain('Pancake ghi 299.000đ');
    expect(reason).toContain('+30.000đ');
  });

  it('lệch thêm lần nữa (số khác) thì cập nhật lời nhắc lệch cũ', async () => {
    const { proc, updateMany } = setup(order({ pancakeAttention: `${ATTENTION_TOTAL_MISMATCH}: Pancake ghi 319.000đ` }));
    await proc.onOrderEvent({ ...EDITED, total_price: 380_000, total_price_after_sub_discount: 350_000 });
    expect(flagged(updateMany)[0]).toContain('Pancake ghi 369.000đ');
  });

  it('đơn đã huỷ/trả: bỏ qua (sửa gì cũng không còn ảnh hưởng)', async () => {
    for (const status of ['CANCELLED', 'RETURNED']) {
      const { proc, updateMany } = setup(order({ status }));
      await proc.onOrderEvent(EDITED);
      expect(updateMany).not.toHaveBeenCalled();
    }
  });

  it('sự kiện hoàn/huỷ/xoá của Pancake: tổng đổi theo phiếu hoàn, không phải sửa đơn → bỏ qua', async () => {
    for (const status of [4, 5, 6, 7, 15]) {
      const { proc, updateMany } = setup(order());
      await proc.onOrderEvent({ ...EDITED, status });
      expect(updateMany).not.toHaveBeenCalled();
    }
  });

  it('đơn có dòng không qua Pancake (hàng đối tác tự giao): Pancake thấp hơn cả đơn là đúng thiết kế → không báo', async () => {
    const { proc, updateMany } = setup(order(), { lines: MIXED });
    await proc.onOrderEvent(TUBU_PART);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đơn có dòng đối tác tự giao mà Pancake thu hơn phần kho Tubu giao: báo, số phải thu là phần đó chứ không phải cả đơn', async () => {
    const { proc, updateMany } = setup(order({ paymentMethod: 'COD' }), { lines: MIXED });
    await proc.onOrderEvent({ ...TUBU_PART, total_price: 200_000, total_price_after_sub_discount: 200_000, cod: 219_000 });
    expect(flagged(updateMany)[0]).toContain('SỐ PHẢI THU KHI GIAO: 169.000đ, COD trên Pancake 219.000đ');
    expect(flagged(updateMany)[0]).toContain('Tubu ghi 169.000đ, lệch +50.000đ');
  });

  describe('đơn có dòng đối tác tự giao mà Pancake thu đúng bằng tiền cả đơn', () => {
    const cod = (over: Record<string, unknown> = {}) => order({ paymentMethod: 'COD', ...over });

    it('báo một lần, nêu cả hai khả năng vì món có thể đổi sang đối tác giao sau khi đơn đã sang Pancake', async () => {
      const { proc, updateMany, alerts } = setup(cod(), { lines: MIXED });
      await proc.onOrderEvent(UNTOUCHED);
      // Ô vẫn trống (nhân viên bấm "Đã xử lý" vì đơn đúng): webhook sau không nhắc lại.
      await proc.onOrderEvent(UNTOUCHED);
      expect(alerts.alert).toHaveBeenCalledTimes(1);
      const [reason] = flagged(updateMany);
      expect(reason).toContain(ATTENTION_TOTAL_MISMATCH);
      expect(reason).toContain('269.000đ');
      expect(reason).toContain('169.000đ');
      expect(reason).toContain('giữ nguyên');
      expect(reason).not.toContain('SỐ PHẢI THU');
    });

    it('ô đang giữ việc khác: báo động một lần, lời nhắc nối sau việc đó', async () => {
      const { proc, row, alerts } = live({ paymentMethod: 'COD', pancakeAttention: `${ATTENTION_UNDERPAID}: 1/2` }, { lines: MIXED });
      await proc.onOrderEvent(UNTOUCHED);
      await proc.onOrderEvent(UNTOUCHED);
      expect(cellParts(row())).toEqual([`${ATTENTION_UNDERPAID}: 1/2`, expect.stringContaining('giữ nguyên')]);
      expect(alerts.alert).toHaveBeenCalledTimes(1);
    });

    it('COD nằm giữa phần kho Tubu giao và cả đơn: báo COD đang ghi, không gọi đó là cả đơn, không bảo giữ nguyên hay thu số nào', async () => {
      const { proc, row, alerts } = live({ paymentMethod: 'COD' }, { lines: MIXED });
      await proc.onOrderEvent({ ...UNTOUCHED, cod: 200_000 });
      await proc.onOrderEvent({ ...UNTOUCHED, cod: 200_000 });
      expect(alerts.alert).toHaveBeenCalledTimes(1);
      const cell = row().pancakeAttention as string;
      expect(cell).toContain('COD trên Pancake 200.000đ');
      for (const wrong of ['cả đơn', 'giữ nguyên', '169.000đ', 'SỐ PHẢI THU']) expect(cell).not.toContain(wrong);
    });

    it('COD đã sửa đúng rồi lại về tiền cả đơn: báo lần nữa', async () => {
      const { proc, row, alerts } = live({ paymentMethod: 'COD' }, { lines: MIXED });
      await proc.onOrderEvent(UNTOUCHED);
      await proc.onOrderEvent({ ...UNTOUCHED, cod: 169_000 });
      expect(row().pancakeAttention).toBeNull();
      await proc.onOrderEvent(UNTOUCHED);
      expect(alerts.alert).toHaveBeenCalledTimes(2);
      expect(row().pancakeAttention).toContain('giữ nguyên');
    });

    it('COD đã sửa còn phần kho Tubu giao, tổng vẫn ghi cả đơn: không báo, lời nhắc cũ tự gỡ', async () => {
      const clean = setup(cod(), { lines: MIXED });
      await clean.proc.onOrderEvent({ ...UNTOUCHED, cod: 169_000 });
      expect(clean.updateMany).not.toHaveBeenCalled();
      const own = setup(cod({ pancakeAttention: `${ATTENTION_TOTAL_MISMATCH}: cũ` }), { lines: MIXED });
      await own.proc.onOrderEvent({ ...UNTOUCHED, cod: 169_000 });
      expect(flagged(own.updateMany)).toEqual([]);
      expect(cleared(own.updateMany)).toHaveLength(1);
    });

    it('ô đã có lời báo ghi đúng số phải thu (từ bước tạo đơn): không thay bằng câu chung', async () => {
      const cell = `${ATTENTION_TOTAL_MISMATCH}: SỐ PHẢI THU KHI GIAO: 169.000đ, COD trên Pancake 269.000đ.`;
      const { proc, updateMany, alerts } = setup(cod({ pancakeAttention: cell }), { lines: MIXED });
      await proc.onOrderEvent(UNTOUCHED);
      expect(updateMany).not.toHaveBeenCalled();
      expect(alerts.alert).not.toHaveBeenCalled();
    });

    it('khách đã chuyển một phần: hai số đều trừ phần đã chuyển', async () => {
      const { proc, updateMany } = setup(cod(), { lines: MIXED });
      await proc.onOrderEvent({ ...UNTOUCHED, prepaid: 50_000, cod: 219_000 });
      expect(flagged(updateMany)[0]).toContain('219.000đ');
      expect(flagged(updateMany)[0]).toContain('119.000đ');
    });

    it('đơn chờ chuyển khoản: chưa có số phải thu, không báo', async () => {
      const { proc, updateMany } = setup(cod({ paymentMethod: 'BANK_TRANSFER' }), { lines: MIXED });
      await proc.onOrderEvent(UNTOUCHED);
      expect(updateMany).not.toHaveBeenCalled();
    });
  });

  it('không còn đọc được một dòng hàng của đơn: không biết phần nào qua Pancake, không kết luận', async () => {
    const { proc, updateMany, prisma } = setup(order());
    prisma.variation.findMany.mockResolvedValue([]);
    await proc.onOrderEvent(EDITED);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đơn gian hàng đối tác tự giao không bao giờ so tổng', async () => {
    const { proc, updateMany } = setup(order({ fulfiller: 'MERCHANT' }));
    await proc.onOrderEvent(EDITED);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('payload không có số tổng nào (vd chỉ đổi vận chuyển): không kết luận gì', async () => {
    const { proc, updateMany } = setup(order());
    await proc.onOrderEvent({ id: 7001, status: 2, partner: { partner_name: 'GHN', extend_code: 'X1' } });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('công tắc SystemConfig pancake.total_mismatch_check = false: không so, không truy vấn thêm', async () => {
    const { proc, updateMany, config, prisma } = setup(order(), { config: false });
    await proc.onOrderEvent(EDITED);
    expect(config.get).toHaveBeenCalledWith('pancake.total_mismatch_check', true);
    expect(updateMany).not.toHaveBeenCalled();
    expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
  });

  it('mặc định bật: không đọc được cấu hình vẫn so như thường', async () => {
    const { proc, updateMany } = setup(order(), { config: 'throws' });
    await proc.onOrderEvent(EDITED);
    expect(flagged(updateMany)).toHaveLength(1);
  });

  it('lỗi khi so tổng không làm hỏng xử lý trạng thái/thanh toán/vận chuyển của cùng sự kiện', async () => {
    const { proc } = setup(order(), { itemsFail: true });
    await expect(proc.onOrderEvent({ ...EDITED, partner: { partner_name: 'GHN' } })).resolves.toBeUndefined();
    expect(proc.onStatusUpdated).toHaveBeenCalled();
    expect(proc.onPaymentReconcile).toHaveBeenCalled();
    expect(proc.onShippingUpdated).toHaveBeenCalled();
  });
});
