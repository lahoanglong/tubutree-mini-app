import { ImageRegistryStale } from '../catalog/image-registry-stale';
import { BadRequestException } from '@nestjs/common';
import { ORDER_CODE_ALPHABET, SHORT_ORDER_CODE_RE } from '@tubutree/shared-types';
import { ACCOUNT_DELETION_BLOCKED, AccountDeletionService, containsPhone, type DeletionBlocker, type PartnerStoreBlockersPort } from './account-deletion.service';
import type { PrismaService } from '../../prisma/prisma.service';

function build(partnerBlockers: string[]) {
  const calls: string[] = [];
  const empty = { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) };
  const tx = {
    $queryRaw: jest.fn().mockImplementation((strings: TemplateStringsArray) => {
      calls.push(`raw:${strings[0]!.trim().split(' ').slice(0, 4).join(' ')}`);
      return Promise.resolve([{ id: 'req-1' }]);
    }),
    accountDeletionRequest: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'req-1', userId: 'u1', status: 'PENDING' }),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', role: 'DEALER', walletBalance: 0, pointsConvertedBalance: 0, cashbackPending: 0 }), update: jest.fn() },
    order: empty,
    payout: empty,
    returnRequest: empty,
    orderCustomerRefund: empty,
    subscription: empty,
    commission: empty,
    cashbackTransaction: empty,
    dealerCreditLedger: empty,
    wasteRequest: empty,
    wasteUserFlags: empty,
  };
  const prisma = { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)) };
  const port: PartnerStoreBlockersPort = {
    settlementConfig: jest.fn().mockResolvedValue({}),
    lockOwnerStores: jest.fn().mockImplementation(() => {
      calls.push('lockOwnerStores');
      return Promise.resolve();
    }),
    ownerPartnerBlockers: jest.fn().mockResolvedValue(partnerBlockers),
  };
  const anonymize = jest.spyOn(AccountDeletionService.prototype as never, 'anonymize' as never).mockResolvedValue(undefined as never);
  return { svc: new AccountDeletionService(prisma as unknown as PrismaService, port), tx, port, calls, anonymize };
}

describe('AccountDeletionService — gian hàng đối tác của chủ', () => {
  afterEach(() => jest.restoreAllMocks());

  it('gian hàng đối tác còn vướng: từ chối bằng ACCOUNT_DELETION_BLOCKED, không ẩn danh', async () => {
    const { svc, anonymize } = build(['1 đơn tự giao chưa xong', '2 khoản chờ đối soát']);
    const err = await svc.process('req-1', 'admin-1').then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    const body = (err as BadRequestException).getResponse() as { code: string; blockers: { code: string; message: string }[] };
    expect(body.code).toBe(ACCOUNT_DELETION_BLOCKED);
    expect(body.blockers).toEqual([{ code: 'PARTNER_STORE_OPEN', message: 'gian hàng đối tác còn vướng: 1 đơn tự giao chưa xong; 2 khoản chờ đối soát' }]);
    expect(anonymize).not.toHaveBeenCalled();
  });

  it('còn Điểm Xanh quy đổi: câu báo chặn xoá tài khoản có dấu chấm nghìn', async () => {
    const { svc, tx } = build([]);
    (tx.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', role: 'CUSTOMER', walletBalance: 0, pointsConvertedBalance: 7000, cashbackPending: 0 });
    const err = await svc.process('req-1', 'admin-1').then(() => null, (e: unknown) => e);
    const body = (err as BadRequestException).getResponse() as { blockers: { code: string; message: string }[] };
    expect(body.blockers).toContainEqual({ code: 'CONVERTED_POINTS', message: 'còn 7.000 Điểm Xanh không hết hạn chưa dùng' });
  });

  it('không vướng mắc: ẩn danh; khoá tư vấn chủ và phiếu đi trước khoá dòng gian hàng', async () => {
    const { svc, calls, anonymize } = build([]);
    await expect(svc.process('req-1', 'admin-1')).resolves.toMatchObject({ alreadyProcessed: false });
    expect(anonymize).toHaveBeenCalledTimes(1);
    const storefrontLock = calls.findIndex((c) => c.includes('FROM "storefronts"') || c === 'raw:SELECT "id" FROM "storefronts"');
    expect(calls.indexOf('lockOwnerStores')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('lockOwnerStores')).toBeLessThan(storefrontLock);
  });

  it('xử lý xong: cắt bộ nhớ đệm phiên của chủ; bị từ chối thì không', async () => {
    const sessions = { invalidate: jest.fn() };
    const ok = build([]);
    await new AccountDeletionService(
      { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(ok.tx)) } as unknown as PrismaService,
      ok.port,
      sessions as never,
    ).process('req-1', 'admin-1');
    expect(sessions.invalidate).toHaveBeenCalledWith('u1');
    sessions.invalidate.mockClear();
    const blocked = build(['1 đơn tự giao chưa xong']);
    await new AccountDeletionService(
      { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(blocked.tx)) } as unknown as PrismaService,
      blocked.port,
      sessions as never,
    )
      .process('req-1', 'admin-1')
      .catch(() => undefined);
    expect(sessions.invalidate).not.toHaveBeenCalled();
  });

  it('xử lý xong: đánh dấu danh sách ảnh của /img cũ (ảnh gian hàng của chủ bị gỡ); bị từ chối hoặc đã xử lý rồi thì không', async () => {
    const stale = new ImageRegistryStale();
    const mk = (b: ReturnType<typeof build>) =>
      new AccountDeletionService(
        { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(b.tx)) } as unknown as PrismaService,
        b.port,
        undefined,
        undefined,
        stale,
      );
    const blocked = build(['1 đơn tự giao chưa xong']);
    await mk(blocked).process('req-1', 'admin-1').catch(() => undefined);
    expect(stale.isStale()).toBe(false);
    await mk(build([])).process('req-1', 'admin-1');
    expect(stale.isStale()).toBe(true);
  });

  it('không có cổng đối tác (không nối MerchantModule): bỏ qua kiểm gian hàng như trước', async () => {
    const { tx } = build(['x']);
    const prisma = { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)) };
    const svc = new AccountDeletionService(prisma as unknown as PrismaService);
    await expect(svc.process('req-1', 'admin-1')).resolves.toMatchObject({ alreadyProcessed: false });
  });
});

