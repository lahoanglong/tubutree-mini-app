import type { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_WAREHOUSE_SCHEDULE, toWarehouseSchedule } from '../system-config/shipping-eta';
import { MSS_STAFF_ORDER_LATE_ZALO_KEY, MSS_STAFF_ORDER_ZALO_KEY, MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY } from '../integrations/mss/mss-flag-keys';
import { dueLateKind, isLateSendHour, isOrderLate, lateOrderText, readLateRules, type LateOrder, type LateRules } from './late-order-zalo';
import { readStaffZaloSettings } from './staff-order-zalo';

/** Câu SQL chọn đơn nằm ở test/integration-race/staff-order-zalo.race-spec.ts. */
const vn = (local: string) => new Date(`${local}:00.000+07:00`);
const NOW = vn('2026-12-29T09:00');
const EVERY_DAY: LateRules = { confirmHours: 24, shipHours: 48, calendar: { workDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] } };
const order = (over: Partial<LateOrder> = {}): LateOrder => ({
  orderId: 'o1',
  code: 'TB123',
  status: 'CONFIRMED',
  fulfiller: 'TUBU',
  createdAt: vn('2026-12-26T14:05'),
  paymentMethod: 'COD',
  paidAt: null,
  paymentHoldUntil: null,
  merchantAcceptedAt: null,
  mismatch: false,
  attentionAt: null,
  lastKind: null,
  lastAt: null,
  rounds: 0,
  pending: false,
  ...over,
});

describe('giờ được nhắn: 08:00 tới trước 20:00 giờ Việt Nam', () => {
  it.each([
    ['07:59', false],
    ['08:00', true],
    ['19:59', true],
    ['20:00', false],
    ['00:30', false],
  ])('%s → %s', (time, expected) => {
    expect(isLateSendHour(vn(`2026-12-29T${time}`))).toBe(expected);
  });
});

describe('khi nào là trễ', () => {
  it('đơn COD: đủ 24 giờ từ lúc đặt, không trừ đêm', () => {
    expect(isOrderLate(order({ createdAt: vn('2026-12-28T09:00') }), EVERY_DAY, NOW)).toBe(true);
    expect(isOrderLate(order({ createdAt: vn('2026-12-28T09:01') }), EVERY_DAY, NOW)).toBe(false);
  });

  it('đơn chuyển khoản: tính từ lúc nhận tiền', () => {
    const paid = order({ paymentMethod: 'BANK_TRANSFER', paidAt: vn('2026-12-28T20:00') });
    expect(isOrderLate(paid, EVERY_DAY, NOW)).toBe(false);
  });

  it('đơn COD từng chờ xác nhận trong Zalo: tính từ lúc khách xác nhận, kể cả đơn gian đối tác', () => {
    const o = order({ createdAt: vn('2026-12-28T08:00'), codConfirmedAt: vn('2026-12-28T20:00') });
    expect(isOrderLate(o, EVERY_DAY, NOW)).toBe(false);
    expect(isOrderLate({ ...o, fulfiller: 'MERCHANT' }, EVERY_DAY, NOW)).toBe(false);
    expect(lateOrderText({ ...o, mismatch: true }, EVERY_DAY, NOW)).toContain('đặt 08:00 28/12, xác nhận 20:00 28/12 · chưa đóng gói · đã chờ 13 giờ');
  });

  it('đơn gian đối tác theo hạn của gian: chưa xác nhận sau 24 giờ, đã xác nhận thì sau 48 giờ', () => {
    const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000);
    expect(isOrderLate(order({ fulfiller: 'MERCHANT', createdAt: at(25) }), EVERY_DAY, NOW)).toBe(true);
    expect(isOrderLate(order({ fulfiller: 'MERCHANT', createdAt: at(25), merchantAcceptedAt: at(24) }), EVERY_DAY, NOW)).toBe(false);
    expect(isOrderLate(order({ fulfiller: 'MERCHANT', createdAt: at(49), merchantAcceptedAt: at(48) }), EVERY_DAY, NOW)).toBe(true);
  });
});

