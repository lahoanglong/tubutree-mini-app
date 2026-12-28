import type { HttpException } from '@nestjs/common';
import { RaceDb, tick } from '../../../test/fakes/race-db.fake';
import { loadChatConfig } from './external-chat.config';
import { loadClaimConfig } from './external-claim.config';
import { releaseClaim } from './external-claim-release';
import { repriceClaim } from './external-claim-reprice';
import { GOODS_PENDING_REVIEW_REASON, MONTHLY_CAP_REVIEW_REASON } from './external-claim.rules';
import { ExternalClaimService } from './external-claim.service';
import { ExternalClaimsAdminService } from './external-claims-admin.service';
import { lapseExpiredScanClaims, linkScanClaimsByPhone } from './external-scan-link';

/**
 * Trần điểm tháng của mã quét đơn sàn (Postgres READ COMMITTED giả lập, xem test/fakes/race-db.fake.ts): mã HELD_NO_MEMBER vẫn chiếm trần, và mọi lượt đổi
 * điểm của một khách xếp hàng dù mã đã có chủ hay còn mang SĐT gõ. Dùng service THẬT; chỉ khoá và SQL thô là giả.
 */
const DAY = 864e5;
const CAP = 200_000;
const PHONE = '0901234578';
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

type Rec = Record<string, unknown>;

const CONFIG: Rec = {
  'loyalty.marketplace_claim_enabled': true,
  'loyalty.marketplace_claim_guest_enabled': true,
  'loyalty.marketplace_earn_pct': 10,
  'loyalty.marketplace_claim_monthly_points_cap': CAP,
};

function setup() {
  const db = new RaceDb({
    user: {},
    order: {},
    externalOrder: {},
    externalPointsClaim: { unique: [{ fields: ['externalOrderId'] }], relations: { externalOrder: { table: 'externalOrder', fk: 'externalOrderId' } } },
    externalClaimEvent: {},
    externalClaimAttempt: {},
    externalPhotoClaim: {},
    analyticsEvent: {},
  });
  db.handlers.push(
    { match: /pg_advisory_xact_lock/, run: (c) => c.lockKey(c.params.map(String).join('|')).then(() => 1) },
    {
      match: /FROM "external_orders" WHERE "id"/,
      run: async (c) => {
        if (c.locking) await c.lockRow('externalOrder', c.params[0] as string);
        return [];
      },
    },
    {
      match: /FROM "external_points_claims"\s+WHERE "id"/,
      run: async (c) => {
        if (c.locking) await c.lockRow('externalPointsClaim', c.params[0] as string);
        return c.rows('externalPointsClaim').filter((r) => r.id === c.params[0] && (!/"state" = 'PENDING'/.test(c.sql) || r.state === 'PENDING'));
      },
    },
  );
  db.seed('user', [
    { id: 'khach', phone: PHONE, phoneVerifiedAt: daysAgo(1), zaloId: 'z1', role: 'CUSTOMER', isBlocked: false, mergedIntoId: null },
    { id: 'nv', phone: '0911111111', phoneVerifiedAt: daysAgo(1), zaloId: 'z2', role: 'ADMIN', isBlocked: false, mergedIntoId: null },
  ]);
  const config = { get: async (key: string, fallback: unknown) => (key in CONFIG ? CONFIG[key] : fallback) };
  const notifier = { notify: jest.fn(async () => undefined), notifySafe: jest.fn(async () => undefined), forwardPointsByPhone: jest.fn(async () => undefined) };
  const claims = new ExternalClaimService(db.client, config as never, { lookupAndIngest: jest.fn(async () => false) } as never, notifier as never);
  const admin = new ExternalClaimsAdminService(db.client, config as never, notifier as never, claims);
  const codeFor = (id: string) => `MA${id.replace(/\W/g, '').toUpperCase()}00000`;
  const order = (id: string, over: Rec = {}) =>
    db.seed('externalOrder', [
      {
        id,
        pancakeOrderId: `P-${id}`,
        source: 'MARKETPLACE',
        channel: 'shopee',
        trackingCode: codeFor(id),
        trackingCodes: [codeFor(id)],
        marketplaceOrderSn: null,
        goodsValue: 1_500_000,
        status: 'DELIVERED',
        deliveredAt: daysAgo(20),
        pancakeInsertedAt: daysAgo(25),
        firstSeenAt: daysAgo(25),
        phone: PHONE,
        phoneMask: null,
        lastPayload: {},
        ...over,
      },
    ]);
  const claim = (id: string, over: Rec = {}, orderOver: Rec = {}) => {
    order(id, orderOver);
    db.seed('externalPointsClaim', [
      {
        id,
        externalOrderId: id,
        userId: null,
        orderPhone: PHONE,
        kind: 'SCAN',
        state: 'PENDING',
        ratePct: 10,
        multiplier: 1,
        points: 150_000,
        countsForTier: false,
        claimedCode: codeFor(id),
        releaseAt: null,
        holdUntil: null,
        reviewReason: null,
        decidedById: null,
        creditedGoodsValue: null,
        dayKey: '2000-01-01',
        createdAt: NOW,
        ...over,
      },
    ]);
  };
  const reprice = async (id: string) =>
    repriceClaim(db.client, id, await loadClaimConfig(config as never), {
      guestOwnerId: (tx, p) => claims.guestOwnerId(tx, p),
      guestPhoneIsStaff: (tx, p) => claims.guestPhoneIsStaff(tx, p),
    });
  const link = () =>
    linkScanClaimsByPhone(
      db.client,
      { config: config as never, notifier: notifier as never },
      { id: 'khach', phone: PHONE, phoneVerifiedAt: daysAgo(1), zaloId: 'z1', isBlocked: false, mergedIntoId: null } as never,
    );
  const guestScan = (id: string) => claims.submitGuest({ code: codeFor(id), phone: PHONE });
  const row = (id: string) => db.row('externalPointsClaim', id)!;
  /** Điểm khách sẽ nhận nếu mọi mã còn hiệu lực đều được cộng. */
  const total = () =>
    db
      .rows('externalPointsClaim')
      .filter((c) => ['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED'].includes(c.state))
      .reduce((s, c) => s + c.points, 0);
  return { db, config, claims, admin, codeFor, order, claim, reprice, link, guestScan, row, total };
}

