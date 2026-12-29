import { PancakeOrderService } from './pancake-order.service';
import { PancakeProcessor } from './pancake.processor';
import { PancakeApiError } from './pancake-outbound';
import { ATTENTION_TOTAL_MISMATCH } from './pancake-attention';
import { pancakeMoneyMismatch } from './pancake-total';
import { PANCAKE_ALERT_TEMPLATE } from '../gomdon/gomdon-alert.service';
import { OPS_WHERE, opsAlertSlot } from '../../ops/ops-alert-line';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PancakeClient } from './pancake.client';
import { baseOrder, fakeOrderDb, fakeQueue } from '../../../../test/fakes/pancake-order.fake';

/** Đơn 2 × 100.000 giảm 11.250, miễn phí giao: khách trả 188.750. */
const DISCOUNTED = { discount: 11_250, shippingFee: 0, total: 188_750 };
/** Pancake giữ đơn đó mà mất phần giảm. */
const LOST = { id: 'pk-new', status: 1, total_price: 200_000, total_discount: 0, total_price_after_sub_discount: 200_000, shipping_fee: 0, cod: 200_000 };
const RIGHT = { ...LOST, total_price: 188_750, total_price_after_sub_discount: 188_750, cod: 188_750 };

function setup(order: Record<string, unknown>, client: Record<string, unknown> = {}, config?: Record<string, unknown>) {
  const db = fakeOrderDb([baseOrder({ ...DISCOUNTED, ...order })]);
  const c = {
    resolveOrderTags: jest.fn().mockResolvedValue([]),
    isConfigured: jest.fn().mockReturnValue(true),
    createOrder: jest.fn().mockResolvedValue({ id: 'pk-new' }),
    searchOrders: jest.fn().mockResolvedValue([]),
    getOrder: jest.fn().mockResolvedValue(RIGHT),
    updateOrder: jest.fn().mockResolvedValue({ id: 'pk-new' }),
    ...client,
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined), resolveKinds: jest.fn().mockResolvedValue(0) };
  const systemConfig = config ? { get: jest.fn(async (k: string, d: unknown) => (k in config ? config[k] : d)) } : undefined;
  const svc = new PancakeOrderService(db.prisma as unknown as PrismaService, c as unknown as PancakeClient, fakeQueue() as never, systemConfig as never, alerts as never);
  return { ...db, client: c, alerts, svc };
}

/** Tin in-app thật sự tới nhân viên: GomdonAlertService cắt lời bằng opsAlertSlot. */
const staffLine = (alert: jest.Mock): string => opsAlertSlot(alert.mock.calls.at(-1)![1] as string, OPS_WHERE.pancakeQueue);

