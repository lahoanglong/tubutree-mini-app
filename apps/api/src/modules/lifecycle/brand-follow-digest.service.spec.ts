import {
  BRAND_DIGEST_MIN_DISCOUNT_PCT,
  BRAND_DIGEST_NEW_DAYS,
  BRAND_DIGEST_SEEN_DAYS,
  BRAND_FOLLOW_DIGEST_ENABLED_KEY,
  BRAND_FOLLOW_DIGEST_TEMPLATE,
  BrandFollowDigestService,
  brandDigestDedupeKey,
  type DigestCandidate,
} from './brand-follow-digest.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-04T03:15:00.000Z'); // 10:15 giờ VN
const DAY = 864e5;
const cand = (id: string, brand: 'A' | 'B', over: Partial<DigestCandidate> = {}): DigestCandidate => ({
  id,
  brandId: `brand${brand}`,
  brandName: brand === 'A' ? 'Visante' : 'Hector',
  brandSlug: brand === 'A' ? 'visante' : 'hector',
  slug: `sp-${id}`,
  createdAt: new Date(NOW.getTime() - 30 * DAY),
  discountPct: 0,
  ...over,
});
const fresh = (id: string, brand: 'A' | 'B' = 'A') => cand(id, brand, { createdAt: new Date(NOW.getTime() - DAY) });
const onSale = (id: string, brand: 'A' | 'B' = 'A', pct = 20) => cand(id, brand, { discountPct: pct });

interface Opts {
  flag?: boolean;
  candidates?: DigestCandidate[];
  followerPages?: { userId: string; brandIds: string[] }[][];
  logs?: { userId: string; payload: unknown }[];
  notify?: jest.Mock;
  lease?: boolean;
}
function setup(o: Opts = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(o.lease ?? true));
  const pages = [...(o.followerPages ?? [[]])];
  const queryRaw = jest.fn(async (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join('?');
    if (text.includes('FROM products p')) return o.candidates ?? [];
    if (text.includes('FROM brand_follows bf')) return pages.shift() ?? [];
    return [];
  });
  const logFind = jest.fn(async (..._args: unknown[]) => o.logs ?? []);
  const prisma = { $queryRaw: queryRaw, notificationLog: { findMany: logFind } } as unknown as PrismaService;
  const config = { get: jest.fn(async (_k: string, fb?: unknown) => (o.flag === undefined ? fb : o.flag)) };
  const notify = o.notify ?? jest.fn().mockResolvedValue(undefined);
  const svc = new BrandFollowDigestService(prisma, config as unknown as SystemConfigService, { notify } as unknown as NotificationsService);
  return { svc, queryRaw, notify, config, logFind };
}
const sqlOf = (queryRaw: jest.Mock, needle: string) => queryRaw.mock.calls.map((c) => (c[0] as readonly string[]).join('?')).find((t) => t.includes(needle))!;

