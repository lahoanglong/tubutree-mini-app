import {
  COUPON_CLAIM_EXPIRY_ENABLED_KEY,
  COUPON_CLAIM_EXPIRY_WINDOW_HOURS,
  CouponClaimExpiryService,
  couponClaimExpiryDedupeKey,
} from './coupon-claim-expiry.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-04T02:30:00.000Z');
const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: `cc${String(n).padStart(4, '0')}`,
  couponId: `cp${n % 3}`,
  userId: `u${n}`,
  code: `TUBU${n}`,
  endAt: new Date('2026-12-05T10:00:00.000Z'),
  ...over,
});

function setup(o: { requireConfirmed?: boolean; flag?: boolean; pages?: ReturnType<typeof row>[][]; notify?: jest.Mock; lease?: boolean } = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(o.lease ?? true));
  const pages = [...(o.pages ?? [[]])];
  const queryRaw = jest.fn(async (..._args: unknown[]) => pages.shift() ?? []);
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'notify.promo_require_confirmed_enabled' ? (o.requireConfirmed ?? fb) : o.flag === undefined ? fb : o.flag)) };
  const notify = o.notify ?? jest.fn().mockResolvedValue(undefined);
  const svc = new CouponClaimExpiryService(prisma, config as unknown as SystemConfigService, { notify } as unknown as NotificationsService);
  return { svc, queryRaw, notify, config };
}
const sqlOf = (queryRaw: jest.Mock, call = 0) => (queryRaw.mock.calls[call]![0] as readonly string[]).join('?');
/** SQL đầy đủ gồm cả đoạn lồng (Prisma.sql) truyền vào làm giá trị, để kiểm điều kiện cổng đồng ý. */
const isSqlFragment = (v: unknown): v is { strings: readonly string[]; values: unknown[] } => typeof v === 'object' && v !== null && 'strings' in v && 'values' in v;
const flatSql = (queryRaw: jest.Mock, call = 0): string => {
  const [strings, ...values] = queryRaw.mock.calls[call]! as [readonly string[], ...unknown[]];
  return strings.reduce((acc, part, i) => acc + part + (i < values.length ? (isSqlFragment(values[i]) ? (values[i] as { strings: readonly string[] }).strings.join('?') : '?') : ''), '');
};