describe('sau khi tạo đơn: đọc lại tổng và COD trên Pancake', () => {
  it('Pancake làm mất phần giảm: đơn vào "Cần xử lý Pancake", nhân viên được báo ngay kèm số phải thu', async () => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValue(LOST) });
    await expect(t.svc.pushOrder('o1')).resolves.toBe('pk-new');
    expect(t.client.getOrder).toHaveBeenCalledWith('pk-new');
    const cell = t.row().pancakeAttention as string;
    expect(cell).toContain(ATTENTION_TOTAL_MISMATCH);
    expect(cell.startsWith(ATTENTION_TOTAL_MISMATCH)).toBe(true);
    expect(cell).toContain('Pancake ghi 200.000đ');
    expect(cell).toContain('+11.250đ');
    expect(cell).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
    expect(t.alerts.alert).toHaveBeenCalledWith('TUBU1', cell, PANCAKE_ALERT_TEMPLATE);
  });

  it('đúng tiền: không báo gì', async () => {
    const t = setup({});
    await t.svc.pushOrder('o1');
    expect(t.client.getOrder).toHaveBeenCalledWith('pk-new');
    expect(t.row().pancakeAttention).toBeNull();
    expect(t.alerts.alert).not.toHaveBeenCalled();
  });

  it('tổng đúng mà COD cao hơn: vẫn báo', async () => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValue({ ...RIGHT, cod: 200_000 }) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toContain('COD trên Pancake 200.000đ');
    expect(t.row().pancakeAttention).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
  });

  it('đơn trả trước mà Pancake còn thu tiền: báo phải thu 0đ', async () => {
    const t = setup({ paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' }, { getOrder: jest.fn().mockResolvedValue({ ...LOST, transfer_money: 188_750, cod: 11_250 }) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toContain('COD trên Pancake 11.250đ');
    expect(t.row().pancakeAttention).toMatch(/SỐ PHẢI THU KHI GIAO: 0đ/);
  });

  it('ô "Cần xử lý" đang giữ việc khác: việc đó ở lại, số phải thu nối sau, nhân viên được báo', async () => {
    const t = setup({ pancakeAttention: 'Khách chuyển thiếu: việc khác' }, { getOrder: jest.fn().mockResolvedValue(LOST) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toMatch(/^Khách chuyển thiếu: việc khác \| Tổng tiền Pancake lệch với Tubu: SỐ PHẢI THU KHI GIAO: 188\.750đ/);
    expect(t.alerts.alert).toHaveBeenCalledWith('TUBU1', expect.stringContaining('SỐ PHẢI THU KHI GIAO: 188.750đ'), PANCAKE_ALERT_TEMPLATE);
  });

  it('không đọc lại được: đơn vẫn tính là đã tạo, nhân viên được nhắc so tiền', async () => {
    const t = setup({}, { getOrder: jest.fn().mockRejectedValue(new PancakeApiError('timeout', true)) });
    await expect(t.svc.pushOrder('o1')).resolves.toBe('pk-new');
    expect(t.row().pancakeOrderId).toBe('pk-new');
    expect(t.client.createOrder).toHaveBeenCalledTimes(1);
    expect(t.row().pancakeAttention).toContain('không đọc lại được');
    expect(t.row().pancakeAttention).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
  });

  it('đọc lại hỏng một lần rồi được: so bình thường, không báo', async () => {
    const t = setup({}, { getOrder: jest.fn().mockRejectedValueOnce(new PancakeApiError('timeout', true)).mockResolvedValue(RIGHT) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toBeNull();
    expect(t.alerts.alert).not.toHaveBeenCalled();
  });

  it('đơn chờ chuyển khoản mà không đọc lại được: không ghi ô "Cần xử lý" (ô có chữ thì đơn Giờ vàng quá hạn không tự huỷ)', async () => {
    const t = setup({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }, { getOrder: jest.fn().mockRejectedValue(new PancakeApiError('timeout', true)) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeOrderId).toBe('pk-new');
    expect(t.row().pancakeAttention).toBeNull();
    expect(t.alerts.alert).not.toHaveBeenCalled();
  });

  it('đơn chờ chuyển khoản bị mất phần giảm: báo lệch, không ghi số phải thu vì khách trả xong thì phải thu là 0đ', async () => {
    const t = setup({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }, { getOrder: jest.fn().mockResolvedValue(LOST) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toContain('Pancake ghi 200.000đ');
    expect(t.row().pancakeAttention).not.toContain('PHẢI THU');
  });

  it.each([
    ['ô trống', null],
    ['ô đang giữ việc khác', 'Khách chuyển thiếu: việc khác'],
  ])('tin nhân viên nhận trên điện thoại (đã cắt ngắn) vẫn còn số phải thu và COD đang ghi: %s', async (_n, pancakeAttention) => {
    const big = { discount: 1_125_000, total: 21_375_000, items: [{ ...(baseOrder({}).items as Record<string, unknown>[])[0], unitPrice: 11_250_000, quantity: 2, total: 22_500_000 }] };
    const wrong = { ...LOST, total_price: 22_500_000, total_price_after_sub_discount: 22_500_000, cod: 22_500_000 };
    const t = setup({ ...big, pancakeAttention }, { getOrder: jest.fn().mockResolvedValue(wrong) });
    await t.svc.pushOrder('o1');
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 21.375.000đ');
    expect(staffLine(t.alerts.alert)).toContain('COD trên Pancake 22.500.000đ');
  });

  it('không đọc lại được nhưng phản hồi tạo đơn có tiền: so bằng số đó', async () => {
    const down = () => jest.fn().mockRejectedValue(new PancakeApiError('timeout', true));
    const ok = setup({}, { createOrder: jest.fn().mockResolvedValue({ success: true, data: RIGHT }), getOrder: down() });
    await ok.svc.pushOrder('o1');
    expect(ok.row().pancakeAttention).toBeNull();
    const bad = setup({}, { createOrder: jest.fn().mockResolvedValue({ success: true, data: LOST }), getOrder: down() });
    await bad.svc.pushOrder('o1');
    expect(bad.row().pancakeAttention).toContain('Pancake ghi 200.000đ');
  });

  it('công tắc pancake.total_mismatch_check = false: không đọc lại', async () => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValue(LOST) }, { 'pancake.total_mismatch_check': false });
    await t.svc.pushOrder('o1');
    expect(t.client.getOrder).not.toHaveBeenCalled();
    expect(t.row().pancakeAttention).toBeNull();
  });

  it('gắn lại đơn do lần thử trước tạo: cũng so tổng', async () => {
    const found = { ...LOST, custom_id: 'TUBU1' };
    const t = setup({ pancakePushClaimedAt: new Date(Date.now() - 3_600_000) }, { searchOrders: jest.fn().mockResolvedValue([found]), getOrder: jest.fn().mockResolvedValue(LOST) });
    await t.svc.pushOrder('o1');
    expect(t.client.createOrder).not.toHaveBeenCalled();
    expect(t.row().pancakeAttention).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
  });
});

describe('sau khi sửa đơn đã lên Pancake', () => {
  it('báo đã trả tiền cho đơn cũ bị mất phần giảm: Pancake còn thu 11.250đ thì báo', async () => {
    const t = setup({ pancakeOrderId: 'pk-new', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }, { getOrder: jest.fn().mockResolvedValue({ ...LOST, transfer_money: 188_750, cod: 11_250 }) });
    await t.svc.syncPayment('o1');
    expect(t.row().pancakePaymentSynced).toBe(true);
    expect(t.row().pancakeAttention).toMatch(/SỐ PHẢI THU KHI GIAO: 0đ.*COD trên Pancake 11\.250đ/);
  });

  it('đổi chuyển khoản sang COD trên đơn cũ bị mất phần giảm: báo số phải thu', async () => {
    const t = setup({ pancakeOrderId: 'pk-new' }, { getOrder: jest.fn().mockResolvedValue(LOST) });
    await t.svc.syncCodSwitch('o1');
    expect(t.row().pancakeAttention).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
  });

  it('tiền đã đúng lại: lời nhắc lệch tổng tự gỡ', async () => {
    const t = setup({ pancakeOrderId: 'pk-new', pancakeAttention: `${ATTENTION_TOTAL_MISMATCH}: cũ` });
    await t.svc.syncCodSwitch('o1');
    expect(t.row().pancakeAttention).toBeNull();
  });
});

describe('đọc lại mà Pancake trả 404', () => {
  const gone = () => jest.fn().mockResolvedValue(null);

  it('đơn COD vừa tạo không thấy trên Pancake: báo nhân viên kèm số phải thu, kể cả khi phản hồi tạo đơn có tiền đúng', async () => {
    const t = setup({}, { createOrder: jest.fn().mockResolvedValue({ success: true, data: RIGHT }), getOrder: gone() });
    await expect(t.svc.pushOrder('o1')).resolves.toBe('pk-new');
    expect(t.row().pancakeAttention).toContain('không tìm thấy đơn #pk-new');
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ');
  });

  it('404 một lần rồi thấy: so bằng số vừa đọc được', async () => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValueOnce(null).mockResolvedValue(LOST) });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toContain('Pancake ghi 200.000đ');
  });

  it('đơn chờ chuyển khoản: không ghi ô "Cần xử lý" (ô có chữ thì đơn Giờ vàng quá hạn không tự huỷ)', async () => {
    const t = setup({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }, { getOrder: gone() });
    await t.svc.pushOrder('o1');
    expect(t.row().pancakeAttention).toBeNull();
    expect(t.alerts.alert).not.toHaveBeenCalled();
  });
});

type ProcView = { reconcileTotal(d: Record<string, unknown>): Promise<void>; onOrderEvent(d: Record<string, unknown>): Promise<void>; onStatusUpdated: jest.Mock };

/** Webhook chạy trên cùng dòng đơn và cùng dịch vụ báo động với bước tạo/sửa đơn. */
function webhook(t: ReturnType<typeof setup>, prisma: Record<string, unknown> = {}): ProcView {
  const proc = new PancakeProcessor(
    { ...t.prisma, orderItem: { findMany: jest.fn().mockResolvedValue(t.row().items) }, ...prisma } as never,
    {} as never,
    {} as never,
    t.alerts as never,
  ) as unknown as ProcView;
  proc.onStatusUpdated = jest.fn().mockResolvedValue(undefined);
  return proc;
}

/** Pancake ghi thiếu một món: cả tổng lẫn COD thấp hơn số khách phải trả. */
const LOW = { ...LOST, total_price: 100_000, total_price_after_sub_discount: 100_000, cod: 100_000 };

describe('bước tạo đơn và webhook cùng thấy một chỗ lệch', () => {
  it.each([
    ['Pancake cao hơn, ô trống', null, LOST],
    ['Pancake cao hơn, ô đang giữ việc khác', 'Khách chuyển thiếu: việc khác', LOST],
    ['Pancake thấp hơn, ô trống', null, LOW],
    ['Pancake thấp hơn, ô đang giữ việc khác', 'Khách chuyển thiếu: việc khác', LOW],
    ['Pancake thấp hơn, khách đã chuyển một phần', null, { ...LOW, prepaid: 50_000, cod: 50_000 }],
  ])('nhân viên chỉ nhận một tin: %s', async (_n, pancakeAttention, seen) => {
    const t = setup({ pancakeAttention }, { getOrder: jest.fn().mockResolvedValue(seen) });
    await t.svc.pushOrder('o1');
    const cell = t.row().pancakeAttention;
    await webhook(t).reconcileTotal(seen);
    expect(t.row().pancakeAttention).toBe(cell);
    expect(t.alerts.alert).toHaveBeenCalledTimes(1);
  });

  it('chỉ có webhook thấy Pancake ghi thấp hơn: tin vẫn có số COD đang ghi', async () => {
    const t = setup({ pancakeOrderId: 'pk-new' });
    await webhook(t).reconcileTotal(LOW);
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 188.750đ, COD trên Pancake 100.000đ');
  });
});

describe('đơn đổi từ chuyển khoản sang COD, khách đã chuyển một phần', () => {
  const PARTIAL = { ...RIGHT, bank_payment: 50_000 };
  const switched = () => {
    const t = setup({ pancakeOrderId: 'pk-new', shippedAt: null });
    return { t, proc: webhook(t, { orderStatusHistory: { findFirst: jest.fn().mockResolvedValue({ id: 'h1' }) } }) };
  };

  it('một webhook chỉ ra một tin, gửi lại cũng không báo thêm; tin trên điện thoại còn số phải thu', async () => {
    const { t, proc } = switched();
    await proc.onOrderEvent(PARTIAL);
    await proc.onOrderEvent(PARTIAL);
    expect(t.alerts.alert).toHaveBeenCalledTimes(1);
    expect(staffLine(t.alerts.alert)).toContain('138.750đ');
    expect(t.row()).toMatchObject({ pancakePaidReported: 50_000, pancakeAttention: expect.stringMatching(/^Khách chuyển thiếu: .*138\.750đ/) });
  });

  it('ô đang giữ số phải thu cũ: lời khách chuyển một phần thay số đó, không để hai số cạnh nhau', async () => {
    const { t, proc } = switched();
    Object.assign(t.row(), { pancakeAttention: `Việc khác | ${ATTENTION_TOTAL_MISMATCH}: SỐ PHẢI THU KHI GIAO: 188.750đ, COD trên Pancake 200.000đ.` });
    await proc.onOrderEvent(PARTIAL);
    expect(t.row().pancakeAttention).toMatch(/^Khách chuyển thiếu: [^|]*138\.750đ[^|]*$/);
  });

  it('Tubu sửa đơn sang Pancake sau đó: không báo lại cùng số', async () => {
    const { t, proc } = switched();
    await proc.onOrderEvent(PARTIAL);
    t.client.getOrder.mockResolvedValue(PARTIAL);
    await t.svc.syncCodSwitch('o1');
    expect(t.client.updateOrder).toHaveBeenCalled();
    expect(t.alerts.alert).toHaveBeenCalledTimes(1);
    expect(t.row().pancakeAttention).toMatch(/^Khách chuyển thiếu: [^|]*138\.750đ[^|]*$/);
  });

  it('nhân viên sửa COD mà vẫn cao hơn số phải thu: báo tiếp', async () => {
    const { t, proc } = switched();
    await proc.onOrderEvent(PARTIAL);
    await proc.onOrderEvent({ ...PARTIAL, cod: 150_000 });
    expect(t.alerts.alert).toHaveBeenCalledTimes(2);
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 138.750đ, COD trên Pancake 150.000đ');
  });

  it('tổng đơn cũng lệch: vẫn báo riêng phần lệch', async () => {
    const { t, proc } = switched();
    await proc.onOrderEvent({ ...LOST, bank_payment: 50_000 });
    expect(t.alerts.alert).toHaveBeenCalledTimes(2);
    expect(staffLine(t.alerts.alert)).toContain('SỐ PHẢI THU KHI GIAO: 138.750đ, COD trên Pancake 200.000đ');
  });

  it('COD đã trừ phần đã chuyển: chỉ có tin khách chuyển một phần', async () => {
    const { t, proc } = switched();
    await proc.onOrderEvent({ ...PARTIAL, cod: 138_750 });
    expect(t.alerts.alert).toHaveBeenCalledTimes(1);
  });
});

it('khách đã chuyển một phần rồi đổi sang COD: tin báo sau khi sửa đơn ghi phần còn lại', async () => {
  const t = setup({ pancakeOrderId: 'pk-new' }, { getOrder: jest.fn().mockResolvedValue({ ...LOST, prepaid: 50_000 }) });
  await t.svc.syncCodSwitch('o1');
  expect(t.row().pancakeAttention).toContain('SỐ PHẢI THU KHI GIAO: 138.750đ');
});

describe('pancakeMoneyMismatch', () => {
  it('giảm đúng bằng phí giao: cách đọc "đã gộp ship" trùng tổng Tubu, COD vẫn lộ ra số thu dư', () => {
    const data = { total_price: 200_000, total_discount: 0, total_price_after_sub_discount: 200_000, shipping_fee: 19_000, cod: 219_000 };
    expect(pancakeMoneyMismatch(data, { total: 200_000, shippingFee: 19_000, cod: 200_000 }, 'over')).toMatchObject({ pancakeCod: 219_000 });
  });

  it("'over' chỉ báo khi COD cao hơn, 'exact' báo cả khi thấp hơn", () => {
    const data = { ...RIGHT, cod: 100_000 };
    const expected = { total: 188_750, shippingFee: 0, cod: 188_750 };
    expect(pancakeMoneyMismatch(data, expected, 'over')).toBeNull();
    expect(pancakeMoneyMismatch(data, expected, 'exact')).toMatchObject({ pancakeCod: 100_000 });
  });

  it('payload không mang số tiền nào thì không kết luận', () => {
    expect(pancakeMoneyMismatch({ status: 1 }, { total: 1, shippingFee: 0, cod: 1 }, 'exact')).toBeNull();
  });
});