describe('BrandFollowDigestService: bản tin nhãn đã theo dõi (chỉ trong app)', () => {
  it('cờ tắt hoặc chưa đặt: không đọc DB, không gửi gì, báo DISABLED', async () => {
    for (const flag of [undefined, false]) {
      const { svc, queryRaw, notify, config } = setup({ flag, candidates: [fresh('p1')], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]] });
      await expect(svc.sendDigests()).resolves.toEqual({ skipped: 'DISABLED' });
      expect(config.get).toHaveBeenCalledWith(BRAND_FOLLOW_DIGEST_ENABLED_KEY, false);
      expect(queryRaw).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
    expect(BRAND_FOLLOW_DIGEST_ENABLED_KEY).toBe('brands.follow_digest_enabled');
  });

  it('chọn món: chỉ công khai, nhãn đã xuất bản, còn hàng giá thật; người theo dõi chỉ tài khoản thật', async () => {
    const { svc, queryRaw } = setup({ flag: true, candidates: [fresh('p1')], followerPages: [[]] });
    await svc.processAll(NOW);
    const products = sqlOf(queryRaw, 'FROM products p');
    expect(products).toContain('b."isPublished" = true');
    expect(products).toContain("p.\"approvalStatus\"::text = 'APPROVED'");
    expect(products).toContain('p."isActive" = true');
    expect(products).toContain('v.stock > 0');
    expect(products).toContain('EXISTS (SELECT 1 FROM brand_follows bf WHERE bf."brandId" = p."brandId")');
    const followers = sqlOf(queryRaw, 'GROUP BY bf');
    expect(followers).toContain('EXISTS (SELECT 1 FROM users u WHERE u.id = bf."userId" AND');
  });

  it('không có món nào để nêu: không đọc người theo dõi, không gửi', async () => {
    const { svc, queryRaw, notify } = setup({ flag: true, candidates: [] });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 0, sent: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('gom một nhãn: "N món mới và M món đang giảm giá", dẫn tới trang nhãn, MỘT tin trong app khử trùng theo ngày', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('p1'), fresh('p2'), onSale('p3'), cand('p4', 'A')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, sent: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'u1',
      BRAND_FOLLOW_DIGEST_TEMPLATE,
      { summary: 'Visante có 2 món mới và 1 món đang giảm giá', product_ids: 'p1,p2,p3', brand_slug: 'visante' },
      { dedupeKey: brandDigestDedupeKey(NOW), inAppOnly: true },
    );
    expect(brandDigestDedupeKey(NOW)).toBe('brand-follow-digest:2026-12-04');
  });

  it('món cũ không giảm (dưới ngưỡng) hoặc đã cũ không nêu; món mới cũng đang giảm chỉ đếm là mới', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [cand('old', 'A'), onSale('low', 'A', BRAND_DIGEST_MIN_DISCOUNT_PCT - 1), onSale('edge', 'A', BRAND_DIGEST_MIN_DISCOUNT_PCT), cand('newsale', 'A', { createdAt: new Date(NOW.getTime() - DAY), discountPct: 30 })],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    const data = notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.summary).toBe('Visante có 1 món mới và 1 món đang giảm giá');
    expect(data.product_ids).toBe('newsale,edge');
    expect(BRAND_DIGEST_NEW_DAYS).toBe(3);
  });

  it('biên "mới": tạo đúng 3 ngày trước còn là mới, quá 3 ngày thì không', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [cand('edge', 'A', { createdAt: new Date(NOW.getTime() - BRAND_DIGEST_NEW_DAYS * DAY) }), cand('late', 'A', { createdAt: new Date(NOW.getTime() - BRAND_DIGEST_NEW_DAYS * DAY - 1) })],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('edge');
  });

  it('nhiều nhãn: nêu tối đa hai tên + "và N thương hiệu khác", không có brand_slug (tin về Trang chủ, không chọn thay khách)', async () => {
    const c = [fresh('p1', 'A'), fresh('p2', 'B'), { ...fresh('p3', 'A'), brandId: 'brandC', brandName: 'Third', brandSlug: 'third' }];
    const { svc, notify } = setup({ flag: true, candidates: c, followerPages: [[{ userId: 'u1', brandIds: ['brandA', 'brandB', 'brandC'] }]] });
    await svc.processAll(NOW);
    const data = notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.summary).toBe('Visante, Hector và 1 thương hiệu khác có 3 món mới');
    expect(data).not.toHaveProperty('brand_slug');
  });

  it('chỉ nêu món của nhãn khách theo dõi: khách theo dõi nhãn B không thấy món của A', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('pa', 'A'), fresh('pb', 'B')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandB'] }, { userId: 'u2', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect(notify.mock.calls.map((c) => [c[0], (c[2] as Record<string, string>).product_ids])).toEqual([['u1', 'pb'], ['u2', 'pa']]);
  });

  it('món đã nêu trong bản tin của chính khách trong 7 ngày không nêu lại (món đang giảm kéo dài không lặp); hết món thì không gửi', async () => {
    const { svc, notify, logFind } = setup({
      flag: true,
      candidates: [onSale('p1'), onSale('p2')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }, { userId: 'u2', brandIds: ['brandA'] }]],
      logs: [
        { userId: 'u1', payload: { body: 'x', data: { product_ids: 'p1,p2' } } },
        { userId: 'u2', payload: { body: 'x', data: { product_ids: 'p1' } } },
      ],
    });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('u2');
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('p2');
    const where = (logFind.mock.calls[0] as unknown as [{ where: { templateCode: string; userId: { in: string[] }; sentAt: { gte: Date } } }])[0].where;
    expect(where.templateCode).toBe(BRAND_FOLLOW_DIGEST_TEMPLATE);
    expect(where.userId.in).toEqual(['u1', 'u2']);
    expect(where.sentAt.gte).toEqual(new Date(NOW.getTime() - BRAND_DIGEST_SEEN_DAYS * DAY));
  });

  it('payload log lạ (thiếu data, product_ids không phải chuỗi) bị bỏ qua, không làm hỏng lô', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('p1')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
      logs: [{ userId: 'u1', payload: null }, { userId: 'u1', payload: { data: { product_ids: 5 } } }, { userId: 'u1', payload: 'x' }],
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, sent: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('một khách lỗi gửi không dừng cả lô', async () => {
    const notify = jest.fn().mockRejectedValueOnce(new Error('DB chậm')).mockResolvedValue(undefined);
    const { svc } = setup({
      flag: true,
      candidates: [fresh('p1')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }, { userId: 'u2', brandIds: ['brandA'] }, { userId: 'u3', brandIds: ['brandA'] }]],
      notify,
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 3, sent: 2 });
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('phân trang người theo dõi theo userId: đủ 200 thì lấy tiếp với con trỏ là userId cuối; trần 10 trang', async () => {
    const page = (from: number) => Array.from({ length: 200 }, (_, i) => ({ userId: `u${String(from + i).padStart(5, '0')}`, brandIds: ['brandA'] }));
    const two = setup({ flag: true, candidates: [fresh('p1')], followerPages: [page(0), [{ userId: 'u99999', brandIds: ['brandA'] }]] });
    await expect(two.svc.processAll(NOW)).resolves.toEqual({ users: 201, sent: 201 });
    const followerCalls = two.queryRaw.mock.calls.filter((c) => (c[0] as readonly string[]).join('?').includes('GROUP BY bf'));
    expect(followerCalls).toHaveLength(2);
    expect(followerCalls[1]!.slice(1)).toContain('u00199');
    const many = setup({ flag: true, candidates: [fresh('p1')], followerPages: Array.from({ length: 20 }, (_, k) => page(k * 200)) });
    const res = await many.svc.processAll(NOW);
    expect(res.users).toBe(2000);
  });

  it('chạy chồng trong cùng tiến trình: lượt sau báo RUNNING; không giữ được khoá lượt chạy: LOCKED; lỗi DB không ném ra ngoài cron: ERROR', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow = setup({ flag: true, candidates: [fresh('p1')], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]], notify: jest.fn(async () => gate) });
    const first = slow.svc.sendDigests();
    await new Promise((r) => setImmediate(r));
    await expect(slow.svc.sendDigests()).resolves.toEqual({ skipped: 'RUNNING' });
    release();
    await expect(first).resolves.toEqual({ users: 1, sent: 1 });

    const locked = setup({ flag: true, lease: false, candidates: [fresh('p1')] });
    await expect(locked.svc.sendDigests()).resolves.toEqual({ skipped: 'LOCKED' });
    expect(locked.queryRaw).not.toHaveBeenCalled();

    const broken = setup({ flag: true });
    broken.queryRaw.mockRejectedValueOnce(new Error('mất kết nối'));
    await expect(broken.svc.sendDigests()).resolves.toEqual({ skipped: 'ERROR' });
  });
});