describe('CouponClaimExpiryService: nhắc mã đã lưu sắp hết hạn (chỉ trong app)', () => {
  it('cờ tắt hoặc chưa đặt: không đọc DB, không gửi gì, báo DISABLED', async () => {
    for (const flag of [undefined, false]) {
      const { svc, queryRaw, notify, config } = setup({ flag, pages: [[row(1)]] });
      await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ skipped: 'DISABLED' });
      expect(config.get).toHaveBeenCalledWith(COUPON_CLAIM_EXPIRY_ENABLED_KEY, false);
      expect(queryRaw).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
    expect(COUPON_CLAIM_EXPIRY_ENABLED_KEY).toBe('coupons.claim_expiry_notice_enabled');
  });

  it('chỉ chọn: mã CLAIM đang bật, đã tới ngày dùng, còn lượt dùng chung, hết hạn trong 48 giờ, khách CHƯA dùng, tài khoản đăng nhập thật', async () => {
    const { svc, queryRaw } = setup({ flag: true });
    await svc.processPages(NOW);
    const sql = sqlOf(queryRaw);
    expect(sql).toContain("c.scope::text = 'CLAIM'");
    expect(sql).toContain('c."isActive" = true');
    expect(sql).toContain('c."startAt" <=');
    expect(sql).toContain('c."endAt" >=');
    expect(sql).toContain('c."usageLimit" IS NULL OR c."usedCount" < c."usageLimit"');
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM coupon_redemptions r WHERE r."couponId" = cc."couponId" AND r."userId" = cc."userId")');
    expect(sql).toContain('EXISTS (SELECT 1 FROM users u WHERE u.id = cc."userId" AND');
    // Đã nhắc ở tài khoản nguồn đã gộp (log nằm lại ở nguồn) cũng tính là đã nhắc.
    // Hai NOT EXISTS riêng (không OR): OR giữa cột và truy vấn con khiến Postgres không dùng được index của notification_logs.
    expect(sql.replace(/\s+/g, ' ')).toContain('FROM users m JOIN notification_logs n ON n."userId" = m.id WHERE m."mergedIntoId" = cc."userId"');
    expect(sql.match(/NOT EXISTS \(\s*SELECT 1 FROM notification_logs n/g)).toHaveLength(1);
    expect(sql).not.toContain('OR n."userId" IN');
    // Giá trị truyền vào: now và now + 48 giờ.
    const values = queryRaw.mock.calls[0]!.slice(1) as unknown[];
    const soon = new Date(NOW.getTime() + COUPON_CLAIM_EXPIRY_WINDOW_HOURS * 36e5);
    expect(COUPON_CLAIM_EXPIRY_WINDOW_HOURS).toBe(48);
    expect(values).toContainEqual(NOW);
    expect(values).toContainEqual(soon);
  });

  it('W176: không chọn tài khoản đã gộp hay đã tắt tin khuyến mãi (notify() sẽ bỏ qua, dòng chiếm mãi chỗ trong trần 2.000)', async () => {
    const { svc, queryRaw } = setup({ flag: true });
    await svc.processPages(NOW);
    const sql = sqlOf(queryRaw);
    expect(sql).toContain('u."mergedIntoId" IS NULL');
    expect(sql).toContain('u."notifyPromo" = true');
  });

  it('mỗi dòng một tin VOUCHER_EXPIRING trong app: nội dung mã + ngày hết hạn VN, khử trùng theo (khách, mã), inAppOnly (không ZNS)', async () => {
    const { svc, notify } = setup({ flag: true, pages: [[row(1), row(2)]] });
    await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ due: 2, sent: 2 });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenNthCalledWith(1, 'u1', 'VOUCHER_EXPIRING', { code: 'TUBU1', expires: '05/12/2026' }, { dedupeKey: 'coupon-claim-expiring:cp1', inAppOnly: true });
    expect(notify).toHaveBeenNthCalledWith(2, 'u2', 'VOUCHER_EXPIRING', { code: 'TUBU2', expires: '05/12/2026' }, { dedupeKey: 'coupon-claim-expiring:cp2', inAppOnly: true });
    for (const call of notify.mock.calls) expect(call[3]).not.toHaveProperty('znsTemplateId');
  });

  it('khoá khử trùng theo mã: hai mã của một khách có hai khoá riêng', () => {
    expect(couponClaimExpiryDedupeKey('a')).not.toBe(couponClaimExpiryDedupeKey('b'));
    expect(couponClaimExpiryDedupeKey('abc')).toBe('coupon-claim-expiring:abc');
  });

  it('một dòng lỗi gửi không dừng cả lô; lượt sau thử lại đúng dòng đó (không có cờ đã nhắc nào bị đặt)', async () => {
    const notify = jest.fn().mockRejectedValueOnce(new Error('DB chậm')).mockResolvedValue(undefined);
    const { svc } = setup({ flag: true, pages: [[row(1), row(2), row(3)]], notify });
    await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ due: 3, sent: 2 });
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('phân trang theo id: đủ 200 dòng thì lấy tiếp trang sau với con trỏ là id dòng cuối; dưới 200 thì dừng', async () => {
    const page1 = Array.from({ length: 200 }, (_, i) => row(i));
    const page2 = [row(200), row(201)];
    const { svc, queryRaw, notify } = setup({ flag: true, pages: [page1, page2] });
    await expect(svc.processPages(NOW)).resolves.toEqual({ due: 202, sent: 202 });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(queryRaw.mock.calls[1]!.slice(1)).toContain('cc0199');
    expect(notify).toHaveBeenCalledTimes(202);
  });

  it('truy vấn bỏ các cặp ĐÃ được nhắc (notification_logs theo dedupeKey), để lượt sau không đọc lại 2.000 dòng đầu và dòng thứ 2.001 trở đi tới lượt', async () => {
    const { svc, queryRaw } = setup({ flag: true, pages: [[row(1)]] });
    await svc.processPages(NOW);
    const sql = (queryRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join('?');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('FROM notification_logs n');
    expect(sql).toContain(`n."userId" = cc."userId"`);
    expect(sql).toContain("n.channel = 'INAPP'");
    expect(sql).toContain(`n.payload->>'dedupeKey' = 'coupon-claim-expiring:' || cc."couponId"`);
  });

  it('trần số trang mỗi lượt (10 × 200): phần dư để lượt sau, không chạy vô hạn', async () => {
    const full = Array.from({ length: 200 }, (_, i) => row(i));
    const { svc, queryRaw } = setup({ flag: true, pages: Array.from({ length: 20 }, () => full) });
    const res = await svc.processPages(NOW);
    expect(queryRaw).toHaveBeenCalledTimes(10);
    expect(res.due).toBe(2000);
  });

  it('chạy chồng trong cùng tiến trình: lượt sau báo RUNNING, không gửi hai lần', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const notify = jest.fn(async () => gate);
    const { svc } = setup({ flag: true, pages: [[row(1)]], notify });
    const first = svc.sendClaimExpiryNotices();
    await new Promise((r) => setImmediate(r));
    await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ skipped: 'RUNNING' });
    release();
    await expect(first).resolves.toEqual({ due: 1, sent: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('không giữ được khoá lượt chạy (instance khác đang chạy): LOCKED, không đọc DB', async () => {
    const { svc, queryRaw, notify } = setup({ flag: true, lease: false, pages: [[row(1)]] });
    await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ skipped: 'LOCKED' });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('lỗi đọc DB không ném ra ngoài cron (tránh unhandledRejection): báo ERROR', async () => {
    const { svc, queryRaw } = setup({ flag: true });
    queryRaw.mockRejectedValueOnce(new Error('mất kết nối'));
    await expect(svc.sendClaimExpiryNotices()).resolves.toEqual({ skipped: 'ERROR' });
  });
});

