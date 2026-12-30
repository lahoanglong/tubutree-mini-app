import { ADMIN_LATE_PAYMENT_REF, announceBankRefund, recordLatePaymentRefund, recordOverpaymentRefund } from './refund-queue';
import { CustomerRefundsService } from './customer-refunds.service';
import { CustomerRefundsAdminController } from './customer-refunds-admin.controller';

const CALL = 'phải gọi khách hỏi tài khoản nhận';
const CHOOSE = 'chờ khách chọn nơi nhận';
const LIVE_GUEST = { phone: null, zaloId: 'guest_abc', mergedIntoId: null };
const CLAIMED = { phone: '0912345678', zaloId: 'z1', mergedIntoId: null };
const DELETED = { phone: null, zaloId: null, mergedIntoId: null };

describe('tin báo quản trị: khách tự chọn nơi nhận hay nhân viên phải gọi khách', () => {
  function setup(owner: object | Error = LIVE_GUEST) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderCustomerRefund: { findFirst: jest.fn().mockResolvedValue(null), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'adm1' }]),
        findUnique: owner instanceof Error ? jest.fn().mockRejectedValue(owner) : jest.fn().mockResolvedValue(owner),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const notify = jest.fn().mockResolvedValue(undefined);
    const ctx = { prisma, notifications: { notify, notifySafe: notify }, logger: { warn: jest.fn(), log: jest.fn() } } as never;
    const message = () => (notify.mock.calls.find(([id, code]) => id === 'adm1' && code === 'OPS_REFUND_ALERT')![2] as { message: string }).message;
    return { ctx, message };
  }
  const cancelled = (guestPhone: string | null) => ({ orderCode: 'TB100', kind: 'CANCEL' as const,amount: 680_000, userId: 'buyer1', guestPhone, bankName: null, bankAccountNo: null });
  const order = (guestPhone: string | null) =>
    ({
      id: 'o1', code: 'TB100', userId: 'buyer1', status: 'CANCELLED', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', total: 300_000,
      placedForCustomer: false, endCustomerKey: null, shippingAddress: {}, guestPhone,
    }) as never;

  it('huỷ đơn đã trả: khách có tài khoản tự chọn; khách không đăng nhập phải gọi, tin không lộ SĐT', async () => {
    const member = setup();
    await announceBankRefund(member.ctx, cancelled(null));
    expect(member.message()).toContain(CHOOSE);
    expect(member.message()).not.toContain('gọi khách');

    const guest = setup();
    await announceBankRefund(guest.ctx, cancelled('0987654321'));
    expect(guest.message()).toContain(CALL);
    expect(guest.message()).not.toContain(CHOOSE);
    expect(guest.message()).not.toContain('0987654321');
    expect(guest.message()).toContain('Hoàn tiền khách');
  });

  it('đơn vãng lai đã về tài khoản Zalo: khách tự chọn được, không cần gọi', async () => {
    const { ctx, message } = setup(CLAIMED);
    await announceBankRefund(ctx, cancelled('0987654321'));
    expect(message()).toContain(CHOOSE);
  });

  it('đơn vãng lai đã về một tài khoản rồi tài khoản bị xoá: không ai tự chọn được nữa, phải gọi', async () => {
    const { ctx, message } = setup(DELETED);
    await announceBankRefund(ctx, cancelled('0987654321'));
    expect(message()).toContain(CALL);
  });

  it('khách đã báo tài khoản: vẫn là câu cần chuyển khoản', async () => {
    const { ctx, message } = setup();
    await announceBankRefund(ctx, { ...cancelled('0987654321'), bankName: 'VCB', bankAccountNo: '0099887766' });
    expect(message()).toContain('cần chuyển khoản');
    expect(message()).not.toContain('gọi khách');
  });

  it('không tra được chủ đơn: nghiêng về gọi khách, không để khoản nằm im', async () => {
    const { ctx, message } = setup(new Error('db'));
    await announceBankRefund(ctx, cancelled('0987654321'));
    expect(message()).toContain(CALL);
  });

  it.each([
    ['0987654321', CALL],
    [null, CHOOSE],
  ])('tiền về muộn và tiền trả dư cũng tách hai loại (guestPhone %s)', async (guestPhone, want) => {
    const late = setup();
    await recordLatePaymentRefund(late.ctx, order(guestPhone), { amount: 1_000, source: 'ADMIN', refKey: ADMIN_LATE_PAYMENT_REF });
    expect(late.message()).toContain(want);
    const over = setup();
    await recordOverpaymentRefund(over.ctx, order(guestPhone), { amount: 1_000, source: 'ZALOPAY', refKey: 't1' });
    expect(over.message()).toContain(want);
  });

  it.each([
    ['RETURN', ' kể từ khi nhận lại và kiểm tra hàng'],
    ['CANCEL', ''],
    ['LATE_PAYMENT', ''],
    ['OVERPAYMENT', ''],
  ] as const)('tin khách khi chọn ngân hàng, khoản %s: mốc tính 7 ngày "%s"', async (kind, note) => {
    const { ctx } = setup();
    const notifySafe = jest.fn().mockResolvedValue(undefined);
    (ctx as unknown as { notifications: { notifySafe: jest.Mock } }).notifications.notifySafe = notifySafe;
    await announceBankRefund(ctx, { ...cancelled(null), kind, bankName: 'VCB', bankAccountNo: '0099887766' });
    expect(notifySafe).toHaveBeenCalledWith('buyer1', 'REFUND_BANK_REQUESTED', expect.objectContaining({ since_note: note }), undefined, 'order=TB100');
  });
});

