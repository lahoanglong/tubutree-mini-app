export type AdvisorProvider = 'antigravity' | 'claude' | 'deepseek' | 'gemini';

/**
 * Thứ tự tự chọn khi AI_ADVISOR_PROVIDER để trống: Claude API trực tiếp, rồi các proxy OpenAI-compatible. Không có gateway Antigravity: lượt
 * Antigravity để dành cho việc điều phối nội bộ, AI của khách và Story Studio đi Claude API có ngân sách riêng. Khoá gateway còn sót trong .env
 * không làm nó được chọn lại; chỉ AI_ADVISOR_PROVIDER=antigravity mới dùng gateway.
 */
const AUTO_ORDER = ['claude', 'gemini', 'deepseek'] as const satisfies readonly AdvisorProvider[];

export type EnvGetter = (key: string) => string | undefined;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

const clean = (get: EnvGetter, key: string): string => (get(key) ?? '').trim();

/** Rỗng hoặc sai kiểu → mặc định (giá trị .env gõ nhầm không được làm hỏng khởi động hay khoá cứng giới hạn về 0). */
export function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt((raw ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Công tắc tắt khẩn cấp: chỉ các giá trị tắt rõ ràng mới tắt, để trống là bật. */
export function isAdvisorEnabled(get: EnvGetter): boolean {
  return !OFF_VALUES.has(clean(get, 'AI_ADVISOR_ENABLED').toLowerCase());
}

/** Mọi provider biết gọi (kể cả gateway Antigravity, chỉ dùng khi chọn rõ). */
export const ADVISOR_PROVIDERS: readonly AdvisorProvider[] = ['antigravity', ...AUTO_ORDER];

/** Gateway Antigravity chỉ được dùng khi AI_ADVISOR_PROVIDER=antigravity. */
export function antigravityForced(get: EnvGetter): boolean {
  return clean(get, 'AI_ADVISOR_PROVIDER').toLowerCase() === 'antigravity';
}

export function providerConfigured(get: EnvGetter, p: AdvisorProvider): boolean {
  if (p === 'antigravity') return Boolean(clean(get, 'ANTIGRAVITY_GATEWAY_URL') && clean(get, 'ANTIGRAVITY_GATEWAY_KEY'));
  if (p === 'claude') return Boolean(clean(get, 'ANTHROPIC_API_KEY'));
  if (p === 'deepseek') return Boolean(clean(get, 'DEEPSEEK_API_KEY'));
  return Boolean(clean(get, 'GEMINI_API_KEY'));
}

/** Provider gọi được: đủ khoá, và với gateway Antigravity thì phải được chọn rõ. */
export function providerUsable(get: EnvGetter, p: AdvisorProvider): boolean {
  return providerConfigured(get, p) && (p !== 'antigravity' || antigravityForced(get));
}

/**
 * Thứ tự thử provider. Chọn rõ AI_ADVISOR_PROVIDER thì CHỈ dùng provider đó (không âm thầm rơi sang
 * provider khác có key cũ còn sót); để trống thì tự chọn claude > gemini > deepseek theo cái đã cấu hình, không bao giờ antigravity.
 */
export function resolveProviderOrder(get: EnvGetter): AdvisorProvider[] {
  const picked = clean(get, 'AI_ADVISOR_PROVIDER').toLowerCase();
  const pinned = ADVISOR_PROVIDERS.find((p) => p === picked);
  if (pinned) return providerConfigured(get, pinned) ? [pinned] : [];
  return AUTO_ORDER.filter((p) => providerConfigured(get, p));
}

/** Nguồn sự thật cho cả LlmClient lẫn GET /config/public: bật VÀ có ít nhất một provider dùng được. */
export function isAdvisorAvailable(get: EnvGetter): boolean {
  return isAdvisorEnabled(get) && resolveProviderOrder(get).length > 0;
}
