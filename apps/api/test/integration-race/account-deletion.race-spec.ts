import { randomInt } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  ACCOUNT_DELETION_BLOCKED,
  ANONYMIZED_NAME,
  AccountDeletionService,
} from '../../src/modules/users/account-deletion.service';
import { createOrder, createUser, randCode, summarize, warmPool } from './helpers';
import { cleanupWaste, createWarehouse, createWasteItem, createWastePoint, createWasteRequest } from './fixtures/waste-fixtures';
import { SupportChatForwardProcessor } from '../../src/modules/support-chat/support-chat-forward.processor';
import { MerchantFulfilmentService } from '../../src/modules/merchant/merchant-fulfilment.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';

/**
 * C-016 / A1-017 (docs/2026-10-review): yêu cầu xoá tài khoản trước đây chỉ được GHI, không có quy
 * trình xử lý. Admin bấm "Xử lý" → ẩn danh dữ liệu cá nhân trong một transaction, giữ nguyên đơn,
 * hoa hồng, sổ tiền; chặn khi khách còn tiền/việc dở; bấm nhiều lần (hoặc 2 admin cùng bấm) chỉ
 * xử lý đúng một lần.
 */
describe('Xử lý yêu cầu xoá tài khoản (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: AccountDeletionService;
  let admin: { id: string };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [AccountDeletionService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = moduleRef.get(AccountDeletionService);
    admin = await createUser(prisma, { role: 'ADMIN' });
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  const randomPhone = () => `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;

  async function customerWithRequest(data: Parameters<typeof createUser>[1] = {}) {
    const user = await createUser(prisma, {
      personalTaxId: '079201001234',
      phone: randomPhone(),
      zaloId: `zalo-${randCode(8)}`,
      zaloAccessToken: 'enc-access',
      zaloRefreshToken: 'enc-refresh',
      email: `it-${randCode(6).toLowerCase()}@example.com`,
      fullName: 'Nguyễn Văn Thật',
      avatarUrl: 'https://example.com/a.png',
      dob: new Date('1990-05-01'),
      metadata: { segments: ['skin'], onboardedAt: '2026-01-01T00:00:00.000Z' },
      ...data,
    });
    const request = await prisma.accountDeletionRequest.create({ data: { userId: user.id, reason: 'không dùng nữa' } });
    return { user, request };
  }

  it('yêu cầu quà doanh nghiệp gửi lúc chưa đăng nhập bằng số của khách: tên công ty và số bị xoá, dòng ở lại; số khác còn nguyên', async () => {
    const { user, request } = await customerWithRequest();
    const mk = (phone: string, userId: string | null = null) =>
      prisma.b2bInquiry.create({ data: { clientKey: `it-b2b-${randCode(12)}`, companyName: 'Công ty Thật', phone, quantity: 50, discountPct: 0, source: 'web', userId } });
    const asGuest = await mk(user.phone!);
    const signedIn = await mk(randomPhone(), user.id);
    const stranger = await mk(randomPhone());

    await svc.process(request.id, admin.id);

    for (const { id } of [asGuest, signedIn]) {
      expect(await prisma.b2bInquiry.findUniqueOrThrow({ where: { id } })).toMatchObject({ companyName: ANONYMIZED_NAME, phone: '', quantity: 50 });
    }
    expect(await prisma.b2bInquiry.findUniqueOrThrow({ where: { id: stranger.id } })).toMatchObject({ companyName: 'Công ty Thật', phone: stranger.phone });
  });

  it.each([
    ['đã xác minh: dữ liệu để lại bằng số đó lúc chưa đăng nhập bị xoá theo', new Date('2026-11-01T00:00:00Z'), true],
    ['tự khai, chưa xác minh: dữ liệu để lại bằng số đó còn nguyên', null, false],
  ])('số trên hồ sơ %s', async (_name, phoneVerifiedAt, erased) => {
    const { user, request } = await customerWithRequest({ zaloId: `email_it_${randCode(12)}`, phoneVerifiedAt });
    const tag = randCode(8).toLowerCase();
    const product = await prisma.product.create({
      data: {
        brand: 'IT Brand',
        slug: `it-del-${tag}`,
        name: `Hàng IT ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: [{ sku: `IT-DEL-${tag}`, name: 'Loại 1', attributes: {}, retailPrice: 100_000, stock: 0 }] },
      },
      include: { variations: true },
    });
    try {
      const alert = await prisma.restockGuestAlert.create({ data: { phone: user.phone!, variationId: product.variations[0]!.id, consentVersion: 'it' } });
      const inquiry = await prisma.b2bInquiry.create({
        data: { clientKey: `it-b2b-${randCode(12)}`, companyName: 'Công ty Thật', phone: user.phone!, quantity: 50, discountPct: 0, source: 'web' },
      });

      await svc.process(request.id, admin.id);

      expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ phone: null, fullName: ANONYMIZED_NAME });
      expect(await prisma.restockGuestAlert.count({ where: { id: alert.id } })).toBe(erased ? 0 : 1);
      expect(await prisma.b2bInquiry.findUniqueOrThrow({ where: { id: inquiry.id } })).toMatchObject(
        erased ? { companyName: ANONYMIZED_NAME, phone: '' } : { companyName: 'Công ty Thật', phone: user.phone },
      );
    } finally {
      await prisma.product.delete({ where: { id: product.id } });
    }
  });

  it('xoá hẳn hội thoại chat CSKH của khách (tin, lần chuyển, hội thoại) trong cùng lần xử lý; chat của người khác còn nguyên', async () => {
    const { user, request } = await customerWithRequest();
    const other = await createUser(prisma, {});
    const mk = async (userId: string) => {
      const conv = await prisma.supportConversation.create({ data: { userId, code: randCode(4).toUpperCase() } });
      const fwd = await prisma.supportForward.create({ data: { conversationId: conv.id, groupId: 'G1' } });
      await prisma.supportMessage.create({ data: { conversationId: conv.id, sender: 'CUSTOMER', source: 'MINIAPP', body: 'SĐT 0901234567', forwardId: fwd.id } });
      return conv;
    };
    const mine = await mk(user.id);
    const theirs = await mk(other.id);

    await svc.process(request.id, admin.id);

    expect(await prisma.supportConversation.count({ where: { id: mine.id } })).toBe(0);
    expect(await prisma.supportMessage.count({ where: { conversationId: mine.id } })).toBe(0);
    expect(await prisma.supportForward.count({ where: { conversationId: mine.id } })).toBe(0);
    expect(await prisma.supportMessage.count({ where: { conversationId: theirs.id } })).toBe(1);
    expect(await prisma.supportForward.count({ where: { conversationId: theirs.id } })).toBe(1);
  });

  it('xoá tài khoản giữ chỗ mã hội thoại: mã vào sổ mã nghỉ cùng giao dịch xoá', async () => {
    const { user, request } = await customerWithRequest();
    const code = randCode(4).toUpperCase();
    await prisma.supportConversation.create({ data: { userId: user.id, code } });
    await svc.process(request.id, admin.id);
    expect(await prisma.supportConversation.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.supportRetiredCode.count({ where: { code } })).toBe(1);
  });

  describe('xoá tài khoản khi forward đang gửi dở', () => {
    async function seed() {
      const { user, request } = await customerWithRequest();
      const conv = await prisma.supportConversation.create({ data: { userId: user.id, code: randCode(4).toUpperCase() } });
      await prisma.supportMessage.createMany({
        data: [0, 1].map((i) => ({ conversationId: conv.id, sender: 'CUSTOMER' as const, source: 'WEB' as const, body: `SĐT 090123456${i}`, clientMsgId: `cm-${randCode(8)}-${i}` })),
      });
      return { user, request, conv };
    }
    const orphans = async (convId: string) => ({
      conv: await prisma.supportConversation.count({ where: { id: convId } }),
      messages: await prisma.supportMessage.count({ where: { conversationId: convId } }),
      forwards: await prisma.supportForward.count({ where: { conversationId: convId } }),
    });
    const job = (conversationId: string) => ({ data: { conversationId }, attemptsMade: 0, opts: { attempts: 5 } }) as never;
    const config = { get: async () => 'g-it' } as never;
    const chat = { scheduleForward: async () => undefined } as never;

    it('xoá chen vào giữa lúc nhận tin và lúc gửi: forward không ném, không gửi, không còn hàng mồ côi', async () => {
      const { request, conv } = await seed();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let reachedBuild!: () => void;
      const reached = new Promise<void>((r) => { reachedBuild = r; });
      // Dừng bộ xử lý ngay sau khi nhận tin (khoá đã nhả), ở bước dựng nội dung.
      const slowPrisma = new Proxy(prisma, {
        get(target, prop) {
          if (prop === 'user') {
            return { findUnique: async (...a: unknown[]) => { reachedBuild(); await gate; return (target.user.findUnique as unknown as (...args: unknown[]) => Promise<unknown>)(...a); } };
          }
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }) as PrismaService;
      const send = jest.fn().mockResolvedValue({ ok: true, msgId: 'zr-x' });
      const processor = new SupportChatForwardProcessor(slowPrisma, config, { send } as never, chat);

      const run = processor.process(job(conv.id));
      await reached;
      expect(await prisma.supportForward.count({ where: { conversationId: conv.id } })).toBe(1);
      await svc.process(request.id, admin.id);
      release();
      await expect(run).resolves.toBeUndefined();

      expect(send).not.toHaveBeenCalled();
      expect(await orphans(conv.id)).toEqual({ conv: 0, messages: 0, forwards: 0 });
    });

    it('xoá và nhận tin chạy song song: kết quả luôn sạch, bộ xử lý không ném', async () => {
      for (let i = 0; i < 5; i++) {
        const { request, conv } = await seed();
        const send = jest.fn().mockImplementation(async () => { await new Promise((r) => setTimeout(r, 20)); return { ok: true, msgId: `zr-${randCode(8)}` }; });
        const processor = new SupportChatForwardProcessor(prisma, config, { send } as never, chat);
        const [, del] = await Promise.allSettled([processor.process(job(conv.id)), svc.process(request.id, admin.id)]);
        expect(del.status).toBe('fulfilled');
        const results = await Promise.allSettled([processor.process(job(conv.id))]);
        expect(results[0]!.status).toBe('fulfilled');
        expect(await orphans(conv.id)).toEqual({ conv: 0, messages: 0, forwards: 0 });
      }
    });
  });

  it('ẩn danh dữ liệu cá nhân, giữ nguyên đơn/hoa hồng/sổ tiền, thu hồi token, đánh dấu RESOLVED', async () => {
    const { user, request } = await customerWithRequest({ role: 'AFFILIATE' });
    const address = await prisma.address.create({
      data: {
        userId: user.id,
        recipient: 'Nguyễn Văn Thật',
        phone: user.phone!,
        province: 'Hà Nội',
        district: 'Cầu Giấy',
        ward: 'Dịch Vọng',
        street: '12 Ngõ Thật',
        provinceCode: '84_VN01',
        districtCode: '005',
        wardCode: '00160',
        isDefault: true,
      },
    });
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 30 * 864e5),
      total: 250_000,
      note: 'gọi trước số 0912345678',
    });
    const buyer = await createUser(prisma);
    const buyerOrder = await createOrder(prisma, { userId: buyer.id, status: 'DELIVERED', referrerUserId: user.id });
    const commission = await prisma.commission.create({
      data: {
        affiliateUserId: user.id,
        orderId: buyerOrder.id,
        orderTotal: 100_000,
        rate: 10,
        amount: 10_000,
        status: 'PAID',
        paidAt: new Date(),
      },
    });
    const ledger = await prisma.walletTransaction.create({
      data: { userId: user.id, type: 'COMMISSION_PAYOUT', delta: 10_000, balanceAfter: 10_000, refType: 'PAYOUT', refId: commission.id },
    });
    await prisma.refreshToken.createMany({
      data: [
        { userId: user.id, tokenHash: `h-${randCode(12)}`, expiresAt: new Date(Date.now() + 86_400_000) },
        { userId: user.id, tokenHash: `h-${randCode(12)}`, expiresAt: new Date(Date.now() + 86_400_000) },
      ],
    });
    const storefront = await prisma.storefront.create({
      data: {
        type: 'CTV',
        slug: `it-${randCode(8).toLowerCase()}`,
        ownerUserId: user.id,
        title: 'Shop IT',
        bankAccountNo: '0123456789',
        bankAccountName: 'NGUYEN VAN THAT',
        warehousePhone: user.phone,
        warehouseAddress: '12 Ngõ Thật',
        isPublished: true,
      },
    });
    const dealerApp = await prisma.dealerApplication.create({
      data: {
        userId: user.id,
        businessName: 'Cửa hàng IT',
        ownerName: 'Nguyễn Văn Thật',
        phone: user.phone!,
        address: '12 Ngõ Thật',
        cccdFrontUrl: 'https://example.com/cccd-front.jpg',
        cccdBackUrl: 'https://example.com/cccd-back.jpg',
        status: 'REJECTED',
      },
    });

    const res = await svc.process(request.id, admin.id, 'đã gọi xác nhận');
    expect(res.alreadyProcessed).toBe(false);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({
      fullName: ANONYMIZED_NAME,
      phone: null,
      email: null,
      zaloId: null,
      zaloAccessToken: null,
      zaloRefreshToken: null,
      avatarUrl: null,
      dob: null,
      personalTaxId: null,
      isBlocked: true,
    });
    expect(after.metadata).toMatchObject({ deletionRequestId: request.id });
    expect(JSON.stringify(after.metadata)).not.toContain('skin');

    const addr = await prisma.address.findUniqueOrThrow({ where: { id: address.id } });
    expect(addr.recipient).toBe(ANONYMIZED_NAME);
    expect(addr.phone).toBe('');
    expect(addr.street).toBe('');

    const o = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(o.total).toBe(250_000);
    expect(o.status).toBe('DELIVERED');
    expect(o.userId).toBe(user.id);
    expect(o.note).toBeNull();
    const ship = o.shippingAddress as Record<string, unknown>;
    expect(ship.recipient).toBe(ANONYMIZED_NAME);
    expect(ship.phone).toBe('');
    expect(ship.street).toBe('');
    expect(ship.province).toBe('Ha Noi');

    const c = await prisma.commission.findUniqueOrThrow({ where: { id: commission.id } });
    expect(c).toMatchObject({ amount: 10_000, status: 'PAID', affiliateUserId: user.id });
    const l = await prisma.walletTransaction.findUniqueOrThrow({ where: { id: ledger.id } });
    expect(l.delta).toBe(10_000);
    const other = await prisma.order.findUniqueOrThrow({ where: { id: buyerOrder.id } });
    expect((other.shippingAddress as Record<string, unknown>).recipient).toBe('Khach IT');

    const tokens = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(tokens).toHaveLength(2);
    expect(tokens.every((t) => t.revokedAt !== null)).toBe(true);

    const sf = await prisma.storefront.findUniqueOrThrow({ where: { id: storefront.id } });
    expect(sf).toMatchObject({ isPublished: false, bankAccountNo: null, bankAccountName: null, warehousePhone: null, warehouseAddress: null });

    const da = await prisma.dealerApplication.findUniqueOrThrow({ where: { id: dealerApp.id } });
    expect(da).toMatchObject({ ownerName: ANONYMIZED_NAME, phone: '', address: '', cccdFrontUrl: '', cccdBackUrl: '' });

    const req = await prisma.accountDeletionRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(req).toMatchObject({ status: 'RESOLVED', reviewedBy: admin.id, adminNote: 'đã gọi xác nhận' });
    expect(req.reviewedAt).not.toBeNull();
  });

  it('mã/link giới thiệu cũ không còn ghi công cho tài khoản đã ẩn danh; gian hàng và hoá đơn bỏ thông tin cá nhân', async () => {
    const { user, request } = await customerWithRequest({ role: 'AFFILIATE' });
    const oldCode = user.referralCode;
    const storefront = await prisma.storefront.create({
      data: {
        type: 'CTV',
        slug: oldCode.toLowerCase(),
        ownerUserId: user.id,
        title: 'Shop của Nguyễn Văn Thật',
        headerNote: 'Gọi Thật: 0912345678',
        avatarUrl: 'https://example.com/that.png',
        coverUrl: 'https://example.com/that-cover.png',
        isPublished: true,
      },
    });
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'DELIVERED',
      deliveredAt: new Date(Date.now() - 30 * 864e5),
      invoiceRequest: { taxCode: '0101234567', companyName: 'Công ty IT', address: '1 Phố IT', email: 'that@example.com' },
      invoiceStatus: 'ISSUED',
    });
    const buyer = await createUser(prisma);
    await prisma.referralTouch.create({
      data: { userId: buyer.id, referrerUserId: user.id, storefrontSlug: storefront.slug, expiresAt: new Date(Date.now() + 86_400_000) },
    });

    await svc.process(request.id, admin.id);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.referralCode).not.toBe(oldCode);
    await expect(prisma.user.findUnique({ where: { referralCode: oldCode.toUpperCase() } })).resolves.toBeNull();
    const touch = await prisma.referralTouch.findUniqueOrThrow({ where: { userId: buyer.id } });
    expect(touch.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());

    const sf = await prisma.storefront.findUniqueOrThrow({ where: { id: storefront.id } });
    expect(sf).toMatchObject({ title: ANONYMIZED_NAME, headerNote: null, avatarUrl: null, coverUrl: null, isPublished: false });

    const o = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    const inv = o.invoiceRequest as Record<string, unknown>;
    expect(inv.email).toBeUndefined();
    expect(inv).toMatchObject({ taxCode: '0101234567', companyName: 'Công ty IT' });
  });

  async function expectBlocked(requestId: string, userId: string, fragment: RegExp) {
    const err = await svc.process(requestId, admin.id).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    const body = (err as BadRequestException).getResponse() as { code: string; message: string; blockers: { code: string }[] };
    expect(body.code).toBe(ACCOUNT_DELETION_BLOCKED);
    expect(body.message).toMatch(fragment);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.fullName).toBe('Nguyễn Văn Thật');
    expect(u.isBlocked).toBe(false);
    const req = await prisma.accountDeletionRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(req.status).toBe('PENDING');
    return body;
  }

  it('chặn khi Ví Tubu còn số dư', async () => {
    const { user, request } = await customerWithRequest({ walletBalance: 50_000 });
    await expectBlocked(request.id, user.id, /Ví Tubu còn 50\.000đ/);
  });

  // PD-3: xu đã quy sang Điểm Xanh và bị khoá ở DB (users_coins_frozen) nên không còn chặn theo xu;
  // phần tiền trả trước nằm ở lô quy đổi (ca CONVERTED_POINTS bên dưới).
  it('chặn khi còn hoàn tiền đang chờ', async () => {
    const b = await customerWithRequest({ cashbackPending: 3000 });
    await expectBlocked(b.request.id, b.user.id, /hoàn tiền/i);
  });

  it('chặn khi còn khoản trả hàng chờ Kế toán đối soát (UNVERIFIED), kể cả khoản đơn trả trước bị giữ', async () => {
    const { user, request } = await customerWithRequest({});
    const order = await createOrder(prisma, { userId: user.id, status: 'RETURNED', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID', total: 100_000 });
    await prisma.orderCustomerRefund.create({
      data: { orderId: order.id, orderCode: order.code, kind: 'RETURN', refKey: 'pancake-partial-return-held', userId: user.id, amount: 100_000, method: 'MANUAL_TRANSFER', status: 'UNVERIFIED', reason: 'RETURNED' },
    });
    const body = await expectBlocked(request.id, user.id, /chờ Kế toán đối soát/);
    expect(body.blockers.map((b) => b.code)).toEqual(['CUSTOMER_REFUND_UNVERIFIED']);
  });

  it('PD-3: chặn khi còn Điểm Xanh quy đổi (không hết hạn, không quy ra tiền) chưa dùng', async () => {
    const { user, request } = await customerWithRequest({ pointsConvertedBalance: 3 });
    const body = await expectBlocked(request.id, user.id, /còn 3 Điểm Xanh không hết hạn chưa dùng/);
    expect(body.blockers.map((b) => b.code)).toEqual(['CONVERTED_POINTS']);
  });

  it('chặn khi còn đơn đang xử lý/đang giao', async () => {
    const { user, request } = await customerWithRequest();
    await createOrder(prisma, { userId: user.id, status: 'SHIPPING' });
    await expectBlocked(request.id, user.id, /1 đơn hàng chưa hoàn tất/);
  });

  it('chặn khi còn yêu cầu rút tiền chờ xử lý', async () => {
    const { user, request } = await customerWithRequest({ role: 'AFFILIATE' });
    await prisma.payout.create({ data: { userId: user.id, amount: 100_000, method: 'BANK', status: 'APPROVED' } });
    await expectBlocked(request.id, user.id, /yêu cầu rút tiền/);
  });

  it('chặn khi còn hoa hồng chưa trả, gói định kỳ, đổi trả, công nợ đại lý; liệt kê đủ lý do', async () => {
    const { user, request } = await customerWithRequest({ role: 'DEALER' });
    const buyer = await createUser(prisma);
    const o = await createOrder(prisma, { userId: buyer.id, status: 'DELIVERED', referrerUserId: user.id });
    await prisma.commission.create({
      data: { affiliateUserId: user.id, orderId: o.id, orderTotal: 100_000, rate: 10, amount: 10_000, status: 'LOCKED' },
    });
    const mine = await createOrder(prisma, { userId: user.id, status: 'DELIVERED' });
    await prisma.returnRequest.create({ data: { orderId: mine.id, userId: user.id, reason: 'hỏng' } });
    await prisma.dealerCreditLedger.create({ data: { userId: user.id, delta: -200_000, refType: 'ORDER', refId: mine.id } });
    const body = await expectBlocked(request.id, user.id, /hoa hồng/);
    expect(body.blockers.map((b) => b.code).sort()).toEqual(['COMMISSION_UNPAID', 'DEALER_CREDIT', 'ORDER_RETURN_WINDOW', 'RETURN_PENDING'].sort());
  });

  it('chặn tài khoản quản trị/nhân viên', async () => {
    const { user, request } = await customerWithRequest({ role: 'STAFF' });
    await expectBlocked(request.id, user.id, /quyền/);
  });

  it('yêu cầu không tồn tại → 404', async () => {
    await expect(svc.process('khong-ton-tai', admin.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('2 admin cùng bấm Xử lý đồng thời: chỉ xử lý đúng một lần, các lần sau idempotent', async () => {
    const { user, request } = await customerWithRequest();
    const admin2 = await createUser(prisma, { role: 'ADMIN' });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) => svc.process(request.id, i % 2 === 0 ? admin.id : admin2.id)),
    );
    const s = summarize(results);
    expect(s.errors).toEqual([]);
    const fresh = s.fulfilled.filter((r) => !r.value.alreadyProcessed);
    expect(fresh).toHaveLength(1);

    const req = await prisma.accountDeletionRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(req.status).toBe('RESOLVED');
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.fullName).toBe(ANONYMIZED_NAME);

    const again = await svc.process(request.id, admin.id);
    expect(again.alreadyProcessed).toBe(true);
  });

  it('xử lý một yêu cầu thì đóng luôn các yêu cầu PENDING trùng của cùng khách', async () => {
    const { user, request } = await customerWithRequest();
    const dup = await prisma.accountDeletionRequest.create({ data: { userId: user.id } });
    await svc.process(request.id, admin.id);
    const d = await prisma.accountDeletionRequest.findUniqueOrThrow({ where: { id: dup.id } });
    expect(d.status).toBe('RESOLVED');
  });

  it('danh sách cho admin: kèm thông tin khách và lý do đang bị chặn', async () => {
    const { request } = await customerWithRequest({ walletBalance: 20_000, pointsConvertedBalance: 4 });
    const list = await svc.list('PENDING');
    const row = list.find((r) => r.id === request.id);
    expect(row).toBeDefined();
    expect(row!.user?.fullName).toBe('Nguyễn Văn Thật');
    expect(row!.user?.pointsConvertedBalance).toBe(4);
    expect(row!.blockers.map((b) => b.code)).toEqual(expect.arrayContaining(['WALLET_BALANCE', 'CONVERTED_POINTS']));
  });

  describe('waste blockers (spec 11.1, 14.4)', () => {
    it('an OPEN waste request blocks with WASTE_REQUEST_OPEN', async () => {
      const { user, request } = await customerWithRequest();
      const wh = await createWarehouse(prisma);
      const item = await createWasteItem(prisma);
      await createWasteRequest(prisma, { userId: user.id, method: 'DROP_OFF', status: 'OPEN', pointId: wh.id, lines: [{ itemId: item.id, declaredQty: 1 }] });
      const body = await expectBlocked(request.id, user.id, /yêu cầu Đổi rác chưa xong/);
      expect(body.blockers.map((b) => b.code)).toContain('WASTE_REQUEST_OPEN');
      await prisma.wasteRequest.deleteMany({ where: { userId: user.id } });
      await cleanupWaste(prisma, { itemIds: [item.id] });
    });
    it('a waste_user_flags row with shipLockedAt blocks with WASTE_UNDER_REVIEW', async () => {
      const { user, request } = await customerWithRequest();
      await prisma.wasteUserFlags.create({ data: { userId: user.id, shipLockedAt: new Date() } });
      const body = await expectBlocked(request.id, user.id, /Tài khoản đang được Tubu xem xét, liên hệ CSKH/);
      expect(body.blockers.map((b) => b.code)).toContain('WASTE_UNDER_REVIEW');
      await prisma.wasteUserFlags.delete({ where: { userId: user.id } });
    });
  });

  describe('waste partner point blocker (spec 11.1)', () => {
    let withPort: AccountDeletionService;
    beforeAll(() => {
      withPort = new AccountDeletionService(prisma, new MerchantFulfilmentService(prisma, {} as never, undefined, new SystemConfigService(prisma)));
    });
    it('owner of an ACTIVE PARTNER point is blocked; pausing the point removes the line', async () => {
      const { user, request } = await customerWithRequest();
      const point = await createWastePoint(prisma, { kind: 'PARTNER', ownerUserId: user.id });
      const run = () => withPort.process(request.id, admin.id).then(() => null, (e: unknown) => e);
      const err = await run();
      expect(err).toBeInstanceOf(BadRequestException);
      expect(((err as BadRequestException).getResponse() as { message: string }).message).toMatch(/điểm nhận Đổi rác đang hoạt động/);
      await prisma.wastePoint.update({ where: { id: point.id }, data: { status: 'PAUSED' } });
      const again = await run();
      if (again) expect(((again as BadRequestException).getResponse() as { message: string }).message).not.toMatch(/điểm nhận Đổi rác đang hoạt động/);
      await cleanupWaste(prisma, { pointIds: [point.id], storefrontIds: point.createdStorefront && point.ownerStorefrontId ? [point.ownerStorefrontId] : [] });
    });
  });
});