describe('waste blockers (spec 11.1, 14.4)', () => {
  afterEach(() => jest.restoreAllMocks());

  async function blockersFor(overrides: Record<string, unknown>) {
    const { svc, tx } = build([]);
    Object.assign(tx, overrides);
    const err = await svc.process('req-1', 'admin-1').then(() => null, (e: unknown) => e);
    return { blockers: err ? ((err as BadRequestException).getResponse() as { blockers: DeletionBlocker[] }).blockers : [], tx };
  }

  it('an OPEN/IN_TRANSIT/RECEIVED request blocks with WASTE_REQUEST_OPEN', async () => {
    const { blockers, tx } = await blockersFor({ wasteRequest: { groupBy: jest.fn().mockResolvedValue([{ userId: 'u1', _count: { _all: 2 } }]) } });
    expect(blockers).toContainEqual({ code: 'WASTE_REQUEST_OPEN', message: 'còn 2 yêu cầu Đổi rác chưa xong (đang chờ mang tới, đang gửi hoặc đang chờ đếm)' });
    expect(tx.wasteRequest.groupBy).toHaveBeenCalledWith({ by: ['userId'], where: { userId: { in: ['u1'] }, status: { in: ['OPEN', 'IN_TRANSIT', 'RECEIVED'] } }, _count: { _all: true } });
  });
  it.each([['blockedAt', { blockedAt: new Date(), shipLockedAt: null }], ['shipLockedAt', { blockedAt: null, shipLockedAt: new Date() }]])('%s blocks with WASTE_UNDER_REVIEW', async (_n, flags) => {
    const { blockers, tx } = await blockersFor({ wasteUserFlags: { findMany: jest.fn().mockResolvedValue([{ userId: 'u1', ...flags }]) } });
    expect(blockers).toContainEqual({ code: 'WASTE_UNDER_REVIEW', message: 'Tài khoản đang được Tubu xem xét, liên hệ CSKH' });
    expect(tx.wasteUserFlags.findMany).toHaveBeenCalledWith({ where: { userId: { in: ['u1'] }, OR: [{ blockedAt: { not: null } }, { shipLockedAt: { not: null } }] }, select: { userId: true } });
  });
  it('no waste rows -> no waste blocker', async () => {
    const { blockers } = await blockersFor({});
    expect(blockers).toEqual([]);
  });
});

