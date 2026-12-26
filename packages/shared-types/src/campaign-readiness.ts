/**
 * Hợp đồng thẻ "Sẵn sàng chiến dịch và AI" ở trang Tổng quan chỉ số của admin (W89-01). Chỉ kiểu; logic ở apps/api.
 *
 * - `GET /admin/campaign-readiness` → `CampaignReadinessDto` (ADMIN; chỉ đọc, không ghi DB, không trả giá trị khoá hay danh sách dòng lỗi)
 */

/**
 * Trạng thái một mục trong bộ khuyến mãi dựng sẵn: `missing` chưa tạo; `expired` đã qua giờ kết thúc (dù bật hay tắt); `inactive` đang tắt;
 * `scheduled` đã bật nhưng chưa tới giờ bắt đầu; `active` đã bật và đang trong giờ chạy.
 */
export type CampaignPresetStatus = 'missing' | 'inactive' | 'scheduled' | 'active' | 'expired';

export interface CampaignCouponReadiness {
  code: string;
  title: string;
  status: CampaignPresetStatus;
  /** ISO. Mã đã tạo thì lấy theo DB, chưa tạo thì theo mẫu sẽ tạo. */
  startAt: string;
  endAt: string;
  /** null khi mã chưa tạo. */
  usedCount: number | null;
  usageLimit: number | null;
}

export interface CampaignComboReadiness {
  title: string;
  /** % giảm mỗi món của bộ (theo mẫu). */
  pct: number;
  status: CampaignPresetStatus;
  /** ISO; null khi combo chưa tạo. */
  startAt: string | null;
  /** ISO. Combo chưa tạo thì theo mẫu sẽ tạo. */
  endAt: string;
}

/** Số liệu giá lỗi (từ `PRICE_ANOMALY_MAX_VND` trở xuống, hoặc giảm giá sai): chỉ số đếm, danh sách dòng nằm ở "Kiểm tra catalog". */
export interface PriceAnomalyReadiness {
  thresholdVnd: number;
  scanned: number;
  flagged: number;
  /** Phân loại có giá niêm yết hoặc giá đang bán thiếu, 0đ hay từ ngưỡng trở xuống. */
  lowPrice: number;
  /** Phân loại có giá đang bán không thấp hơn giá niêm yết. */
  invalidDiscount: number;
  /** Trong số lỗi, phân loại đang bán ở sản phẩm công khai (trước bộ chặn giá thì khách thấy đúng giá lỗi này). */
  customerFacing: number;
  /** Sản phẩm công khai có giá dự phòng (`products.basePrice`) từ ngưỡng trở xuống. */
  publicProductsLowBasePrice: number;
}

export type AdvisorProviderName = 'antigravity' | 'claude' | 'deepseek' | 'gemini';

/** Trạng thái AI tư vấn. Không bao giờ mang giá trị khoá: chỉ có/không. */
export interface AiReadiness {
  /** Công tắc `AI_ADVISOR_ENABLED` (để trống là bật). */
  enabled: boolean;
  /** Giá trị `AI_ADVISOR_PROVIDER` đã đặt; null = để trống, tự chọn claude > gemini > deepseek. */
  selectedProvider: AdvisorProviderName | null;
  /** Provider đang được dùng thật (đủ khoá); null = chưa có provider nào dùng được. */
  providerInUse: AdvisorProviderName | null;
  /** Thứ tự thử provider, rỗng khi chưa có provider nào dùng được. */
  providerOrder: AdvisorProviderName[];
  /** Tên model của provider đang dùng; null khi chưa có provider hoặc provider đó chưa đặt tên model. */
  model: string | null;
  /** Provider được chọn (hoặc đang dùng) đã đủ khoá chưa. */
  keyConfigured: boolean;
  /** Gateway Antigravity sẽ được dùng (chỉ khi AI_ADVISOR_PROVIDER=antigravity và đủ URL, khoá). */
  gatewayInUse: boolean;
  /** Bật VÀ có ít nhất một provider dùng được: Mini App mới hiện lối vào AI. */
  available: boolean;
}

export interface CampaignReadinessDto {
  /** ISO. */
  generatedAt: string;
  /** Mã mùa 12.12. */
  coupons: CampaignCouponReadiness[];
  /** Combo Tết. */
  combos: CampaignComboReadiness[];
  priceAnomalies: PriceAnomalyReadiness;
  ai: AiReadiness;
}
