import { FUNNEL_OTHER_KEY, FUNNEL_UNKNOWN_KEY } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsAdminController } from './analytics-admin.controller';
import { countFunnelBySource, FUNNEL_SOURCE_LIMIT } from './purchase-funnel-source';
import { PurchaseFunnelService } from './purchase-funnel.service';
import { countFunnelBySellerLink } from './seller-link-funnel';

const row = (key: string | null, n: [number, number, number, number, number, number]) => ({
  key,
  sessions: BigInt(n[0]),
  product_viewed: BigInt(n[1]),
  add_or_buy: BigInt(n[2]),
  checkout_started: BigInt(n[3]),
  place_order_click: BigInt(n[4]),
  order_placed: BigInt(n[5]),
});
const db = (rows: unknown[]) => ({ $queryRaw: jest.fn().mockResolvedValue(rows) }) as unknown as Pick<PrismaService, '$queryRaw'>;
/** `$queryRaw` nhận mẫu có gắn thẻ: nối phần chữ với đoạn SQL thô (Prisma.raw); giá trị ràng buộc thành `?`. */
function sqlOf(prisma: Pick<PrismaService, '$queryRaw'>): string {
  const [strings, ...values] = (prisma.$queryRaw as jest.Mock).mock.calls[0] as [string[], ...unknown[]];
  return strings.reduce((acc, part, i) => {
    const v = values[i];
    const isSql = !!v && typeof v === 'object' && Array.isArray((v as { strings?: unknown }).strings);
    const raw = isSql ? (v as { strings: string[] }).strings.join('?') : v === undefined ? '' : '?';
    return acc + part + raw;
  }, '');
}
const since = new Date('2026-12-01T00:00:00Z');
const until = new Date('2026-12-08T00:00:00Z');

describe('countFunnelBySource', () => {
  it('bigint thành number, đủ 5 bước, nhiều phiên nhất trước, cùng phiên bằng nhau thì theo tên', async () => {
    const out = await countFunnelBySource(db([row('zalo_oa', [10, 8, 4, 3, 2, 1]), row('ctv', [30, 20, 9, 6, 4, 3]), row('b', [10, 1, 0, 0, 0, 0])]), since, until, 'source');
    expect(out.rows.map((r) => r.key)).toEqual(['ctv', 'b', 'zalo_oa']);
    expect(out.rows[0]).toEqual({ key: 'ctv', sessions: 30, steps: { product_viewed: 20, add_or_buy: 9, checkout_started: 6, place_order_click: 4, order_placed: 3 } });
    expect(out.other).toBeNull();
  });

  it('khoá rỗng hoặc NULL vào nhóm "(không rõ)", hai dòng gộp thành một', async () => {
    const out = await countFunnelBySource(db([row(null, [5, 4, 2, 1, 1, 0]), row('  ', [3, 2, 1, 0, 0, 0]), row('web_search', [1, 1, 0, 0, 0, 0])]), since, until, 'source');
    const unknown = out.rows.find((r) => r.key === FUNNEL_UNKNOWN_KEY)!;
    expect(unknown.sessions).toBe(8);
    expect(unknown.steps.product_viewed).toBe(6);
    expect(out.rows).toHaveLength(2);
  });

  it('quá giới hạn thì top theo phiên, phần còn lại gộp một dòng "(nguồn khác)" giữ tổng', async () => {
    const many = Array.from({ length: FUNNEL_SOURCE_LIMIT + 3 }, (_, i) => row(`s${String(i).padStart(2, '0')}`, [100 - i, 50, 20, 10, 5, 2]));
    const out = await countFunnelBySource(db(many), since, until, 'campaign');
    expect(out.rows).toHaveLength(FUNNEL_SOURCE_LIMIT);
    expect(out.other?.key).toBe(FUNNEL_OTHER_KEY);
    expect(out.other?.sessions).toBe(many.slice(FUNNEL_SOURCE_LIMIT).reduce((a, r) => a + Number(r.sessions), 0));
    expect(out.other?.steps.order_placed).toBe(6);
    const all = out.rows.reduce((a, r) => a + r.sessions, 0) + out.other!.sessions;
    expect(all).toBe(many.reduce((a, r) => a + Number(r.sessions), 0));
  });

  it('không có dữ liệu: rỗng', async () => {
    expect(await countFunnelBySource(db([]), since, until, 'source')).toEqual({ rows: [], other: null });
  });

  it('SQL: cột chọn từ danh sách cố định, cùng bộ lọc phiên với phễu chính, không trả mã phiên hay tài khoản', async () => {
    const prisma = db([]);
    await countFunnelBySource(prisma, since, until, 'source');
    const sql = sqlOf(prisma);
    expect(sql).toContain('e."entrySource"');
    expect(sql).toContain("e.platform IN ('web', 'miniapp')");
    expect(sql).toContain('NOT IN');
    expect(sql).toContain('HAVING min(e."receivedAt")');
    expect(sql).toMatch(/SELECT s\.key AS key,/);
    expect(sql).not.toMatch(/SELECT[^;]*\bs\.sid\b[^;]*FROM s\s+GROUP/);
    const campaign = db([]);
    await countFunnelBySource(campaign, since, until, 'campaign');
    expect(sqlOf(campaign)).toContain('e."campaign"');
  });
});