describe('AccountDeletionService.anonymize — chat CSKH', () => {
  afterEach(() => jest.restoreAllMocks());

  it('xoá tin, lần chuyển và hội thoại của người đó, tin và lần chuyển đi trước hội thoại', async () => {
    const order: string[] = [];
    const del = (name: string) => jest.fn().mockImplementation(() => { order.push(name); return Promise.resolve({ count: 1 }); });
    const noop = jest.fn().mockResolvedValue({ count: 0 });
    const tx: any = {
      user: { update: jest.fn(), updateMany: noop, findUnique: jest.fn().mockResolvedValue({ referralCode: 'ABC123' }) },
      referralTouch: { updateMany: noop },
      address: { updateMany: noop },
      order: { updateMany: noop },
      orderStaffNote: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      mssOrderMirrorOutbox: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      refreshToken: { updateMany: noop }, mssCartEvent: { findMany: jest.fn().mockResolvedValue([]), createMany: noop, deleteMany: noop },
      dealerApplication: { updateMany: noop },
      b2bInquiry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      storefront: { updateMany: noop },
      orderFlowerProof: { deleteMany: noop }, subscription: { updateMany: noop },
      $executeRaw: jest.fn().mockResolvedValue(0),
      supportConversation: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', code: 'K7Q2' }), delete: del('conversation') },
      supportRetiredCode: { upsert: jest.fn().mockImplementation(() => { order.push('retired'); return Promise.resolve({}); }) },
      supportMessage: { deleteMany: del('messages') },
      supportForward: { deleteMany: del('forwards') },
      articleComment: { updateMany: noop }, articleCommentLike: { deleteMany: noop }, articleCommentReport: { deleteMany: noop },
    };
    const svc = new AccountDeletionService({} as unknown as PrismaService);
    await (svc as any).anonymize(tx, 'u1', 'req-1', new Date());
    expect(tx.orderStaffNote.deleteMany).toHaveBeenCalledWith({ where: { order: { userId: 'u1' } } });
    expect(tx.mssOrderMirrorOutbox.updateMany).toHaveBeenCalledWith({ where: { order: { userId: 'u1' } }, data: { syncedBodyHash: null } });
    // Yêu cầu quà doanh nghiệp: dòng ở lại để đếm, SĐT và tên công ty thì không.
    expect(tx.b2bInquiry.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: expect.objectContaining({ phone: '', companyName: expect.not.stringContaining('Công ty') }) });
    expect(tx.supportMessage.deleteMany).toHaveBeenCalledWith({ where: { conversationId: 'c1' } });
    expect(tx.supportForward.deleteMany).toHaveBeenCalledWith({ where: { conversationId: 'c1' } });
    expect(tx.supportConversation.delete).toHaveBeenCalledWith({ where: { id: 'c1' } });
    // Gian hàng trống đã bị admin GỠ CHỦ (không chủ, slug = mã giới thiệu CŨ của người này) cũng được ẩn danh; mã đọc TRƯỚC khi bị thay bằng mã xoá.
    expect(tx.storefront.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { OR: [{ ownerUserId: 'u1' }, { ownerUserId: null, slug: { equals: 'ABC123', mode: 'insensitive' } }] } }),
    );
    expect(order.indexOf('conversation')).toBe(3);
    expect(tx.supportRetiredCode.upsert).toHaveBeenCalledWith({ where: { code: 'K7Q2' }, create: { code: 'K7Q2' }, update: {} });
    // W75-01: dòng bí danh giữ khoá đăng nhập Email của tài khoản đã gắn Zalo cũng nhả khoá, để hộp thư đăng ký lại được.
    expect(tx.user.updateMany).toHaveBeenCalledWith({ where: { mergedIntoId: 'u1', zaloId: { startsWith: 'email_' } }, data: { zaloId: null } });
  });

  it('mã hội thoại bị xoá được giữ chỗ trong cùng giao dịch, trước khi xoá hội thoại', async () => {
    const order: string[] = [];
    const noop = jest.fn().mockResolvedValue({ count: 0 });
    const tx: any = {
      user: { update: jest.fn(), updateMany: noop, findUnique: jest.fn().mockResolvedValue({ referralCode: 'ABC123' }) }, referralTouch: { updateMany: noop }, address: { updateMany: noop }, order: { updateMany: noop }, orderStaffNote: { deleteMany: noop }, mssOrderMirrorOutbox: { updateMany: noop },
      refreshToken: { updateMany: noop }, mssCartEvent: { findMany: jest.fn().mockResolvedValue([]), createMany: noop, deleteMany: noop }, dealerApplication: { updateMany: noop }, b2bInquiry: { updateMany: noop }, storefront: { updateMany: noop },
      orderFlowerProof: { deleteMany: noop }, subscription: { updateMany: noop },
      $executeRaw: jest.fn().mockResolvedValue(0),
      supportConversation: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', code: 'K7Q2' }), delete: jest.fn().mockImplementation(() => { order.push('conversation'); return Promise.resolve({}); }) },
      supportRetiredCode: { upsert: jest.fn().mockImplementation(() => { order.push('retired'); return Promise.resolve({}); }) },
      supportMessage: { deleteMany: jest.fn() }, supportForward: { deleteMany: jest.fn() },
      articleComment: { updateMany: noop }, articleCommentLike: { deleteMany: noop }, articleCommentReport: { deleteMany: noop },
    };
    await (new AccountDeletionService({} as unknown as PrismaService) as any).anonymize(tx, 'u1', 'req-1', new Date());
    expect(order).toEqual(['retired', 'conversation']);
  });

  it('khách chưa từng chat: không có gì để xoá, không lỗi', async () => {
    const noop = jest.fn().mockResolvedValue({ count: 0 });
    const tx: any = {
      user: { update: jest.fn(), updateMany: noop, findUnique: jest.fn().mockResolvedValue({ referralCode: 'ABC123' }) }, referralTouch: { updateMany: noop }, address: { updateMany: noop }, order: { updateMany: noop }, orderStaffNote: { deleteMany: noop }, mssOrderMirrorOutbox: { updateMany: noop },
      refreshToken: { updateMany: noop }, mssCartEvent: { findMany: jest.fn().mockResolvedValue([]), createMany: noop, deleteMany: noop }, dealerApplication: { updateMany: noop }, b2bInquiry: { updateMany: noop }, storefront: { updateMany: noop },
      orderFlowerProof: { deleteMany: noop }, subscription: { updateMany: noop },
      $executeRaw: jest.fn().mockResolvedValue(0),
      supportConversation: { findUnique: jest.fn().mockResolvedValue(null), delete: jest.fn() },
      supportRetiredCode: { upsert: jest.fn() },
      supportMessage: { deleteMany: jest.fn() }, supportForward: { deleteMany: jest.fn() },
      articleComment: { updateMany: noop }, articleCommentLike: { deleteMany: noop }, articleCommentReport: { deleteMany: noop },
    };
    const svc = new AccountDeletionService({} as unknown as PrismaService);
    await expect((svc as any).anonymize(tx, 'u1', 'req-1', new Date())).resolves.toBeUndefined();
    expect(tx.supportConversation.delete).not.toHaveBeenCalled();
  });
});

