import { Injectable } from '@nestjs/common';
import type { ExternalPointsReadiness, ExternalPointsReadinessCheck } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_MARKETPLACE_EARN_PCT, MARKETPLACE_EARN_PCT_KEY } from '../loyalty/earn-rates';
import { isMssConfigured, readMssEnv } from '../integrations/mss/mss-config';
import { MSS_EXTERNAL_POINTS_ZALO_KEY } from '../integrations/mss/mss-flag-keys';
import { SystemConfigService } from '../system-config/system-config.service';
import { loadStaffMap } from './external-chat.config';
import { loadClaimConfig } from './external-claim.config';

/** Đơn sàn mới nhất cũ hơn chừng này: webhook/kéo dự phòng Pancake có thể đã ngừng. */
export const READINESS_SYNC_STALE_MS = 48 * 3_600_000;

export interface ReadinessInput {
  claimEnabled: boolean;
  /** Giá trị admin đặt cho `loyalty.marketplace_earn_pct`, chưa chuẩn hoá (null = chưa có dòng, đang dùng mặc định trong mã). */
  rawEarnPct: unknown;
  earnPct: number;
  pendingDays: number;
  marketplaceOrders: number;
  lastSyncedAt: Date | null;
  reviewCount: number;
  staffMapCount: number;
  mssZaloEnabled: boolean;
  mssConfigured: boolean;
}

export function isValidEarnPct(raw: unknown): boolean {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= MAX_MARKETPLACE_EARN_PCT;
}

/**
 * Kết luận "đủ điều kiện bật cho khách": có đơn sàn từ Pancake và còn mới, tỉ lệ tích do admin đặt hợp lệ, đã khai báo nhân viên Pancake
 * (chặn người tạo đơn tự duyệt điểm). Hàng chờ duyệt và tin Zalo qua MSS chỉ để xem, không chặn.
 */
export function buildReadiness(input: ReadinessInput, now: Date): ExternalPointsReadiness {
  const fresh = input.lastSyncedAt !== null && now.getTime() - input.lastSyncedAt.getTime() <= READINESS_SYNC_STALE_MS;
  const checks: ExternalPointsReadinessCheck[] = [
    { key: 'pancake_sync', ok: input.marketplaceOrders > 0, blocking: true },
    { key: 'sync_fresh', ok: fresh, blocking: true },
    { key: 'earn_pct', ok: isValidEarnPct(input.rawEarnPct), blocking: true },
    { key: 'staff_map', ok: input.staffMapCount > 0, blocking: true },
    { key: 'review_backlog', ok: input.reviewCount === 0, blocking: false },
  ];
  return {
    claimEnabled: input.claimEnabled,
    earnPct: input.earnPct,
    pendingDays: input.pendingDays,
    marketplaceOrders: input.marketplaceOrders,
    lastSyncedAt: input.lastSyncedAt?.toISOString() ?? null,
    reviewCount: input.reviewCount,
    staffMapCount: input.staffMapCount,
    mssZaloEnabled: input.mssZaloEnabled,
    mssConfigured: input.mssConfigured,
    checks,
    ready: checks.every((c) => !c.blocking || c.ok),
  };
}

@Injectable()
export class ExternalPointsReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async readiness(now: Date = new Date()): Promise<ExternalPointsReadiness> {
    const [cfg, rawEarnPct, staffMap, mssZalo, orders, reviewCount] = await Promise.all([
      loadClaimConfig(this.config),
      this.config.get<unknown>(MARKETPLACE_EARN_PCT_KEY, null),
      loadStaffMap(this.config),
      this.config.get<unknown>(MSS_EXTERNAL_POINTS_ZALO_KEY, false),
      this.prisma.externalOrder.aggregate({ where: { source: 'MARKETPLACE' }, _count: { _all: true }, _max: { updatedAt: true } }),
      this.prisma.externalPointsClaim.count({ where: { state: 'REVIEW' } }),
    ]);
    return buildReadiness(
      {
        claimEnabled: cfg.enabled,
        rawEarnPct,
        earnPct: cfg.earnPct,
        pendingDays: cfg.pendingDays,
        marketplaceOrders: orders._count._all,
        lastSyncedAt: orders._max.updatedAt ?? null,
        reviewCount,
        staffMapCount: staffMap.size,
        mssZaloEnabled: mssZalo === true,
        mssConfigured: isMssConfigured(readMssEnv()),
      },
      now,
    );
  }
}