describe('PurchaseFunnelService.getBySource', () => {
  const now = new Date('2026-12-03T15:00:00.000Z');
  it('mỗi cửa sổ và cách chia có đệm 60 giây riêng; trả đúng cửa sổ và cách chia', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([row('ctv', [4, 3, 2, 1, 1, 1])]);
    const svc = new PurchaseFunnelService({ $queryRaw } as unknown as PrismaService);
    const a = await svc.getBySource('d7', 'source', now);
    expect(a.window).toBe('d7');
    expect(a.dimension).toBe('source');
    expect(a.generatedAt).toBe(now.toISOString());
    await svc.getBySource('d7', 'source', new Date(now.getTime() + 30_000));
    expect($queryRaw).toHaveBeenCalledTimes(1);
    await svc.getBySource('d30', 'source', now);
    await svc.getBySource('d7', 'campaign', now);
    expect($queryRaw).toHaveBeenCalledTimes(3);
  });
  it('chia theo link gửi tay: qua endpoint `by=link`, có số đã trả tiền, đệm riêng', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([{ ...row('ban-zalo-a', [4, 3, 2, 1, 1, 1]), paid: BigInt(1) }]);
    const svc = new PurchaseFunnelService({ $queryRaw } as unknown as PrismaService);
    const ctl = new AnalyticsAdminController({} as never, {} as never, svc, {} as never);
    const out = await ctl.purchaseFunnelBySource('d7', 'link');
    expect(out.dimension).toBe('link');
    expect(out.rows).toEqual([{ key: 'ban-zalo-a', sessions: 4, steps: { product_viewed: 3, add_or_buy: 2, checkout_started: 1, place_order_click: 1, order_placed: 1 }, paid: 1 }]);
    await ctl.purchaseFunnelBySource('d7', 'link');
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect((await ctl.purchaseFunnelBySource('d7', 'la')).dimension).toBe('source');
  });
  it('quá giới hạn link: phần đuôi gộp một dòng, giữ tổng cả số đã trả tiền', async () => {
    const many = [1, 2, 3].map((i) => ({ ...row(`ban-fb-${i}`, [i, i, i, i, i, i]), paid: BigInt(i) }));
    const out = await countFunnelBySellerLink(db(many), since, until, 1);
    expect(out.rows.map((r) => r.key)).toEqual(['ban-fb-1']);
    expect(out.other).toEqual({ key: FUNNEL_OTHER_KEY, sessions: 5, steps: { product_viewed: 5, add_or_buy: 5, checkout_started: 5, place_order_click: 5, order_placed: 5 }, paid: 5 });
  });
  it('lỗi thì không đệm: lần sau tính lại', async () => {
    const $queryRaw = jest.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValue([]);
    const svc = new PurchaseFunnelService({ $queryRaw } as unknown as PrismaService);
    await expect(svc.getBySource('h72', 'source', now)).rejects.toThrow('db');
    await expect(svc.getBySource('h72', 'source', now)).resolves.toMatchObject({ rows: [] });
  });
});