describe('AccountDeletionService — Ví còn tiền: khách đã đồng ý bỏ số dư', () => {
  afterEach(() => jest.restoreAllMocks());

  function withWallet(balance: number, forfeit: number | null) {
    const ctx = build([]);
    const { tx } = ctx;
    (tx.accountDeletionRequest.findUniqueOrThrow as jest.Mock).mockResolvedValue({
      id: 'req-1',
      userId: 'u1',
      status: 'PENDING',
      walletForfeitAmount: forfeit,
      walletForfeitConsentAt: forfeit === null ? null : new Date('2026-10-25T01:00:00Z'),
    });
    (tx.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', role: 'CUSTOMER', walletBalance: balance, pointsConvertedBalance: 0, cashbackPending: 0 });
    (tx.$queryRaw as jest.Mock).mockResolvedValue([{ id: 'req-1', walletBalance: balance }]);
    const extra = tx as unknown as Record<string, unknown>;
    extra.walletTransaction = { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'wt1' }) };
    extra.userAdminEvent = { create: jest.fn() };
    (tx.user.update as jest.Mock).mockResolvedValue({ walletBalance: 0 });
    return { ...ctx, extra };
  }
  const blockersOf = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    return ((err as BadRequestException).getResponse() as { blockers: DeletionBlocker[] }).blockers;
  };

  it('chưa có đồng ý (yêu cầu cũ) → chặn, nhắc khách gửi lại và đồng ý, không trừ Ví', async () => {
    const { svc, anonymize, extra } = withWallet(20_000, null);
    const blockers = await blockersOf(svc.process('req-1', 'admin-1'));
    expect(blockers).toEqual([{ code: 'WALLET_BALANCE', message: expect.stringContaining('chưa đồng ý bỏ số dư') }]);
    expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
    expect(anonymize).not.toHaveBeenCalled();
  });

  it('số dư đã đổi so với số khách đồng ý → chặn, nêu cả hai số', async () => {
    const { svc, anonymize } = withWallet(30_000, 20_000);
    const blockers = await blockersOf(svc.process('req-1', 'admin-1'));
    expect(blockers[0]?.message).toBe('Ví Tubu đã đổi từ 20.000đ (số khách đồng ý bỏ) thành 30.000đ, khách cần xác nhận lại khi gửi yêu cầu xoá');
    expect(anonymize).not.toHaveBeenCalled();
  });

  it('đúng số khách đồng ý → trừ Ví về 0 bằng một dòng ADJUST có lý do, ghi sổ việc admin, rồi ẩn danh', async () => {
    const { svc, anonymize, extra } = withWallet(20_000, 20_000);
    await svc.process('req-1', 'admin-1');
    const create = (extra.walletTransaction as { create: jest.Mock }).create;
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0].data).toMatchObject({
      userId: 'u1',
      delta: -20_000,
      type: 'ADJUST',
      refType: 'ACCOUNT_DELETION',
      refId: 'req-1',
      reason: expect.stringContaining('khách đã đồng ý bỏ số dư Ví 20.000đ'),
    });
    expect((extra.userAdminEvent as { create: jest.Mock }).create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', kind: 'WALLET_FORFEIT', fromValue: '20000', toValue: '0', actorId: 'admin-1' }),
    });
    expect(anonymize).toHaveBeenCalled();
  });

  describe('admin xoá dù còn tiền Ví (overrideWalletBalance)', () => {
    const reason = 'Khách đã thu hồi đồng ý trên Zalo, CSKH xác nhận';
    const ov = (expectedWalletBalance: number) => ({ reason, expectedWalletBalance });

    it('bỏ blocker Ví, trừ đúng số dư đọc dưới khoá, cùng kiểu dòng sổ ADJUST/ACCOUNT_DELETION, ghi dấu vết trên yêu cầu', async () => {
      const { svc, tx, anonymize, extra } = withWallet(20_000, null);
      await expect(svc.process('req-1', 'admin-1', undefined, ov(20000))).resolves.toMatchObject({ alreadyProcessed: false });
      const create = (extra.walletTransaction as { create: jest.Mock }).create;
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]![0].data).toMatchObject({
        userId: 'u1',
        delta: -20_000,
        type: 'ADJUST',
        refType: 'ACCOUNT_DELETION',
        refId: 'req-1',
        reason: expect.stringContaining(reason),
      });
      expect((tx.accountDeletionRequest as unknown as { update: jest.Mock }).update).toHaveBeenCalledWith({
        where: { id: 'req-1' },
        data: expect.objectContaining({
          walletOverrideBy: 'admin-1',
          walletOverrideAt: expect.any(Date),
          walletOverrideReason: reason,
          walletOverrideAmount: 20_000,
        }),
      });
      expect((extra.userAdminEvent as { create: jest.Mock }).create).toHaveBeenCalledWith({
        data: expect.objectContaining({ kind: 'WALLET_FORFEIT', fromValue: '20000', toValue: '0', actorId: 'admin-1', reason: expect.stringContaining(reason) }),
      });
      expect(anonymize).toHaveBeenCalled();
    });

    it('số tiền ghi lại là số dư lúc xử lý dù khác số khách từng đồng ý', async () => {
      const { svc, tx, extra } = withWallet(30_000, 20_000);
      await svc.process('req-1', 'admin-1', undefined, ov(30000));
      expect((extra.walletTransaction as { create: jest.Mock }).create.mock.calls[0]![0].data.delta).toBe(-30_000);
      expect((tx.accountDeletionRequest as unknown as { update: jest.Mock }).update.mock.calls[0]![0].data.walletOverrideAmount).toBe(30_000);
    });

    it('khách đã đồng ý đúng số dư mà vẫn gửi ghi đè → 400 chỉ dùng nút Xử lý, không trừ Ví', async () => {
      const { svc, anonymize, extra } = withWallet(20_000, 20_000);
      await expect(svc.process('req-1', 'admin-1', undefined, ov(20_000))).rejects.toThrow('Khách đã đồng ý bỏ số dư, dùng nút Xử lý.');
      expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
      expect(anonymize).not.toHaveBeenCalled();
    });

    it('số dư dưới khoá khác số admin đã xác nhận (Ví được cộng giữa chừng) → ACCOUNT_DELETION_BLOCKED, không trừ, không ẩn danh', async () => {
      const { svc, anonymize, extra } = withWallet(37_000, null);
      const blockers = await blockersOf(svc.process('req-1', 'admin-1', undefined, ov(30_000)));
      expect(blockers).toEqual([{ code: 'WALLET_BALANCE', message: 'Ví vừa đổi từ 30.000đ thành 37.000đ, tải lại và xác nhận lại' }]);
      expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
      expect(anonymize).not.toHaveBeenCalled();
    });

    it('chỉ bỏ blocker Ví: blocker khác vẫn chặn, không trừ Ví, không ẩn danh', async () => {
      const { svc, tx, anonymize, extra } = withWallet(20_000, null);
      (tx as unknown as { commission: unknown }).commission = { groupBy: jest.fn().mockResolvedValue([{ affiliateUserId: 'u1', _count: { _all: 1 } }]) };
      const blockers = await blockersOf(svc.process('req-1', 'admin-1', undefined, ov(20000)));
      expect(blockers.map((b) => b.code)).toEqual(['COMMISSION_UNPAID']);
      expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
      expect(anonymize).not.toHaveBeenCalled();
    });

    it('Ví âm không bỏ qua được', async () => {
      const { svc } = withWallet(-5_000, null);
      const blockers = await blockersOf(svc.process('req-1', 'admin-1', undefined, ov(5000)));
      expect(blockers.map((b) => b.code)).toEqual(['WALLET_BALANCE']);
      expect(blockers[0]?.message).toContain('Ví vừa đổi');
    });

    it('tài khoản ADMIN/STAFF vẫn vướng PRIVILEGED_ROLE', async () => {
      const { svc, tx } = withWallet(20_000, null);
      (tx.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', role: 'STAFF', walletBalance: 20_000, pointsConvertedBalance: 0, cashbackPending: 0 });
      const blockers = await blockersOf(svc.process('req-1', 'admin-1', undefined, ov(20000)));
      expect(blockers.map((b) => b.code)).toEqual(['PRIVILEGED_ROLE']);
    });

    it.each([
      ['thiếu', { reason: '', expectedWalletBalance: 20_000 }],
      ['toàn khoảng trắng', { reason: '          ', expectedWalletBalance: 20_000 }],
      ['ngắn', { reason: 'ngắn quá', expectedWalletBalance: 20_000 }],
      ['quá dài', { reason: 'a'.repeat(501), expectedWalletBalance: 20_000 }],
      ['chứa số điện thoại', { reason: 'gọi khách 0912 345 678 xác nhận', expectedWalletBalance: 20_000 }],
      ['chứa số điện thoại dạng liền', { reason: 'khách 0912345678 đồng ý qua điện thoại', expectedWalletBalance: 20_000 }],
      ['chứa số +84', { reason: 'khách +84 912 345 678 đồng ý', expectedWalletBalance: 20_000 }],
      ['chứa số 84 liền', { reason: 'khách 84912345678 đồng ý', expectedWalletBalance: 20_000 }],
      ['chứa số cách hai khoảng trắng', { reason: 'khách 0912  345 678 đồng ý', expectedWalletBalance: 20_000 }],
      ['chứa số điện thoại có dấu chấm', { reason: 'khách 0912.345.678 đồng ý qua điện thoại', expectedWalletBalance: 20_000 }],
      ['số dính liền chữ', { reason: 'Khach goi sdt0912345678 xin huy', expectedWalletBalance: 20_000 }],
      ['số dính sau chữ có dấu', { reason: 'khách báo sđt0912345678 rồi', expectedWalletBalance: 20_000 }],
      ['(+84) có ngoặc', { reason: 'khách (+84) 912345678 đồng ý', expectedWalletBalance: 20_000 }],
      ['+84 (91) có ngoặc giữa số', { reason: 'khách +84 (91) 234 5678 đồng ý', expectedWalletBalance: 20_000 }],
      ['cách bằng gạch chéo', { reason: 'khách 0912/345/678 đồng ý', expectedWalletBalance: 20_000 }],
      ['cách bằng gạch dưới', { reason: 'khách 0912_345_678 đồng ý', expectedWalletBalance: 20_000 }],
      ['chèn ký tự độ rộng 0', { reason: 'khách 091\u200B2345678 đồng ý', expectedWalletBalance: 20_000 }],
      ['mười emoji (10 ký tự điểm mã, 20 đơn vị) đủ dài nhưng 9 emoji thì ngắn', { reason: '😀'.repeat(9), expectedWalletBalance: 20_000 }],
      ['thiếu số dư xác nhận', { reason, expectedWalletBalance: 0 }],
    ])('lý do/số xác nhận %s → 400, không động tới giao dịch', async (_n, o) => {
      const { svc } = withWallet(20_000, null);
      const prisma = (svc as unknown as { prisma: { $transaction: jest.Mock } }).prisma;
      await expect(svc.process('req-1', 'admin-1', undefined, o)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      'đơn TUBU2610310012 đã huỷ',
      'đơn TUBUSUB7659607093 chờ xử lý',
      'đơn TUBUSUB0912345678 chờ xử lý',
      'Ví 500.000.000đ do lỗi nạp',
      'thu hồi lúc 2026-11-01 07:43',
    ])(
      'lý do hợp lệ có mã đơn, số tiền hay mốc giờ vẫn nhận: %s',
      async (reason) => {
        const { svc } = withWallet(20_000, null);
        await expect(svc.process('req-1', 'admin-1', undefined, { reason, expectedWalletBalance: 20_000 })).resolves.toMatchObject({ alreadyProcessed: false });
      },
    );

    it('đủ 10 emoji (đếm theo điểm mã) thì nhận', async () => {
      const { svc } = withWallet(20_000, null);
      await expect(svc.process('req-1', 'admin-1', undefined, { reason: '😀'.repeat(10), expectedWalletBalance: 20_000 })).resolves.toMatchObject({ alreadyProcessed: false });
    });

    it('yêu cầu đã RESOLVED (xử lý lặp/đồng thời) → alreadyProcessed, không trừ Ví lần hai', async () => {
      const { svc, tx, extra } = withWallet(20_000, null);
      (tx.accountDeletionRequest.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'req-1', userId: 'u1', status: 'RESOLVED', reviewedAt: new Date() });
      await expect(svc.process('req-1', 'admin-1', undefined, ov(20000))).resolves.toMatchObject({ alreadyProcessed: true });
      expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
    });
  });

  it('Ví bằng 0 → không ghi dòng sổ Ví', async () => {
    const { svc, extra } = withWallet(0, null);
    await svc.process('req-1', 'admin-1');
    expect((extra.walletTransaction as { create: jest.Mock }).create).not.toHaveBeenCalled();
  });

  it('Ví âm vẫn chặn như cũ dù có đồng ý', async () => {
    const { svc } = withWallet(-5_000, 20_000);
    const blockers = await blockersOf(svc.process('req-1', 'admin-1'));
    expect(blockers[0]?.message).toContain('đang âm 5.000đ');
  });

  it('hoa hồng đã duyệt chưa chuyển → câu nhắc chuyển hoa hồng vào Ví trước', async () => {
    const { svc, tx } = withWallet(0, null);
    // `empty` dùng chung cho mọi bảng nên thay riêng bảng hoa hồng, không sửa mock chung.
    (tx as unknown as { commission: unknown }).commission = { groupBy: jest.fn().mockResolvedValue([{ affiliateUserId: 'u1', _count: { _all: 2 } }]) };
    const blockers = await blockersOf(svc.process('req-1', 'admin-1'));
    expect(blockers).toEqual([{ code: 'COMMISSION_UNPAID', message: expect.stringContaining('chưa chuyển vào Ví Tubu, khách cần chuyển hoa hồng vào Ví trước') }]);
  });
});

