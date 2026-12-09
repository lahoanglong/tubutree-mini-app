import type { Prisma, PrismaClient } from '@prisma/client';
import { CHODELI_STOREFRONT_ID_KEY } from '../../integrations/chodeli/chodeli-flags';
import { ZONES_ENABLED_KEY, ZONE_CUTOFF_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from '../zone-storefronts';
import { LAUNCH_STOREFRONT_SLUG, type LaunchPlan, type LaunchState, type LaunchStorefront } from './verticals-launch-plan';

export const LAUNCH_CONFIG_KEYS = [ZONES_ENABLED_KEY, ZONE_STOREFRONTS_KEY, CHODELI_STOREFRONT_ID_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_CUTOFF_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY] as const;
const CHANGED_BY = 'script:verticals-launch';

type Reader = Pick<PrismaClient, 'storefront' | 'product' | 'systemConfig'>;

/** CHỈ ĐỌC: gian hàng theo slug của hai mảng (kèm số món đang bán) và các khoá cấu hình liên quan. */
export async function readLaunchState(prisma: Reader, cutoff: string | null): Promise<LaunchState> {
  const load = async (slug: string): Promise<LaunchStorefront | null> => {
    const s = await prisma.storefront.findFirst({ where: { slug }, select: { id: true, slug: true, isPublished: true, isPartner: true, type: true, takenDownAt: true } });
    if (!s) return null;
    const products = await prisma.product.count({ where: { storefrontId: s.id, isActive: true, approvalStatus: 'APPROVED' } });
    return { id: s.id, slug: s.slug, isPublished: s.isPublished, isPartner: s.isPartner, type: String(s.type), takenDownAt: s.takenDownAt ? new Date(s.takenDownAt).toISOString() : null, products };
  };
  const rows = await prisma.systemConfig.findMany({ where: { key: { in: [...LAUNCH_CONFIG_KEYS] } }, select: { key: true, value: true } });
  return {
    storefronts: { food: await load(LAUNCH_STOREFRONT_SLUG.food), flower: await load(LAUNCH_STOREFRONT_SLUG.flower) },
    config: Object.fromEntries(rows.map((r) => [r.key, r.value])),
    cutoff,
  };
}

const categoryOf = (key: string) => (key.indexOf('.') > 0 ? key.slice(0, key.indexOf('.')) : 'misc');

/**
 * Áp kế hoạch (hoặc kế hoạch khôi phục dựng thành `changes`) trong MỘT giao dịch: mỗi khoá cấu hình đã có dòng thì ghi dòng lịch sử (cũ, mới, người đổi) rồi cập nhật, chưa có thì tạo;
 * thay đổi `storefront:<slug>.isPublished` cập nhật gian hàng. Từ chối khi còn blocker hay giá trị không hợp lệ.
 */
export async function applyLaunchPlan(prisma: PrismaClient, plan: LaunchPlan): Promise<{ applied: number }> {
  if (plan.blockers.length > 0) throw new Error(`Kế hoạch còn điều kiện chưa đạt (blocker):\n- ${plan.blockers.join('\n- ')}`);
  if (plan.invalid.length > 0) throw new Error(`Giá trị cấu hình không hợp lệ:\n- ${plan.invalid.join('\n- ')}`);
  return prisma.$transaction(async (tx) => {
    for (const c of plan.changes) {
      const sfMatch = /^storefront:(.+)\.isPublished$/.exec(c.key);
      if (sfMatch) {
        await tx.storefront.update({ where: { slug: sfMatch[1]! }, data: { isPublished: c.to === true, publishedAt: c.to === true ? new Date() : null } });
        continue;
      }
      const existing = await tx.systemConfig.findUnique({ where: { key: c.key }, select: { key: true, value: true } });
      const value = c.to as Prisma.InputJsonValue;
      if (existing) {
        await tx.systemConfigHistory.create({ data: { key: c.key, oldValue: existing.value as Prisma.InputJsonValue, newValue: value, changedBy: CHANGED_BY } });
        await tx.systemConfig.update({ where: { key: c.key }, data: { value, updatedBy: CHANGED_BY } });
      } else {
        await tx.systemConfig.create({ data: { key: c.key, value, category: categoryOf(c.key), updatedBy: CHANGED_BY } });
      }
    }
    return { applied: plan.changes.length };
  });
}
