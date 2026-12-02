import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PRICE_ANOMALY_MAX_VND, type CampaignReadinessDto } from '@tubutree/shared-types';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { CAMPAIGN_1212_COUPONS, TET_COMBOS } from '../bundles/campaign-1212-tet';
import { priceHygieneReport } from '../catalog/price-hygiene';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { normalizeCouponCode } from '../coupons/coupons.service';
import {
  aiReadiness,
  comboReadiness,
  couponReadiness,
  priceAnomalyReadiness,
} from './campaign-readiness';

/**
 * Thẻ "Sẵn sàng chiến dịch và AI" của admin (W89-01): trạng thái mã 12.12 và combo Tết dựng sẵn (W88-01), số giá lỗi, và AI tư vấn đang dùng provider nào.
 * Chỉ đọc. Mã và combo tìm đúng cách `setup-campaign-1212-tet.ts` tìm (mã theo `code`, combo theo đúng tên), giá lỗi dùng chung `priceHygieneReport`
 * với script `price:audit`; không có luật nào chép lại ở đây.
 */
@Injectable()
export class CampaignReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async overview(now: Date = new Date()): Promise<CampaignReadinessDto> {
    const [couponRows, comboRows, variations, lowBase] = await Promise.all([
      this.prisma.coupon.findMany({
        where: { code: { in: CAMPAIGN_1212_COUPONS.map((c) => normalizeCouponCode(c.code)) } },
        select: {
          code: true,
          isActive: true,
          startAt: true,
          endAt: true,
          usedCount: true,
          usageLimit: true,
        },
      }),
      this.prisma.bundle.findMany({
        where: { title: { in: TET_COMBOS.map((c) => c.title) } },
        select: { title: true, isActive: true, startAt: true, endAt: true },
      }),
      this.prisma.variation.findMany({
        select: {
          sku: true,
          pancakeId: true,
          retailPrice: true,
          salePrice: true,
          isActive: true,
          product: { select: { name: true, slug: true, isActive: true, approvalStatus: true } },
        },
      }),
      this.prisma.product.count({
        where: { ...PUBLIC_PRODUCT_WHERE, basePrice: { lte: PRICE_ANOMALY_MAX_VND } },
      }),
    ]);
    const get = (key: string) =>
      this.config.get(key as keyof Env, { infer: true }) as string | undefined;
    return {
      generatedAt: now.toISOString(),
      coupons: couponReadiness(CAMPAIGN_1212_COUPONS, couponRows, now),
      combos: comboReadiness(TET_COMBOS, comboRows, now),
      priceAnomalies: priceAnomalyReadiness(priceHygieneReport(variations), lowBase),
      ai: aiReadiness(get),
    };
  }
}
