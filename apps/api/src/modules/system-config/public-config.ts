import { foodZoneOf, zoneCardsOf, zoneCutoffOf, zoneDaysOffOf, type ZoneSlugLoader } from '../catalog/zone-storefronts';
import type { SystemConfigService } from './system-config.service';
import { WAREHOUSE_SCHEDULE_KEY, toShippingEta, toWarehouseSchedule } from './shipping-eta';
import { DEFAULT_PIT_WITHHOLD_PCT, DEFAULT_PIT_WITHHOLD_THRESHOLD } from '../affiliate/affiliate.service';
import { loadDefaultRate } from '../affiliate/commission-rate';
import { PUBLIC_PREVIEW_DEFAULT, PUBLIC_PREVIEW_KEY } from '../feed/community-public-preview';
import { EVENT_REWARD_MAX_POINTS } from '../feed/community-limits';
import { DEALER_MAX_DISCOUNT_PCT_DEFAULT, DEALER_REVIEW_HOURS_DEFAULT } from '../dealer/dealer-config';
import { FREE_SHIP_THRESHOLD_DEFAULT, FIRST_ORDER_FREESHIP_ENABLED_DEFAULT, FIRST_ORDER_FREESHIP_ENABLED_KEY, FIRST_ORDER_FREESHIP_MIN_DEFAULT, FIRST_ORDER_FREESHIP_MIN_KEY } from '../pricing/pricing.service';
import { REVIEW_UPLOAD_SIGNED_ENABLED_KEY, readReviewUploadConfig } from '../reviews/review-upload';
import { publicCommunityUrl } from './community-links';
import { isAdvisorAvailable } from '../ai-advisor/advisor-config';
import { DEFAULT_POINT_EXPIRE_MONTHS, normalizePointExpireMonths } from '../loyalty/points-expiry-date';
import { DEFAULT_EARN_PCT, DEFAULT_MARKETPLACE_EARN_PCT, EARN_PCT_KEY, MARKETPLACE_EARN_PCT_KEY, MAX_MARKETPLACE_EARN_PCT } from '../loyalty/earn-rates';
import { CLAIM_CONFIG_DEFAULTS, EXTERNAL_PENDING_DAYS_KEY, guestClaimFlagOn, guestMaskedPhotoFlagOn, MARKETPLACE_CLAIM_ENABLED_KEY, MARKETPLACE_CLAIM_GUEST_ENABLED_KEY, MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY, SCAN_FUNNEL_EVENTS_ENABLED_KEY, SCAN_SHOP_SHELF_ENABLED_KEY, MARKETPLACE_CLAIM_MAX_AGE_KEY, normalizeClaimMaxAgeDays } from '../external-points/external-claim.config';
import { CHAT_ENABLED_KEY, CHAT_HOURS_KEY, DEFAULT_CHAT_HOURS, chatHoursProblem } from '../support-chat/support-chat.config';
import { computeWastePublicFlags } from '../waste-exchange/core/waste-public-config';
import { readCompanyIdentity } from './company-config';
import { CATALOG_LAUNCH_DATE_KEY, publicCatalogLaunchDate } from '../catalog/catalog-launch-date';
import { readGreenCornerConfig } from '../reviews/review-green-corner';
import { GREEN_CORNER_MAX_PHOTOS } from '@tubutree/shared-types';
import { CART_SHARE_ENABLED_KEY, GIFT_WRAP_ENABLED_KEY } from '@tubutree/shared-types';
import { FREESHIP_BOOSTER_ENABLED_KEY } from '../catalog/upsell/freeship-upsell';
import { ECO_HOME_QUIZ_KEY } from '../catalog/eco-home-quiz';
import { EVENT_WHEEL_ENABLED_KEY, EVENT_WHEEL_ENTRY_KEY } from '../event-wheel/event-wheel.rules';
import { RETURN_PACKAGING_NUDGE_KEY } from '../waste-exchange/customer/waste-return-packaging';
import { WEB_GUEST_CHECKOUT_ENABLED_KEY } from '../checkout/guest/guest-checkout.config';
import { bankTransferPaused } from '../checkout/bank-transfer-pause';
import { orderingPaused } from '../checkout/ordering-pause';
import { PERF_RUM_ENABLED_KEY, PERF_RUM_SAMPLE_PCT_DEFAULT, PERF_RUM_SAMPLE_PCT_KEY, normalizeSamplePct } from '../analytics/vitals/vitals-rules';
import { REFILL_FIRST_ENABLED_KEY, REFILL_VARIANT_UI_ENABLED_KEY } from '../catalog/refill/refill-pairs';
import { MSS_ORDER_CONSENT_PRECHECKED_KEY, TUBU_ZALO_PHONE_DEFAULT, TUBU_ZALO_PHONE_KEY, orderZaloGateOpen, tubuZaloPhoneOf, type OrderZaloGate } from './order-zalo-config';
import { GUEST_INVITE_ENABLED_KEY, REFERRAL_VIRAL_ENABLED_KEY } from '../referral/viral-config';
import { MOBILE_MINIAPP_REDIRECT_KEY } from './mobile-miniapp-redirect';
import { ARTICLE_COMMENTS_ENABLED_KEY } from '../articles/article-comments.constants';
import { ARTICLE_PLACES_ENABLED_KEY } from '../places/places.constants';
import { LOGIN_ZALO_FIRST_KEY } from './login-zalo-first';
import { DATA_EXPORT_ENABLED_KEY } from '../data-export/data-export-config';
import { SUBSCRIPTION_BOX_ENABLED_KEY } from '../subscriptions/subscription-box-rules';
import { CHECKOUT_TRUST_STRIP_KEY } from './checkout-trust-strip';
import { MINIAPP_LIVE_KEY } from './miniapp-live';
import { ZALO_LINK_PUBLIC_KEY } from './zalo-link-public';
import { META_PIXEL_ID_DEFAULT, META_PIXEL_ID_KEY, metaPixelIdOf } from './meta-pixel';
import { emailLoginConfigured, googleLoginConfigured, phoneLinkConfigured, phoneLoginConfigured, turnstileSiteKey } from '../auth/web-login/web-login-config';
import { PHONE_LINK_ENABLED_KEY } from './phone-link-enabled';
import { HOME_PERSONAL_FEED_ENABLED_KEY } from '../catalog/viewed-picks';
import { readB2bGifting } from '../b2b-gifting/b2b-gifting-config';
import { STORY_V2_FLAG } from '@tubutree/shared-types';
import { ZONE_FLOWER_ENABLED_KEY } from '../catalog/zone-storefronts';
import { AI_CONCIERGE_ENABLED_KEY } from '../ai-advisor/concierge-picker';
import { SALE_1212_ENABLED_KEY } from '../campaigns/sale-1212';
import { TET_GIFT_SETS_ENABLED_KEY, TET_LANDING_ENABLED_KEY } from '../campaigns/tet-landing';