describe('AccountDeletionService — đơn đã giao còn trong hạn đổi/trả', () => {
  afterEach(() => jest.restoreAllMocks());

  const day = 864e5;
  function withDelivered(orders: { userId: string; deliveredAt: Date | null; updatedAt: Date }[], windowDays?: number) {
    const ctx = build([]);
    (ctx.tx as unknown as { order: unknown }).order = {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue(orders),
    };
    const config = { get: jest.fn().mockResolvedValue(windowDays ?? 7) };
    const svc = new AccountDeletionService(
      { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(ctx.tx)) } as unknown as PrismaService,
      undefined,
      undefined,
      config as never,
    );
    return { ...ctx, svc, config };
  }

  it('còn đơn DELIVERED trong hạn → chặn ORDER_RETURN_WINDOW, câu nêu ngày xoá được = hết hạn MUỘN nhất; đọc đúng returns.window_days', async () => {
    const delivered = new Date(Date.now() - 2 * day);
    const later = new Date(Date.now() - 1 * day);
    const { svc, config, anonymize } = withDelivered(
      [
        { userId: 'u1', deliveredAt: later, updatedAt: later },
        { userId: 'u1', deliveredAt: delivered, updatedAt: delivered },
      ],
      7,
    );
    const err = await svc.process('req-1', 'admin-1').then(() => null, (e: unknown) => e);
    const blockers = ((err as BadRequestException).getResponse() as { blockers: DeletionBlocker[] }).blockers;
    const expiry = new Date(later.getTime() + 7 * day + 7 * 3600 * 1000);
    const p2 = (n: number) => String(n).padStart(2, '0');
    const label = `${p2(expiry.getUTCHours())}:${p2(expiry.getUTCMinutes())} ngày ${p2(expiry.getUTCDate())}/${p2(expiry.getUTCMonth() + 1)}/${expiry.getUTCFullYear()}`;
    expect(blockers).toEqual([
      { code: 'ORDER_RETURN_WINDOW', message: `khách còn đơn trong hạn đổi/trả, xoá được từ ${label}` },
    ]);
    expect(config.get).toHaveBeenCalledWith('returns.window_days', 7);
    expect(anonymize).not.toHaveBeenCalled();
  });

  it('truy vấn đơn lọc theo mốc now − window_days (đơn quá hạn không bị tính), kể cả đơn cũ chưa có deliveredAt', async () => {
    const { svc, tx } = withDelivered([], 3);
    const before = Date.now();
    await svc.process('req-1', 'admin-1');
    const where = ((tx.order as unknown as { findMany: jest.Mock }).findMany.mock.calls[0]![0] as { where: Record<string, unknown> }).where as {
      status: string;
      OR: [{ deliveredAt: { gt: Date } }, { deliveredAt: null; updatedAt: { gt: Date } }];
    };
    expect(where.status).toBe('DELIVERED');
    const cutoff = where.OR[0].deliveredAt.gt.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 3 * day - 1000);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 3 * day + 1000);
    expect(where.OR[1].updatedAt.gt.getTime()).toBe(cutoff);
  });

  it('không còn đơn nào trong hạn → xử lý được', async () => {
    const { svc, anonymize } = withDelivered([]);
    await svc.process('req-1', 'admin-1');
    expect(anonymize).toHaveBeenCalled();
  });

  it('list(): mỗi khách lấy đồng ý của yêu cầu PENDING MỚI NHẤT, bất kể thứ tự dòng', async () => {
    const old = { id: 'r-old', userId: 'u1', status: 'PENDING', createdAt: new Date('2026-10-01'), walletForfeitAmount: 10_000 };
    const fresh = { id: 'r-new', userId: 'u1', status: 'PENDING', createdAt: new Date('2026-10-20'), walletForfeitAmount: 20_000 };
    for (const rows of [[old, fresh], [fresh, old]]) {
      const prisma = {
        accountDeletionRequest: { findMany: jest.fn().mockResolvedValue(rows) },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', role: 'CUSTOMER', walletBalance: 20_000, pointsConvertedBalance: 0, cashbackPending: 0 }]) },
        ...Object.fromEntries(['order', 'payout', 'returnRequest', 'orderCustomerRefund', 'subscription', 'commission', 'cashbackTransaction', 'dealerCreditLedger', 'wasteRequest', 'wasteUserFlags'].map((k) => [k, { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) }])),
      };
      const out = await new AccountDeletionService(prisma as unknown as PrismaService).list('PENDING');
      expect(out.every((r) => r.blockers.length === 0)).toBe(true);
    }
  });
});