describe('lượt nhắn', () => {
  const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

  it('lần đầu nhắn ngay, sau đó mỗi 24 giờ', () => {
    expect(dueLateKind(order(), NOW)).toBe('staff.order_late:0');
    expect(dueLateKind(order({ lastKind: 'staff.order_late:0', lastAt: ago(23), rounds: 1 }), NOW)).toBeNull();
    expect(dueLateKind(order({ lastKind: 'staff.order_late:0', lastAt: ago(24), rounds: 1 }), NOW)).toBe('staff.order_late:1');
  });

  it('lệch tiền xuất hiện sau lượt trước thì báo ngay, đã báo rồi thì chờ 24 giờ', () => {
    expect(dueLateKind(order({ mismatch: true, lastKind: 'staff.order_late:0', lastAt: ago(1), rounds: 1 }), NOW)).toBe('staff.order_late:1m');
    expect(dueLateKind(order({ mismatch: true, lastKind: 'staff.order_late:1m', lastAt: ago(1), rounds: 2 }), NOW)).toBeNull();
    // Lượt trước gửi sau khi đã lệch: tin đó đã nêu rồi.
    expect(dueLateKind(order({ mismatch: true, attentionAt: ago(2), lastKind: 'staff.order_late:0', lastAt: ago(1), rounds: 1 }), NOW)).toBeNull();
  });

  it('còn lượt chờ gửi thì không xếp thêm', () => {
    expect(dueLateKind(order({ mismatch: true, pending: true, rounds: 1 }), NOW)).toBeNull();
  });

  it('chỉ mới báo lệch tiền, đã sửa, rồi đơn quá 24 giờ: báo ngay', () => {
    const o = order({ createdAt: ago(25), lastKind: 'staff.order_late:0m', lastAt: ago(2), rounds: 1 });
    expect(dueLateKind(o, NOW)).toBe('staff.order_late:1');
  });
});

describe('chữ của tin', () => {
  const link = 'Mở đơn: https://tubutree.com/admin?tab=orders&q=TB123';

  it('đơn trễ: một dòng đủ mã, giờ đặt, bước, đã chờ, đường dẫn', () => {
    expect(lateOrderText(order(), EVERY_DAY, NOW)).toBe(`Đơn chưa xử lý TB123 · đặt 14:05 26/12 · chưa đóng gói · đã chờ 2 ngày 18 giờ · ${link}`);
  });

  it('đơn chuyển khoản đã đóng gói: thêm giờ nhận tiền', () => {
    const paid = order({ status: 'PACKED', paymentMethod: 'BANK_TRANSFER', paidAt: vn('2026-12-27T09:00') });
    expect(lateOrderText(paid, EVERY_DAY, NOW)).toBe(
      `Đơn chưa xử lý TB123 · đặt 14:05 26/12, nhận tiền 09:00 27/12 · đã đóng gói, chưa rời kho · đã chờ 2 ngày · ${link}`,
    );
  });

  it('lệch tiền chưa quá 24 giờ', () => {
    const fresh = order({ mismatch: true, createdAt: vn('2026-12-29T07:00') });
    expect(lateOrderText(fresh, EVERY_DAY, NOW)).toBe(
      `Đơn cần kiểm tiền TB123 · đặt 07:00 29/12 · chưa đóng gói · đã chờ 2 giờ · kiểm lại tổng tiền với Pancake trước khi gửi · ${link}`,
    );
  });

  it('kho nghỉ: vẫn báo, ghi ngày kho mở lại', () => {
    const rules: LateRules = { ...EVERY_DAY, calendar: { workDays: [0, 1, 2, 3, 4, 5, 6], holidays: ['2026-12-29', '2026-12-30'] } };
    expect(lateOrderText(order(), rules, NOW)).toContain(' · kho mở lại 31/12 · ');
  });

  it('đơn gian đối tác: nói bước của gian', () => {
    expect(lateOrderText(order({ fulfiller: 'MERCHANT' }), EVERY_DAY, NOW)).toContain(' · gian hàng chưa xác nhận · ');
  });
});

describe('cấu hình', () => {
  it('thiếu khoá thì dùng hạn gian mặc định và lịch kho mặc định', async () => {
    const prisma = { systemConfig: { findMany: async () => [] } } as unknown as PrismaService;
    expect(await readLateRules(prisma)).toEqual({ confirmHours: 24, shipHours: 48, calendar: toWarehouseSchedule(DEFAULT_WAREHOUSE_SCHEDULE) });
  });

  it('chỉ bật cờ báo trễ: có người nhận, không xếp tin đơn mới; lưu cờ này không dời mốc tin đơn mới', async () => {
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    const findMany = async () => [
      { key: MSS_STAFF_ORDER_ZALO_KEY, value: false, updatedAt: at(-600) },
      { key: MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY, value: '1234567890123456789', updatedAt: at(-600) },
      { key: MSS_STAFF_ORDER_LATE_ZALO_KEY, value: true, updatedAt: at(0) },
    ];
    expect(await readStaffZaloSettings({ systemConfig: { findMany } } as unknown as PrismaService, NOW)).toMatchObject({
      newOrders: false,
      lateOrders: true,
      since: at(-610),
    });
  });
});
