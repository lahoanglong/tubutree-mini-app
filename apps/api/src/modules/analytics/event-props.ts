import {
  CHECKOUT_ADDRESS_SWITCH_FROM,
  CHECKOUT_ENTRIES,
  CHECKOUT_LAST_STEPS,
  CHECKOUT_STEPS,
  ECO_FACT_KIND_NAMES,
  MATCHER_ENTRIES,
  MINIAPP_AUTO_OPEN_RESULTS,
  MINIAPP_SMARTBAR_ACTIONS,
  isCheckoutZonesProp,
  isShareableSearchTerm,
  ORDER_ZALO_FRIEND_FROM,
  PDP_ACTIONS,
  RECYCLE_FUNNEL_STEPS,
  REFILL_SWAP_SURFACES,
  SCAN_FUNNEL_STEPS,
  SUBTOTAL_BUCKETS,
  MINI_VITAL_NAMES,
  VITAL_NAV_TYPES,
  VITAL_NET_TYPES,
  VITAL_RATINGS,
  VITAL_VIEWPORTS,
  WEB_VITAL_NAMES,
  type ClientEventName,
  type ScanShopStep,
  type ZaloLoginFailReason,
  type ZaloLoginStep,
  type ZaloOpenVia,
} from '@tubutree/shared-types';
import { isSellerLink } from '../../common/attribution';
import { NOEL_ORNAMENT_SLOTS } from './noel-metrics-window';
import { isVitalRoute } from './vitals/vitals-rules';

// Cách khách gửi link mời từ thẻ thành tích Sổ tay Xanh. Không đặt ở shared-types: gói đó (CJS) nằm trọn trong chunk khởi động của web.
const GREEN_CARD_SHARE_METHODS = ['share', 'copy'] as const;
// Nơi khách bấm gửi: không có trường là Sổ tay Xanh; `order` là thẻ nhựa đã giảm ở Chi tiết đơn hoặc dòng mời ở Đặt hàng thành công; `order_sheet` là
// tấm mời tự mở ở Đặt hàng thành công; `account` là thẻ chia sẻ ở khối Mời bạn của Tài khoản; `guest_order` là thẻ mời ở trang đơn
// của khách không đăng nhập.
const GREEN_CARD_SHARE_SURFACES = ['order', 'order_sheet', 'account', 'guest_order'] as const;
// Nơi hiện thẻ "Mua lại" hàng tiêu hao (w36-01): khối đầu trang Tài khoản, giỏ trống, hoặc đầu trang Tiết kiệm với Refill (w55-01). Không đặt ở shared-types, cùng lý do trên.
const REPURCHASE_DUE_SURFACES = ['account', 'cart_empty', 'refill_landing'] as const;
// Thao tác Noel Xanh ở máy khách (tab Noel của Admin): mở khoá/treo/gỡ món trên cây thông, bấm chia sẻ thiệp, bật/tắt tuyết. Không có hằng này ở shared-types vì lý do trên.
export const NOEL_ACTIONS = ['ornament_unlock', 'ornament_on', 'ornament_off', 'share_tap', 'snow_on', 'snow_off'] as const;
// Mở quà mùa lễ (w76-02): mùa của giao diện theo mùa (Noel, Tết) và nơi mở. Chỉ ghi khi máy chủ đã nhận lần mở, nên tách được nhóm khách mở quà
// khỏi khách chỉ điểm danh ở Vườn Xanh. Không có hằng này ở shared-types vì lý do trên; app-core/seasonal/gift-track.ts giữ bản trùng (spec so hai bên).
export const GIFT_OPEN_SEASONS = ['christmas', 'tet'] as const;
export const GIFT_OPEN_SURFACES = ['home'] as const;
// Bước mua tiếp sau khi quét ở /quet-ma (kiểu `ScanShopStep`). Không có mảng này ở shared-types vì lý do trên.
export const SCAN_SHOP_STEPS = ['shelf', 'add', 'order'] as const satisfies readonly ScanShopStep[];
// Vòng đăng nhập Zalo trên web. Không có mảng này ở shared-types vì lý do trên.
export const ZALO_LOGIN_STEPS = ['start', 'ok', 'error', 'back'] as const satisfies readonly ZaloLoginStep[];
export const ZALO_LOGIN_FAIL_REASONS = ['denied', 'not_approved', 'zalo', 'no_code', 'state', 'exchange', 'network'] as const satisfies readonly ZaloLoginFailReason[];
export const ZALO_OPEN_VIAS = ['zalo', 'desktop', 'app', 'no_app'] as const satisfies readonly ZaloOpenVia[];

