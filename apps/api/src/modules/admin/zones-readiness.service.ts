import { Injectable } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG, isHcmWardCode, type ZoneStorefrontReadiness, type ZonesReadinessDto } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, normalizeWardCode } from '../catalog/zone-storefronts';
import { ZONE_INTERNAL_PREVIEW_KEY, ZONE_INTERNAL_PREVIEW_USERS_KEY } from '../catalog/zone-internal-preview';
import { SystemConfigService } from '../system-config/system-config.service';
import { zoneOwnerState } from '../catalog/zone-storefront-owner';
import { zonesReadinessLights, zonesReady } from './zones-readiness';

const FOOD_SLUG = 'cho-deli';

/**
 * Thẻ "Sẵn sàng mở bán Thực phẩm/Hoa" của admin: năm đèn. CHỈ ĐỌC (không ghi cấu hình, không bật khu). Đọc cấu hình trực tiếp qua `SystemConfigService.get` (cache 60 giây như mọi nơi
 * đọc cờ), gian hàng theo slug như `verticals-launch-io`, SKU là phân loại của sản phẩm thuộc gian hàng đã duyệt.
 */
@Injectable()
export class ZonesReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async overview(now: Date = new Date()): Promise<ZonesReadinessDto> {
    const [wards, hcmOnly, zonesEnabled, foodEnabled, flowerEnabled, previewOn, previewUsers, food, flower] = await Promise.all([
      this.config.get<unknown>(ZONE_HCM_EXCLUDED_WARDS_KEY, []),
      this.config.get<unknown>(ZONE_HCM_ONLY_ENABLED_KEY, true),
      this.config.get<unknown>(ZONES_ENABLED_KEY, false),
      this.config.get<unknown>(ZONE_FOOD_ENABLED_KEY, false),
      this.config.get<unknown>(ZONE_FLOWER_ENABLED_KEY, false),
      this.config.get<unknown>(ZONE_INTERNAL_PREVIEW_KEY, false),
      this.config.get<unknown>(ZONE_INTERNAL_PREVIEW_USERS_KEY, []),
      this.storefront('food', FOOD_SLUG),
      this.storefront('flower', FLOWER_STOREFRONT_SLUG),
    ]);
    const validWardCodes = new Set((Array.isArray(wards) ? wards : []).map((w) => normalizeWardCode(w)).filter((c): c is string => c !== null && isHcmWardCode(c))).size;
    const hcmOnlyEnabled = hcmOnly !== false;
    const lights = zonesReadinessLights({ validWardCodes, hcmOnlyEnabled, storefronts: [food, flower] });
    return {
      generatedAt: now.toISOString(),
      lights,
      ready: zonesReady(lights),
      flags: { zonesEnabled: zonesEnabled === true, foodEnabled: foodEnabled === true, flowerEnabled: flowerEnabled === true, hcmOnlyEnabled, internalPreviewEnabled: previewOn === true },
      internalPreviewUserCount: Array.isArray(previewUsers) ? previewUsers.length : 0,
      excludedWardCount: validWardCodes,
      storefronts: [food, flower],
    };
  }

  private async storefront(zone: 'food' | 'flower', slug: string): Promise<ZoneStorefrontReadiness> {
    const s = await this.prisma.storefront.findFirst({ where: { slug }, select: { id: true, isPublished: true, isPartner: true, type: true, takenDownAt: true, ordersPausedAt: true, owner: { select: { role: true, isBlocked: true } } } });
    if (!s) return { zone, slug, exists: false, usable: false, isPublished: false, skus: 0, activeSkus: 0, ownerState: 'no_owner' };
    const where = { product: { storefrontId: s.id, approvalStatus: 'APPROVED' as const } };
    const [skus, activeSkus] = await Promise.all([
      this.prisma.variation.count({ where }),
      this.prisma.variation.count({ where: { isActive: true, product: { ...where.product, isActive: true } } }),
    ]);
    return { zone, slug, exists: true, usable: s.type === 'MERCHANT' && s.isPartner === true && !s.takenDownAt, isPublished: s.isPublished, skus, activeSkus, ownerState: zoneOwnerState(s) };
  }
}
