import { applyLaunchPlan, readLaunchState } from './verticals-launch-io';
import { planVerticalsLaunch, type LaunchState } from './verticals-launch-plan';

const state = (): LaunchState => ({
  storefronts: { food: { id: 'sf_food', slug: 'cho-deli', isPublished: false, isPartner: true, type: 'MERCHANT', takenDownAt: null, products: 5, ownerState: 'ok' }, flower: null },
  config: { 'zones.enabled': false, 'zones.hcm_excluded_wards': ['84_VN7926740'] },
  cutoff: '15:00',
});

function mockPrisma(rows: Record<string, unknown> = {}) {
  const log: { op: string; model: string; arg: Record<string, unknown> }[] = [];
  const tx = {
    systemConfig: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (where.key in rows ? { key: where.key, value: rows[where.key] } : null)),
      create: jest.fn(async (arg: Record<string, unknown>) => void log.push({ op: 'create', model: 'systemConfig', arg })),
      update: jest.fn(async (arg: Record<string, unknown>) => void log.push({ op: 'update', model: 'systemConfig', arg })),
    },
    systemConfigHistory: { create: jest.fn(async (arg: Record<string, unknown>) => void log.push({ op: 'create', model: 'history', arg })) },
    storefront: { update: jest.fn(async (arg: Record<string, unknown>) => void log.push({ op: 'update', model: 'storefront', arg })) },
    $executeRaw: jest.fn(async () => 0),
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)), ...tx };
  return { prisma, tx, log };
}

describe('applyLaunchPlan', () => {
  it('trong MỘT giao dịch: khoá đã có dòng thì ghi lịch sử (cũ, mới, người đổi) rồi cập nhật; chưa có dòng thì tạo với category đúng; công khai gian hàng theo slug', async () => {
    const { prisma, log } = mockPrisma({ 'zones.enabled': false });
    const plan = planVerticalsLaunch(state(), 'food');
    const r = await applyLaunchPlan(prisma as never, plan);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(r.applied).toBe(plan.changes.length);
    const hist = log.filter((l) => l.model === 'history');
    expect(hist).toHaveLength(1);
    expect(hist[0]!.arg.data).toMatchObject({ key: 'zones.enabled', oldValue: false, newValue: true, changedBy: 'script:verticals-launch' });
    const created = log.filter((l) => l.model === 'systemConfig' && l.op === 'create').map((l) => (l.arg.data as { key: string; category: string }));
    expect(created.find((c) => c.key === 'zones.food_enabled')).toMatchObject({ category: 'zones' });
    expect(created.find((c) => c.key === 'food.chodeli_storefront_id')).toMatchObject({ category: 'food' });
    const pub = log.find((l) => l.model === 'storefront')!;
    expect(pub.arg.where).toEqual({ slug: 'cho-deli' });
    expect((pub.arg.data as Record<string, unknown>).isPublished).toBe(true);
  });
  it('khoá advisory của nhóm hàng rào bằng $executeRaw (không $queryRaw: hàm trả void), rồi DỪNG nếu khoá đã đổi sau lúc lập kế hoạch (không đè mù, không ghi gì)', async () => {
    const { prisma, tx, log } = mockPrisma({ 'zones.enabled': true });
    const plan = planVerticalsLaunch(state(), 'food');
    await expect(applyLaunchPlan(prisma as never, plan)).rejects.toThrow(/đã đổi sau lúc lập kế hoạch/);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(log).toEqual([]);
  });
  it('từ chối khi kế hoạch có blocker hay giá trị không hợp lệ: không mở giao dịch', async () => {
    const { prisma } = mockPrisma();
    const bad = planVerticalsLaunch({ ...state(), storefronts: { food: null, flower: null } }, 'food');
    await expect(applyLaunchPlan(prisma as never, bad)).rejects.toThrow(/blocker|điều kiện/i);
    await expect(applyLaunchPlan(prisma as never, { ...planVerticalsLaunch(state(), 'food'), invalid: ['x'] })).rejects.toThrow(/không hợp lệ/i);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('kế hoạch khôi phục áp lại được bằng cùng hàm (đảo giá trị) và không tạo thay đổi ngoài khoá đã bật', async () => {
    const { prisma, log } = mockPrisma({ 'zones.enabled': true });
    const plan = planVerticalsLaunch(state(), 'food');
    await applyLaunchPlan(prisma as never, { ...plan, changes: plan.rollback, rollback: [] });
    const keys = log.filter((l) => l.model === 'systemConfig').map((l) => (l.arg.data as { key?: string; value?: unknown }).key ?? ((l.arg.where as { key: string }).key));
    expect(new Set(keys)).toEqual(new Set(plan.changes.filter((c) => !c.key.startsWith('storefront:')).map((c) => c.key)));
    expect(log.find((l) => l.model === 'storefront')!.arg.data).toMatchObject({ isPublished: false });
  });
});

describe('readLaunchState (chỉ đọc)', () => {
  it('chỉ dùng findFirst/findMany/count, không ghi; ghép gian hàng, số món và các khoá cấu hình', async () => {
    const prisma = {
      storefront: { findFirst: jest.fn(async ({ where }: { where: { slug: string } }) => (where.slug === 'cho-deli' ? { id: 'sf_food', slug: 'cho-deli', isPublished: true, isPartner: true, type: 'MERCHANT', takenDownAt: null, ordersPausedAt: null, owner: { role: 'DEALER', isBlocked: false } } : null)) },
      product: { count: jest.fn(async () => 7) },
      systemConfig: { findMany: jest.fn(async () => [{ key: 'zones.enabled', value: true }]) },
    };
    const s = await readLaunchState(prisma as never, '15:00');
    expect(s.storefronts.food).toMatchObject({ id: 'sf_food', products: 7, isPublished: true, ownerState: 'ok' });
    expect(s.storefronts.flower).toBeNull();
    expect(s.config).toEqual({ 'zones.enabled': true });
    expect(s.cutoff).toBe('15:00');
    expect(prisma.product.count).toHaveBeenCalledTimes(1);
  });
});