describe('AccountDeletionService.process — ghi chú admin không chứa số điện thoại', () => {
  it.each([
    ['số liền', 'đã gọi khách 0912345678 xác nhận'],
    ['số có khoảng trắng', 'gọi 0912 345 678'],
    ['chèn ký tự độ rộng 0', 'gọi 091\u200B2345678'],
  ])('ghi chú %s → 400, không động tới giao dịch', async (_n, note) => {
    const { svc } = build([]);
    const prisma = (svc as unknown as { prisma: { $transaction: jest.Mock } }).prisma;
    await expect(svc.process('req-1', 'admin-1', note)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ghi chú có mã đơn TUBUSUB7659607093 vẫn nhận', async () => {
    const { svc } = build([]);
    await expect(svc.process('req-1', 'admin-1', 'đơn TUBUSUB7659607093 đã huỷ, khách đồng ý')).resolves.toMatchObject({ alreadyProcessed: false });
  });
});

/** Mọi mã ngắn (w34-01) chỉ gồm chữ số của bảng mã, độ dài 4 và 5, với cả ba tiền tố: trường hợp dễ giống số điện thoại nhất. */
function* digitShortCodes(): Generator<string> {
  const digits = [...ORDER_CODE_ALPHABET].filter((c) => /\d/.test(c));
  for (const prefix of ['TB', 'DL', 'TS']) {
    for (const len of [4, 5]) {
      for (let n = 0; n < digits.length ** len; n++) {
        let tail = '';
        for (let k = 0, m = n; k < len; k++, m = Math.floor(m / digits.length)) tail += digits[m % digits.length];
        yield prefix + tail;
      }
    }
  }
}

describe('containsPhone: mã đơn ngắn (tubu-w36-02, trước gửi duyệt Zalo)', () => {
  it('không mã ngắn nào bị coi là số điện thoại, kể cả mã toàn chữ số và đứng sát số khác', () => {
    let checked = 0;
    for (const code of digitShortCodes()) {
      expect(code).toMatch(SHORT_ORDER_CODE_RE);
      if (containsPhone(`đơn ${code} khách đổi ý`) || containsPhone(`${code}${code}`) || containsPhone(`#${code.toLowerCase()} 2 món`)) throw new Error(`${code} bị coi là số điện thoại`);
      checked++;
    }
    expect(checked).toBe(3 * (8 ** 4 + 8 ** 5));
    for (const code of ['TB7K4M', 'DLX9Q2', 'TS2B8H7']) expect(containsPhone(`đơn ${code} đã huỷ, khách đồng ý`)).toBe(false);
  });

  it('mã ngắn đứng sát số tiền, số lượng (sau dấu phẩy, dấu ·, hay số ngắn) không bị coi là số điện thoại', () => {
    for (const text of ['đơn TB8495, 1.200.000đ', 'đơn TB8495 · 1.200.000đ', 'đơn TB8495 x2 120.000đ', 'đơn TB2384 3 món', 'đơn TB98765 1.200.000đ', 'đơn TB7K4M 1.200.000đ']) {
      expect(containsPhone(text)).toBe(false);
    }
  });

  // Lỗi đã biết, chờ sửa ở PHONE_LIKE: đuôi mã có "84" rồi chữ số đầu di động (3/5/7/8/9), cách một dấu cách tới một số đủ dài, khớp "+84 9xx xxx xxx".
  // it.failing xanh khi lỗi còn; sửa xong ca này đỏ, đổi thành it.
  it.failing('đã biết: "đơn TB8495 1.200.000đ" bị coi là số điện thoại', () => {
    expect(containsPhone('đơn TB8495 1.200.000đ')).toBe(false);
  });

  it('số điện thoại đứng cạnh mã ngắn vẫn bị chặn', () => {
    for (const text of ['đơn TB98765 gọi 0912345678', 'TB7K4M sdt0912345678', 'đơn DL2345, (+84) 912 345 678']) expect(containsPhone(text)).toBe(true);
  });

  it('lý do có mã ngắn: xoá tài khoản vẫn nhận', async () => {
    const { svc } = build([]);
    await expect(svc.process('req-1', 'admin-1', 'đơn TB98765 và TB7K4M đã huỷ, khách đồng ý')).resolves.toMatchObject({ alreadyProcessed: false });
  });
});

describe('AccountDeletionService.anonymize — bình luận bài Cẩm nang (Opus MED 5)', () => {
  // Một describe trên (L41) giữ spy `anonymize` ở cấp describe; bỏ nó trước khi chạy hàm thật.
  beforeEach(() => jest.restoreAllMocks());
  const noop = jest.fn().mockResolvedValue({ count: 0 });
  const mk = () => {
    const order: string[] = [];
    const tx: any = {
      user: { update: jest.fn(), updateMany: noop, findUnique: jest.fn().mockResolvedValue({ referralCode: 'ABC123' }) }, referralTouch: { updateMany: noop }, address: { updateMany: noop }, order: { updateMany: noop }, orderStaffNote: { deleteMany: noop }, mssOrderMirrorOutbox: { updateMany: noop },
      refreshToken: { updateMany: noop }, mssCartEvent: { findMany: jest.fn().mockResolvedValue([]), createMany: noop, deleteMany: noop }, dealerApplication: { updateMany: noop }, b2bInquiry: { updateMany: noop }, storefront: { updateMany: noop },
      orderFlowerProof: { deleteMany: noop }, subscription: { updateMany: noop },
      $executeRaw: jest.fn().mockImplementation(() => { order.push('raw'); return Promise.resolve(0); }),
      supportConversation: { findUnique: jest.fn().mockResolvedValue(null), delete: jest.fn() }, supportRetiredCode: { upsert: jest.fn() }, supportMessage: { deleteMany: jest.fn() }, supportForward: { deleteMany: jest.fn() },
      articleComment: { updateMany: jest.fn().mockImplementation(() => { order.push('comments'); return Promise.resolve({ count: 2 }); }) },
      articleCommentLike: { deleteMany: jest.fn().mockImplementation(() => { order.push('likes'); return Promise.resolve({ count: 1 }); }) },
      articleCommentReport: { deleteMany: jest.fn().mockImplementation(() => { order.push('reports'); return Promise.resolve({ count: 1 }); }) },
    };
    return { tx, order };
  };

  it('bình luận của người xoá chuyển REMOVED và bỏ ghim; không còn hiện công khai dù dòng users còn', async () => {
    const { tx } = mk();
    await (new AccountDeletionService({} as unknown as PrismaService) as any).anonymize(tx, 'u1', 'req-1', new Date());
    expect(tx.articleComment.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', status: { not: 'REMOVED' } }, data: { status: 'REMOVED', isPinned: false } });
  });

  it('lượt thích và báo cáo của người xoá bị xoá; số thích/số báo của bình luận người khác giảm trước khi xoá dòng (UPDATE khoá dòng)', async () => {
    const { tx, order } = mk();
    await (new AccountDeletionService({} as unknown as PrismaService) as any).anonymize(tx, 'u1', 'req-1', new Date());
    expect(tx.articleCommentLike.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(tx.articleCommentReport.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    const sqls = tx.$executeRaw.mock.calls.map((c: unknown[]) => (c[0] as readonly string[]).join('?'));
    const likeIdx = sqls.findIndex((q: string) => q.includes('"likeCount"') && q.includes('article_comment_likes'));
    const repIdx = sqls.findIndex((q: string) => q.includes('"reportCount"') && q.includes('article_comment_reports'));
    expect(likeIdx).toBeGreaterThanOrEqual(0);
    expect(repIdx).toBeGreaterThanOrEqual(0);
    // giảm đếm (raw) phải đứng trước khi xoá dòng thích/báo, nếu không không còn biết giảm bình luận nào
    expect(order.indexOf('likes')).toBeGreaterThan(order.indexOf('raw'));
    expect(order.lastIndexOf('raw')).toBeLessThan(order.indexOf('likes') + 5);
  });
});
