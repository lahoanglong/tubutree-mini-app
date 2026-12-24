import { readServerPublicConfig } from '../server-public-config';

/** Cờ đo tốc độ trên máy khách (`perf.rum_enabled`) và tỉ lệ lấy mẫu (`perf.rum_sample_pct`), như `PublicConfig.perfRum`. */
export interface RumConfig {
  enabled: boolean;
  samplePct: number;
}

export const RUM_OFF: RumConfig = { enabled: false, samplePct: 0 };

/** Chỉ nhận đúng `{ enabled: true, samplePct: 0–100 }`; API cũ, lỗi hay giá trị lạ đều là tắt. */
export function parseRumConfig(json: unknown): RumConfig {
  const rum = (json as { perfRum?: { enabled?: unknown; samplePct?: unknown } } | null)?.perfRum;
  const pct = rum?.samplePct;
  if (rum?.enabled !== true || typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0) return RUM_OFF;
  return { enabled: true, samplePct: Math.min(100, pct) };
}

/** Đọc cờ ở máy chủ lúc dựng trang. Cờ tắt thì trình duyệt không nhận mã đo, không gửi gì. */
export async function getRumConfig(): Promise<RumConfig> {
  return parseRumConfig(await readServerPublicConfig());
}
