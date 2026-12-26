import {
  PRICE_ANOMALY_MAX_VND,
  type AdvisorProviderName,
  type AiReadiness,
  type CampaignComboReadiness,
  type CampaignCouponReadiness,
  type CampaignPresetStatus,
  type PriceAnomalyReadiness,
} from '@tubutree/shared-types';
import {
  ADVISOR_PROVIDERS,
  isAdvisorAvailable,
  isAdvisorEnabled,
  providerConfigured,
  resolveProviderOrder,
  type EnvGetter,
} from '../ai-advisor/advisor-config';
import { DEFAULT_ANTIGRAVITY_MODEL, DEFAULT_CLAUDE_ADVISOR_MODEL } from '../ai-advisor/llm.client';
import { normalizeCouponCode } from '../coupons/coupons.service';
import type { PriceHygieneReport } from '../catalog/price-hygiene';
import {
  TET_COMBO_END,
  type CampaignComboTemplate,
  type CampaignCouponTemplate,
} from '../bundles/campaign-1212-tet';

export interface PresetRow {
  isActive: boolean;
  startAt: Date;
  endAt: Date;
}

/** Hết giờ thắng cờ bật/tắt: mã đã qua giờ kết thúc thì bật lại cũng không chạy, nên báo "hết hạn" chứ không báo "đang tắt". */
export function presetStatus(row: PresetRow | undefined, now: Date): CampaignPresetStatus {
  if (!row) return 'missing';
  if (row.endAt.getTime() <= now.getTime()) return 'expired';
  if (!row.isActive) return 'inactive';
  if (row.startAt.getTime() > now.getTime()) return 'scheduled';
  return 'active';
}

// Admin có thể tạo thêm một combo cùng tên: lấy dòng đang chạy được nhất làm đại diện thay vì dòng nào tình cờ đứng đầu.
const STATUS_RANK: Record<CampaignPresetStatus, number> = {
  active: 0,
  scheduled: 1,
  inactive: 2,
  expired: 3,
  missing: 4,
};

export interface CouponRow extends PresetRow {
  code: string;
  usedCount: number;
  usageLimit: number | null;
}

export function couponReadiness(
  templates: readonly CampaignCouponTemplate[],
  rows: readonly CouponRow[],
  now: Date,
): CampaignCouponReadiness[] {
  const byCode = new Map(rows.map((r) => [r.code, r] as const));
  return templates.map((t) => {
    const row = byCode.get(normalizeCouponCode(t.code));
    return {
      code: normalizeCouponCode(t.code),
      title: t.title,
      status: presetStatus(row, now),
      startAt: (row?.startAt ?? t.startAt).toISOString(),
      endAt: (row?.endAt ?? t.endAt).toISOString(),
      usedCount: row?.usedCount ?? null,
      usageLimit: row ? row.usageLimit : null,
    };
  });
}

export interface ComboRow extends PresetRow {
  title: string;
}

export function comboReadiness(
  templates: readonly CampaignComboTemplate[],
  rows: readonly ComboRow[],
  now: Date,
): CampaignComboReadiness[] {
  return templates.map((t) => {
    const best = rows
      .filter((r) => r.title === t.title)
      .sort((a, b) => STATUS_RANK[presetStatus(a, now)] - STATUS_RANK[presetStatus(b, now)])[0];
    return {
      title: t.title,
      pct: t.pct,
      status: presetStatus(best, now),
      startAt: best?.startAt.toISOString() ?? null,
      endAt: (best?.endAt ?? TET_COMBO_END).toISOString(),
    };
  });
}

export function priceAnomalyReadiness(
  report: PriceHygieneReport,
  publicProductsLowBasePrice: number,
): PriceAnomalyReadiness {
  return {
    thresholdVnd: PRICE_ANOMALY_MAX_VND,
    scanned: report.scanned,
    flagged: report.flagged,
    lowPrice: report.byKind.low_price,
    invalidDiscount: report.byKind.invalid_discount,
    customerFacing: report.customerFacing,
    publicProductsLowBasePrice,
  };
}

const trimmed = (get: EnvGetter, key: string): string => (get(key) ?? '').trim();

/** Cùng cách LlmClient chọn tên model: Claude và gateway có mặc định trong LlmClient; Gemini, DeepSeek chỉ có tên khi .env đặt. */
export function advisorModelName(get: EnvGetter, provider: AdvisorProviderName): string | null {
  if (provider === 'claude')
    return trimmed(get, 'AI_ADVISOR_CLAUDE_MODEL') || DEFAULT_CLAUDE_ADVISOR_MODEL;
  const key =
    provider === 'gemini'
      ? 'GEMINI_MODEL'
      : provider === 'deepseek'
        ? 'DEEPSEEK_MODEL'
        : 'ANTIGRAVITY_MODEL';
  return trimmed(get, key) || (provider === 'antigravity' ? DEFAULT_ANTIGRAVITY_MODEL : null);
}

/**
 * Trạng thái AI tư vấn dựng từ ĐÚNG các hàm LlmClient và kiểm go-live dùng (`resolveProviderOrder`, `isAdvisorAvailable`), nên không lệch với thực tế.
 * Chỉ trả có/không cho khoá; không đọc giá trị khoá ra khỏi hàm này.
 */
export function aiReadiness(get: EnvGetter): AiReadiness {
  const picked = trimmed(get, 'AI_ADVISOR_PROVIDER').toLowerCase();
  const selectedProvider = ADVISOR_PROVIDERS.find((p) => p === picked) ?? null;
  const providerOrder = resolveProviderOrder(get);
  const providerInUse = providerOrder[0] ?? null;
  return {
    enabled: isAdvisorEnabled(get),
    selectedProvider,
    providerInUse,
    providerOrder,
    model: providerInUse ? advisorModelName(get, providerInUse) : null,
    keyConfigured: providerConfigured(get, selectedProvider ?? providerInUse ?? 'claude'),
    gatewayInUse: providerInUse === 'antigravity',
    available: isAdvisorAvailable(get),
  };
}