const HELD = { state: 'HELD_NO_MEMBER', holdUntil: new Date(NOW.getTime() + 20 * DAY) };
const WAIT_GOODS = { state: 'REVIEW', points: 0, reviewReason: GOODS_PENDING_REVIEW_REASON };
const OWNED = { userId: 'khach', orderPhone: null };
const OWNERS: [string, Rec][] = [
  ['chưa có chủ', {}],
  ['đã có chủ', OWNED],
];
const later = async (n: number) => {
  for (let i = 0; i < n; i++) await tick();
};
const codeOf = (e: unknown) => ((e as HttpException).getResponse() as { code: string }).code;

describe('Trần điểm tháng của mã quét: mã đang giữ vẫn chiếm trần', () => {
  it('khách chưa đăng nhập quét thêm khi mã đang giữ đã gần đủ trần: từ chối', async () => {
    const t = setup();
    t.claim('giu', HELD);
    t.order('moi');
    const err = await t.guestScan('moi').catch((e: unknown) => e);
    expect(t.total()).toBe(150_000);
    expect(codeOf(err)).toBe('MONTHLY_CAP');
  });

  it('mã giữ đã quá hạn không chiếm trần: khách vẫn quét được mã mới', async () => {
    const t = setup();
    t.claim('giu', { ...HELD, holdUntil: daysAgo(1) });
    t.order('moi');
    expect((await t.guestScan('moi')).status).toBe('CLAIMED');
  });

  it.each(OWNERS)('tính lại khi có tiền hàng, mã %s: chỉ nhận phần trần còn lại', async (_name, owner) => {
    const t = setup();
    t.claim('giu', HELD);
    t.claim('cho', { ...WAIT_GOODS, ...owner });
    await t.reprice('cho');
    expect(t.row('cho')).toMatchObject({ state: 'REVIEW', points: 50_000, reviewReason: MONTHLY_CAP_REVIEW_REASON });
  });

  it.each(OWNERS)('nhân viên duyệt mã %s: chốt ở phần trần còn lại', async (_name, owner) => {
    const t = setup();
    t.claim('giu', HELD);
    t.claim('duyet', { ...WAIT_GOODS, ...owner });
    await t.admin.approve('duyet', 'nv');
    expect(t.row('duyet')).toMatchObject({ state: 'PENDING', points: 50_000 });
  });
});

describe('Nối tài khoản kiểm lại trần', () => {
  it('còn trong trần: điểm giữ nguyên, về chờ cộng', async () => {
    const t = setup();
    t.claim('giu', HELD);
    expect(await t.link()).toEqual({ linked: 1 });
    expect(t.row('giu')).toMatchObject({ userId: 'khach', state: 'PENDING', points: 150_000, reviewReason: null });
  });

  it('nhiều mã gom trước khi đăng ký: mã quét trước nhận đủ, phần vượt chờ nhân viên, tổng đúng bằng trần', async () => {
    const t = setup();
    t.claim('a', { ...HELD, createdAt: new Date(NOW.getTime() - 3) });
    t.claim('b', { ...HELD, createdAt: new Date(NOW.getTime() - 2) });
    t.claim('c', { createdAt: new Date(NOW.getTime() - 1), decidedById: 'nv' });
    expect(await t.link()).toEqual({ linked: 3 });
    expect(t.row('a')).toMatchObject({ userId: 'khach', state: 'PENDING', points: 150_000 });
    expect(t.row('b')).toMatchObject({ userId: 'khach', state: 'REVIEW', points: 50_000, reviewReason: MONTHLY_CAP_REVIEW_REASON });
    expect(t.row('c')).toMatchObject({ userId: 'khach', state: 'REVIEW', points: 0, decidedById: null });
    expect(t.total()).toBe(CAP);
  });

  it('mã đang chờ kiểm giữ nguyên lý do cũ và thêm lý do vượt trần', async () => {
    const t = setup();
    t.claim('co', OWNED);
    t.claim('kiem', { state: 'REVIEW', reviewReason: 'Lý do cũ' });
    await t.link();
    expect(t.row('kiem')).toMatchObject({ state: 'REVIEW', points: 50_000, reviewReason: `Lý do cũ; ${MONTHLY_CAP_REVIEW_REASON}` });
  });
});

