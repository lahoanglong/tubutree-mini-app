import 'reflect-metadata';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminService } from './admin.service';
import { AdminController, ExportOrdersQuery, ListOrdersQuery, OrderOpsCountsQuery, OrderStatusCountsQuery } from './admin.controller';
import {
  BANK_TRANSFER_OVERDUE_CANCELLED_WHERE,
  BANK_TRANSFER_TO_CONFIRM_WHERE,
  buildAdminOrderWhere,
  FLASH_ORDER_WHERE,
  GUEST_WEB_ORDER_WHERE,
  OVERDUE_CANCELLED_ID_CAP,
} from './admin-order-filter';
import { findOverdueCancelledIds, latestCancellations, orderGuestSource } from './admin-order-ops';
import { STUCK_ORDER_WHERE } from '../orders/stuck-orders';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const ADMIN = { role: 'ADMIN' as const };
const KE_TOAN = { role: 'STAFF' as const, staffPermissions: ['KE_TOAN'] };

function mkAdmin(prisma: unknown, ttlHours: unknown = 24, flashFilter = false) {
  const config = {
    get: jest.fn((key: string, fallback?: unknown) =>
      Promise.resolve(key === 'orders.pending_payment_ttl_hours' ? ttlHours : key === 'admin.orders_flash_filter_enabled' ? flashFilter : fallback),
    ),
  };
  const Ctor = AdminService as unknown as new (...args: unknown[]) => AdminService;
  return new Ctor(prisma as PrismaService, config as unknown as SystemConfigService, ...Array.from({ length: 8 }, () => ({})));
}

describe('buildAdminOrderWhere — bộ lọc vận hành (w7-03)', () => {
  it('guest=web lọc đơn có guestPhone (cả đơn đã gộp Zalo)', () => {
    expect(buildAdminOrderWhere({ guest: 'web' })).toEqual(GUEST_WEB_ORDER_WHERE);
    expect(GUEST_WEB_ORDER_WHERE).toEqual({ guestPhone: { not: null } });
  });

  it('queue=bank_transfer_overdue_cancelled: đơn lẻ CK đã huỷ VÀ nằm trong tập id tra trước; thiếu tập id thì rỗng, không lộ mọi đơn huỷ', () => {
    expect(buildAdminOrderWhere({ queue: 'bank_transfer_overdue_cancelled', overdueCancelledIds: ['o1', 'o2'] })).toEqual({
      AND: [BANK_TRANSFER_OVERDUE_CANCELLED_WHERE, { id: { in: ['o1', 'o2'] } }],
    });
    expect(buildAdminOrderWhere({ queue: 'bank_transfer_overdue_cancelled' })).toEqual({
      AND: [BANK_TRANSFER_OVERDUE_CANCELLED_WHERE, { id: { in: [] } }],
    });
  });

  it('queue=stuck: đơn đang chờ xử lý VÀ nằm trong tập id đơn treo; thiếu tập id thì rỗng, không lộ mọi đơn đã xác nhận', () => {
    expect(buildAdminOrderWhere({ queue: 'stuck', stuckIds: ['o1'] })).toEqual({ AND: [STUCK_ORDER_WHERE, { id: { in: ['o1'] } }] });
    expect(buildAdminOrderWhere({ queue: 'stuck' })).toEqual({ AND: [STUCK_ORDER_WHERE, { id: { in: [] } }] });
  });

  it('ghép được với vãng lai và khoảng ngày', () => {
    const w = buildAdminOrderWhere({ guest: 'web', queue: 'bank_transfer_to_confirm', from: '2026-11-19', to: '2026-11-19' }) as { AND: unknown[] };
    expect(w.AND).toEqual(expect.arrayContaining([BANK_TRANSFER_TO_CONFIRM_WHERE, GUEST_WEB_ORDER_WHERE]));
  });
});

