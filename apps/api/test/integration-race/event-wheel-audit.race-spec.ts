import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ZaloOaMessageClient } from '../../src/modules/integrations/zalo-oa/zalo-oa-message.client';
import { EventQuestsAdminController } from '../../src/modules/event-quests/event-quests-admin.controller';
import { EventQuestsAdminService } from '../../src/modules/event-quests/event-quests-admin.service';
import { EventQuestsService } from '../../src/modules/event-quests/event-quests.service';
import { EventWheelAdminController } from '../../src/modules/event-wheel/event-wheel-admin.controller';
import { EventWheelAdminService } from '../../src/modules/event-wheel/event-wheel-admin.service';
import { EventWheelCampaignService } from '../../src/modules/event-wheel/event-wheel-campaign.service';
import { XMAS_2026_GIFTS, XMAS_2026_SLUG } from '../../src/modules/event-wheel/event-wheel-preset-xmas-2026';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

interface Change {
  kind: string;
  id: string;
  label: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

const WHEEL = '/admin/event-wheel';
const QUESTS = '/admin/event-quests';
const SETTINGS = {
  dailyBonusCap: 3, unverifiedDailyCap: 2, quizEnabled: true, quizPerDay: 5, quizPassScore: 4, quizTickets: 1, gameEnabled: true, gameTickets: 1, gamePassScore: 12, gameSeconds: 40,
};
const QUEST = { kind: 'SHARE_WIN', platform: 'other', title: 'Chia sẻ', ticketsReward: 1, period: 'DAILY', maxPerPeriod: 1, sortOrder: 60, isActive: true };

/** Mọi đường ghi của hai controller quản trị vòng quay để lại đúng một dòng sổ cùng transaction; lưu không đổi gì thì không có dòng nào. */
describe('Nhật ký thay đổi vòng quay (real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let base = '';
  let adminA = '';
  let adminB = '';
  const slugs: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      controllers: [EventWheelAdminController, EventQuestsAdminController],
      providers: [
        EventWheelAdminService, EventWheelCampaignService, EventQuestsAdminService, EventQuestsService,
        { provide: SystemConfigService, useValue: { get: async (_k: string, d: unknown) => d } },
        { provide: ZaloOaMessageClient, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: { headers: Record<string, string>; user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { sub: req.headers['x-admin'], role: 'ADMIN' };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    prisma = app.get(PrismaService);
    await warmPool(prisma);
    adminA = (await createUser(prisma, { fullName: 'Chị A', role: 'ADMIN' })).id;
    adminB = (await createUser(prisma, { fullName: 'Anh B', role: 'ADMIN' })).id;
  });

  afterAll(async () => {
    if (prisma) {
      const ids = (await prisma.seasonalEvent.findMany({ where: { slug: { in: [...slugs, 'christmas-2026', XMAS_2026_SLUG] } }, select: { id: true } })).map((e) => e.id);
      await prisma.adminAuditLog.deleteMany({ where: { targetIds: { hasSome: ids } } });
      await prisma.seasonalEventQuest.deleteMany({ where: { eventId: { in: ids } } });
      await prisma.seasonalEventQuestSettings.deleteMany({ where: { eventId: { in: ids } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: ids } } });
      await prisma.coupon.deleteMany({ where: { scopeMeta: { path: ['template'], equals: XMAS_2026_SLUG } } });
      await deleteItData(prisma, { userIds: [adminA, adminB], productIds });
    }
    await app?.close();
  });

  async function call(method: string, path: string, body?: object, admin = adminA) {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-admin': admin }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  }
  const logs = (eventId: string) => prisma.adminAuditLog.findMany({ where: { targetIds: { has: eventId } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const changesOf = (row: { payload: unknown }) => (row.payload as { changes: Change[] }).changes;
  /** Chạy một lần lưu và trả đúng các dòng sổ nó sinh ra. */
  async function saved(eventId: string, method: string, path: string, body?: object, admin = adminA) {
    const before = (await logs(eventId)).length;
    const res = await call(method, path, body, admin);
    expect([200, 201]).toContain(res.status);
    return (await logs(eventId)).slice(before);
  }
  async function newEvent(over: object = {}) {
    const slug = `it-ewa-${randCode(8).toLowerCase()}`;
    slugs.push(slug);
    const res = await call('POST', `${WHEEL}/events`, { slug, title: 'IT nhật ký', startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-01T00:00:00Z', config: { pointsTotalCap: 1000, pointsPerUserCap: 100 }, ...over });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }
  const points = (label: string, weight: number, over: object = {}) => ({ label, type: 'POINTS', pointsAmount: 50, weight, totalQuota: 10, sortOrder: 1, ...over });
  async function addPrize(id: string, body: { label: string }) {
    const res = await call('PUT', `${WHEEL}/events/${id}/prizes`, body);
    expect(res.status).toBe(200);
    return res.body.prizes.find((p: { label: string }) => p.label === body.label).id as string;
  }

  it('tạo sự kiện: một dòng có người tạo, giá trị trước rỗng, sau đủ sự kiện và nhiệm vụ mặc định', async () => {
    const id = await newEvent();
    const rows = await logs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: adminA, action: 'EVENT_WHEEL_CREATE', targetType: 'SEASONAL_EVENT', targetIds: [id] });
    const event = changesOf(rows[0]!).find((c) => c.kind === 'event')!;
    expect(event.before).toBeNull();
    expect(event.after).toMatchObject({ title: 'IT nhật ký', isActive: false, 'config.pointsTotalCap': 1000 });
    expect(changesOf(rows[0]!).some((c) => c.kind === 'mission' && c.id === 'LOGIN_BONUS')).toBe(true);
  });

  it('sửa sự kiện: chỉ trường thật sự đổi, trước và sau; lưu lại y nguyên thì không ghi', async () => {
    const id = await newEvent();
    const body = { isActive: true, config: { pointsTotalCap: 5000 } };
    const rows = await saved(id, 'PATCH', `${WHEEL}/events/${id}`, body, adminB);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: adminB, action: 'EVENT_WHEEL_UPDATE' });
    expect(changesOf(rows[0]!)).toEqual([
      { kind: 'event', id, label: 'IT nhật ký', before: { isActive: false, 'config.pointsTotalCap': 1000 }, after: { isActive: true, 'config.pointsTotalCap': 5000 } },
    ]);
    expect(await saved(id, 'PATCH', `${WHEEL}/events/${id}`, body)).toHaveLength(0);
  });

  it('giải thưởng: thêm, đổi số suất và trọng số (kèm tỉ lệ %), lưu y nguyên không ghi; số đã phát không lẫn vào sổ', async () => {
    const id = await newEvent();
    const a = await addPrize(id, points('Giải A', 30));
    await addPrize(id, points('Giải B', 70));
    expect((await logs(id)).slice(1).map((r) => [r.action, changesOf(r)[0]!.before])).toEqual([['EVENT_WHEEL_PRIZE_SAVE', null], ['EVENT_WHEEL_PRIZE_SAVE', null]]);
    await prisma.seasonalEventPrize.update({ where: { id: a }, data: { claimedCount: 4 } });
    const next = { id: a, ...points('Giải A', 130, { totalQuota: 99 }) };
    const rows = await saved(id, 'PUT', `${WHEEL}/events/${id}/prizes`, next);
    expect(rows).toHaveLength(1);
    expect(changesOf(rows[0]!)).toEqual([
      { kind: 'prize', id: a, label: 'Giải A', before: { weight: 30, totalQuota: 10, ratePct: 30 }, after: { weight: 130, totalQuota: 99, ratePct: 65 } },
    ]);
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/prizes`, next)).toHaveLength(0);
    const tiered = await saved(id, 'PUT', `${WHEEL}/events/${id}/prizes`, { ...next, tierWeights: { new: 1, buyer: 2, loyal: 3 } });
    expect(changesOf(tiered[0]!)[0]).toMatchObject({ before: { tierWeights: null }, after: { tierWeights: { new: 1, buyer: 2, loyal: 3 } } });
  });

  it('nhiệm vụ, tỉ lệ và bật tắt hàng loạt ở màn Chiến dịch: mỗi lần lưu một dòng, không đổi thì không ghi', async () => {
    const id = await newEvent();
    const a = await addPrize(id, points('Giải A', 5000));
    const b = await addPrize(id, points('Giải B', 5000));
    const mission = { code: 'FOLLOW_IT', title: 'Theo dõi IT', url: 'https://it.vn', ticketsReward: 1 };
    const m1 = await saved(id, 'PUT', `${WHEEL}/events/${id}/missions`, mission);
    expect(m1.map((r) => [r.action, changesOf(r)[0]!.before])).toEqual([['EVENT_WHEEL_MISSION_SAVE', null]]);
    const m2 = await saved(id, 'PUT', `${WHEEL}/events/${id}/missions`, { ...mission, ticketsReward: 5 });
    expect(changesOf(m2[0]!)).toEqual([{ kind: 'mission', id: 'FOLLOW_IT', label: 'Theo dõi IT', before: { ticketsReward: 1 }, after: { ticketsReward: 5 } }]);
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/missions`, { ...mission, ticketsReward: 5 })).toHaveLength(0);

    const rates = { rates: [{ id: a, ratePct: 80 }, { id: b, ratePct: 20 }] };
    const r1 = await saved(id, 'PUT', `${WHEEL}/events/${id}/rates`, rates, adminB);
    expect(r1).toHaveLength(1);
    expect(r1[0]).toMatchObject({ actorId: adminB, action: 'EVENT_WHEEL_RATES' });
    const byLabel = [...changesOf(r1[0]!)].sort((x, y) => x.label.localeCompare(y.label));
    expect(byLabel.map((c) => [c.label, c.before, c.after])).toEqual([
      ['Giải A', { weight: 5000, ratePct: 50 }, { weight: 8000, ratePct: 80 }],
      ['Giải B', { weight: 5000, ratePct: 50 }, { weight: 2000, ratePct: 20 }],
    ]);
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/rates`, rates)).toHaveLength(0);

    const off = { items: [{ code: 'FOLLOW_IT', isActive: false }, { code: 'LOGIN_BONUS', isActive: true }] };
    const t1 = await saved(id, 'PUT', `${WHEEL}/events/${id}/missions-active`, off);
    expect(t1.map((r) => r.action)).toEqual(['EVENT_WHEEL_MISSIONS_ACTIVE']);
    expect(changesOf(t1[0]!).map((c) => [c.id, c.before, c.after])).toEqual([['FOLLOW_IT', { isActive: true }, { isActive: false }]]);
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/missions-active`, off)).toHaveLength(0);
  });

