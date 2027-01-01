import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * W266 (phía API): cờ thêm từ release #5 đến #8 phải TẮT mặc định ở mã chạy thật và ở seed. Bản web (công tắc + DEFAULT_ON_ALLOWLIST) ở
 * apps/web/src/lib/admin-feature-flags.default-off.spec.ts.
 * Cách kiểm (đọc mã nguồn, không cần DB): mỗi khoá cờ → các hằng số giữ khoá đó (hoặc chính chuỗi khoá) → mọi chỗ đọc cờ
 * `(HẰNG_SỐ | 'khoá'), true` trong mã chạy thật là lỗi (mặc định bật); dòng seed của khoá (nếu có) phải có value false.
 */
const FLAG_KEYS = [
  'articles.auto_draft_enabled',
  'articles.places_enabled',
  'admin.campaign_watch_enabled',
  'admin.campaign_alert_enabled',
  'admin.review_funnel_enabled',
  'articles.quality_gate_enabled',
  'brands.follow_digest_enabled',
  'cart.share_enabled',
  'cart.waiting_card_enabled',
  'checkout.bank_transfer_paused',
  'catalog.qa_enabled',
  'catalog.hygiene_scan_enabled',
  'catalog.merchant_feed_enabled',
  'config.cross_process_invalidate_enabled',
  'catalog.qa_customer_answers_enabled',
  'admin.orders_flash_filter_enabled',
  'orders.admin_delete_enabled',
  'notify.flash_starting_group_enabled',
  'referral.guest_invite_enabled',
  'referral.order2_guard_enabled',
  'remarketing.cart_abandon_daily_cap_enabled',
  'remarketing.cart_abandon_low_stock_wording_enabled',
  'remarketing.cart_recovery_safe_enabled',
  'catalog.eco_home_quiz_enabled',
  'catalog.pdp_eco_swap_enabled',
  'catalog.restock_guest_enabled',
  'catalog.sold_by_size_enabled',
  'catalog.viewed_price_notice_enabled',
  'loyalty.scan_shop_shelf_enabled',
  'ops.page_freeze_alert_enabled',
  'reviews.guest_order_enabled',
  'reviews.helpful_enabled',
  'reviews.image_shrink_enabled',
  'reviews.reminder_card_enabled',
  'reviews.post_delivery_loop_enabled',
  'reviews.shop_reply_bulk_enabled',
  'reviews.shop_reply_enabled',
  'reviews.upload_signed_enabled',
  'reviews.upload_signed_required',
  'subscriptions.box_enabled',
  'web.guest_cart_reminder_enabled',
  'web.guest_order_cancel_enabled',
  'web.guest_reorder_enabled',
  'wishlist.saved_price_enabled',
] as const;

const API_SRC = join(__dirname, '..', '..');
const SHARED_SRC = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'shared-types', 'src');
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

const files = [...walk(API_SRC), ...walk(SHARED_SRC)].map((p) => ({ p, text: readFileSync(p, 'utf8') }));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function namesFor(key: string): string[] {
  const names = new Set<string>();
  const re = new RegExp(`(?:const|readonly)\\s+([A-Z0-9_]+)\\s*(?::[^=]+)?=\\s*'${escape(key)}'`, 'g');
  for (const f of files) for (const m of f.text.matchAll(re)) names.add(m[1]!);
  return [...names];
}

describe('W266: cờ release #5–#8 mặc định TẮT trong mã và seed', () => {
  it.each(FLAG_KEYS)('%s: khoá được khai báo trong mã', (key) => {
    const declared = files.some((f) => f.text.includes(`'${key}'`));
    expect(declared).toBe(true);
  });

  it.each(FLAG_KEYS)('%s: không chỗ nào đọc cờ với mặc định true', (key) => {
    const ids = [...namesFor(key).map(escape), `'${escape(key)}'`];
    const bad = new RegExp(`(?:${ids.join('|')})\\s*,\\s*true\\b`);
    const hits = files.filter((f) => bad.test(f.text)).map((f) => f.p.replace(API_SRC, 'apps/api/src'));
    expect(hits).toEqual([]);
  });

  it.each(FLAG_KEYS)('%s: dòng seed (nếu có) có value false', (key) => {
    const seed = readFileSync(SEED, 'utf8');
    const re = new RegExp(`key:\\s*'${escape(key)}'\\s*,\\s*value:\\s*(true|false)`);
    const m = re.exec(seed);
    if (m) expect(m[1]).toBe('false');
  });

  it('bộ quét thật sự bắt được cờ mặc định bật (kiểm chính bộ quét)', () => {
    const sample = "const X_KEY = 'a.b'; config.get(X_KEY, true)";
    const names = [...sample.matchAll(/(?:const|readonly)\s+([A-Z0-9_]+)\s*(?::[^=]+)?=\s*'a\.b'/g)].map((m) => m[1]!);
    expect(names).toEqual(['X_KEY']);
    expect(new RegExp(`(?:${names.join('|')})\\s*,\\s*true\\b`).test(sample)).toBe(true);
  });
});