import { ADMIN_MSS_ORDERS_URL_KEY, ADMIN_ORDERS_MOVED_BANNER_KEY, httpsUrlOrNull } from './admin-orders-banner';
/** Cờ `web.nav_labels_v2_enabled` (W327): bộ nhãn đơn ở thanh đầu máy tính. Mặc định tắt, không seed (công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu). */
export const WEB_NAV_LABELS_V2_KEY = 'web.nav_labels_v2_enabled';
/** Cờ ẩn chữ "chính hãng" khỏi thẻ meta của web (mặc định tắt). Chỉ boolean true thật mới bật. */
export const SEO_HIDE_GENUINE_CLAIM_KEY = 'seo.hide_genuine_claim';
import { PARTNER_PROGRAMS_KEY, parsePrograms, SUBSCRIBE_PROGRAMS, type SubscribeProgram } from '../subscriptions/partner-programs';
import { SEASONAL_THEME_FALLBACK, SEASONAL_THEME_KEY, normalizeSeasonalTheme } from './seasonal-theme';

/** Cờ Mini nén ảnh đánh giá dự phòng tới dưới trần API (mặc định tắt). */
export const REVIEW_IMAGE_SHRINK_KEY = 'reviews.image_shrink_enabled';
/** Cờ `web.client_error_report_enabled` (W346): web báo lỗi màn lỗi về analytics. Mặc định tắt, không seed (công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu). */
export const WEB_CLIENT_ERROR_REPORT_KEY = 'web.client_error_report_enabled';


/** Giỏ cho khách chưa đăng nhập trên web; mặc định tắt (seed createOnly + migration 20261117030000_web_guest_cart_flag). */
/** Cờ Giờ Xanh Ưu Đãi (tubu-w3-06): chỉ đổi cách vẽ khối Giờ vàng ở Trang chủ và Ưu đãi, giá và suất vẫn của Giờ vàng. */
export const FLASH_GREEN_HOUR_KEY = 'flashsale.green_hour_enabled';
/** Trang chi tiết: giá theo đơn vị giữa các cỡ và nhãn "Lợi hơn" (tubu-w4-02). */
export const UNIT_PRICE_ENABLED_KEY = 'catalog.unit_price_enabled';
/** Web: một cách lùi duy nhất ở màn con (Sự kiện cộng đồng); mặc định tắt, không cần migration. */
export const WEB_NAV_UNIFIED_BACK_KEY = 'web.nav_unified_back_enabled';
/** Trang chi tiết: dòng "Nhận dự kiến" và phần còn thiếu để miễn phí giao hàng (tubu-w4-02). */
export const PDP_ETA_ENABLED_KEY = 'shipping.pdp_eta_enabled';
/** Web, trang chi tiết: bảng Enzyme tự nhiên so với hoá chất tổng hợp; mặc định tắt, chữ chờ duyệt, không cần migration. */
export const PDP_NATURE_COMPARE_KEY = 'catalog.pdp_nature_compare_enabled';
/** Web, trang Bộ quà tặng: bài hỏi 3 câu chọn combo; mặc định tắt, bảng từ khoá chờ PO duyệt, không cần migration. */
export const GREEN_STARTER_QUIZ_KEY = 'catalog.green_starter_quiz_enabled';

export const WEB_GUEST_CART_ENABLED_KEY = 'web.guest_cart_enabled';
/** Web, Trang chủ: nhắc khách chưa đăng nhập về giỏ còn bỏ dở; mặc định tắt, không cần migration. */
export const WEB_GUEST_CART_REMINDER_KEY = 'web.guest_cart_reminder_enabled';

/** Thẻ "Gửi lại như lần trước" ở màn Đổi rác (tubu-w4-04): chỉ là lối tắt điền sẵn luồng tạo yêu cầu có sẵn, máy chủ đổi rác không đổi. */
export const WASTE_REPEAT_REQUEST_KEY = 'waste.repeat_request_enabled';
/** Cờ giao diện Đổi rác (TB-08, wave Đổi rác dùng sau): hướng dẫn "Tubu thu gom những loại này" và chọn món gọn. Mặc định tắt, KHÔNG thuộc seed hay WASTE_CONFIG_KEYS; công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như catalog.qa_enabled). */
export const WASTE_COLLECT_GUIDE_KEY = 'waste.collect_guide_enabled';
export const WASTE_SIMPLE_PICK_KEY = 'waste.simple_pick_enabled';

/** Trang đích link mời và tiến độ mời; mặc định tắt (seed createOnly + migration 20261118015753). */
export const REFERRAL_SHARE_CARD_KEY = 'referral.share_card_enabled';

/** Chỉ hai trường công khai, để khoá phụ lưu thêm trong cấu hình không lọt ra endpoint công khai. */
const pickHours = (v: { start: string; end: string }) => ({ start: v.start, end: v.end });

/** Trần % giá trị đơn trả được bằng điểm khi chưa cấu hình, khớp mặc định ở getOverview và pricing.service. */
const LOYALTY_MAX_REDEEM_PCT_DEFAULT = 0.2;

/** Khớp mặc định của PricingService.calcShippingFee và legal-config.controller. */
const FLAT_SHIPPING_FEE_DEFAULT = 19000;

