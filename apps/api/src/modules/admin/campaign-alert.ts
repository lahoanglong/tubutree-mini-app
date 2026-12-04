/** Cờ bật cảnh báo tự động 12.12 vào kênh nội bộ (thông báo trong app tới ADMIN). Mặc định TẮT: không đọc số liệu, không gửi gì. */
export const CAMPAIGN_ALERT_ENABLED_KEY = 'admin.campaign_alert_enabled';
/** Đơn cổng thanh toán lỗi quá ngần này % trong cửa sổ 15 phút (cần đủ mẫu). */
export const CAMPAIGN_ALERT_PAY_FAIL_PCT_KEY = 'admin.campaign_alert_pay_fail_pct';
export const CAMPAIGN_ALERT_PAY_MIN_SAMPLE_KEY = 'admin.campaign_alert_pay_min_sample';
/** Số phản hồi 5xx trong 5 phút gần nhất (bộ đếm của tiến trình API) từ ngần này thì báo. */
export const CAMPAIGN_ALERT_SERVER_ERRORS_KEY = 'admin.campaign_alert_server_errors';
/** Đơn 15 phút gần nhất tụt quá ngần này % so với cùng 15 phút hôm qua (cần đủ đơn nền). */
export const CAMPAIGN_ALERT_ORDER_DROP_PCT_KEY = 'admin.campaign_alert_order_drop_pct';
export const CAMPAIGN_ALERT_ORDER_MIN_BASELINE_KEY = 'admin.campaign_alert_order_min_baseline';

export const CAMPAIGN_ALERT_WINDOW_MINUTES = 15;
/** Cùng một loại cảnh báo không gửi lại trong chừng này. */
export const CAMPAIGN_ALERT_COOLDOWN_MS = 30 * 60_000;
export const CAMPAIGN_ALERT_CRON = '0 */5 * * * *';

export interface CampaignAlertThresholds {
  payFailPct: number;
  payMinSample: number;
  serverErrors: number;
  orderDropPct: number;
  orderMinBaseline: number;
}

export const CAMPAIGN_ALERT_DEFAULTS: CampaignAlertThresholds = {
  payFailPct: 20,
  payMinSample: 10,
  serverErrors: 20,
  orderDropPct: 50,
  orderMinBaseline: 10,
};

export interface CampaignAlertMetrics {
  payment: { attempts: number; failed: number };
  serverErrors5m: number;
  orders: { current: number; baseline: number };
}

export type CampaignAlertKind = 'PAYMENT_FAIL' | 'SERVER_ERRORS' | 'ORDER_DROP';

export interface CampaignAlert {
  kind: CampaignAlertKind;
  /** Một cụm ngắn, không có tên khách hay mã đơn. */
  detail: string;
}

/** Chọn số nguyên dương từ Config; giá trị sai hay thiếu thì về mặc định (không để ngưỡng 0 làm cảnh báo nổ liên tục). */
export function pickThreshold(raw: unknown, fallback: number, max: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= max ? raw : fallback;
}

/** Thuần: số liệu + ngưỡng → các cảnh báo đang vượt. Chưa đủ mẫu thì không kết luận. */
export function evaluateCampaignAlerts(m: CampaignAlertMetrics, t: CampaignAlertThresholds): CampaignAlert[] {
  const out: CampaignAlert[] = [];
  const { attempts, failed } = m.payment;
  if (attempts >= t.payMinSample && attempts > 0) {
    const pct = Math.round((failed / attempts) * 1000) / 10;
    if (pct > t.payFailPct) out.push({ kind: 'PAYMENT_FAIL', detail: `Thanh toán qua cổng lỗi ${pct}% (${failed}/${attempts} đơn trong ${CAMPAIGN_ALERT_WINDOW_MINUTES} phút, ngưỡng ${t.payFailPct}%)` });
  }
  if (m.serverErrors5m >= t.serverErrors) {
    out.push({ kind: 'SERVER_ERRORS', detail: `${m.serverErrors5m} phản hồi lỗi máy chủ trong 5 phút (ngưỡng ${t.serverErrors})` });
  }
  const { current, baseline } = m.orders;
  if (baseline >= t.orderMinBaseline && baseline > 0) {
    const drop = Math.round(((baseline - current) / baseline) * 100);
    if (drop > t.orderDropPct) out.push({ kind: 'ORDER_DROP', detail: `Đơn ${CAMPAIGN_ALERT_WINDOW_MINUTES} phút gần nhất tụt ${drop}% (${current} so với ${baseline} cùng giờ hôm qua, ngưỡng ${t.orderDropPct}%)` });
  }
  return out;
}