type Rule = (v: unknown) => boolean;

const str = (re: RegExp): Rule => (v) => typeof v === 'string' && re.test(v);
const text = (max: number): Rule => (v) => typeof v === 'string' && v.length <= max;
const int = (min: number, max: number): Rule => (v) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const bool: Rule = (v) => typeof v === 'boolean';
const oneOf = (values: readonly string[]): Rule => (v) => typeof v === 'string' && values.includes(v);
const orNull = (r: Rule): Rule => (v) => v === null || r(v);

const TOKEN = str(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/);
const LOWER_TOKEN = str(/^[a-z0-9][a-z0-9_-]{0,39}$/);
/** Mẫu route (`/san-pham/:slug`); Mini bản cũ gửi đường dẫn thật đã mã hoá phần trăm. */
const ROUTE = str(/^\/[A-Za-z0-9/:._~%-]{0,199}$/);
const SLUG = str(/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/);
const ID = str(/^[A-Za-z0-9_-]{1,64}$/);
const COUNT = int(0, 500);
const AGE_DAYS = int(0, 3650);
const VND = int(0, 1_000_000_000);
/**
 * Cụm khách gõ tự do: ≤ 100 ký tự và không chứa dãy 6+ chữ số dù ngăn bằng ký tự nào (isShareableSearchTerm, như search_zero_result). Chuỗi mà
 * looksLikePii nhận ra (SĐT/email) vẫn qua luật này để checkEventProps trả đúng 'pii'; chuỗi chỉ lọt khỏi looksLikePii (ngăn bằng '/', '_', gạch unicode...) bị 'bad_value'.
 */
const SEARCH_Q: Rule = (v) => text(100)(v) && (looksLikePii(v as string) || isShareableSearchTerm(v as string));
const PAYMENT_METHOD = str(/^[A-Za-z_]{2,32}$/);
const num = (min: number, max: number): Rule => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
/** Khoảng theo từng tên số đo kiểm thêm ở `vitals/vitals-rules.ts` (isPlausibleVital). */
const vitalProps = (names: readonly string[], extra: Readonly<Record<string, Rule>> = {}): EventRule => ({
  props: {
    name: oneOf(names),
    value: num(0, 120_000),
    rating: oneOf(VITAL_RATINGS),
    route: isVitalRoute,
    vp: oneOf(VITAL_VIEWPORTS),
    et: oneOf(VITAL_NET_TYPES),
    nav: oneOf(VITAL_NAV_TYPES),
    ...extra,
  },
  required: ['name', 'value', 'route', 'vp'],
});

interface EventRule {
  props: Readonly<Record<string, Rule>>;
  required?: readonly string[];
}

/**
 * Danh sách trắng `props` cho từng sự kiện client. Sự kiện mang khoá ngoài danh sách, thiếu khoá bắt buộc hoặc giá trị sai khuôn bị bỏ:
 * client là của khách nên không tin, và bảng sự kiện không được thành chỗ chứa dữ liệu cá nhân. Record theo `ClientEventName` buộc khai
 * luật khi thêm tên sự kiện mới.
 */
