import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ExternalChatService } from '../../src/modules/external-points/external-chat.service';
import { ensureChatClaim } from '../../src/modules/external-points/external-chat.claim';
import { releaseDueClaims } from '../../src/modules/external-points/external-claim-release';
import { ingestAndApply } from '../../src/modules/external-points/external-order.sync';
import { createOrder, createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;
const HOUR = 3600_000;
const NO_CHAT = { marketplaceIds: { '-3': 'shopee' }, chatSources: [] as string[] };

/**
 * Đơn từ nguồn Pancake chưa khai: báo quản trị một lần cho mỗi khoá, xếp lại khi khoá được khai, và đóng webhook không bao giờ
 * khớp đơn Tubu. Postgres thật; mốc `later` đẩy đơn qua khỏi 60 phút chờ đơn app tới sớm.
 */
describe('Nguồn đơn chưa khai (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const pids: string[] = [];
  const eventIds: string[] = [];
  const notify = jest.fn(async (..._args: unknown[]) => undefined);
  let adminId = '';
  // Tin quản trị chỉ tới 20 admin đầu: admin do spec khác để lại phải tạm khoá thì admin của ca này mới chắc chắn được báo.
  let otherAdminIds: string[] = [];

  const config = () => new SystemConfigService(prisma);
  const service = () => new ExternalChatService(prisma, config(), { notify, notifySafe: notify } as never);
  const later = () => new Date(Date.now() + 2 * HOUR);
  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const newKey = () => `-8|IT${randCode(10)}|`;

  async function pin(key: string, value: Prisma.InputJsonValue) {
    restore.push(await pinConfig(prisma, key, value));
  }
  const declare = (...keys: string[]) => pin('pancake.order_source_map', { ...NO_CHAT, chatSources: keys });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const admin = await createUser(prisma, { role: 'ADMIN', phone: phone() });
    adminId = admin.id;
    userIds.push(adminId);
    const others = await prisma.user.findMany({ where: { role: 'ADMIN', isBlocked: false, id: { not: adminId } }, select: { id: true } });
    otherAdminIds = others.map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: otherAdminIds } }, data: { isBlocked: true } });
  });

  beforeEach(async () => {
    notify.mockClear();
    await pin('loyalty.chat_order_points_enabled', true);
    await pin('loyalty.earn_pct', 2);
    await pin('loyalty.chat_order_earn_pct', null);
    await pin('loyalty.chat_order_monthly_points_cap', 200_000);
    await pin('loyalty.chat_order_review_above_vnd', 5_000_000);
    await pin('loyalty.chat_order_require_carrier', true);
    await pin('loyalty.external_since', null);
    await declare();
  });

  afterEach(async () => {
    for (const r of restore.splice(0).reverse()) await r();
  });

  afterAll(async () => {
    await prisma.user.updateMany({ where: { id: { in: otherAdminIds } }, data: { isBlocked: false } });
    const orders = await prisma.externalOrder.findMany({ where: { pancakeOrderId: { in: pids } }, select: { id: true } });
    const claims = await prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: orders.map((o) => o.id) } }, select: { id: true } });
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claims.map((c) => c.id) } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claims.map((c) => c.id) } } });
    await prisma.externalOrder.deleteMany({ where: { pancakeOrderId: { in: pids } } });
    await prisma.pancakeWebhookEvent.deleteMany({ where: { id: { in: eventIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  function payload(key: string, over: { status?: number } = {}) {
    const [orderSources, account] = key.split('|');
    const id = `ZL${randCode(10)}`;
    pids.push(id);
    const delivered = new Date(Date.now() - 2 * DAY).toISOString();
    return {
      id,
      status: over.status ?? 3,
      order_sources: orderSources,
      account,
      bill_phone_number: phone(),
      items: [{ quantity: 1, variation_info: { retail_price: 500_000 } }],
      total_price: 500_000,
      inserted_at: new Date(Date.now() - 5 * DAY).toISOString(),
      updated_at: new Date().toISOString(),
      partner: { extend_code: `GHN${randCode(9)}` },
      status_history: [{ status: over.status ?? 3, updated_at: delivered }],
    };
  }
  async function store(p: Record<string, unknown>, chatSources: string[] = []) {
    await ingestAndApply(prisma, {}, p, { ...NO_CHAT, chatSources });
    return String(p['id']);
  }
  const claimsOf = (pancakeOrderId: string) => prisma.externalPointsClaim.findMany({ where: { externalOrder: { pancakeOrderId } } });
  const rowOf = (pancakeOrderId: string) => prisma.externalOrder.findUniqueOrThrow({ where: { pancakeOrderId } });
  const keyOf = (call: unknown[]) => (call[3] as { dedupeKey?: string } | undefined)?.dedupeKey ?? '';
  const noticesFor = (key: string) => notify.mock.calls.filter((c) => c[0] === adminId && keyOf(c).endsWith(`:${key}`));
  async function tubuOrderFor(pancakeOrderId: string) {
    const user = await createUser(prisma, { phone: phone() });
    userIds.push(user.id);
    await createOrder(prisma, { userId: user.id, pancakeOrderId });
  }

  describe('báo quản trị', () => {
    it('khoá lạ có nhiều đơn: mỗi lượt chỉ một tin, khoá chống lặp theo nguồn, có đích mở bảng nguồn và không lộ khoá, SĐT, mã đơn', async () => {
      const key = newKey();
      const p1 = payload(key);
      await store(p1);
      await store(payload(key));
      await service().sweep(later());
      await service().sweep(later());
      const calls = noticesFor(key);
      expect(calls).toHaveLength(2);
      expect(new Set(calls.map(keyOf)).size).toBe(1);
      const [, template, data] = calls[0] as unknown as [string, string, Record<string, string>];
      expect(template).toBe('OPS_HEALTH_ALERT');
      expect(data['screen']).toBe('external-sources');
      const text = `${data['title']} ${data['summary']}`;
      expect(text).not.toContain(key.split('|')[1]);
      expect(text).not.toContain(p1.bill_phone_number);
      expect(text).not.toContain(p1.id);
    });

    it('chưa đủ 60 phút, khoá đã khai, khoá rỗng, đơn đã khớp đơn Tubu: không báo', async () => {
      const fresh = newKey();
      await store(payload(fresh));
      await service().sweep(new Date());
      expect(noticesFor(fresh)).toHaveLength(0);

      const declared = newKey();
      await store(payload(declared));
      await declare(declared);
      const appKey = newKey();
      await tubuOrderFor(await store(payload(appKey)));
      await store(payload('||'));
      await service().sweep(later());
      expect(noticesFor(declared)).toHaveLength(0);
      expect(noticesFor(appKey)).toHaveLength(0);
      expect(noticesFor('||')).toHaveLength(0);
    });
  });

  describe('xếp lại sau khi khai nguồn', () => {
    it('đơn đã lưu thành CHAT và có đúng một claim; chạy lại không nhân đôi', async () => {
      const key = newKey();
      const pid = await store(payload(key));
      expect(await rowOf(pid)).toMatchObject({ source: 'UNKNOWN' });
      expect(await claimsOf(pid)).toHaveLength(0);
      await declare(key);
      await service().sweep(later());
      await service().sweep(later());
      expect(await rowOf(pid)).toMatchObject({ source: 'CHAT' });
      expect(await claimsOf(pid)).toMatchObject([{ kind: 'PHONE', state: 'PENDING', points: 10_000 }]);
    });

    it('hai lượt quét cùng lúc chỉ ra một claim', async () => {
      const key = newKey();
      const pid = await store(payload(key));
      await declare(key);
      await Promise.all([service().sweep(later()), service().sweep(later())]);
      expect(await claimsOf(pid)).toHaveLength(1);
    });

    it('khoá của quầy không khai thì không được điểm dù khoá khác được khai', async () => {
      const chat = newKey();
      const counter = newKey();
      const pid = await store(payload(counter));
      await declare(chat);
      await service().sweep(later());
      expect(await rowOf(pid)).toMatchObject({ source: 'UNKNOWN' });
      expect(await claimsOf(pid)).toHaveLength(0);
    });

    it('đơn huỷ (6) và hoàn (5) không ra điểm', async () => {
      const key = newKey();
      const cancelled = await store(payload(key, { status: 6 }));
      const returned = await store(payload(key, { status: 5 }));
      await declare(key);
      await service().sweep(later());
      expect(await claimsOf(cancelled)).toHaveLength(0);
      expect(await claimsOf(returned)).toHaveLength(0);
    });

    it('đơn tới chưa đủ 60 phút (đơn app có thể tới sớm) thì chưa xếp lại', async () => {
      const key = newKey();
      const pid = await store(payload(key));
      await declare(key);
      await service().sweep(new Date());
      expect(await rowOf(pid)).toMatchObject({ source: 'UNKNOWN' });
      expect(await claimsOf(pid)).toHaveLength(0);
    });

    it('đơn đã gắn với đơn Tubu không thành đơn chat, kể cả khi dòng ngoài đã là CHAT', async () => {
      const key = newKey();
      const unknownPid = await store(payload(key));
      const chatPid = await store(payload(key), [key]);
      for (const pid of [unknownPid, chatPid]) await tubuOrderFor(pid);
      await declare(key);
      await service().sweep(later());
      expect(await rowOf(unknownPid)).toMatchObject({ source: 'UNKNOWN' });
      expect(await claimsOf(unknownPid)).toHaveLength(0);
      expect(await ensureChatClaim(prisma, { config: config() }, chatPid)).toBe('SKIPPED');
      expect(await claimsOf(chatPid)).toHaveLength(0);
    });

    it('gỡ khoá khỏi bản đồ không đụng claim đã có', async () => {
      const key = newKey();
      const pid = await store(payload(key));
      await declare(key);
      await service().sweep(later());
      const before = await claimsOf(pid);
      expect(before).toHaveLength(1);
      await declare();
      await service().sweep(later());
      expect(await claimsOf(pid)).toEqual(before);
      expect(await rowOf(pid)).toMatchObject({ source: 'CHAT' });
    });
  });

  describe('đơn app gắn pancakeOrderId sau khi claim chat đã lập', () => {
    it('tới lượt cộng thì claim bị huỷ kèm lý do, không có dòng điểm chat nào', async () => {
      await pin('loyalty.external_pending_days', 14);
      const key = newKey();
      const p = payload(key);
      const member = await createUser(prisma, { phone: p.bill_phone_number, phoneVerifiedAt: new Date() });
      userIds.push(member.id);
      const pid = await store(p);
      await declare(key);
      await service().sweep(later());
      expect(await claimsOf(pid)).toMatchObject([{ state: 'PENDING', userId: member.id }]);

      await createOrder(prisma, { userId: member.id, pancakeOrderId: pid });
      await releaseDueClaims(prisma, config(), { notify, notifySafe: notify, forwardPointsByPhone: notify } as never, new Date(Date.now() + 30 * DAY));
      expect(await claimsOf(pid)).toMatchObject([{ state: 'VOIDED' }]);
      expect(await prisma.pointsTransaction.count({ where: { reason: `PANCAKE_CHAT_ORDER:${pid}` } })).toBe(0);
    });
  });

  describe('webhook không khớp đơn Tubu', () => {
    async function event(pancakeOrderId: string, ageHours: number, extra: Record<string, unknown> = {}) {
      const e = await prisma.pancakeWebhookEvent.create({
        data: { eventType: 'orders', rawPayload: { id: pancakeOrderId, ...extra }, status: 'UNMATCHED', attempts: 4, receivedAt: new Date(Date.now() - ageHours * HOUR) },
      });
      eventIds.push(e.id);
      return e.id;
    }
    const eventOf = (id: string) => prisma.pancakeWebhookEvent.findUniqueOrThrow({ where: { id } });

    it('quá lượt ghép và đơn đã lưu ở đơn ngoài: IGNORED có lý do; còn trong 60 phút, không lưu, hay mang mã Tubu thì giữ UNMATCHED', async () => {
      const pid = await store(payload(newKey()));
      const old = await event(pid, 2);
      const young = await event(pid, 0);
      const stray = await event(`ZL${randCode(10)}`, 2);
      const appCoded = await event(pid, 2, { note: 'Order code: TB7K4M' });
      await service().sweep(new Date());
      expect((await eventOf(old)).status).toBe('IGNORED');
      expect((await eventOf(old)).error).toContain('Đơn ngoài app');
      for (const id of [young, stray, appCoded]) expect((await eventOf(id)).status).toBe('UNMATCHED');
      const appCustomId = await event(pid, 2, { custom_id: 'TB7K4M' });
      await service().sweep(new Date());
      expect((await eventOf(appCustomId)).status).toBe('UNMATCHED');
    });
  });
});
