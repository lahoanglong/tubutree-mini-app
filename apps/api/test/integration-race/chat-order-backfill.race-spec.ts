import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  estimateChatPoints,
  ordersToStore,
  pullSourceOrders,
  selectMissingChatOrders,
  storeMissingChatOrders,
  undoChatOrderBackfill,
  type JournalLine,
} from '../../src/modules/external-points/chat-order-backfill';
import { backfillChatClaims, ensureChatClaim, linkClaimsByPhone } from '../../src/modules/external-points/external-chat.claim';
import { ingestExternalOrder } from '../../src/modules/external-points/external-order.ingest';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createOrder, createUser, deleteItData, pinConfig, randCode, uniquePhone, warmPool } from './helpers';

const DAY = 864e5;
const MAP = { marketplaceIds: { '-3': 'shopee' }, chatSources: ['-8|itacc|'] };
const NOW = new Date();
const SINCE = new Date(NOW.getTime() - 30 * DAY);
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

/** Kéo bù đơn chat bị bỏ sót trên Postgres THẬT: chọn đơn, nạp, chạy lại, webhook chen vào, và hoàn tác. */
describe('Kéo bù đơn chat bị bỏ sót (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const pancakeIds: string[] = [];
  const config = () => new SystemConfigService(prisma);
  const pin = async (key: string, value: Prisma.InputJsonValue) => void restore.push(await pinConfig(prisma, key, value));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  beforeEach(async () => {
    await pin('pancake.order_source_map', MAP);
    await pin('loyalty.chat_order_points_enabled', true);
    await pin('loyalty.earn_pct', 2);
    await pin('loyalty.chat_order_earn_pct', 2);
    await pin('loyalty.chat_order_monthly_points_cap', 200_000);
    await pin('loyalty.chat_order_creator_monthly_points', 1_000_000);
    await pin('loyalty.chat_order_review_above_vnd', 5_000_000);
    await pin('loyalty.chat_order_require_carrier', true);
    await pin('loyalty.chat_unclaimed_hold_days', 30);
    await pin('loyalty.external_pending_days', 14);
    await pin('loyalty.external_since', SINCE.toISOString().slice(0, 10));
  });
  afterEach(async () => {
    for (const r of restore.splice(0).reverse()) await r();
  });
  afterAll(async () => {
    const orders = await prisma.externalOrder.findMany({ where: { pancakeOrderId: { in: pancakeIds } }, select: { id: true, claim: { select: { id: true } } } });
    const claimIds = orders.flatMap((o) => (o.claim ? [o.claim.id] : []));
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claimIds } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claimIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  function chat(over: Record<string, unknown> = {}): Record<string, unknown> {
    const id = `BF${randCode(12)}`;
    pancakeIds.push(id);
    return {
      id,
      status: 3,
      order_sources: '-8',
      account: 'itacc',
      bill_phone_number: uniquePhone(),
      items: [{ quantity: 1, variation_info: { retail_price: 500_000 } }],
      total_price: 500_000,
      inserted_at: ago(10),
      updated_at: ago(5),
      partner: { extend_code: `GHN${randCode(9)}` },
      status_history: [{ status: 3, updated_at: ago(6) }],
      ...over,
    };
  }
  const select = (orders: Record<string, unknown>[]) => selectMissingChatOrders(prisma, config(), orders, SINCE);
  async function store(orders: Record<string, unknown>[]) {
    const lines: JournalLine[] = [];
    const res = await storeMissingChatOrders(prisma, config(), orders, (l) => void lines.push(l));
    return { res, lines };
  }
  const row = (o: Record<string, unknown>) => prisma.externalOrder.findUnique({ where: { pancakeOrderId: String(o['id']) }, include: { claim: true } });

  it('kéo hết các trang, bỏ trùng, nghỉ giữa các trang; chạm trần thì ném', async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
    const pages = [page(50, 0), page(3, 49)];
    const listUpdatedOrders = jest.fn(async (o: { page: number }) => pages[o.page - 1] as never);
    const rest = jest.fn(async () => undefined);
    expect(await pullSourceOrders({ listUpdatedOrders }, '-8', SINCE, rest)).toHaveLength(52);
    expect(rest).toHaveBeenCalledTimes(1);
    await expect(pullSourceOrders({ listUpdatedOrders: jest.fn(async () => page(50, 0) as never) }, '-8', SINCE, rest)).rejects.toThrow('danh sách có thể thiếu');
  });

  it('chỉ chọn đơn chat đã khai nguồn, chưa lưu, có ngày tạo và sau mốc; cũ đứng trước', async () => {
    const buyer = await createUser(prisma, { phone: uniquePhone() });
    userIds.push(buyer.id);
    const app = chat();
    await createOrder(prisma, { userId: buyer.id, pancakeOrderId: String(app['id']) });
    const have = chat();
    await ingestExternalOrder(prisma, have, MAP);
    const newer = chat({ inserted_at: ago(2) });
    const older = chat({ inserted_at: ago(9) });
    const { missing, skipped } = await select([
      app,
      chat({ tags: ['MINIAPP'] }),
      have,
      chat({ account: 'chua_khai' }),
      chat({ is_from_ecommerce: true }),
      chat({ inserted_at: null }),
      chat({ inserted_at: ago(40) }),
      newer,
      older,
    ]);
    expect(missing.map((o) => o['id'])).toEqual([older['id'], newer['id']]);
    expect(skipped).toEqual({ DON_APP: 2, DA_LUU: 1, KHONG_PHAI_DON_CHAT_DA_KHAI: 2, THIEU_NGAY_TAO: 1, TRUOC_MOC: 1 });
  });

  it('nạp thành đơn CHAT, không tạo claim, không ghi sổ điểm; chạy lại không thêm dòng', async () => {
    const orders = [chat(), chat({ status_history: [] })];
    const before = await prisma.pointsTransaction.count();
    const first = await store((await select(orders)).missing);
    expect(first.res).toEqual({ created: 2, alreadyStored: 0, failed: {} });
    const again = await select(orders);
    expect(again).toEqual({ missing: [], skipped: { DA_LUU: 2 } });
    // Bỏ qua bước chọn (hai lượt chạy cùng lúc): vẫn không nhân đôi và không vào nhật ký.
    expect(await store(orders)).toEqual({ res: { created: 0, alreadyStored: 2, failed: {} }, lines: [] });
    for (const o of orders) expect(await row(o)).toMatchObject({ source: 'CHAT', status: 'DELIVERED', claim: null });
    // Thiếu lịch sử trạng thái: ngày giao lấy lần cập nhật cuối, không phải hôm nay.
    expect((await row(orders[1]!))!.deliveredAt!.toISOString()).toBe(orders[1]!['updated_at']);
    expect(await prisma.pointsTransaction.count()).toBe(before);
  });

  it('webhook đã tạo dòng trước: không cập nhật dòng của webhook dù bản kéo về mới hơn', async () => {
    const o = chat({ status: 1, status_history: [] });
    await ingestExternalOrder(prisma, o, MAP);
    const { res, lines } = await store([{ ...o, status: 6, updated_at: ago(1) }]);
    expect(res).toEqual({ created: 0, alreadyStored: 1, failed: {} });
    expect(lines).toEqual([]);
    expect(await row(o)).toMatchObject({ status: 'OPEN' });
  });

  it('ước tính bằng đúng điểm mà đường claim tạo ra, kể cả khi SĐT vượt trần tháng', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', 15_000);
    const phone = uniquePhone();
    const orders = [chat({ bill_phone_number: phone, inserted_at: ago(9) }), chat({ bill_phone_number: phone, inserted_at: ago(8) }), chat({ status: 6 }), chat({ partner: null })];
    const { missing } = await select(orders);
    const est = await estimateChatPoints(prisma, config(), missing, NOW);
    expect(est.groups).toEqual({ 'PENDING chưa có thành viên': { orders: 1, points: 10_000 }, 'REVIEW chưa có thành viên': { orders: 1, points: 10_000 } });
    expect(est.skipped).toEqual({ CLOSED: 1, NO_CARRIER: 1 });
    expect(est.expired).toEqual([]);
    expect(est.firstHoldEnds).not.toBeNull();

    await store(missing);
    for (const o of [...missing].reverse()) await ensureChatClaim(prisma, { config: config() }, String(o['id']));
    const claims = (await Promise.all(orders.map(row))).map((r) => r!.claim);
    expect(claims.map((c) => c && [c.state, c.points])).toEqual([['REVIEW', 10_000], ['PENDING', 10_000], null, null]);
  });

  it('đơn mà cron không xét (mã vận đơn không đọc được, đang hoàn) không được tính vào điểm ước tính', async () => {
    const orders = [chat(), chat({ partner: { extend_code: 'S22434453.HN1.C2.1234567890' } }), chat({ status: 4 })];
    const { missing } = await select(orders);
    const est = await estimateChatPoints(prisma, config(), missing, NOW);
    await store(missing);
    await backfillChatClaims(prisma, { config: config() }, new Date(), 500);
    const claims = (await Promise.all(orders.map(row))).map((r) => r!.claim?.points ?? null);
    expect(claims).toEqual([10_000, null, null]);
    expect(est.groups).toEqual({ 'PENDING chưa có thành viên': { orders: 1, points: 10_000 } });
    expect(est.skipped).toEqual({ CRON_KHONG_XET: 2 });
  });

  it('đơn chưa có thành viên đã quá hạn giữ điểm: không tính vào ước tính, không nạp; đơn được điểm nạp trước', async () => {
    await pin('loyalty.external_pending_days', 1);
    await pin('loyalty.chat_unclaimed_hold_days', 1);
    const expired = chat();
    const expiredNoHistory = chat({ status_history: [] });
    const cancelled = chat({ status: 6 });
    const fresh = chat({ inserted_at: ago(2), status_history: [{ status: 3, updated_at: ago(0.5) }] });
    const { missing } = await select([expired, expiredNoHistory, cancelled, fresh]);
    const est = await estimateChatPoints(prisma, config(), missing, NOW);
    expect(est.groups).toEqual({ 'PENDING chưa có thành viên': { orders: 1, points: 10_000 } });
    expect([...est.expired].sort()).toEqual([expired['id'], expiredNoHistory['id']].sort());
    expect(ordersToStore(missing, est).map((o) => o['id'])).toEqual([fresh['id'], cancelled['id']]);
  });

  it('hoàn tác xoá đơn và claim chưa ai đụng, sao lưu không có SĐT, rồi kéo bù lại được', async () => {
    const orders = [chat(), chat()];
    const { lines } = await store(orders);
    await ensureChatClaim(prisma, { config: config() }, String(orders[0]!['id']));
    const saved: unknown[] = [];
    expect(await undoChatOrderBackfill(prisma, lines, (r) => void saved.push(r))).toEqual({ removed: 2, kept: [] });
    expect(await Promise.all(orders.map(row))).toEqual([null, null]);
    expect(saved).toHaveLength(2);
    expect(JSON.stringify(saved)).toContain('CLAIM_CREATED');
    expect(JSON.stringify(saved)).not.toContain(String(orders[0]!['bill_phone_number']));
    expect((await undoChatOrderBackfill(prisma, lines, () => undefined)).kept.map((k) => k.reason)).toEqual(['KHONG_CON_DONG', 'KHONG_CON_DONG']);
    expect((await store((await select(orders)).missing)).res.created).toBe(2);
  });

  it('hoàn tác giữ đơn đã có người nhận và đơn webhook đã cập nhật', async () => {
    const phone = uniquePhone();
    const user = await createUser(prisma, { phone, phoneVerifiedAt: new Date(), zaloId: `zalo_${randCode(10)}` });
    userIds.push(user.id);
    const linked = chat({ bill_phone_number: phone });
    const touched = chat();
    const { lines } = await store([linked, touched]);
    await ensureChatClaim(prisma, { config: config() }, String(linked['id']));
    await ingestExternalOrder(prisma, { ...touched, updated_at: ago(1) }, MAP);
    const res = await undoChatOrderBackfill(prisma, lines, () => undefined);
    expect(res.removed).toBe(0);
    expect(res.kept).toEqual([
      { reason: 'YEU_CAU_DIEM_DA_XU_LY', claimId: expect.any(String), points: 10_000 },
      { reason: 'DON_DA_DOI', claimId: null, points: 0 },
    ]);
    expect(await Promise.all([linked, touched].map(row))).not.toContain(null);
  });

  it('khách đăng nhập đúng lúc hoàn tác: hoặc nhận claim, hoặc claim bị xoá trọn, không dở dang', async () => {
    for (let i = 0; i < 5; i++) {
      const phone = uniquePhone();
      const o = chat({ bill_phone_number: phone });
      const { lines } = await store([o]);
      await ensureChatClaim(prisma, { config: config() }, String(o['id']));
      const user = await createUser(prisma, { phone, phoneVerifiedAt: new Date(), zaloId: `zalo_${randCode(10)}` });
      userIds.push(user.id);
      const [link, undo] = await Promise.all([linkClaimsByPhone(prisma, { config: config() }, user), undoChatOrderBackfill(prisma, lines, () => undefined)]);
      const left = await row(o);
      if (undo.removed === 1) expect([left, link.linked]).toEqual([null, 0]);
      else expect([left!.claim!.userId, link.linked]).toEqual([user.id, 1]);
    }
  });
});
