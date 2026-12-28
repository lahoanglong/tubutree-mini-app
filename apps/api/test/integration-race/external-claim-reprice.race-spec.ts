import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ExternalClaimService } from '../../src/modules/external-points/external-claim.service';
import { ExternalClaimsAdminService } from '../../src/modules/external-points/external-claims-admin.service';
import { ExternalClaimCron } from '../../src/modules/external-points/external-claim.cron';
import { releaseDueClaims } from '../../src/modules/external-points/external-claim-release';
import {
  ABOVE_LIMIT_REVIEW_REASON,
  GOODS_NOT_POSITIVE_REVIEW_REASON,
  GOODS_PENDING_REVIEW_REASON,
  GOODS_RECOVERED_REVIEW_REASON,
  MONTHLY_CAP_REVIEW_REASON,
  NO_PHONE_REVIEW_REASON,
  PARTIAL_RETURN_REVIEW_REASON,
  REOPENED_REVIEW_REASON,
  STAFF_MEMBER_REVIEW_REASON,
} from '../../src/modules/external-points/external-claim.rules';
import { lapseExpiredScanClaims } from '../../src/modules/external-points/external-scan-link';
import { ingestAndApply } from '../../src/modules/external-points/external-order.sync';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;
const MARKETS = { shopee: -3, tiktok: -9, lazada: -4 } as const;
type Channel = keyof typeof MARKETS;
interface OrderOpts {
  /** null = sàn chưa gửi đủ số để tính (thiếu tổng tiền). 0 hoặc âm = sàn đã gửi số nhưng không dương. */
  goods: number | null;
  updatedAt?: Date;
  /** null = đơn chưa giao xong. */
  deliveredDaysAgo?: number | null;
}