/** Admin để trống (hoặc lưu sai kiểu) thì trả null để miniapp ẩn dòng, không hiện thông tin giả. */
function displayText(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/**
 * Tham số nghiệp vụ FE cần để HIỂN THỊ đúng. Mọi giá trị ở đây trước đó bị hardcode rải rác
 * trong miniapp ("tiết kiệm 12%", "Ví Tubu ×1.5", "rút tối thiểu 50k") — admin đổi config là
 * FE nói sai số tiền mà không ai phát hiện (P2-5/P2-15 audit mạch lạc). Chỉ đưa ra thứ vốn
 * đã hiển thị công khai cho người dùng, không lộ tham số nội bộ.
 *
 * Dùng chung cho GET /config/public và khối `publicConfig` của GET /home (Trang chủ gộp request), nên hai nơi luôn cùng số.
 */
export type TierRow = { id: string; name: string; pointMultiplier: unknown };
export type TierLoader = () => Promise<TierRow[]>;

/** Bảng hạng đọc từ cùng nguồn với /loyalty/preview (membershipTier); hệ số hỏng (không phải số > 0) bị bỏ để UI rơi về hệ số 1. */
export const tierLoaderOf = (prisma: { membershipTier: { findMany: (args: { select: { id: true; name: true; pointMultiplier: true } }) => Promise<TierRow[]> } }): TierLoader => () =>
  prisma.membershipTier.findMany({ select: { id: true, name: true, pointMultiplier: true } });

function tierTables(rows: TierRow[]) {
  const tierMultipliers: Record<string, number> = {};
  const tierNames: Record<string, string> = {};
  for (const t of rows) {
    const m = Number(t.pointMultiplier);
    if (!Number.isFinite(m) || m <= 0) continue;
    tierMultipliers[t.id] = m;
    tierNames[t.id] = t.name;
  }
  return { tierMultipliers, tierNames };
}

/** `orderZaloGate`: cổng tin đơn qua MSS đọc trong bộ nhớ (`MssOrderEventRecorder.gate`); không truyền thì `orderZaloEnabled` là false. */
export async function buildPublicConfig(config: SystemConfigService, loadTiers: TierLoader = async () => [], orderZaloGate?: () => OrderZaloGate | null | undefined, loadZoneSlugs: ZoneSlugLoader = async () => new Map()) {
  const zoneCards = await zoneCardsOf(config, loadZoneSlugs);
  // Cùng hàm đọc giờ chốt với đặt đơn (checkout): câu "đặt trước HH:MM, giao ngày mai" web nói và ngày giao máy chủ lưu luôn khớp.
  const zoneCutoff = await zoneCutoffOf(config);
  const zoneDaysOff = await zoneDaysOffOf(config);
  const foodZone = await foodZoneOf(config, zoneCards);
  // Cùng khoá checkout dùng để xét miễn phí giao khi đổi vỏ kèm đơn, để câu giới thiệu không nói lệch. Đọc lỗi thì không nêu số.
  const pickupMin = await config.get<unknown>('waste.pickup_min_points', 3_000).catch(() => null);
  const [
    freeshipThreshold,
    subscribeDiscountPct,
    cashbackHoldDays,
    etaMinDays,
    etaMaxDays,
    hotline,
    supportEmail,
    zaloOaName,
    groupBuyDiscountPct,
    groupBuyTargetSize,
    returnWindowDays,
    pitPct,
    pitThreshold,
    welcomeAmount,
    welcomeMinOrder,
    firstOrderFree,
    firstOrderFreeMin,
    earnPct,
    marketplaceClaimEnabled,
    marketplaceClaimGuestEnabled,
    marketplaceClaimGuestMaskedPhotoEnabled,
    scanFunnelEventsEnabled,
    marketplaceEarnPct,
    marketplaceClaimMaxAgeDays,
    externalPendingDays,
    vndPerPointRedeem,
    maxRedeemPct,
    pointExpireMonths,
    communityPublicPreview,
    dealerMaxDiscountPct,
    dealerReviewHours,
    communityZaloGroupUrl,
    communityFacebookUrl,
    communityTiktokUrl,
    waste,
    chatEnabled,
    chatHours,
    company,
    catalogLaunchDate,
    tierRows,
    flatShippingFee,
    webGuestCart,
    orderZaloPrechecked,
    tubuZaloPhone,
    referralShareCard,
    greenCorner,
    freeshipBooster,
    eventWheel,
    giftWrap,
    flashGreenHour,
    returnPackagingNudge,
    webGuestCheckout,
    unitPrice,
    pdpEta,
    pdpNatureCompare,
    greenStarterQuiz,
    ecoHomeQuiz,
    warehouseSchedule,
    perfRumEnabled,
    perfRumSamplePct,
    refillFirst,
    refillVariantUi,
    wasteRepeatRequest,
    wasteCollectGuide,
    wasteSimplePick,
    referralViral,
    mobileMiniappRedirect,
    seasonalTheme,
    zaloLinkPublic,
    sale1212Home,
    reviewImageShrink,
    loginZaloFirst,
    dataExportEnabled,
    subscriptionBoxEnabled,
    clientErrorReport,
    adminOrdersMovedBanner,
    adminMssOrdersUrl,
    webNavLabelsV2,
    navUnifiedBack,
    seoHideGenuineClaim,
    storyV2,
    flowerZone,
    aiConcierge,
    reviewUploadSignedFlag,
    articleCommentsFlag,
    articlePlacesFlag,
    checkoutTrustStrip,
    miniappLive,
    phoneLinkFlag,
    homePersonalFeed,
    eventWheelEntry,
    scanShopShelf,
    b2bGifting,
    transferPaused,
    ordersPaused,
    guestCartReminder,
    cartShare,
    tetLanding,
    tetGiftSets,
    guestInvite,
  ] = await Promise.all([
    config.get<number>('shipping.free_threshold', FREE_SHIP_THRESHOLD_DEFAULT),
    config.get<number>('subscribe.discount_pct', 0.12),
    config.get<number>('cashback.hold_days', 30),
    config.get<number | null>('shipping.eta_min_days', null),
    config.get<number | null>('shipping.eta_max_days', null),
    config.get<unknown>('support.hotline', '0984 606 774'),
    config.get<unknown>('support.email', 'tubutree@gmail.com'),
    config.get<unknown>('support.zalo_oa_name', ''),
    // Mặc định phải khớp GroupBuyService.create và OrdersService.requestReturn (cùng khoá, cùng fallback).
    config.get<number>('groupbuy.discount_pct', 15),
    config.get<number>('groupbuy.target_size', 3),
    config.get<number>('returns.window_days', 7),
    config.get<number>('affiliate.pit_withhold_pct', DEFAULT_PIT_WITHHOLD_PCT),
    config.get<number>('affiliate.pit_withhold_threshold', DEFAULT_PIT_WITHHOLD_THRESHOLD),
    // Mặc định khớp VouchersService (cron và cấp ngay lúc đăng ký), PricingService và CheckoutService: cùng khoá, cùng fallback.
    config.get<number>('voucher.welcome_amount', 30000),
    config.get<number>('voucher.welcome_min_order', 199000),
    config.get<unknown>(FIRST_ORDER_FREESHIP_ENABLED_KEY, FIRST_ORDER_FREESHIP_ENABLED_DEFAULT),
    config.get<number>(FIRST_ORDER_FREESHIP_MIN_KEY, FIRST_ORDER_FREESHIP_MIN_DEFAULT),
    config.get<number>(EARN_PCT_KEY, DEFAULT_EARN_PCT),
    config.get<unknown>(MARKETPLACE_CLAIM_ENABLED_KEY, false),
    config.get<unknown>(MARKETPLACE_CLAIM_GUEST_ENABLED_KEY, true),
    config.get<unknown>(MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY, false),
    config.get<unknown>(SCAN_FUNNEL_EVENTS_ENABLED_KEY, false),
    config.get<unknown>(MARKETPLACE_EARN_PCT_KEY, DEFAULT_MARKETPLACE_EARN_PCT),
    config.get<unknown>(MARKETPLACE_CLAIM_MAX_AGE_KEY, null),
    config.get<unknown>(EXTERNAL_PENDING_DAYS_KEY, CLAIM_CONFIG_DEFAULTS.pendingDays),
    config.get<number>('loyalty.vnd_per_point_redeem', 1),
    config.get<unknown>('loyalty.max_redeem_pct', LOYALTY_MAX_REDEEM_PCT_DEFAULT),
    config.get<unknown>('loyalty.point_expire_months', DEFAULT_POINT_EXPIRE_MONTHS),
    config.get<unknown>(PUBLIC_PREVIEW_KEY, PUBLIC_PREVIEW_DEFAULT),
    config.get<unknown>('dealer.max_discount_pct', DEALER_MAX_DISCOUNT_PCT_DEFAULT),
    config.get<unknown>('dealer.review_hours', DEALER_REVIEW_HOURS_DEFAULT),
    config.get<unknown>('community.zalo_group_url', ''),
    config.get<unknown>('community.facebook_url', 'https://www.facebook.com/tubutree'),
    config.get<unknown>('community.tiktok_url', 'https://www.tiktok.com/@tubutree.com'),
    computeWastePublicFlags(config).catch(() => ({ enabled: false, dropoff: false, mailin: false, pickup: false })),
    config.get<unknown>(CHAT_ENABLED_KEY, false),
    config.get<unknown>(CHAT_HOURS_KEY, DEFAULT_CHAT_HOURS),
    readCompanyIdentity(config),
    config.get<unknown>(CATALOG_LAUNCH_DATE_KEY, ''),
    loadTiers().catch(() => [] as TierRow[]),
    config.get<unknown>('shipping.flat_fee_below_threshold', FLAT_SHIPPING_FEE_DEFAULT),
    config.get<unknown>(WEB_GUEST_CART_ENABLED_KEY, false),
    config.get<unknown>(MSS_ORDER_CONSENT_PRECHECKED_KEY, false),
    config.get<unknown>(TUBU_ZALO_PHONE_KEY, TUBU_ZALO_PHONE_DEFAULT),
    config.get<unknown>(REFERRAL_SHARE_CARD_KEY, false),
    readGreenCornerConfig(config),
    config.get<unknown>(FREESHIP_BOOSTER_ENABLED_KEY, false),
    config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false),
    config.get<unknown>(GIFT_WRAP_ENABLED_KEY, false),
    config.get<unknown>(FLASH_GREEN_HOUR_KEY, false),
    config.get<unknown>(RETURN_PACKAGING_NUDGE_KEY, false),
    config.get<unknown>(WEB_GUEST_CHECKOUT_ENABLED_KEY, false),
    config.get<unknown>(UNIT_PRICE_ENABLED_KEY, false),
    config.get<unknown>(PDP_ETA_ENABLED_KEY, false),
    config.get<unknown>(PDP_NATURE_COMPARE_KEY, false),
    config.get<unknown>(GREEN_STARTER_QUIZ_KEY, false),
    config.get<unknown>(ECO_HOME_QUIZ_KEY, false),
    config.get<unknown>(WAREHOUSE_SCHEDULE_KEY, null),
    config.get<unknown>(PERF_RUM_ENABLED_KEY, false),
    config.get<unknown>(PERF_RUM_SAMPLE_PCT_KEY, PERF_RUM_SAMPLE_PCT_DEFAULT),
    config.get<unknown>(REFILL_FIRST_ENABLED_KEY, false),
    // Như các cờ giao diện mới khác: đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(REFILL_VARIANT_UI_ENABLED_KEY, false).catch(() => false),
    // Như các cờ đổi rác khác: đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(WASTE_REPEAT_REQUEST_KEY, false).catch(() => false),
    config.get<unknown>(WASTE_COLLECT_GUIDE_KEY, false).catch(() => false),
    config.get<unknown>(WASTE_SIMPLE_PICK_KEY, false).catch(() => false),
    config.get<unknown>(REFERRAL_VIRAL_ENABLED_KEY, false),
    config.get<unknown>(MOBILE_MINIAPP_REDIRECT_KEY, false),
    config.get<unknown>(SEASONAL_THEME_KEY, SEASONAL_THEME_FALLBACK),
    config.get<unknown>(ZALO_LINK_PUBLIC_KEY, false),
    config.get<unknown>(SALE_1212_ENABLED_KEY, false),
    config.get<unknown>(REVIEW_IMAGE_SHRINK_KEY, false),
    config.get<unknown>(LOGIN_ZALO_FIRST_KEY, false),
    config.get<unknown>(DATA_EXPORT_ENABLED_KEY, false),
    config.get<unknown>(SUBSCRIPTION_BOX_ENABLED_KEY, false),
    // Web báo lỗi màn lỗi về analytics (W346); đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(WEB_CLIENT_ERROR_REPORT_KEY, false).catch(() => false),
    // Biển báo tab Đơn của admin (W323): đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(ADMIN_ORDERS_MOVED_BANNER_KEY, false).catch(() => false),
    config.get<unknown>(ADMIN_MSS_ORDERS_URL_KEY, '').catch(() => ''),
    // Bộ nhãn đơn (bỏ dấu "&") ở thanh đầu máy tính web; đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(WEB_NAV_LABELS_V2_KEY, false).catch(() => false),
    config.get<unknown>(WEB_NAV_UNIFIED_BACK_KEY, false),
    config.get<unknown>(SEO_HIDE_GENUINE_CLAIM_KEY, false),
    config.get<unknown>(STORY_V2_FLAG, false),
    // Khu Hoa & Quà tặng: đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(ZONE_FLOWER_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(AI_CONCIERGE_ENABLED_KEY, false).catch(() => false),
    // Đọc lỗi thì để undefined (không nói "tắt"): client giữ cách cũ là xin chữ ký, tránh kẹt "false" trong cache CDN/react-query khi máy chủ đang bắt buộc chữ ký.
    config.get<unknown>(REVIEW_UPLOAD_SIGNED_ENABLED_KEY, false).catch(() => undefined),
    // Bình luận bài Cẩm nang (L12-20): đọc lỗi thì coi là tắt; web chỉ gọi API bình luận khi cờ này bật nên cờ tắt không sinh request 404 trên mọi trang bài.
    config.get<unknown>(ARTICLE_COMMENTS_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(ARTICLE_PLACES_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(CHECKOUT_TRUST_STRIP_KEY, false).catch(() => false),
    // Mini App đã Live trên Zalo: đọc lỗi thì tắt, web ẩn mọi lối mở Mini App.
    config.get<unknown>(MINIAPP_LIVE_KEY, false).catch(() => false),
    // Gắn SĐT bằng mã (tubu-r60): đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(PHONE_LINK_ENABLED_KEY, false).catch(() => false),
    // Gợi ý theo món vừa xem ở Trang chủ: đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(HOME_PERSONAL_FEED_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(EVENT_WHEEL_ENTRY_KEY, false).catch(() => false),
    // Kệ mua tiếp sau khi quét ở /quet-ma: đọc lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả.
    config.get<unknown>(SCAN_SHOP_SHELF_ENABLED_KEY, false).catch(() => false),
    // Quà tặng doanh nghiệp: tự bắt lỗi đọc (cờ tắt, bảng mặc định).
    readB2bGifting(config),
    // Đọc lỗi thì coi như không dừng: chỉ mất phần ẩn lựa chọn, báo giá và đặt đơn vẫn tự khoá.
    bankTransferPaused(config).catch(() => false),
    orderingPaused(config).catch(() => false),
    config.get<unknown>(WEB_GUEST_CART_REMINDER_KEY, false).catch(() => false),
    config.get<unknown>(CART_SHARE_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(TET_LANDING_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(TET_GIFT_SETS_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(GUEST_INVITE_ENABLED_KEY, false).catch(() => false),
  ]);
  const zaloGate = orderZaloGate?.();
  const subscribePrograms = publicSubscribePrograms(await config.get<unknown>(PARTNER_PROGRAMS_KEY, null).catch(() => null));
  // Đọc lỗi thì pixel tắt, phần còn lại của cấu hình công khai vẫn trả.
  const metaPixelId = metaPixelIdOf(await config.get<unknown>(META_PIXEL_ID_KEY, META_PIXEL_ID_DEFAULT).catch(() => ''));
  return {
    metaPixelId,
    freeshipThreshold,
    // Phí giao cố định của phần hàng Tubu Tree giao chưa đạt ngưỡng miễn phí (cùng khoá và mặc định với pricing.service); JSON-LD sản phẩm của web đọc số này. Giá trị hỏng thì mặc định.
    shippingFlatFee: typeof flatShippingFee === 'number' && Number.isFinite(flatShippingFee) && flatShippingFee >= 0 ? flatShippingFee : FLAT_SHIPPING_FEE_DEFAULT,
    subscribeDiscountPct,
    affiliateDefaultRatePct: await loadDefaultRate(config),
    // Đặt định kỳ gian hàng đối tác đang mở: { food?: {pct, weeks}, flower?: {pct, weeks} }. Chương trình tắt thì không có khoá, nên trang sản phẩm không mời.
    subscribePrograms,
    // Luật Ví ×1,5 đã bỏ: rút hoa hồng về Ví Tubu là 1:1 (affiliate.service). Giữ trường (cố định 1) để miniapp
    // đã phát hành không vỡ kiểu dữ liệu; không đọc khoá affiliate.tubu_wallet_multiplier còn sót trong DB.
    affiliateWalletMultiplier: 1,
    // Rút về ngân hàng đã bỏ, nhưng Mini App đã phát hành có thể còn đọc trường này (mức rút tối thiểu); thiếu trường thì màn cũ hiện
    // sai. Giữ giá trị mặc định cũ thêm một bản phát hành, không đọc khoá affiliate.min_withdraw_bank.
    affiliateMinWithdrawBank: 50000,
    affiliatePitWithhold: { pct: pitPct, threshold: pitThreshold },
    cashbackHoldDays,
    waste,
    shippingEta: toShippingEta(etaMinDays, etaMaxDays),
    groupBuy: { discountPct: groupBuyDiscountPct, targetSize: groupBuyTargetSize },
    returnWindowDays,
    support: { hotline: displayText(hotline), email: displayText(supportEmail), zaloOaName: displayText(zaloOaName) },
    // Đơn vị vận hành (tên, MST, địa chỉ, link thông báo Bộ Công Thương); trường chưa nhập là null để FE ẩn.
    company,
    newCustomer: {
      welcomeVoucher: { amount: welcomeAmount, minOrder: welcomeMinOrder },
      // Chỉ boolean true thật mới bật: chuỗi "false" là truthy, cờ gõ nhầm không được hứa freeship.
      firstOrderFreeShip: { enabled: firstOrderFree === true, minSubtotal: firstOrderFreeMin },
    },
    // Hai giá trị sau giải thích cách dùng/hạn điểm; chuẩn hoá giống getOverview và pointsExpiryFrom để chữ nói đúng điều server làm.
    loyalty: {
      earnPct,
      // Chỉ boolean true thật mới bật (cờ gõ nhầm không được hứa tích điểm đơn sàn). Tỉ lệ hỏng thì rơi về mặc định như phía cộng điểm.
      marketplaceClaimEnabled: marketplaceClaimEnabled === true,
      // Lối khách chưa đăng nhập: mặc định mở, chỉ boolean false thật mới tắt (cùng luật đọc ở phía cộng điểm).
      marketplaceClaimGuestEnabled: guestClaimFlagOn(marketplaceClaimGuestEnabled),
      // R66: mặc định TẮT, chỉ boolean true thật mới bật, và chỉ có nghĩa khi lối khách vãng lai đang mở.
      marketplaceClaimGuestMaskedPhotoEnabled: guestClaimFlagOn(marketplaceClaimGuestEnabled) && guestMaskedPhotoFlagOn(marketplaceClaimGuestMaskedPhotoEnabled),
      // Web đếm các bước phần trên của phễu /quet-ma. Mặc định TẮT, chỉ boolean true thật mới bật.
      scanFunnelEventsEnabled: scanFunnelEventsEnabled === true,
      // Kệ mua tiếp sau khi quét cho khách chưa đăng nhập: chỉ có khoá khi bật, tắt thì cấu hình công khai y như trước.
      ...(scanShopShelf === true ? { scanShopShelfEnabled: true as const } : {}),
      marketplaceClaimMaxAgeDays: normalizeClaimMaxAgeDays(marketplaceClaimMaxAgeDays),
      // Số ngày giữ sau khi đơn giao xong (bước 2 của tiến trình trên màn quét), cùng luật đọc lỏng 1–90 với phía cộng điểm.
      externalPendingDays:
        typeof externalPendingDays === 'number' && Number.isInteger(externalPendingDays) && externalPendingDays >= 1 ? Math.min(externalPendingDays, 90) : CLAIM_CONFIG_DEFAULTS.pendingDays,
      marketplaceEarnPct: typeof marketplaceEarnPct === 'number' && Number.isFinite(marketplaceEarnPct) && marketplaceEarnPct > 0 ? Math.min(marketplaceEarnPct, MAX_MARKETPLACE_EARN_PCT) : DEFAULT_MARKETPLACE_EARN_PCT,
      // Bản app cũ chưa đọc earnPct: giữ số đồng cho 1 điểm.
      vndPerPoint: typeof earnPct === 'number' && earnPct > 0 ? Math.round(100 / earnPct) : Math.round(100 / DEFAULT_EARN_PCT),
      vndPerPointRedeem,
      maxRedeemPct: typeof maxRedeemPct === 'number' && maxRedeemPct >= 0 && maxRedeemPct <= 1 ? maxRedeemPct : LOYALTY_MAX_REDEEM_PCT_DEFAULT,
      pointExpireMonths: normalizePointExpireMonths(pointExpireMonths),
      // Hệ số điểm theo hạng (id hạng → hệ số) và tên hạng, để trang sản phẩm tính số điểm của khách mà không gọi thêm API.
      ...tierTables(tierRows),
    },
    // Ngày mở bán (YYYY-MM-DD giờ VN) cho nhãn "Mới"; chưa đặt hoặc hỏng thì null và client giữ luật 30 ngày.
    catalogLaunchDate: publicCatalogLaunchDate(catalogLaunchDate),
    // Chỉ boolean: true khi AI bật VÀ có provider dùng được. Miniapp ẩn mọi lối vào AI khi không phải true (kể cả API cũ không trả).
    aiAdvisorEnabled: isAdvisorAvailable((k) => process.env[k]),
    // Thẻ lối vào khu hàng (TB-83): chỉ có khi `zones.enabled` bật và khu có gian hàng mở được. Cờ tắt thì KHÔNG có khoá này, phản hồi y như trước.
    ...(zoneCards.length > 0 ? { zoneCards } : {}),
  ...(zoneCutoff ? { zoneCutoff } : {}),
    ...(zoneDaysOff.food || zoneDaysOff.flower ? { zoneDaysOff } : {}),
    ...(foodZone ? { foodZone } : {}),
    // Miniapp chỉ gọi /feed/public-preview khi cờ này true (API vẫn tự kiểm cờ và trả 404 khi tắt).
    communityPublicPreview: communityPublicPreview === true,
    // Góc Sống Xanh: app đổi lời mời thưởng ở form đánh giá, giới hạn 3 ảnh, hiện chọn thẻ cảm nhận và dải Trang chủ. Tắt (hoặc API cũ không
    // trả) thì form và Trang chủ như cũ. Số điểm chỉ để nói trước; máy chủ quyết định lúc admin duyệt.
    // Giờ Xanh Ưu Đãi: khối Giờ vàng ở Trang chủ và Ưu đãi đổi tên, màu xanh và có nút ＋ một chạm. Chỉ boolean true mới bật; API cũ không trả thì như cũ.
    flashGreenHourEnabled: flashGreenHour === true,
    reviewGreenCorner: { enabled: greenCorner.enabled, rewardPoints: greenCorner.rewardPoints, dailyCap: greenCorner.dailyCap, maxPhotos: GREEN_CORNER_MAX_PHOTOS },
    // Chữ trên trang đăng ký đại lý ("giá sỉ đến X%", "xét duyệt trong N giờ"). Giá trị hỏng → null để miniapp bỏ con số.
    dealer: {
      maxDiscountPct: typeof dealerMaxDiscountPct === 'number' && dealerMaxDiscountPct > 0 && dealerMaxDiscountPct <= 1 ? dealerMaxDiscountPct : null,
      reviewHours: Number.isInteger(dealerReviewHours) && (dealerReviewHours as number) >= 1 ? (dealerReviewHours as number) : null,
    },
    community: {
      eventRewardMaxPoints: EVENT_REWARD_MAX_POINTS,
      zaloGroupUrl: publicCommunityUrl(communityZaloGroupUrl),
      facebookUrl: publicCommunityUrl(communityFacebookUrl),
      tiktokUrl: publicCommunityUrl(communityTiktokUrl),
    },
    // Chỉ cờ bật và giờ làm việc; mã nhóm Zalo và lời nhắn ngoài giờ không ra công khai. Giờ hỏng rơi về mặc định như phía gửi tin.
    chat: {
      enabled: chatEnabled === true,
      hours: chatHoursProblem(chatHours) === null ? pickHours(chatHours as { start: string; end: string }) : { ...DEFAULT_CHAT_HOURS },
    },
    // Chỉ boolean true thật mới bật: cờ gõ nhầm (chuỗi "false") không được mở giỏ khách trên web.
    webGuestCartEnabled: webGuestCart === true,
    // Ô đồng ý nhận hành trình đơn qua Zalo: cờ chung (cờ bật, MSS nhận sự kiện, tỉ lệ > 0). Tỉ lệ theo từng khách và số đã xác minh
    // ở GET /config/order-zalo, client chỉ gọi khi cờ chung bật.
    orderZaloEnabled: orderZaloGateOpen(zaloGate),
    // Khách vãng lai: nhóm rollout theo người dùng riêng từng máy mà client không biết, nên chỉ hỏi khi đã mở cho mọi khách.
    orderZaloGuest: orderZaloGateOpen(zaloGate) && zaloGate!.rolloutPct >= 100,
    orderZaloPrechecked: orderZaloPrechecked === true,
    tubuZaloPhone: tubuZaloPhoneOf(tubuZaloPhone),
    // Link mời trỏ trang đích /moi/<mã> (web dựng trang và ảnh xem trước; cờ tắt thì trang trả 404), khối mời hiện tiến độ.
    referralShareCardEnabled: referralShareCard === true,
    // Dải "Thêm 1 món nhỏ để đủ Miễn phí giao hàng" ở đầu giỏ đọc `GET /upsell/freeship`; tắt hoặc API cũ thì hai app giữ dải lấy từ kệ Bán chạy nhất.
    freeshipBoosterEnabled: freeshipBooster === true,
    eventWheelEnabled: eventWheel === true,
    // Ô "Gói quà + thiệp" ở bước thanh toán (miễn phí, lưu vào ghi chú đơn); tắt hoặc API cũ thì không có ô.
    giftWrapEnabled: giftWrap === true,
    // Thẻ đổi rác kèm đơn điền sẵn bao bì của đơn đã giao (`pickup-options.suggestion`, `GET /waste/return-packaging`); tắt hay API cũ thì thẻ như trước.
    returnPackagingNudgeEnabled: returnPackagingNudge === true,
    ...(Number.isInteger(pickupMin) && (pickupMin as number) > 0 ? { wastePickupMinPoints: pickupMin as number } : {}),
    // Đặt hàng không cần đăng nhập trên web (checkout/guest). Chỉ boolean true mới bật; API cũ không trả thì trang thanh toán bắt đăng nhập như cũ.
    webGuestCheckoutEnabled: webGuestCheckout === true,
    // Trang chi tiết (Mini App và web): giá theo đơn vị ("≈ 12.300đ / 100ml", "Lợi hơn 18% mỗi 100ml"). Chỉ boolean true mới bật; API cũ không trả thì như cũ.
    unitPriceEnabled: unitPrice === true,
    // Web: màn con chỉ một nút lùi. Chỉ boolean true mới bật; API cũ không trả thì như cũ.
    webNavUnifiedBackEnabled: navUnifiedBack === true,
    // Trang chi tiết: "Nhận dự kiến …" theo `shippingEta` và câu còn thiếu để miễn phí giao hàng theo giỏ. Chỉ boolean true mới bật.
    pdpEtaEnabled: pdpEta === true,
    pdpNatureCompareEnabled: pdpNatureCompare === true,
    greenStarterQuizEnabled: greenStarterQuiz === true,
    ecoHomeQuizEnabled: ecoHomeQuiz === true,
    // Lịch kho (cắt đơn, ngày làm, ngày lễ, số ngày giao TP.HCM / tỉnh khác): khi cờ trên bật, trang chi tiết và thanh toán tính ngày nhận theo lịch này
    // thay cho khoảng ngày lịch `shippingEta`. Luôn đủ trường (trường hỏng về lịch chuẩn), app cũ không đọc thì bỏ qua.
    deliverySchedule: toWarehouseSchedule(warehouseSchedule),
    // Đo tốc độ trên máy khách: app chỉ gửi khi `enabled` true, với xác suất `samplePct`%. Tắt (hay API cũ không trả) thì app không gửi gì.
    perfRum: { enabled: perfRumEnabled === true, samplePct: normalizeSamplePct(perfRumSamplePct) },
    // Gợi ý đổi chai sang gói Refill ở giỏ và kệ Mua lại (`GET /catalog/refill-pairs/mine`); tắt hay API cũ thì app không gọi endpoint đó.
    refillFirstEnabled: refillFirst === true,
    // Chip "Túi/Can Refill" chung hàng chọn Loại ở trang sản phẩm (cần thêm refillFirstEnabled); tắt hay API cũ thì trang sản phẩm như trước.
    refillVariantUiEnabled: refillVariantUi === true,
    // Thẻ "Gửi lại như lần trước" ở màn Đổi rác; tắt hay API cũ thì màn như trước, không đọc danh sách yêu cầu.
    wasteRepeatRequestEnabled: wasteRepeatRequest === true,
    // Hướng dẫn thu gom và chọn món gọn của Đổi rác (wave Đổi rác); tắt hay API cũ thì màn như trước.
    wasteCollectGuideEnabled: wasteCollectGuide === true,
    wasteSimplePickEnabled: wasteSimplePick === true,
    // Thẻ thành tích Sổ tay Xanh kèm link mời (`GET /me/green-card`) và thưởng đơn đầu cho cả hai phía; tắt hay API cũ thì app không gọi endpoint đó.
    referralViralEnabled: referralViral === true,
    // Web điện thoại tự mở Zalo Mini App 1 lần mỗi 24 giờ (có lối ở lại web); chỉ boolean true mới bật, API cũ không trả thì web không tự mở.
    mobileMiniappRedirectEnabled: mobileMiniappRedirect === true,
    // Trang /dang-nhap: form mã 6 số qua email khi SMTP gửi được thư; nút Google chỉ khi có đủ GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET.
    // Chỉ boolean, không lộ khoá nào. API cũ không trả thì web coi như tắt.
    emailLoginConfigured: emailLoginConfigured(),
    googleLoginConfigured: googleLoginConfigured(),
    // Đăng nhập bằng mã gửi tới SĐT: chỉ true khi PHONE_OTP_ENABLED bật và có nhà gửi gửi được thật. Chỉ boolean.
    phoneLoginConfigured: phoneLoginConfigured(),
    // Ô "Gắn số điện thoại" ở Hồ sơ và Kho quà (tubu-r60): cờ `auth.phone_link_enabled` đúng boolean true VÀ kênh gửi mã dùng được thật. Chỉ boolean.
    phoneLinkEnabled: phoneLinkConfigured(phoneLinkFlag),
    // Khoá công khai Cloudflare Turnstile cho ô kiểm tra chống spam trước khi gửi mã email; null khi máy chủ không bắt kiểm tra
    // (TURNSTILE_ENABLED tắt hoặc thiếu khoá) thì web không tải script Cloudflare. Khoá bí mật không bao giờ ra đây.
    turnstileSiteKey: turnstileSiteKey(),
    // Giao diện mùa của Trang chủ ('none' | 'christmas' | 'tet'); giá trị lạ hay dòng chưa có là 'none'. App chỉ tải mã của mùa khi khác 'none'; API cũ không trả thì như 'none'.
    seasonalTheme: normalizeSeasonalTheme(seasonalTheme),
    // "Xác minh bằng Zalo" mở cho mọi khách (Zalo đã duyệt đăng nhập web). Tắt hay API cũ không trả: Nhiệm vụ tuần không trỏ tài khoản Email tới ô xác minh.
    zaloLinkPublic: zaloLinkPublic === true,
    // Mini App đã phát hành: tắt (mặc định) thì web không hiện link mở Mini App. Chỉ boolean true thật mới bật.
    miniappLiveEnabled: miniappLive === true,
    // Khối 12.12 Trang chủ (tubu-w140): chỉ boolean true mới bật; Trang chủ chỉ gọi `GET /campaigns/sale-1212` khi cờ này bật, nên tắt thì không thêm request.
    sale1212Enabled: sale1212Home === true,
    // Mini nén ảnh đánh giá dự phòng tới dưới trần API; tắt hoặc API cũ thì như trước.
    reviewImageShrinkEnabled: reviewImageShrink === true,
    // Trang /dang-nhap xếp Zalo (nút chính) > Google > liên kết "Dùng email" khi Zalo sẵn sàng (tubu-w299). Chỉ boolean true mới bật; API cũ không trả thì thứ tự cũ (Email đầu).
    loginZaloFirst: loginZaloFirst === true,
    dataExportEnabled: dataExportEnabled === true,
    subscriptionBoxEnabled: subscriptionBoxEnabled === true,
    // Web gửi sự kiện client_error (kind, messageHash, route đã thành mẫu) khi màn lỗi hiện. Chỉ boolean true mới bật; API cũ không trả thì web không gửi.
    webClientErrorReportEnabled: clientErrorReport === true,
    // Biển báo "Đơn hàng chuyển dần sang MSS" ở tab Đơn của admin web: có đường dẫn khi cờ bật VÀ đường dẫn là https hợp lệ, không thì null. Chỉ là một đường dẫn tới màn đăng nhập MSS (không bí mật).
    adminOrdersMssUrl: adminOrdersMovedBanner === true ? httpsUrlOrNull(adminMssOrdersUrl) : null,
    // Thanh đầu máy tính web: nhãn đơn không dấu "&" (chỉ đổi chữ, không đổi đường dẫn). Chỉ boolean true mới bật; API cũ không trả thì nhãn như cũ.
    webNavLabelsV2Enabled: webNavLabelsV2 === true,
    // Thẻ meta của web không hứa "chính hãng" khi bật; tắt thì giữ như trước.
    seoHideGenuineClaim: seoHideGenuineClaim === true,
    // Câu chuyện sản phẩm v2 (TB-73): chỉ thêm khoá khi bật, nên cờ tắt thì cấu hình công khai không đổi một byte. Thiếu khoá = tắt.
    ...(storyV2 === true ? { storyV2Enabled: true as const } : {}),
    // Chỉ thêm khoá khi bật (như storyV2): cờ tắt thì cấu hình công khai không đổi một byte, web thiếu khoá = không gọi API bình luận.
    ...(articleCommentsFlag === true ? { articleCommentsEnabled: true as const } : {}),
    // Như bình luận bài: chỉ có khoá khi bật, để quản trị biết có bảng Địa điểm mà không phải gọi thử API rồi nhận 404.
    ...(articlePlacesFlag === true ? { articlePlacesEnabled: true as const } : {}),
    // Khu Hoa & Quà tặng (zones.flower_enabled): chỉ thêm khoá khi bật, nên cờ tắt thì cấu hình công khai không đổi một byte.
    ...(flowerZone === true ? { flowerZoneEnabled: true as const } : {}),
    // Trợ lý chọn hoa / giỏ bữa cơm (web): chỉ có khoá khi bật, như khu Hoa.
    ...(aiConcierge === true ? { aiConciergeEnabled: true as const } : {}),
    // Cờ tải có chữ ký VÀ đủ khoá Cloudinary (đúng điều kiện API ký trả enabled:true). `false` thì client bỏ hẳn lệnh xin chữ ký (không tốn lượt 20/giờ, không phụ thuộc API
    // lúc tải); API cũ không trả thì client giữ cách cũ (xin chữ ký).
    reviewUploadSigned: reviewUploadSignedFlag === undefined ? undefined : reviewUploadSignedFlag === true && readReviewUploadConfig() !== null,
    // Dải cam kết ở trang thanh toán (tubu-w384): chỉ boolean true mới bật; tắt thì trang thanh toán không thêm gì.
    checkoutTrustStrip: checkoutTrustStrip === true,
    // Trang chủ cá nhân hoá (dải Đã xem gần đây cho cả khách mới, lưới Gợi ý ưu tiên món cùng loại món vừa xem): chỉ có khoá khi bật, như khu Hoa.
    ...(homePersonalFeed === true ? { homePersonalFeedEnabled: true as const } : {}),
    // Trang Quà tặng doanh nghiệp: chỉ có khoá khi cờ `b2b.gifting_enabled` bật (cờ tắt thì cấu hình công khai không đổi một byte); bảng bậc luôn hợp lệ.
    ...(b2bGifting.enabled ? { b2bGifting: { tiers: b2bGifting.tiers } } : {}),
    ...(eventWheelEntry === true ? { eventWheelEntryEnabled: true as const } : {}),
    ...(transferPaused ? { bankTransferPaused: true as const } : {}),
    ...(ordersPaused ? { orderingPaused: true as const } : {}),
    ...(guestCartReminder === true ? { guestCartReminderEnabled: true as const } : {}),
    ...(cartShare === true ? { cartShareEnabled: true as const } : {}),
    ...(tetLanding === true || tetGiftSets === true ? { tetPageEnabled: true as const } : {}),
    ...(guestInvite === true && referralViral === true ? { guestInviteEnabled: true as const } : {}),
  };
}

export type PublicConfigDTO = Awaited<ReturnType<typeof buildPublicConfig>>;

/** Phần công khai của `subscribe.partner_programs`: chỉ chương trình đang mở, chỉ % và nhịp giao (không lộ cờ hay tham số khác). */
export function publicSubscribePrograms(raw: unknown): Partial<Record<SubscribeProgram, { pct: number; weeks: number[] }>> {
  const programs = parsePrograms(raw);
  const out: Partial<Record<SubscribeProgram, { pct: number; weeks: number[] }>> = {};
  for (const p of SUBSCRIBE_PROGRAMS) if (programs[p].enabled) out[p] = { pct: programs[p].discountPct, weeks: programs[p].intervalWeeks };
  return out;
}