describe('findOverdueCancelledIds — tập id đơn tự huỷ quá hạn chuyển khoản', () => {
  const sqlOf = (q: jest.Mock) => {
    const [strings, ...vals] = q.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const s = Prisma.sql(strings, ...vals);
    return { text: s.sql.replace(/\s+/g, ' '), values: s.values };
  };

  it('chỉ lấy dòng lịch sử SYSTEM PENDING_PAYMENT → CANCELLED của đơn lẻ chuyển khoản, mới nhất trước, có trần', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'o2' }, { id: 'o1' }]);
    expect(await findOverdueCancelledIds({ $queryRaw } as never)).toEqual({ ids: ['o2', 'o1'], capped: false });
    const { text, values } = sqlOf($queryRaw);
    expect(text).toContain(`o.status = 'CANCELLED' AND o."paymentMethod" = 'BANK_TRANSFER' AND o.type = 'RETAIL'`);
    expect(text).toContain(`h."toStatus" = 'CANCELLED' AND h."fromStatus" = 'PENDING_PAYMENT' AND h."actorType" = 'SYSTEM'`);
    expect(text).toContain('ORDER BY o."createdAt" DESC');
    expect(text).not.toContain('>=');
    // Lấy dư một dòng để biết tập id có bị cắt ở trần không.
    expect(values).toEqual([OVERDUE_CANCELLED_ID_CAP + 1]);
  });

  it('vượt trần: trả đúng OVERDUE_CANCELLED_ID_CAP id mới nhất và báo capped, không cắt lặng lẽ', async () => {
    const rows = Array.from({ length: OVERDUE_CANCELLED_ID_CAP + 1 }, (_, i) => ({ id: `o${i}` }));
    const r = await findOverdueCancelledIds({ $queryRaw: jest.fn().mockResolvedValue(rows) } as never);
    expect(r.capped).toBe(true);
    expect(r.ids).toHaveLength(OVERDUE_CANCELLED_ID_CAP);
    expect(r.ids[0]).toBe('o0');
    const exact = await findOverdueCancelledIds({ $queryRaw: jest.fn().mockResolvedValue(rows.slice(0, OVERDUE_CANCELLED_ID_CAP)) } as never);
    expect(exact.capped).toBe(false);
  });

  it('khoảng ngày giờ VN đổi về mốc UTC, so với cột timestamp không múi giờ', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await findOverdueCancelledIds({ $queryRaw } as never, '2026-11-19', '2026-11-19');
    const { text, values } = sqlOf($queryRaw);
    expect(text).toContain(`o."createdAt" >= (?::timestamptz AT TIME ZONE 'UTC')`);
    expect(text).toContain(`o."createdAt" < (?::timestamptz AT TIME ZONE 'UTC')`);
    expect(values).toEqual(['2026-11-18T17:00:00.000Z', '2026-11-19T17:00:00.000Z', OVERDUE_CANCELLED_ID_CAP + 1]);
  });
});

describe('orderGuestSource — badge nguồn khách', () => {
  it.each([
    [{ guestPhone: '0901234567', user: { phone: null, zaloId: 'guest_h_abc' } }, 'guest'],
    [{ guestPhone: '0901234567', user: { phone: '0901234567', zaloId: 'z1' } }, 'merged'],
    [{ guestPhone: '0901234567', user: { phone: null, zaloId: '123456789' } }, 'merged'],
    [{ guestPhone: null, user: { phone: null, zaloId: 'guest_h_abc' } }, 'guest'],
    [{ guestPhone: null, user: { phone: '0901234567', zaloId: 'guest_h_abc' } }, null],
    [{ guestPhone: null, user: { phone: null, zaloId: '123' } }, null],
    // Tài khoản Email chưa có SĐT (PO A3: không phải user thật cho khuyến mãi) vẫn là đơn tài khoản, không gắn nhãn khách vãng lai.
    [{ guestPhone: null, user: { phone: null, zaloId: 'email_3f9a0c1d2e' } }, null],
    [{ guestPhone: '0901234567', user: { phone: null, zaloId: 'email_3f9a0c1d2e' } }, 'merged'],
    [{ guestPhone: null, user: null }, null],
  ])('%j → %s', (o, expected) => {
    expect(orderGuestSource(o)).toBe(expected);
  });
});