export const CLIENT_EVENT_RULES: Record<ClientEventName, EventRule> = {
  app_opened: { props: { medium: LOWER_TOKEN } },
  screen_viewed: {
    props: { route: ROUTE, referrerRoute: orNull(ROUTE), prevRoute: orNull(ROUTE), msToContent: int(0, 86_400_000) },
    required: ['route'],
  },
  client_error: { props: { kind: TOKEN, messageHash: ID, route: ROUTE } },
  product_viewed: {
    props: {
      productSlug: SLUG,
      hasVideo: bool,
      imageCount: int(0, 100),
      inStock: bool,
      productId: ID,
      variationId: ID,
      price: VND,
      isFlash: bool,
      listSource: TOKEN,
    },
  },
  checkout_started: {
    // `zones`: các khu có hàng trong lần thanh toán (`household+food`), cho phễu theo khu; chỉ tên khu cố định, không mang món hay tiền.
    props: { entry: oneOf(CHECKOUT_ENTRIES), itemCount: COUNT, subtotal: VND, isSubset: bool, zones: isCheckoutZonesProp },
  },
  notification_opened: { props: { notificationId: ID, templateCode: str(/^[A-Za-z0-9_.-]{1,64}$/) } },
  reorder_clicked: { props: { source: TOKEN, orderCode: ID, variationId: ID } },
  reorder_completed: { props: { source: TOKEN, added: COUNT, skipped: COUNT } },
  reorder_reminder_cta: { props: { notificationId: ID } },
  search_performed: { props: { q: SEARCH_Q, resultsCount: int(0, 100_000) } },
  search_result_clicked: { props: { q: SEARCH_Q, position: int(0, 1000), source: TOKEN, slug: SLUG } },
  filter_applied: { props: { type: TOKEN } },
  ext_claim_scan: { props: { result: TOKEN, parsed: TOKEN } },
  ext_claim_phone: { props: { result: TOKEN } },
  scan_funnel: { props: { step: oneOf([...SCAN_FUNNEL_STEPS, ...SCAN_SHOP_STEPS]) }, required: ['step'] },
  oa_follow_result: { props: { placement: TOKEN, result: TOKEN } },
  recycle_funnel_step: {
    props: { step: oneOf(RECYCLE_FUNNEL_STEPS), surface: oneOf(['web', 'miniapp']), lane: str(/^[A-Za-z0-9_-]{1,32}$/) },
    required: ['step', 'surface'],
  },
  home_block_viewed: { props: { block: TOKEN }, required: ['block'] },
  product_card_click: { props: { shelf: TOKEN, position: int(1, 500), productSlug: SLUG }, required: ['shelf', 'position', 'productSlug'] },
  pdp_action: { props: { action: oneOf(PDP_ACTIONS), productSlug: SLUG }, required: ['action', 'productSlug'] },
  cart_viewed: { props: { itemCount: COUNT, subtotalBucket: oneOf(SUBTOTAL_BUCKETS) }, required: ['itemCount', 'subtotalBucket'] },
  checkout_step: { props: { step: oneOf(CHECKOUT_STEPS), paymentMethod: PAYMENT_METHOD }, required: ['step'] },
  checkout_abandoned: { props: { lastStep: oneOf(CHECKOUT_LAST_STEPS) }, required: ['lastStep'] },
  login_wall_shown: { props: { from: ROUTE }, required: ['from'] },
  login_started: { props: { from: ROUTE }, required: ['from'] },
  login_completed: { props: { from: ROUTE }, required: ['from'] },
  zalo_login: {
    props: { step: oneOf(ZALO_LOGIN_STEPS), flow: oneOf(['login', 'link']), webview: bool, via: oneOf(ZALO_OPEN_VIAS), from: ROUTE, reason: oneOf(ZALO_LOGIN_FAIL_REASONS) },
    required: ['step', 'flow', 'webview', 'from'],
  },
  review_started: { props: { orderAgeDays: AGE_DAYS }, required: ['orderAgeDays'] },
  review_submitted: { props: { orderAgeDays: AGE_DAYS }, required: ['orderAgeDays'] },
  return_requested: { props: { orderAgeDays: AGE_DAYS }, required: ['orderAgeDays'] },
  order_zalo_consent_shown: { props: {} },
  order_zalo_consent_checked: { props: { checked: bool }, required: ['checked'] },
  order_zalo_friend_click: { props: { from: oneOf(ORDER_ZALO_FRIEND_FROM) }, required: ['from'] },
  eco_badge_opened: { props: { productSlug: SLUG, kind: oneOf(ECO_FACT_KIND_NAMES) }, required: ['productSlug', 'kind'] },
  eco_passport_viewed: { props: { hasData: bool }, required: ['hasData'] },
  eco_passport_shared: { props: {} },
  // Dòng thời gian một khối, bật Zalo từ chi tiết đơn, trang đích link mời. Không mang mã đơn hay mã mời (mã mời chỉ ra người mời).
  order_timeline_viewed: { props: { status: str(/^[A-Z_]{2,32}$/), hasCarrierEvents: bool }, required: ['status', 'hasCarrierEvents'] },
  order_zalo_consent_from_detail: { props: {} },
  invite_landing_viewed: { props: {} },
  invite_landing_cta: { props: {} },
  invite_progress_viewed: { props: {} },
  matcher_started: { props: { entry: oneOf(MATCHER_ENTRIES) }, required: ['entry'] },
  matcher_question_answered: { props: { index: int(1, 5) }, required: ['index'] },
  matcher_completed: {
    props: { outcomeId: ID, fallback: bool, seconds: (v) => int(0, 3600)(v) && (v as number) % 5 === 0 },
    required: ['outcomeId', 'fallback', 'seconds'],
  },
  matcher_add_all: { props: { itemCount: int(1, 4) }, required: ['itemCount'] },
  matcher_item_opened: { props: { productSlug: SLUG }, required: ['productSlug'] },
  // Tìm không ra gì: app gửi nguyên cụm khách gõ, máy chủ lọc (isShareableSearchTerm) để cụm có email/dãy số không vào bảng.
  search_zero_result: {
    props: { q: (v) => text(100)(v) && isShareableSearchTerm(v as string), hadSuggestion: bool },
    required: ['q', 'hadSuggestion'],
  },
  // Thanh toán gọn (wave tubu-w2-06): không mang địa chỉ, SĐT, số tài khoản hay mã đơn.
  checkout_address_switched: { props: { from: oneOf(CHECKOUT_ADDRESS_SWITCH_FROM) }, required: ['from'] },
  transfer_preview_shown: { props: {} },
  transfer_qr_shown: { props: { msSinceOrder: (v) => int(0, 600_000)(v) && (v as number) % 100 === 0 }, required: ['msSinceOrder'] },
  // Hộp Xanh và gợi ý định kỳ (wave tubu-w2-03): chỉ số đếm và bậc, không mang món, tiền hay mã đơn. `tier` là minItems của bậc đã đạt (0 = chưa đạt).
  green_box_progress_shown: { props: { items: int(0, 99), tier: int(0, 50) }, required: ['items', 'tier'] },
  green_box_tier_reached: { props: { tier: int(2, 50) }, required: ['tier'] },
  green_box_page_viewed: { props: {} },
  subscription_suggestion_shown: { props: {} },
  subscription_suggestion_accepted: { props: { intervalWeeks: (v) => v === 4 || v === 6 || v === 8 || v === 10 }, required: ['intervalWeeks'] },
  // Đặt hàng không đăng nhập trên web (wave tubu-w4-01): chỉ số món, không mang tên hay SĐT.
  guest_checkout_start: { props: { itemCount: COUNT }, required: ['itemCount'] },
  // Số đo tốc độ (wave tubu-w4-05, cờ perf.rum_enabled): mẫu route và nhóm khung nhìn, không URL thật, không mã khách.
  // `auth`: lúc mở trang khách đã đăng nhập hay chưa, chỉ có hoặc không.
  web_vital: vitalProps(WEB_VITAL_NAMES, { auth: bool, done: bool }),
  mini_vital: vitalProps(MINI_VITAL_NAMES),
  // Gói Refill cho khách đã có chai (wave tubu-w4-04): chỉ nơi hiện, không mang món, tiền hay khách.
  refill_swap_shown: { props: { surface: oneOf(REFILL_SWAP_SURFACES) }, required: ['surface'] },
  refill_swap_applied: { props: { surface: oneOf(REFILL_SWAP_SURFACES) }, required: ['surface'] },
  refill_swap_undone: { props: { surface: oneOf(REFILL_SWAP_SURFACES) }, required: ['surface'] },
  repurchase_due_view: { props: { surface: oneOf(REPURCHASE_DUE_SURFACES), variationId: ID }, required: ['surface'] },
  repurchase_due_add: { props: { surface: oneOf(REPURCHASE_DUE_SURFACES), variationId: ID }, required: ['surface'] },
  repurchase_due_dismiss: { props: { surface: oneOf(REPURCHASE_DUE_SURFACES), variationId: ID }, required: ['surface'] },
  // Thẻ thành tích ở Sổ tay Xanh và thẻ nhựa đã giảm của đơn: chỉ cách gửi và nơi gửi, không mang mã mời hay mã đơn.
  green_card_shared: { props: { method: oneOf(GREEN_CARD_SHARE_METHODS), surface: oneOf(GREEN_CARD_SHARE_SURFACES) }, required: ['method'] },
  // Web điện thoại tự mở Zalo Mini App (W42): kết quả và mẫu route của trang khách đang xem, không URL thật, không tham số.
  miniapp_auto_open: { props: { result: oneOf(MINIAPP_AUTO_OPEN_RESULTS), path: ROUTE }, required: ['result'] },
  miniapp_smartbar_click: { props: { action: oneOf(MINIAPP_SMARTBAR_ACTIONS), path: ROUTE }, required: ['action'] },
  // Hiệu quả chiến dịch (w52-01): chỉ id chiến dịch (cuid công khai), không mang slug, tên hay khách. Admin đếm theo `props.campaignId` (campaign-roi.ts).
  campaign_banner_click: { props: { campaignId: ID }, required: ['campaignId'] },
  campaign_landing_view: { props: { campaignId: ID }, required: ['campaignId'] },
  // Noel Xanh (wave tubu-w58-02): thao tác và món (một trong sáu món cố định), không mang mã khách, mã mời hay nội dung thiệp.
  noel_action: { props: { action: oneOf(NOEL_ACTIONS), slot: oneOf(NOEL_ORNAMENT_SLOTS) }, required: ['action'] },
  gift_open: { props: { season: oneOf(GIFT_OPEN_SEASONS), surface: oneOf(GIFT_OPEN_SURFACES) }, required: ['season', 'surface'] },
  // Dòng nhắc giỏ của khách chưa đăng nhập ở Trang chủ web: chỉ thao tác, không mang món hay số tiền trong giỏ.
  guest_cart_reminder: { props: { action: oneOf(['shown', 'open', 'dismiss', 'ordered']) }, required: ['action'] },
  // Mở link người bán gửi tay: chỉ mã link, không mang người gửi hay người nhận.
  seller_link_opened: { props: { link: isSellerLink }, required: ['link'] },
};