/** Yêu cầu tích điểm kẹt vì đơn thiếu tiền hàng (Postgres THẬT): đơn có tiền thì tự tính lại, cộng đúng một lần, không vượt luật nào từng bị che. */
describe('Tính lại yêu cầu tích điểm thiếu tiền hàng (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const guestPhones: string[] = [];
  const notify = jest.fn(async () => undefined);
  const forwardPointsByPhone = jest.fn(async () => undefined);
  const notifier = { notify, notifySafe: notify, forwardPointsByPhone } as never;
  const lookup = jest.fn(async (_code: string) => false);
  const MAP = { marketplaceIds: { '-3': 'shopee', '-4': 'lazada', '-9': 'tiktok' }, chatSources: [] };

  const config = () => new SystemConfigService(prisma);
  const claims = () => new ExternalClaimService(prisma, config(), { lookupAndIngest: lookup } as never, notifier);
  const admin = () => new ExternalClaimsAdminService(prisma, config(), notifier, claims());
  const release = () => releaseDueClaims(prisma, config(), notifier);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    for (const [k, v] of [
      ['loyalty.marketplace_claim_enabled', true],
      ['loyalty.marketplace_claim_guest_enabled', true],
      ['loyalty.marketplace_earn_pct', 5],
      ['loyalty.external_since', '2020-01-01'],
      ['loyalty.marketplace_claim_max_age_days', 90],
      ['loyalty.chat_unclaimed_hold_days', 30],
      ['loyalty.external_pending_days', 14],
      ['loyalty.marketplace_claim_monthly_points_cap', 200_000],
      ['loyalty.marketplace_claim_review_above_vnd', 2_000_000],
    ] as const) restore.push(await pinConfig(prisma, k, v));
  });
  beforeEach(() => {
    notify.mockClear();
    lookup.mockReset();
    lookup.mockResolvedValue(false);
  });
  afterEach(async () => {
    // Lượt cron và lượt cộng quét cả DB: claim của ca trước không được lọt vào số đếm của ca sau.
    await prisma.externalPointsClaim.updateMany({ where: { externalOrderId: { in: orderIds }, state: { in: ['PENDING', 'REVIEW', 'HELD_NO_MEMBER'] } }, data: { state: 'VOIDED' } });
  });
  afterAll(async () => {
    for (const r of restore.splice(0).reverse()) await r();
    const claimIds = (await prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: orderIds } }, select: { id: true } })).map((c) => c.id);
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claimIds } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.externalClaimAttempt.deleteMany({ where: { userId: { in: [...userIds, ...guestPhones.map((p) => `guest:${p}`)] } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claimIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  let seq = Math.floor(Math.random() * 1e5);
  const newPhone = () => `09${String(seq++ % 1e5).padStart(5, '0')}683`;
  async function mkUser() {
    const u = await createUser(prisma, { phone: newPhone(), zaloId: `zalo_${randCode(10)}`, phoneVerifiedAt: new Date() });
    userIds.push(u.id);
    return u;
  }

  /** Đơn sàn như Pancake gửi. */
  function payload(code: string, channel: Channel, o: OrderOpts) {
    const retail = Math.max(o.goods ?? 0, 100_000);
    const delivered = o.deliveredDaysAgo === undefined ? 20 : o.deliveredDaysAgo;
    return {
      id: code,
      status: delivered === null ? 2 : 3,
      marketplace_id: MARKETS[channel],
      bill_phone_number: '*******683',
      items: [{ quantity: 1, discount_each_product: 0, variation_info: { retail_price: retail } }],
      ...(o.goods === null ? {} : { total_price: retail, total_price_after_sub_discount: o.goods }),
      total_discount: 0,
      inserted_at: new Date(Date.now() - 25 * DAY).toISOString(),
      updated_at: (o.updatedAt ?? new Date()).toISOString(),
      ...(delivered === null ? {} : { status_history: [{ status: 3, updated_at: new Date(Date.now() - delivered * DAY).toISOString() }] }),
    };
  }
  async function send(code: string, channel: Channel, o: OrderOpts, over: Record<string, unknown> = {}) {
    await ingestAndApply(prisma, { config: config(), notifier }, { ...payload(code, channel, o), ...over }, MAP);
    const row = await prisma.externalOrder.findUniqueOrThrow({ where: { pancakeOrderId: code } });
    if (!orderIds.includes(row.id)) orderIds.push(row.id);
    return row;
  }
  const claimOf = (externalOrderId: string) => prisma.externalPointsClaim.findUniqueOrThrow({ where: { externalOrderId } });
  const ledger = (userId: string) => prisma.pointsTransaction.findMany({ where: { userId, reason: { startsWith: 'MARKETPLACE_ORDER' } } });
  /** Khách quét đơn chưa có tiền hàng. */
  async function stuck(channel: Channel, over: Partial<OrderOpts> = {}, user?: { id: string }) {
    const u = user ?? (await mkUser());
    const code = `RP${randCode(12)}`;
    const order = await send(code, channel, { goods: null, updatedAt: new Date(Date.now() - DAY), ...over });
    expect(order).toMatchObject({ goodsValue: null, channel });
    const res = await claims().submit(u.id, code);
    return { user: u, code, order, res };
  }

  it.each(['shopee', 'tiktok', 'lazada'] as const)('%s: cron 30 phút tự gỡ yêu cầu kẹt khi đơn có tiền hàng, không ai phải bấm duyệt', async (channel) => {
    const { user, code } = await stuck(channel);
    await send(code, channel, { goods: 320_000 });
    const chat = { sweep: async () => ({ linked: 0, created: 0, lapsed: 0 }) };
    const loyalty = { recalcTier: async () => undefined };
    const cron = new ExternalClaimCron(prisma, config(), notifier, claims(), {} as never, chat as never, loyalty as never);
    await cron.everyThirtyMinutes();
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([16_000]);
    await cron.everyThirtyMinutes();
    expect(await ledger(user.id)).toHaveLength(1);
  });

  it.each(['shopee', 'tiktok', 'lazada'] as const)('%s: đơn thiếu tiền hàng rồi có tiền hàng: tự cộng đúng 5 phần trăm, đúng một dòng điểm dù cron chạy chồng', async (channel) => {
    const { user, code, order, res } = await stuck(channel);
    expect(res).toMatchObject({ status: 'REVIEW', points: null, goodsPending: true });
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', points: 0, reviewReason: GOODS_PENDING_REVIEW_REASON });
    expect((await claims().listMine(user.id, 1, 10)).data[0]).toMatchObject({ state: 'REVIEW', goodsPending: true });
    await release();
    expect(await ledger(user.id)).toHaveLength(0);

    await send(code, channel, { goods: 320_000 });
    await Promise.all([claims().repriceGoodsPending(), claims().repriceGoodsPending(), claims().repriceGoodsPending()]);
    const claim = await claimOf(order.id);
    expect(claim).toMatchObject({ state: 'PENDING', points: 16_000, reviewReason: null, decidedById: null });
    expect(await prisma.externalClaimEvent.count({ where: { claimId: claim.id, action: 'REPRICE' } })).toBe(1);

    await Promise.all([release(), release()]);
    await claims().repriceGoodsPending();
    await release();
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([16_000]);
    expect(await claimOf(order.id)).toMatchObject({ state: 'CREDITED', points: 16_000 });
    expect((await claims().listMine(user.id, 1, 10)).data[0]).not.toHaveProperty('goodsPending');

    await claims().submit(user.id, code).catch(() => undefined);
    await claims().repriceGoodsPending();
    await release();
    expect(await ledger(user.id)).toHaveLength(1);
  });

  it('đơn vẫn thiếu tiền hàng: mỗi lượt cron hỏi lại Pancake đúng mã đó; có số thì tính lại ngay trong lượt', async () => {
    const { code, order } = await stuck('lazada');
    await claims().repriceGoodsPending();
    expect(lookup.mock.calls.map((c) => c[0])).toContain(code);
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', reviewReason: GOODS_PENDING_REVIEW_REASON });

    lookup.mockImplementation(async () => {
      await send(code, 'lazada', { goods: 200_000 });
      return true;
    });
    await claims().repriceGoodsPending();
    expect(await claimOf(order.id)).toMatchObject({ state: 'PENDING', points: 10_000 });
  });

  it.each([0, -5_801])('sàn gửi tiền hàng %d: nằm ở hàng chờ duyệt với lý do riêng, cron chạy mãi không cộng, không từ chối, không nhắn khách; nhân viên huỷ được', async (goods) => {
    const { user, order, res } = await stuck('lazada', { goods });
    expect(res).toMatchObject({ status: 'REVIEW', points: null });
    expect(res).not.toHaveProperty('goodsPending');
    for (let i = 0; i < 3; i++) {
      await claims().repriceGoodsPending();
      await release();
    }
    const claim = await claimOf(order.id);
    expect(claim).toMatchObject({ state: 'REVIEW', points: 0, reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON, decidedById: null });
    expect((await admin().list({ page: 1, limit: 100, state: 'REVIEW', q: claim.id })).data).toEqual([expect.objectContaining({ id: claim.id, reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON })]);
    expect((await claims().listMine(user.id, 1, 10)).data[0]).not.toHaveProperty('goodsPending');
    expect(await ledger(user.id)).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
    const actor = await mkUser();
    await expect(admin().approve(claim.id, actor.id)).rejects.toThrow('Đơn chưa có tiền hàng hợp lệ');
    await admin().voidClaim(claim.id, actor.id, 'Sàn không trả tiền hàng', false);
    expect((await claimOf(order.id)).state).toBe('VOIDED');
  });

  it('mã đang ghi "chưa tính được tiền hàng" mà sàn gửi số âm, kể cả đã quá hạn hỏi lại Pancake: đổi lý do đúng một lần dù cron chạy chồng, giữ lý do khác', async () => {
    const { user, code, order } = await stuck('shopee');
    const old = await claimOf(order.id);
    await prisma.externalPointsClaim.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 80 * DAY), reviewReason: `${NO_PHONE_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}` } });
    await send(code, 'shopee', { goods: -5_801 });
    await Promise.all([claims().repriceGoodsPending(), claims().repriceGoodsPending()]);
    await claims().repriceGoodsPending();
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', points: 0, reviewReason: `${NO_PHONE_REVIEW_REASON}; ${GOODS_NOT_POSITIVE_REVIEW_REASON}` });
    expect(await prisma.externalClaimEvent.count({ where: { claimId: old.id, action: 'TO_REVIEW' } })).toBe(1);
    expect(notify).not.toHaveBeenCalled();
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('đã dính số 0 rồi sàn gửi số dương: có điểm dự tính nhưng không tự cộng, nhân viên duyệt mới cộng', async () => {
    const { user, code, order } = await stuck('shopee', { goods: 0 });
    await send(code, 'shopee', { goods: 100_000 });
    await claims().repriceGoodsPending();
    await release();
    const claim = await claimOf(order.id);
    expect(claim).toMatchObject({ state: 'REVIEW', points: 5_000, reviewReason: GOODS_RECOVERED_REVIEW_REASON });
    expect(await ledger(user.id)).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
    await admin().approve(claim.id, (await mkUser()).id);
    await release();
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([5_000]);
  });

  it('mã đang chờ cộng, sàn gửi bản mới có tiền món về 0 mà thiếu số sau giảm: không cộng theo số cũ, về hàng chờ duyệt với lý do', async () => {
    const user = await mkUser();
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'shopee', { goods: 100_000, updatedAt: new Date(Date.now() - DAY) });
    await claims().submit(user.id, code);
    expect(await claimOf(order.id)).toMatchObject({ state: 'PENDING', points: 5_000 });
    notify.mockClear();
    const free = { items: [{ quantity: 1, discount_each_product: 100_000, variation_info: { retail_price: 100_000 } }], total_price_after_sub_discount: undefined };
    expect(await send(code, 'shopee', { goods: 100_000 }, free)).toMatchObject({ goodsValue: null });
    await claims().repriceGoodsPending();
    await release();
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON });
    expect(await ledger(user.id)).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it.each(['chờ cộng', 'đang giữ chờ thành viên, sắp hết hạn'])('khách chưa đăng nhập, mã %s mà sàn đổi về số âm: nhân viên thấy ở hàng chờ duyệt, không hết hạn trong im lặng, không nhắn khách', async (stage) => {
    const phone = newPhone();
    guestPhones.push(phone);
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'shopee', { goods: 100_000, updatedAt: new Date(Date.now() - DAY) });
    await claims().submitGuest({ code, phone });
    if (stage !== 'chờ cộng') {
      await release();
      expect((await claimOf(order.id)).state).toBe('HELD_NO_MEMBER');
      await prisma.externalPointsClaim.update({ where: { externalOrderId: order.id }, data: { holdUntil: new Date(Date.now() - 1_000) } });
    }
    forwardPointsByPhone.mockClear();
    await send(code, 'shopee', { goods: -5_801 });
    await Promise.all([claims().repriceGoodsPending(), claims().repriceGoodsPending()]);
    await release();
    await lapseExpiredScanClaims(prisma, config(), new Date());
    const claim = await claimOf(order.id);
    expect(claim).toMatchObject({ state: 'REVIEW', reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON, holdUntil: null, userId: null });
    expect((await admin().list({ page: 1, limit: 100, state: 'REVIEW', q: claim.id })).data).toHaveLength(1);
    expect(await prisma.externalClaimEvent.count({ where: { claimId: claim.id, action: 'TO_REVIEW' } })).toBe(1);
    expect(forwardPointsByPhone).not.toHaveBeenCalled();
  });

  it('mã đang chờ duyệt vì lý do khác mà sàn đổi về 0: ghi thêm lý do; số dương rồi lại về 0 thì lý do theo đúng số mới nhất', async () => {
    const user = await mkUser();
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'tiktok', { goods: 2_500_000, updatedAt: new Date(Date.now() - DAY) });
    await claims().submit(user.id, code);
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', reviewReason: ABOVE_LIMIT_REVIEW_REASON });
    notify.mockClear();
    await send(code, 'tiktok', { goods: 0 });
    await Promise.all([claims().repriceGoodsPending(), claims().repriceGoodsPending()]);
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', reviewReason: `${ABOVE_LIMIT_REVIEW_REASON}; ${GOODS_NOT_POSITIVE_REVIEW_REASON}` });
    await send(code, 'tiktok', { goods: 100_000 });
    await claims().repriceGoodsPending();
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', points: 5_000, reviewReason: GOODS_RECOVERED_REVIEW_REASON });
    await send(code, 'tiktok', { goods: 0 });
    await claims().repriceGoodsPending();
    await claims().repriceGoodsPending();
    await release();
    const claim = await claimOf(order.id);
    expect(claim).toMatchObject({ state: 'REVIEW', reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON });
    expect(await prisma.externalClaimEvent.count({ where: { claimId: claim.id, action: 'TO_REVIEW' } })).toBe(2);
    expect(await ledger(user.id)).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('đơn chưa tới hạn cộng: sang chờ cộng, báo khách một lần, chưa cộng điểm', async () => {
    const { user, code, order } = await stuck('shopee', { deliveredDaysAgo: 2 });
    await send(code, 'shopee', { goods: 100_000, deliveredDaysAgo: 2 });
    notify.mockClear();
    await claims().repriceGoodsPending();
    await claims().repriceGoodsPending();
    await release();
    expect(await claimOf(order.id)).toMatchObject({ state: 'PENDING', points: 5_000 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('khách chưa đăng nhập: tính lại rồi giữ điểm chờ thành viên', async () => {
    const phone = newPhone();
    guestPhones.push(phone);
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'shopee', { goods: null, updatedAt: new Date(Date.now() - DAY) });
    expect(await claims().submitGuest({ code, phone })).toMatchObject({ status: 'REVIEW', goodsPending: true });
    await send(code, 'shopee', { goods: 100_000 });
    await claims().repriceGoodsPending();
    expect(await claimOf(order.id)).toMatchObject({ state: 'PENDING', points: 5_000, userId: null, orderPhone: phone });
    await release();
    expect(await claimOf(order.id)).toMatchObject({ state: 'HELD_NO_MEMBER', points: 5_000 });
  });

  it('khách chưa đăng nhập, tiền hàng về sau hạn giữ tính theo ngày giao: vẫn được giữ đủ hạn từ lúc tính lại và được báo, không mất điểm', async () => {
    const phone = newPhone();
    guestPhones.push(phone);
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'shopee', { goods: null, deliveredDaysAgo: 50, updatedAt: new Date(Date.now() - DAY) });
    await claims().submitGuest({ code, phone });
    await send(code, 'shopee', { goods: 100_000, deliveredDaysAgo: 50 });
    forwardPointsByPhone.mockClear();
    await claims().repriceGoodsPending();
    expect(forwardPointsByPhone).toHaveBeenCalledTimes(1);
    await release();
    const held = await claimOf(order.id);
    expect(held).toMatchObject({ state: 'HELD_NO_MEMBER', points: 5_000 });
    expect(held.holdUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    await lapseExpiredScanClaims(prisma, config(), new Date());
    expect((await claimOf(order.id)).state).toBe('HELD_NO_MEMBER');
  });

  it('khách chưa đăng nhập, nhân viên duyệt trước lượt tính lại: hạn giữ tính từ lúc duyệt, không mất điểm', async () => {
    const phone = newPhone();
    guestPhones.push(phone);
    const actor = await mkUser();
    const code = `RP${randCode(12)}`;
    const order = await send(code, 'shopee', { goods: null, deliveredDaysAgo: 50, updatedAt: new Date(Date.now() - DAY) });
    await claims().submitGuest({ code, phone });
    await send(code, 'shopee', { goods: 100_000, deliveredDaysAgo: 50 });
    await admin().approve((await claimOf(order.id)).id, actor.id);
    await release();
    const held = await claimOf(order.id);
    expect(held).toMatchObject({ state: 'HELD_NO_MEMBER', points: 5_000 });
    expect(held.holdUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  it('mã nhân viên từng mở lại rồi gắn tay: có tiền hàng vẫn cần người khác duyệt', async () => {
    const { user, code, order } = await stuck('shopee');
    const claim = await claimOf(order.id);
    await prisma.externalClaimEvent.create({ data: { claimId: claim.id, action: 'VOID_REOPEN', fromState: 'REVIEW', toState: 'VOIDED', actorId: 'nv-a', createdAt: new Date(Date.now() - 2 * 36e5) } });
    await prisma.externalClaimEvent.create({ data: { claimId: claim.id, action: 'ATTACH', fromState: 'VOIDED', toState: 'REVIEW', actorId: 'nv-a', userIdAfter: user.id, createdAt: new Date(Date.now() - 36e5) } });
    await send(code, 'shopee', { goods: 100_000 });
    await claims().repriceGoodsPending();
    await release();
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', points: 5_000, reviewReason: REOPENED_REVIEW_REASON });
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('đơn hoàn một phần: có tiền hàng vẫn chờ người kiểm', async () => {
    const { user, order } = await stuck('tiktok');
    await prisma.externalOrder.update({ where: { id: order.id }, data: { goodsValue: 100_000, status: 'PARTIAL_RETURN' } });
    await claims().repriceGoodsPending();
    await release();
    expect(await claimOf(order.id)).toMatchObject({ state: 'REVIEW', reviewReason: PARTIAL_RETURN_REVIEW_REASON });
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('nhân viên huỷ claim cùng lúc hệ thống tính lại: claim đã huỷ không được cộng', async () => {
    const { user, code, order } = await stuck('lazada');
    const actor = await mkUser();
    await send(code, 'lazada', { goods: 100_000 });
    const claim = await claimOf(order.id);
    await Promise.allSettled([claims().repriceGoodsPending(), admin().voidClaim(claim.id, actor.id, 'Khách báo nhầm đơn', false), claims().repriceGoodsPending()]);
    await release();
    expect((await claimOf(order.id)).state).toBe('VOIDED');
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('luật từng bị lý do thiếu tiền hàng che vẫn chặn: nhân viên, vượt ngưỡng, đơn không có SĐT, vượt trần tháng', async () => {
    const staff = await stuck('shopee');
    await prisma.user.update({ where: { id: staff.user.id }, data: { role: 'STAFF' } });
    const big = await stuck('tiktok');
    const noPhone = await stuck('lazada');
    const cap = await stuck('shopee');
    const other = await stuck('shopee', {}, cap.user);
    await prisma.externalPointsClaim.update({ where: { externalOrderId: other.order.id }, data: { state: 'PENDING', points: 197_000, reviewReason: null } });

    await send(staff.code, 'shopee', { goods: 100_000 });
    await send(big.code, 'tiktok', { goods: 2_500_000 });
    await send(noPhone.code, 'lazada', { goods: 100_000 });
    await prisma.externalOrder.update({ where: { id: noPhone.order.id }, data: { phone: null, phoneMask: null, phoneLast3: null } });
    await send(cap.code, 'shopee', { goods: 100_000 });
    await claims().repriceGoodsPending();
    await release();

    expect(await claimOf(staff.order.id)).toMatchObject({ state: 'REVIEW', points: 5_000, reviewReason: STAFF_MEMBER_REVIEW_REASON });
    expect(await claimOf(big.order.id)).toMatchObject({ state: 'REVIEW', points: 125_000, reviewReason: ABOVE_LIMIT_REVIEW_REASON });
    expect(await claimOf(noPhone.order.id)).toMatchObject({ state: 'REVIEW', points: 5_000, reviewReason: NO_PHONE_REVIEW_REASON });
    expect(await claimOf(cap.order.id)).toMatchObject({ state: 'REVIEW', points: 3_000, reviewReason: MONTHLY_CAP_REVIEW_REASON });
    for (const c of [staff, big, noPhone, cap]) expect(await ledger(c.user.id)).toHaveLength(0);
  });

  it('nhân viên duyệt cùng lúc hệ thống tính lại: điểm cộng đúng một lần', async () => {
    const { user, code, order } = await stuck('shopee');
    const actor = await mkUser();
    await send(code, 'shopee', { goods: 100_000 });
    const claim = await claimOf(order.id);
    await Promise.allSettled([claims().repriceGoodsPending(), admin().approve(claim.id, actor.id), claims().repriceGoodsPending()]);
    await Promise.all([release(), release()]);
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([5_000]);
  });

  it('đơn huỷ: không tính lại, không cộng', async () => {
    const { user, code, order } = await stuck('tiktok');
    await send(code, 'tiktok', { goods: 100_000 }, { status: 6 });
    await claims().repriceGoodsPending();
    await release();
    expect((await claimOf(order.id)).state).not.toBe('PENDING');
    expect(await ledger(user.id)).toHaveLength(0);
  });
});