describe('latestCancellations — lý do huỷ và lúc nhả kho', () => {
  it('lấy dòng huỷ mới nhất của mỗi đơn; overdue chỉ khi SYSTEM huỷ từ PENDING_PAYMENT', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { orderId: 'o1', createdAt: new Date('2026-11-19T03:00:00Z'), note: 'Tự huỷ: quá 24 giờ chưa thanh toán', actorType: 'SYSTEM', fromStatus: 'PENDING_PAYMENT' },
      { orderId: 'o1', createdAt: new Date('2026-11-18T03:00:00Z'), note: 'cũ', actorType: 'ADMIN', fromStatus: 'CONFIRMED' },
      { orderId: 'o2', createdAt: new Date('2026-11-19T02:00:00Z'), note: 'Khách đổi ý', actorType: 'CUSTOMER', fromStatus: 'PENDING_PAYMENT', reasonCode: 'CHANGED_MIND' },
    ]);
    const m = await latestCancellations({ orderStatusHistory: { findMany } } as never, ['o1', 'o2']);
    expect(findMany.mock.calls[0][0].where).toEqual({ orderId: { in: ['o1', 'o2'] }, toStatus: 'CANCELLED', fromStatus: { not: 'CANCELLED' } });
    expect(m.get('o1')).toEqual({ at: '2026-11-19T03:00:00.000Z', note: 'Tự huỷ: quá 24 giờ chưa thanh toán', actorType: 'SYSTEM', overdue: true, reasonCode: null });
    expect(m.get('o2')).toMatchObject({ overdue: false, reasonCode: 'CHANGED_MIND' });
  });

  it('đơn COD khách không xác nhận trong Zalo: hệ thống huỷ nhưng không phải quá hạn chuyển khoản', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { orderId: 'o1', createdAt: new Date('2026-11-19T03:00:00Z'), note: null, actorType: 'SYSTEM', fromStatus: 'PENDING_PAYMENT', reasonCode: 'ZALO_COD_UNCONFIRMED' },
    ]);
    const m = await latestCancellations({ orderStatusHistory: { findMany } } as never, ['o1']);
    expect(m.get('o1')).toMatchObject({ overdue: false, reasonCode: 'ZALO_COD_UNCONFIRMED' });
  });

  const t1 = new Date('2026-11-19T03:00:00Z');
  const t2 = new Date('2026-11-20T09:00:00Z');
  const sysNote = 'Tự huỷ: quá 24 giờ chưa thanh toán';
  const run = (rows: unknown[], ids: string[] = ['o1']) =>
    latestCancellations({ orderStatusHistory: { findMany: jest.fn().mockResolvedValue(rows) } } as never, ids);

  it('bỏ dòng ghi chú CANCELLED → CANCELLED ("Đã xử lý" của admin mới hơn): vẫn lấy lần tự huỷ quá hạn thật', async () => {
    const m = await run([
      { orderId: 'o1', createdAt: t2, note: 'Đã xử lý', actorType: 'ADMIN', fromStatus: 'CANCELLED' },
      { orderId: 'o1', createdAt: t1, note: sysNote, actorType: 'SYSTEM', fromStatus: 'PENDING_PAYMENT' },
    ]);
    expect(m.get('o1')).toEqual({ at: t1.toISOString(), note: sysNote, actorType: 'SYSTEM', overdue: true, reasonCode: null });
  });

  it('đơn chỉ có dòng ghi chú CANCELLED → CANCELLED (dữ liệu cũ, không có dòng huỷ thật): không vào Map, không lấy chữ ghi chú làm lý do', async () => {
    const m = await run([{ orderId: 'o1', createdAt: t2, note: 'Đã xử lý', actorType: 'ADMIN', fromStatus: 'CANCELLED' }]);
    expect(m.has('o1')).toBe(false);
    expect(m.size).toBe(0);
  });

  it('khách tự huỷ không bị ảnh hưởng; dòng ghi chú của đơn khác không chen vào', async () => {
    const m = await run(
      [
        { orderId: 'o2', createdAt: t2, note: 'Đã xử lý', actorType: 'ADMIN', fromStatus: 'CANCELLED' },
        { orderId: 'o1', createdAt: t1, note: 'Khách đổi ý', actorType: 'CUSTOMER', fromStatus: 'PENDING_PAYMENT' },
      ],
      ['o1', 'o2'],
    );
    expect(m.get('o1')).toEqual({ at: t1.toISOString(), note: 'Khách đổi ý', actorType: 'CUSTOMER', overdue: false, reasonCode: null });
    expect(m.has('o2')).toBe(false);
  });

  it('không có đơn huỷ trong trang thì không hỏi DB', async () => {
    const findMany = jest.fn();
    expect((await latestCancellations({ orderStatusHistory: { findMany } } as never, [])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('AdminService.listOrders — dòng đơn cho màn vận hành', () => {
  const created = new Date('2026-11-18T01:00:00Z');
  const rows = () => [
    {
      id: 'o1',
      code: 'TB1',
      type: 'RETAIL',
      status: 'PENDING_PAYMENT',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'UNPAID',
      total: 100_000,
      createdAt: created,
      autoCancelBlockedAt: null,
      guestPhone: '0901234567',
      guestTokenHash: 'tokenhash',
      guestIpHash: 'iphash',
      firstTouchSource: 'card-2612',
      items: [],
      customerRefunds: [],
      user: { id: 'u1', phone: null, fullName: null, zaloId: 'guest_h_x' },
    },
    {
      id: 'o2',
      code: 'TB2',
      type: 'RETAIL',
      status: 'CANCELLED',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'UNPAID',
      total: 50_000,
      createdAt: created,
      autoCancelBlockedAt: null,
      guestPhone: null,
      guestTokenHash: null,
      guestIpHash: null,
      items: [],
      customerRefunds: [],
      user: { id: 'u2', phone: '0912345678', fullName: 'Lan', zaloId: 'z2' },
    },
  ];
  const prismaFor = () => ({
    order: { findMany: jest.fn().mockResolvedValue(rows()), count: jest.fn().mockResolvedValue(2) },
    orderStatusHistory: {
      findMany: jest.fn().mockResolvedValue([
        { orderId: 'o2', createdAt: new Date('2026-11-19T01:00:00Z'), note: 'Tự huỷ: quá 24 giờ chưa thanh toán, gọi 0912345678', actorType: 'SYSTEM', fromStatus: 'PENDING_PAYMENT' },
      ]),
    },
    orderCustomerRefund: { findMany: jest.fn().mockResolvedValue([]) },
    storefront: { findFirst: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
  });
  type Row = { code: string; guestSource: string | null; paymentDeadline: string | null; cancellation: { note: string | null; overdue: boolean } | null; guestPhone: string | null; user: Record<string, unknown> | null } & Record<string, unknown>;
  const list = async (viewer: object) =>
    ((await mkAdmin(prismaFor()).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, viewer as never)) as unknown as { data: Row[] }).data;

  it('ADMIN: nguồn khách, hạn chuyển khoản (TTL 24 giờ), lý do huỷ; không trả băm khoá theo dõi/IP, không trả zaloId', async () => {
    const [o1, o2] = await list(ADMIN);
    expect(o1!.guestSource).toBe('guest');
    // Đơn cũ không có cột nguồn: null, màn đơn không hiện dòng nguồn.
    expect([o1!.entrySourceLabel, o2!.entrySourceLabel]).toEqual(['Thẻ in 2612', null]);
    expect(o1!.paymentDeadline).toBe('2026-11-19T01:00:00.000Z');
    expect(o1!.guestPhone).toBe('0901234567');
    expect(o1).not.toHaveProperty('guestTokenHash');
    expect(o1).not.toHaveProperty('guestIpHash');
    expect(o1!.user).toEqual({ id: 'u1', phone: null, fullName: null });
    expect(o2!.guestSource).toBeNull();
    expect(o2!.paymentDeadline).toBeNull();
    expect(o2!.cancellation).toEqual({ at: '2026-11-19T01:00:00.000Z', note: 'Tự huỷ: quá 24 giờ chưa thanh toán, gọi 0912345678', actorType: 'SYSTEM', overdue: true, reasonCode: null });
  });

  it('đơn huỷ chỉ có dòng ghi chú CANCELLED → CANCELLED: cancellation = null, danh sách không lỗi', async () => {
    const prisma = prismaFor();
    prisma.orderStatusHistory.findMany.mockResolvedValue([
      { orderId: 'o2', createdAt: new Date('2026-11-20T01:00:00Z'), note: 'Đã xử lý', actorType: 'ADMIN', fromStatus: 'CANCELLED' },
    ]);
    const data = ((await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ADMIN as never)) as unknown as { data: Row[] }).data;
    expect(data[1]!.cancellation).toBeNull();
  });

  it('Kế toán (bị che SĐT): SĐT vãng lai và SĐT trong lý do huỷ đều bị che', async () => {
    const [o1, o2] = await list(KE_TOAN);
    expect(o1!.guestPhone).not.toBe('0901234567');
    expect(o1!.guestPhone).toMatch(/567$/);
    expect(o2!.cancellation!.note).not.toContain('0912345678');
  });
});

describe('AdminService.orderOpsCounts — KPI đầu tab Đơn hàng', () => {
  const run = async (f: Record<string, unknown>, viewer: object = ADMIN) => {
    const count = jest.fn().mockResolvedValueOnce(9).mockResolvedValueOnce(4).mockResolvedValueOnce(3).mockResolvedValueOnce(1).mockResolvedValueOnce(6).mockResolvedValueOnce(2);
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'c1' }]);
    const groupBy = jest.fn().mockResolvedValue([
      { firstTouchSource: null, _count: { id: 7 } },
      { firstTouchSource: 'card-2612', _count: { id: 2 } },
    ]);
    const prisma = { order: { count, groupBy }, storefront: { findFirst: jest.fn(), findMany: jest.fn() }, $queryRaw };
    const now = new Date('2026-11-19T12:00:00Z');
    const r = await mkAdmin(prisma, 24).orderOpsCounts(f as never, viewer as never, now);
    return { r, where: (i: number) => count.mock.calls[i][0].where, $queryRaw, groupBy };
  };

  it('số đơn theo nguồn: giữ trạng thái và ô vãng lai đang chọn, bỏ chính bộ lọc nguồn; các ô KPI khác vẫn theo nguồn', async () => {
    const { r, where, groupBy } = await run({ entrySource: 'shopee', guest: 'web', status: 'CONFIRMED' });
    expect(groupBy.mock.calls[0][0]).toMatchObject({ by: ['firstTouchSource'], where: { AND: [{ status: 'CONFIRMED' }, GUEST_WEB_ORDER_WHERE] } });
    expect(where(0)).toEqual({ AND: [{ status: 'CONFIRMED' }, GUEST_WEB_ORDER_WHERE, { firstTouchSource: 'shopee' }] });
    expect(r.entrySources).toEqual([
      { value: '_none', label: 'Không rõ nguồn', count: 7 },
      { value: 'card-2612', label: 'Thẻ in 2612', count: 2 },
    ]);
  });

  it('lọc _none: đơn không có nguồn (kể cả đơn đặt trước khi có cột)', async () => {
    const { where } = await run({ entrySource: '_none' });
    expect(where(0)).toEqual({ AND: [GUEST_WEB_ORDER_WHERE, { firstTouchSource: null }] });
  });

  it('trả 5 số + TTL; mỗi số đúng where của ô đó', async () => {
    const { r, where, $queryRaw } = await run({});
    expect(r).toEqual({ guestWeb: 9, guestWebUnmerged: 4, bankTransferPending: 3, bankTransferOverdue: 1, overdueCancelled: 6, overdueCancelledCapped: false, stuckOrders: 2, stuckDays: 3, ttlHours: 24, flashOrders: null, entrySources: expect.any(Array) });
    expect(where(0)).toEqual(GUEST_WEB_ORDER_WHERE);
    expect(where(1)).toEqual({ AND: [GUEST_WEB_ORDER_WHERE, { user: { phone: null, zaloId: { startsWith: 'guest_' } } }] });
    expect(where(2)).toEqual({ AND: [{}, BANK_TRANSFER_TO_CONFIRM_WHERE] });
    // Cùng điều kiện với cron tự huỷ: đơn còn trong 48 giờ giữ khoản Pancake đã báo mà chưa gắn được (Kế toán đang đối chiếu) chưa quá hạn,
    // nếu không nhân viên thấy "quá hạn" có thể huỷ tay một đơn khách đã trả tiền.
    const hold = new Date('2026-11-17T12:00:00Z');
    expect(where(3)).toEqual({
      AND: [
        {},
        BANK_TRANSFER_TO_CONFIRM_WHERE,
        { createdAt: { lt: new Date('2026-11-18T12:00:00Z') }, autoCancelBlockedAt: null },
        { OR: [{ paymentUnlinkedAt: null }, { paymentUnlinkedFirstAt: { lt: hold } }, { paymentUnlinkedFirstAt: null, paymentUnlinkedAt: { lt: hold } }] },
      ],
    });
    expect(where(4)).toEqual({ AND: [BANK_TRANSFER_OVERDUE_CANCELLED_WHERE, { id: { in: ['c1'] } }] });
    expect(where(5)).toEqual({ AND: [STUCK_ORDER_WHERE, { id: { in: ['c1'] } }] });
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('số vãng lai đếm theo trạng thái + hàng đợi đang chọn (bấm ô giữ chúng); số CK và tự huỷ bỏ chúng nhưng tính trong đơn vãng lai khi đang lọc', async () => {
    const { where } = await run({ guest: 'web', queue: 'bank_transfer_to_confirm', status: 'PENDING_PAYMENT', kind: 'retail' });
    const kind = { type: 'RETAIL', placedForCustomer: false, storefrontId: null, referrerUserId: null };
    expect(where(0)).toEqual({ AND: [{ status: 'PENDING_PAYMENT' }, kind, BANK_TRANSFER_TO_CONFIRM_WHERE, GUEST_WEB_ORDER_WHERE] });
    expect(where(2)).toEqual({ AND: [{ AND: [kind, GUEST_WEB_ORDER_WHERE] }, BANK_TRANSFER_TO_CONFIRM_WHERE] });
    expect(where(4)).toEqual({ AND: [kind, BANK_TRANSFER_OVERDUE_CANCELLED_WHERE, { id: { in: ['c1'] } }, GUEST_WEB_ORDER_WHERE] });
  });

  it('tập id tự huỷ quá hạn chạm trần: ô báo overdueCancelledCapped để web ghi "20.000+", và ghi cảnh báo vận hành', async () => {
    const count = jest.fn().mockResolvedValue(OVERDUE_CANCELLED_ID_CAP);
    const rows = Array.from({ length: OVERDUE_CANCELLED_ID_CAP + 1 }, (_, i) => ({ id: `o${i}` }));
    const prisma = { order: { count, groupBy: jest.fn().mockResolvedValue([]) }, storefront: { findFirst: jest.fn() }, $queryRaw: jest.fn().mockResolvedValue(rows) };
    const admin = mkAdmin(prisma, 24);
    const warn = jest.spyOn((admin as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    const r = await admin.orderOpsCounts({ from: '2026-01-01' }, ADMIN as never, new Date('2026-11-19T12:00:00Z'));
    expect(r.overdueCancelledCapped).toBe(true);
    expect(r.overdueCancelled).toBe(OVERDUE_CANCELLED_ID_CAP);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${OVERDUE_CANCELLED_ID_CAP}`));
  });

  it('TTL cấu hình 48 giờ: mốc quá hạn lùi 48 giờ và trả về để web ghi đúng nhãn', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const prisma = { order: { count, groupBy: jest.fn().mockResolvedValue([]) }, storefront: { findFirst: jest.fn() }, $queryRaw: jest.fn().mockResolvedValue([]) };
    const r = await mkAdmin(prisma, 48).orderOpsCounts({}, ADMIN as never, new Date('2026-11-19T12:00:00Z'));
    expect(r.ttlHours).toBe(48);
    expect(count.mock.calls[3][0].where.AND[2]).toEqual({ createdAt: { lt: new Date('2026-11-17T12:00:00Z') }, autoCancelBlockedAt: null });
  });
});

describe('Controller + DTO — guest và hàng đợi tự huỷ quá hạn', () => {
  const errs = async (cls: new () => object, q: object) => (await validate(plainToInstance(cls, q))).map((e) => e.property);

  it('guest chỉ nhận "web"; queue nhận bank_transfer_overdue_cancelled (danh sách, CSV, số đếm)', async () => {
    for (const cls of [ListOrdersQuery, ExportOrdersQuery, OrderStatusCountsQuery, OrderOpsCountsQuery]) {
      expect(await errs(cls, { guest: 'web', queue: 'bank_transfer_overdue_cancelled' })).toEqual([]);
      expect(await errs(cls, { queue: 'stuck' })).toEqual([]);
      expect(await errs(cls, { guest: 'zalo' })).toEqual(['guest']);
      expect(await errs(cls, { queue: 'overdue' })).toEqual(['queue']);
    }
  });

  it('entrySource nhận mã nguồn hoặc _none, chặn giá trị lạ (danh sách, CSV, số đếm)', async () => {
    for (const cls of [ListOrdersQuery, ExportOrdersQuery, OrderStatusCountsQuery, OrderOpsCountsQuery]) {
      for (const ok of ['shopee', 'card-2612', '_none']) expect(await errs(cls, { entrySource: ok })).toEqual([]);
      for (const bad of ['', '_all', "a' OR 1=1", 'a\u0000', 'x'.repeat(41), ['shopee', 'fb'], { not: null }]) {
        expect(await errs(cls, { entrySource: bad })).toEqual(['entrySource']);
      }
    }
  });

  it('GET orders chuyển entrySource xuống listOrders', async () => {
    const listOrders = jest.fn().mockResolvedValue({});
    const ctl = new AdminController({ listOrders } as never, {} as never);
    await ctl.orders(Object.assign(new ListOrdersQuery(), { entrySource: '_none' }), { sub: 'a', role: 'ADMIN' } as never);
    expect(listOrders.mock.calls[0][10]).toEqual(expect.objectContaining({ entrySource: '_none' }));
  });

  it('GET orders chuyển guest xuống listOrders', async () => {
    const listOrders = jest.fn().mockResolvedValue({});
    const ctl = new AdminController({ listOrders } as never, {} as never);
    await ctl.orders(Object.assign(new ListOrdersQuery(), { guest: 'web', queue: 'bank_transfer_overdue_cancelled' }), { sub: 'a', role: 'ADMIN' } as never);
    expect(listOrders.mock.calls[0][10]).toEqual(expect.objectContaining({ guest: 'web', queue: 'bank_transfer_overdue_cancelled' }));
  });

  it('GET orders/ops-counts cùng quyền với danh sách đơn, đi qua orderOpsCounts', async () => {
    expect(Reflect.getMetadata('path', AdminController.prototype.orderOpsCounts)).toBe('orders/ops-counts');
    expect(Reflect.getMetadata('staffPermissions', AdminController.prototype.orderOpsCounts)).toEqual(
      Reflect.getMetadata('staffPermissions', AdminController.prototype.orders),
    );
    const orderOpsCounts = jest.fn().mockResolvedValue({});
    const ctl = new AdminController({ orderOpsCounts } as never, {} as never);
    const viewer = { sub: 's', role: 'STAFF', staffPermissions: ['KE_TOAN'] };
    await ctl.orderOpsCounts(Object.assign(new OrderOpsCountsQuery(), { guest: 'web', status: 'CANCELLED' }), viewer as never);
    expect(orderOpsCounts).toHaveBeenCalledWith(expect.objectContaining({ guest: 'web', status: 'CANCELLED' }), viewer);
    expect(await errs(OrderOpsCountsQuery, { status: 'NOPE' })).toEqual(['status']);
  });
});

describe('Bộ lọc "Đơn Giờ vàng" (W289, cờ admin.orders_flash_filter_enabled mặc định tắt)', () => {
  const errs = async (cls: new () => object, q: object) => (await validate(plainToInstance(cls, q))).map((e) => e.property);
  const mkPrisma = () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    return { findMany, count, prisma: { order: { findMany, count, groupBy: jest.fn().mockResolvedValue([]) }, storefront: { findFirst: jest.fn() }, $queryRaw: jest.fn().mockResolvedValue([]) } };
  };

  it('where: đơn có ít nhất một dòng mang flashSaleItemId, ghép AND với bộ lọc khác', () => {
    expect(FLASH_ORDER_WHERE).toEqual({ items: { some: { flashSaleItemId: { not: null } } } });
    expect(buildAdminOrderWhere({ flash: 'only' })).toEqual(FLASH_ORDER_WHERE);
    expect(buildAdminOrderWhere({ flash: 'only', status: 'CONFIRMED' })).toEqual({ AND: [{ status: 'CONFIRMED' }, FLASH_ORDER_WHERE] });
    expect(buildAdminOrderWhere({})).toEqual({});
  });

  it('cờ TẮT: flash=only bị bỏ qua, danh sách giống hệt không có tham số', async () => {
    const { findMany, prisma } = mkPrisma();
    await mkAdmin(prisma, 24, false).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ADMIN as never, { flash: 'only' });
    expect(findMany.mock.calls[0][0].where).toEqual({});
  });

  it('cờ BẬT: flash=only lọc đơn Giờ vàng ở danh sách, và cùng bộ lọc cho số theo trạng thái', async () => {
    const { findMany, prisma } = mkPrisma();
    const groupBy = jest.fn().mockResolvedValue([]);
    const admin = mkAdmin({ ...prisma, order: { ...prisma.order, groupBy } }, 24, true);
    await admin.listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ADMIN as never, { flash: 'only' });
    expect(findMany.mock.calls[0][0].where).toEqual(FLASH_ORDER_WHERE);
    await admin.orderStatusCounts({ flash: 'only' } as never);
    expect(groupBy.mock.calls[0][0].where).toEqual(FLASH_ORDER_WHERE);
  });

  it('ops-counts: cờ tắt → flashOrders null, không thêm câu đếm; cờ bật → đếm đơn Giờ vàng theo bộ lọc khác, bỏ chính flash', async () => {
    const off = mkPrisma();
    const rOff = await mkAdmin(off.prisma, 24, false).orderOpsCounts({ flash: 'only' } as never, ADMIN as never, new Date('2026-11-19T12:00:00Z'));
    expect(rOff.flashOrders).toBeNull();
    expect(off.count).toHaveBeenCalledTimes(6);
    const on = mkPrisma();
    on.count.mockResolvedValue(7);
    const rOn = await mkAdmin(on.prisma, 24, true).orderOpsCounts({ status: 'CONFIRMED', flash: 'only' } as never, ADMIN as never, new Date('2026-11-19T12:00:00Z'));
    expect(rOn.flashOrders).toBe(7);
    expect(on.count).toHaveBeenCalledTimes(7);
    const noStatus = mkPrisma();
    noStatus.count.mockResolvedValue(7);
    await mkAdmin(noStatus.prisma, 24, true).orderOpsCounts({ flash: 'only' } as never, ADMIN as never, new Date('2026-11-19T12:00:00Z'));
    expect(JSON.stringify((noStatus.count.mock.calls[6][0].where as { AND: unknown[] }).AND[0])).not.toContain('CONFIRMED');
    const flashWhere = on.count.mock.calls[6][0].where as { AND: unknown[] };
    expect(flashWhere.AND[1]).toEqual(FLASH_ORDER_WHERE);
    // Số đếm áp cả trạng thái đang chọn như danh sách (W295): chip CONFIRMED thì đếm đúng tập CONFIRMED, không phải mọi trạng thái.
    expect(JSON.stringify(flashWhere.AND[0])).toContain('CONFIRMED');
  });

  it('DTO: flash chỉ nhận "only" ở danh sách, CSV, số theo trạng thái và ops-counts', async () => {
    for (const cls of [ListOrdersQuery, ExportOrdersQuery, OrderStatusCountsQuery, OrderOpsCountsQuery]) {
      expect(await errs(cls, { flash: 'only' })).toEqual([]);
      expect(await errs(cls, { flash: 'all' })).toContain('flash');
    }
  });
});