describe('CustomerRefundsService.list: khoản phải gọi khách (mustCall)', () => {
  it('khách vãng lai còn sống và khách cuối không có tài khoản thì phải gọi; các khoản khác thì không', async () => {
    const base = { orderId: 'o1', claimedBy: null, completedBy: null, kind: 'CANCEL', refKey: '', adminNote: null, method: 'MANUAL_TRANSFER', status: 'PENDING', bankAccountNo: null };
    const rows = [
      { id: 'guest', userId: 'g', phone: '0987654321' },
      { id: 'claimed', userId: 'z', phone: '0987654321' },
      { id: 'deleted', userId: 'd', phone: '0987654321' },
      { id: 'end', userId: null, phone: '0911222333', kind: 'END_CUSTOMER' },
      { id: 'member', userId: 'm', phone: null },
      { id: 'hasBank', userId: 'g', phone: '0987654321', bankAccountNo: '0099' },
      { id: 'done', userId: 'g', phone: '0987654321', status: 'COMPLETED' },
      { id: 'unverified', userId: 'g', phone: '0987654321', status: 'UNVERIFIED' },
    ].map((r) => ({ ...base, ...r }));
    const owners = [
      { id: 'g', ...LIVE_GUEST },
      { id: 'z', ...CLAIMED },
      { id: 'd', ...DELETED },
      { id: 'm', phone: null, zaloId: 'm1', mergedIntoId: null },
    ];
    const prisma = {
      orderCustomerRefund: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length) },
      order: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn(async (a: { select: Record<string, unknown> }) => ('zaloId' in a.select ? owners : [])) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    const res = await new CustomerRefundsService(prisma as never).list('OPEN', 1, 20);
    expect((res.data as unknown as { id: string; mustCall: boolean }[]).map((r) => [r.id, r.mustCall])).toEqual([
      ['guest', true], ['claimed', false], ['deleted', true], ['end', true], ['member', false], ['hasBank', false], ['done', false], ['unverified', false],
    ]);
  });
});

describe('nhờ ai gọi khách: người xử lý hoàn tiền không được xem SĐT', () => {
  it('callContacts trả tên nhân viên CSKH đang làm, không đọc SĐT', async () => {
    const findMany = jest.fn().mockResolvedValue([{ fullName: ' Lan ' }, { fullName: null }, { fullName: 'Mai' }]);
    expect(await new CustomerRefundsService({ user: { findMany } } as never).callContacts()).toEqual(['Lan', 'Mai']);
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { role: 'STAFF', isBlocked: false, staffPermissions: { has: 'CSKH' } }, select: { fullName: true } });
  });

  const row = { id: 'r1', phone: '0911222333', adminNote: null, mustCall: true };
  const keToan = { sub: 's1', role: 'STAFF', staffPermissions: ['KE_TOAN'] } as never;
  const both = { sub: 's2', role: 'STAFF', staffPermissions: ['KE_TOAN', 'CSKH'] } as never;
  const build = (mustCall: boolean) => {
    const refunds = { list: jest.fn().mockResolvedValue({ data: [{ ...row, mustCall }], meta: { total: 1 } }), callContacts: jest.fn().mockResolvedValue(['Lan', 'Mai']) };
    return { refunds, ctl: new CustomerRefundsAdminController(refunds as never) };
  };

  it('danh sách của người bị che SĐT kèm tên để nhờ, SĐT vẫn bị che; người thấy SĐT thì không cần', async () => {
    const { ctl } = build(true);
    const res = (await ctl.list({ page: 1, limit: 20 } as never, keToan)) as unknown as { callContacts?: string[]; data: { phone: string }[] };
    expect(res.callContacts).toEqual(['Lan', 'Mai']);
    expect(res.data[0]!.phone).toBe('*******333');
    expect(await ctl.list({ page: 1, limit: 20 } as never, both)).not.toHaveProperty('callContacts');
  });

  it('không có khoản nào phải gọi thì không tra tên nhân viên', async () => {
    const { ctl, refunds } = build(false);
    expect(await ctl.list({ page: 1, limit: 20 } as never, keToan)).not.toHaveProperty('callContacts');
    expect(refunds.callContacts).not.toHaveBeenCalled();
  });
});