describe('Đăng nhập rồi quét lại mã đang giữ', () => {
  it('hai mã đang giữ không chặn lẫn nhau: mã đầu dùng phần trần còn lại, mã sau mới báo hết trần', async () => {
    const t = setup();
    await t.db.client.user.update({ where: { id: 'khach' }, data: { phoneVerifiedAt: null } });
    t.claim('co', { ...OWNED, points: 100_000 });
    t.claim('aa', { ...HELD, points: 100_000 });
    t.claim('bb', { ...HELD, points: 100_000 });
    expect(await t.claims.submit('khach', t.codeFor('aa'))).toMatchObject({ status: 'CLAIMED', points: 100_000 });
    expect(codeOf(await t.claims.submit('khach', t.codeFor('bb')).catch((e: unknown) => e))).toBe('MONTHLY_CAP');
    expect(t.row('aa')).toMatchObject({ userId: 'khach', state: 'PENDING', points: 100_000 });
    expect(t.row('bb')).toMatchObject({ userId: null, state: 'HELD_NO_MEMBER' });
  });
});

describe('Hai lượt chạy cùng lúc', () => {
  type Run = () => Promise<unknown>;
  // Lệch nhau từng bước để hai giao dịch gặp nhau ở nhiều vị trí, không chỉ lúc cùng xuất phát.
  const OFFSETS = Array.from({ length: 17 }, (_, i) => i - 8);
  const countOverCap = async (prepare: (t: ReturnType<typeof setup>) => [Run, Run]) => {
    let over = 0;
    let waits = 0;
    for (const offset of OFFSETS) {
      const t = setup();
      const [a, b] = prepare(t);
      await Promise.all([later(Math.max(0, -offset)).then(a), later(Math.max(0, offset)).then(b)]);
      waits += t.db.stats.lockWaits;
      // Đo cả trước khi nối: bước nối tự chốt theo trần nên che mất lượt đua đã vượt.
      const beforeLink = t.total();
      await t.link();
      if (Math.max(beforeLink, t.total()) > CAP) over++;
    }
    expect({ over }).toEqual({ over: 0 });
    expect(waits).toBeGreaterThan(0);
  };

  it('tính lại mã chưa có chủ và mã đã có chủ của cùng khách: 0 tài khoản vượt trần', () =>
    countOverCap((t) => {
      t.claim('vanglai', WAIT_GOODS);
      t.claim('cochu', { ...WAIT_GOODS, ...OWNED });
      return [() => t.reprice('vanglai'), () => t.reprice('cochu')];
    }));

  it('nối tài khoản cùng lúc với tính lại mã đã có chủ: 0 tài khoản vượt trần', () =>
    countOverCap((t) => {
      t.claim('giu', HELD);
      t.claim('cochu', { ...WAIT_GOODS, ...OWNED });
      return [() => t.link(), () => t.reprice('cochu')];
    }));

  it('nhân viên duyệt mã đã có chủ cùng lúc với khách chưa đăng nhập quét mã mới: 0 tài khoản vượt trần', () =>
    countOverCap((t) => {
      t.claim('cochu', { ...WAIT_GOODS, ...OWNED });
      t.order('moi');
      return [() => t.admin.approve('cochu', 'nv').catch(() => undefined), () => t.guestScan('moi').catch(() => undefined)];
    }));
});

describe('Hạn giữ điểm của khách chưa đăng nhập', () => {
  const release = async (t: ReturnType<typeof setup>, id: string) => releaseClaim(t.db.client, id, { pendingDays: 14, expiryMonths: 12, now: NOW, chat: await loadChatConfig(t.config as never) });

  it('đơn giao 50 ngày trước, vừa quét: giữ đủ 30 ngày kể từ lúc quét, lượt dọn hết hạn không lấy mất điểm', async () => {
    const t = setup();
    t.claim('cu', {}, { deliveredAt: daysAgo(50), pancakeInsertedAt: daysAgo(55) });
    expect((await release(t, 'cu')).outcome).toBe('HELD');
    expect(t.row('cu').holdUntil).toEqual(new Date(NOW.getTime() + 30 * DAY));
    expect(await lapseExpiredScanClaims(t.db.client, t.config as never, NOW)).toBe(0);
  });

  it('quét trước khi tới hạn cộng: hạn giữ tính từ ngày tới hạn cộng', async () => {
    const t = setup();
    t.claim('moi', { createdAt: daysAgo(15) }, { deliveredAt: daysAgo(14) });
    await release(t, 'moi');
    expect(t.row('moi').holdUntil).toEqual(new Date(NOW.getTime() + 30 * DAY));
  });
});