  it('bấm Lưu mà không sửa thì không ghi: % giữ nguyên dù trọng số cũ chưa theo thang 10.000, giải quà cũ thiếu mã sản phẩm', async () => {
    const id = await newEvent();
    const a = await addPrize(id, points('Giải A', 30));
    const b = await addPrize(id, points('Giải B', 70));
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/rates`, { rates: [{ id: a, ratePct: 30 }, { id: b, ratePct: 70 }] })).toHaveLength(0);
    expect((await prisma.seasonalEventPrize.findMany({ where: { eventId: id }, orderBy: { weight: 'asc' } })).map((p) => p.weight)).toEqual([30, 70]);

    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itewa-p-${tag}`, fulfilment: 'TUBU', brand: 'IT', slug: `it-ewa-${tag.toLowerCase()}`, name: 'Ly tre', description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED',
        variations: { create: { pancakeId: `itewa-v-${tag}`, sku: `ITEWA-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock: 5000 } },
      },
    });
    productIds.push(p.id);
    const gift = { label: 'Ly tre', type: 'PHYSICAL_GIFT', sku: `ITEWA-${tag}`, weight: 0, totalQuota: 5, sortOrder: 3 };
    const giftId = await addPrize(id, gift);
    await prisma.seasonalEventPrize.update({ where: { id: giftId }, data: { productId: null } });
    expect(await saved(id, 'PUT', `${WHEEL}/events/${id}/prizes`, { id: giftId, ...gift })).toHaveLength(0);
  });

  it('nhân bản: dòng sổ nằm ở sự kiện mới và ghi rõ chép từ đâu', async () => {
    const src = await newEvent();
    await addPrize(src, points('Giải A', 10));
    const slug = `it-ewa-${randCode(8).toLowerCase()}`;
    slugs.push(slug);
    const res = await call('POST', `${WHEEL}/events/${src}/clone`, { slug, title: 'Bản sao', startsAt: '2027-02-01T00:00:00Z', endsAt: '2027-03-01T00:00:00Z' });
    const rows = await logs(res.body.id);
    expect(rows.map((r) => [r.action, (r.payload as any).source])).toEqual([['EVENT_WHEEL_CLONE', { id: src, title: 'IT nhật ký' }]]);
    expect(changesOf(rows[0]!).filter((c) => c.kind === 'prize').map((c) => c.label)).toEqual(['Giải A']);
  });

  it('hai mẫu Giáng Sinh: lần tạo ghi một dòng, bấm lại không ghi', async () => {
    for (const g of XMAS_2026_GIFTS) {
      const tag = randCode(8);
      const p = await prisma.product.create({
        data: {
          pancakeId: `itewa-p-${tag}`, fulfilment: 'TUBU', brand: 'IT', slug: g.productSlug, name: g.label, description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED',
          variations: { create: { pancakeId: `itewa-v-${tag}`, sku: `ITEWA-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock: 5000 } },
        },
      });
      productIds.push(p.id);
    }
    const seed = await call('POST', `${WHEEL}/seed-christmas`);
    const seedId = seed.body.id as string;
    expect((await logs(seedId)).map((r) => r.action)).toEqual(['EVENT_WHEEL_SEED']);
    expect(await saved(seedId, 'POST', `${WHEEL}/seed-christmas`)).toHaveLength(0);

    const preset = await call('POST', `${WHEEL}/presets/xmas-2026`);
    expect(preset.body.created).toBe(true);
    const presetId = preset.body.event.id as string;
    const rows = await logs(presetId);
    expect(rows.map((r) => r.action)).toEqual(['EVENT_WHEEL_PRESET']);
    expect((rows[0]!.payload as any).createdCoupons.length).toBeGreaterThan(0);
    expect(changesOf(rows[0]!).find((c) => c.after?.type === 'PHYSICAL_GIFT')!.after!.sku).toMatch(/^ITEWA-/);
    expect(await saved(presetId, 'POST', `${WHEEL}/presets/xmas-2026`)).toHaveLength(0);
  });

  it('lượt quay thêm: cài đặt, nhiệm vụ, mẫu, chép từ mùa trước', async () => {
    const id = await newEvent();
    expect(await saved(id, 'PUT', `${QUESTS}/events/${id}/settings`, SETTINGS)).toHaveLength(0);
    const s = await saved(id, 'PUT', `${QUESTS}/events/${id}/settings`, { ...SETTINGS, dailyBonusCap: 9 }, adminB);
    expect(s.map((r) => [r.actorId, r.action, changesOf(r)[0]!.kind, changesOf(r)[0]!.before, changesOf(r)[0]!.after])).toEqual([[adminB, 'EVENT_QUESTS_SETTINGS', 'questSettings', { dailyBonusCap: 3 }, { dailyBonusCap: 9 }]]);

    const add = await saved(id, 'PUT', `${QUESTS}/events/${id}/quests`, QUEST);
    expect(add.map((r) => [r.action, changesOf(r)[0]!.before])).toEqual([['EVENT_QUESTS_SAVE', null]]);
    const questId = changesOf(add[0]!)[0]!.id;
    const edit = await saved(id, 'PUT', `${QUESTS}/events/${id}/quests`, { ...QUEST, id: questId, ticketsReward: 3 });
    expect(changesOf(edit[0]!)).toEqual([{ kind: 'quest', id: questId, label: 'Chia sẻ', before: { ticketsReward: 1 }, after: { ticketsReward: 3 } }]);
    expect(await saved(id, 'PUT', `${QUESTS}/events/${id}/quests`, { ...QUEST, id: questId, ticketsReward: 3 })).toHaveLength(0);

    const other = await newEvent();
    const copy = await saved(other, 'POST', `${QUESTS}/events/${other}/copy-from/${id}`);
    expect(copy.map((r) => [r.action, (r.payload as any).source])).toEqual([['EVENT_QUESTS_COPY', { id, title: 'IT nhật ký' }]]);
    expect(changesOf(copy[0]!).map((c) => c.kind).sort()).toEqual(['quest', 'questSettings']);

    const third = await newEvent();
    const preset = await saved(third, 'POST', `${QUESTS}/events/${third}/preset`);
    expect(preset.map((r) => [r.action, changesOf(r).length])).toEqual([['EVENT_QUESTS_PRESET', 7]]);
  });

  it('không ghi được sổ thì thay đổi cũng không được lưu', async () => {
    const id = await newEvent();
    const a = await addPrize(id, points('Giải A', 10));
    const b = await addPrize(id, points('Giải B', 10));
    const withQuest = await newEvent();
    expect((await call('PUT', `${QUESTS}/events/${withQuest}/quests`, QUEST)).status).toBe(200);
    const [slugNew, slugClone] = [`it-ewa-${randCode(8).toLowerCase()}`, `it-ewa-${randCode(8).toLowerCase()}`];
    slugs.push(slugNew, slugClone);
    const span = { startsAt: '2027-02-01T00:00:00Z', endsAt: '2027-03-01T00:00:00Z' };
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION it_ewa_block() RETURNS trigger AS $$ BEGIN IF NEW."actorId" = 'it-ewa-chan' THEN RAISE EXCEPTION 'it chan so'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER it_ewa_block BEFORE INSERT ON "admin_audit_logs" FOR EACH ROW EXECUTE FUNCTION it_ewa_block()`);
    try {
      const writes: [string, string, object][] = [
        ['PATCH', `${WHEEL}/events/${id}`, { title: 'Không được lưu' }],
        ['PUT', `${WHEEL}/events/${id}/prizes`, { id: a, ...points('Giải A', 999) }],
        ['PUT', `${WHEEL}/events/${id}/missions-active`, { items: [{ code: 'LOGIN_BONUS', isActive: false }] }],
        ['PUT', `${QUESTS}/events/${id}/settings`, { ...SETTINGS, dailyBonusCap: 20 }],
        ['PUT', `${QUESTS}/events/${id}/quests`, QUEST],
        ['POST', `${WHEEL}/events`, { slug: slugNew, title: 'IT', ...span }],
        ['POST', `${WHEEL}/events/${id}/clone`, { slug: slugClone, title: 'IT', ...span }],
        ['PUT', `${WHEEL}/events/${id}/missions`, { code: 'FOLLOW_CHAN', title: 'IT', url: 'https://it.vn', ticketsReward: 1 }],
        ['PUT', `${WHEEL}/events/${id}/rates`, { rates: [{ id: a, ratePct: 90 }, { id: b, ratePct: 10 }] }],
        ['POST', `${QUESTS}/events/${id}/preset`, {}],
        ['POST', `${QUESTS}/events/${id}/copy-from/${withQuest}`, {}],
      ];
      for (const [m, p, b] of writes) expect((await call(m, p, b, 'it-ewa-chan')).status).toBe(500);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER it_ewa_block ON "admin_audit_logs"');
      await prisma.$executeRawUnsafe('DROP FUNCTION it_ewa_block()');
    }
    const ev = await prisma.seasonalEvent.findUniqueOrThrow({ where: { id }, include: { prizes: true, missions: { where: { code: 'LOGIN_BONUS' } } } });
    expect([ev.title, ev.prizes.map((p) => p.weight), ev.missions[0]!.isActive]).toEqual(['IT nhật ký', [10, 10], true]);
    expect(await prisma.seasonalEvent.count({ where: { slug: { in: [slugNew, slugClone] } } })).toBe(0);
    expect(await prisma.seasonalEventMission.count({ where: { eventId: id, code: 'FOLLOW_CHAN' } })).toBe(0);
    expect(await prisma.seasonalEventQuest.count({ where: { eventId: id } })).toBe(0);
    expect(await prisma.seasonalEventQuestSettings.count({ where: { eventId: id } })).toBe(0);
    expect(await prisma.seasonalEventQuest.count({ where: { eventId: id } })).toBe(0);
  });

  it('hai quản trị lưu cùng lúc: mỗi giá trị cũ chỉ bị thay đúng một lần, không mất trần của ai', async () => {
    const id = await newEvent();
    const before = (await logs(id)).length;
    const N = 8;
    await Promise.all(Array.from({ length: N }, (_, i) => call('PATCH', `${WHEEL}/events/${id}`, { config: i % 2 ? { pointsTotalCap: 2000 + i } : { pointsPerUserCap: 200 + i } }, i % 2 ? adminA : adminB)));
    const rows = (await logs(id)).slice(before);
    expect(rows).toHaveLength(N);
    for (const key of ['config.pointsTotalCap', 'config.pointsPerUserCap']) {
      const steps = rows.flatMap((r) => changesOf(r)).filter((c) => key in c.after!);
      expect(steps).toHaveLength(N / 2);
      expect(new Set(steps.map((c) => c.before![key])).size).toBe(N / 2);
    }
  });

  it('lịch sử: mới nhất trước, có tên người sửa, chia trang không trùng không sót, sự kiện lạ trả 404', async () => {
    const id = await newEvent();
    for (let i = 1; i <= 24; i++) await saved(id, 'PATCH', `${WHEEL}/events/${id}`, { giftClaimExpireDays: 10 + i }, i % 2 ? adminA : adminB);
    const p1 = await call('GET', `${WHEEL}/events/${id}/history`);
    expect(p1.status).toBe(200);
    expect(p1.body.items).toHaveLength(20);
    expect(p1.body.items[0]).toMatchObject({ by: 'Anh B', action: 'EVENT_WHEEL_UPDATE', changes: [{ kind: 'event', before: { giftClaimExpireDays: 33 }, after: { giftClaimExpireDays: 34 } }] });
    const p2 = await call('GET', `${WHEEL}/events/${id}/history?cursor=${p1.body.nextCursor}`);
    expect(p2.body.items).toHaveLength(5);
    expect(p2.body.nextCursor).toBeNull();
    expect(new Set([...p1.body.items, ...p2.body.items].map((r: { id: string }) => r.id)).size).toBe(25);
    expect((await call('GET', `${WHEEL}/events/khong-co/history`)).status).toBe(404);
    const other = await newEvent();
    expect((await call('GET', `${WHEEL}/events/${other}/history?cursor=${p1.body.nextCursor}`)).body.items).toHaveLength(0);
  });
});