/**
 * Dãy 9 tới 12 chữ số đứng riêng (có thể ngăn bằng 1–3 ký tự dấu cách, chấm, gạch, ngoặc: "(091) 234-5678", "091 - 234 - 5678"), không dính chữ hay số hai đầu: chuỗi số trong id/uuid
 * dính chữ nên không khớp. Sau khi bỏ dấu ngăn, bắt đầu bằng 0 hoặc 84 là dạng số điện thoại Việt Nam.
 */
const DIGIT_RUN = /(?<![\p{L}\p{N}])\+?\d+(?:[ .()-]{1,3}\d+)*(?![\p{L}\p{N}])/gu;
const VN_PHONE_DIGITS = /^(?:84|0)\d{9,10}$/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function looksLikePii(raw: string): boolean {
  // `\d` không bắt chữ số toàn khổ của bàn phím IME (`０９１２…`): NFKC đưa chúng và `＠` về ASCII trước khi so.
  const s = raw.normalize('NFKC');
  if (s.includes('@') && EMAIL.test(s)) return true;
  for (const m of s.matchAll(DIGIT_RUN)) {
    // Kiểm theo cửa sổ nhóm số liền nhau, không theo cả lần khớp: số ngắn đứng cạnh SĐT ("0912345678 - 12", "(1) 0912345678") kéo cả dãy thành
    // 11–12 chữ số sai dạng, và matchAll chạy tiếp từ cuối lần khớp nên không thử lại SĐT nằm bên trong.
    const groups = m[0].match(/\d+/g) ?? [];
    for (let i = 0; i < groups.length; i += 1) {
      let digits = '';
      for (let j = i; j < groups.length && digits.length <= 12; j += 1) {
        digits += groups[j];
        if (VN_PHONE_DIGITS.test(digits)) return true;
      }
    }
  }
  return false;
}

export type PropsVerdict = 'ok' | 'unknown_key' | 'missing_key' | 'bad_value' | 'pii';

/** Kiểm `props` của một sự kiện client theo danh sách trắng; `ok` mới được ghi. */
export function checkEventProps(eventName: string, props: Record<string, unknown> | undefined): PropsVerdict {
  const rule = (CLIENT_EVENT_RULES as Record<string, EventRule | undefined>)[eventName];
  if (!rule) return 'unknown_key';
  const p = props ?? {};
  for (const key of rule.required ?? []) {
    if (p[key] === undefined) return 'missing_key';
  }
  for (const [key, value] of Object.entries(p)) {
    const check = rule.props[key];
    if (!check) return 'unknown_key';
    if (value === undefined) continue;
    if (!check(value)) return 'bad_value';
    if (typeof value === 'string' && looksLikePii(value)) return 'pii';
  }
  return 'ok';
}
