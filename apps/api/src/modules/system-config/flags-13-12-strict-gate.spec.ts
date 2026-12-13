import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validateAdminConfigValue } from '../admin/admin-config-rules';
import { SystemConfigService } from './system-config.service';

/**
 * Q-T23: 26 cờ chủ bật ngày 13/12 (flags-review-13-12.md mục A). Mỗi cờ phải
 *  (1) chỉ nhận đúng boolean khi admin ghi: chuỗi "true", số 1 bị từ chối ngay lúc lưu (nếu lọt vào DB, mọi chỗ đọc `=== true` sẽ lặng lẽ coi là TẮT);
 *  (2) ở mọi chỗ đọc thật trong mã chạy, mặc định truyền vào là `false` chứ không bỏ trống hay `true`;
 *  (3) dòng seed (nếu có) có value false.
 * `new-flags-default-off.spec.ts` chỉ phủ 17 trong 26 cờ này; tệp này phủ đủ 26. Hành vi bật/tắt từng cờ nằm ở spec của service tương ứng.
 */
const FLAGS = [
  'config.cross_process_invalidate_enabled',
  'web.client_error_report_enabled',
  'notify.short_order_links',
  'notify.shortlinks_enabled',
  'mss.payment_rescue_cancel_enabled',
  'notify.flash_starting_group_enabled',
  'remarketing.cart_abandon_daily_cap_enabled',
  'remarketing.cart_abandon_low_stock_wording_enabled',
  'reviews.reminder_card_enabled',
  'cart.waiting_card_enabled',
  'wishlist.saved_price_enabled',
  'reviews.helpful_enabled',
  'reviews.shop_reply_enabled',
  'reviews.shop_reply_bulk_enabled',
  'reviews.upload_signed_enabled',
  'reviews.image_shrink_enabled',
  'checkout.trust_strip_enabled',
  'admin.review_funnel_enabled',
  'admin.campaign_watch_enabled',
  'admin.orders_flash_filter_enabled',
  'coupons.claim_expiry_notice_enabled',
  'brands.follow_digest_enabled',
  'catalog.viewed_price_notice_enabled',
  'articles.comments_premoderate',
  'retention.repurchase_due_repeat_only',
  'loyalty.refill_swap_points_enabled',
] as const;

const API_SRC = join(__dirname, '..', '..');
const SEED = join(__dirname, '..', '..', '..', 'prisma', 'seed.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      walk(p, out);
    } else if (/\.ts$/.test(name) && !/\.(spec|race-spec|testing)\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(API_SRC).map((p) => ({ p, text: readFileSync(p, 'utf8') }));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function namesFor(key: string): string[] {
  const names = new Set<string>();
  const re = new RegExp(`(?:const|readonly)\\s+([A-Z0-9_]+)\\s*(?::[^=]+)?=\\s*'${escape(key)}'`, 'g');
  for (const f of files) for (const m of f.text.matchAll(re)) names.add(m[1]!);
  return [...names];
}

/** Mọi lời gọi `.get(<khoá>, <mặc định>)` / `.get<T>(<khoá>, <mặc định>)` trong mã chạy thật, trả về phần mặc định. */
function readDefaults(key: string): { file: string; dflt: string }[] {
  const ids = [...namesFor(key).map(escape), `'${escape(key)}'`];
  const re = new RegExp(`\\.get(?:<[^>()]*>)?\\(\\s*(?:${ids.join('|')})\\s*(?:,\\s*([^()]*?))?\\)`, 'g');
  const out: { file: string; dflt: string }[] = [];
  for (const f of files) for (const m of f.text.matchAll(re)) out.push({ file: f.p.replace(API_SRC, 'apps/api/src'), dflt: (m[1] ?? '').trim() });
  return out;
}

/** Luật ghi có hai nơi: luật admin (validateAdminConfigValue) và luật JSON của SystemConfigService (khoá MSS/notify nằm ở đây). Giá trị bị từ chối nếu một trong hai chặn. */
function rejected(key: string, value: unknown): boolean {
  try {
    validateAdminConfigValue(key, value);
  } catch {
    return true;
  }
  const rule = (SystemConfigService as unknown as { JSON_RULES: Record<string, (v: unknown) => string | null> }).JSON_RULES[key];
  return !!rule && rule(value) !== null;
}

describe('Q-T23: 26 cờ bật 13/12 chỉ nhận boolean và mặc định TẮT', () => {
  it.each(FLAGS)('%s: admin chỉ lưu được true/false thật', (key) => {
    expect(rejected(key, true)).toBe(false);
    expect(rejected(key, false)).toBe(false);
    expect(rejected(key, 'true')).toBe(true);
    expect(rejected(key, 1)).toBe(true);
    expect(rejected(key, null)).toBe(true);
  });

  it.each(FLAGS)('%s: mọi chỗ đọc thật truyền mặc định false', (key) => {
    const reads = readDefaults(key);
    const bad = reads.filter((r) => r.dflt !== 'false').map((r) => `${r.file}: get(..., ${r.dflt || '<trống>'})`);
    expect(bad).toEqual([]);
  });

  it.each(FLAGS)('%s: dòng seed (nếu có) có value false', (key) => {
    const seed = readFileSync(SEED, 'utf8');
    const m = new RegExp(`key:\\s*'${escape(key)}'\\s*,\\s*value:\\s*(true|false)`).exec(seed);
    if (m) expect(m[1]).toBe('false');
  });

  it('bộ quét thật sự thấy các chỗ đọc (không rỗng) cho phần lớn cờ: tránh test xanh vì regex không khớp gì', () => {
    const withReads = FLAGS.filter((k) => readDefaults(k).length > 0);
    expect(withReads.length).toBeGreaterThanOrEqual(20);
  });

  it('bộ quét bắt được mặc định true và mặc định bỏ trống', () => {
    const re = new RegExp(`\\.get(?:<[^>()]*>)?\\(\\s*(?:X_KEY)\\s*(?:,\\s*([^()]*?))?\\)`, 'g');
    const defaults = (s: string) => [...s.matchAll(re)].map((m) => (m[1] ?? '').trim());
    expect(defaults('this.config.get<boolean>(X_KEY, true)')).toEqual(['true']);
    expect(defaults('config.get(X_KEY)')).toEqual(['']);
    expect(defaults('await c.get<unknown>(X_KEY, false)')).toEqual(['false']);
  });
});