describe('CouponClaimExpiryService: cổng đồng ý TB-17 (cờ notify.promo_require_confirmed_enabled)', () => {
  it('cờ TẮT (mặc định): truy vấn không có điều kiện mốc đồng ý, y hệt trước', async () => {
    const { svc, queryRaw } = setup({ flag: true });
    await svc.processPages(NOW);
    const sql = flatSql(queryRaw);
    expect(sql).toContain('u."notifyPromo" = true');
    expect(sql).not.toContain('notifyPromoAt');
  });

  it('cờ BẬT: loại khách chưa có mốc (u."notifyPromoAt" IS NOT NULL nằm trong điều kiện khách), các điều kiện cũ vẫn còn', async () => {
    const { svc, queryRaw } = setup({ flag: true, requireConfirmed: true });
    await svc.processPages(NOW);
    const sql = flatSql(queryRaw);
    expect(sql).toMatch(/u\."notifyPromo" = true\s+AND u\."notifyPromoAt" IS NOT NULL\)/);
    expect(sql).toContain('u."mergedIntoId" IS NULL');
    expect(sql).toContain("c.scope::text = 'CLAIM'");
  });

  it('cờ BẬT: gói tham số vẫn là now và now + 48 giờ (đoạn thêm không có tham số)', async () => {
    const off = setup({ flag: true });
    await off.svc.processPages(NOW);
    const on = setup({ flag: true, requireConfirmed: true });
    await on.svc.processPages(NOW);
    const params = (q: jest.Mock) => (q.mock.calls[0]!.slice(1) as unknown[]).filter((v) => !isSqlFragment(v));
    expect(params(on.queryRaw)).toEqual(params(off.queryRaw));
    // Đoạn thêm (và đoạn rỗng khi cờ tắt) không mang tham số nào: chèn tham số vào đó sẽ làm lệch số tham số của truy vấn.
    const nested = (q: jest.Mock) => (q.mock.calls[0]!.slice(1) as unknown[]).filter(isSqlFragment).filter((f) => (f as { strings: readonly string[] }).strings.join('').includes('notifyPromoAt'));
    expect(nested(on.queryRaw)).toHaveLength(1);
    expect((nested(on.queryRaw)[0] as { values: unknown[] }).values).toEqual([]);
    expect(nested(off.queryRaw)).toHaveLength(0);
  });
});
