import { formatChatHours } from '../support-copy';
import type { WastePublicFlags, ZoneDaysOff } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

export interface ShippingEta {
  minDays: number;
  maxDays: number;
}
/**
 * Lịch kho cho ngày nhận dự kiến (`shipping.warehouse_schedule`, dùng khi bật `shipping.pdp_eta_enabled`): giờ cắt đơn "HH:mm" theo giờ VN, ngày kho
 * làm (0 = Chủ nhật … 6 = Thứ 7), ngày nghỉ lễ "YYYY-MM-DD", và [ít nhất, nhiều nhất] ngày làm việc giao tới TP.HCM / tỉnh khác.
 */
export interface DeliverySchedule {
  cutoff: string;
  workDays: number[];
  holidays: string[];
  hcmDays: [number, number];
  provinceDays: [number, number];
}
export interface PublicConfig {
  freeshipThreshold: number;
  /** Phí giao cố định (đồng) của phần hàng Tubu Tree giao chưa đạt ngưỡng miễn phí; thiếu khi API cũ. */
  shippingFlatFee?: number;
  /** Tỉ lệ giảm khi đặt định kỳ, dạng phân số (0.12 = 12%). */
  subscribeDiscountPct: number;
  /** Đặt định kỳ gian hàng đối tác đang mở (Thực phẩm Chợ Deli, Hoa La Vie Est Belle). Thiếu = không chương trình nào mở. */
  subscribePrograms?: import('./subscriptions').SubscribePrograms;
  /** Hệ số khi CTV nhận hoa hồng về Ví Tubu (×1.5). */
  affiliateWalletMultiplier: number;
  /** Mức hoa hồng cộng tác viên mặc định (% nguyên); thiếu khi API cũ → không nêu số. */
  affiliateDefaultRatePct?: number;
  /** Thuế TNCN khấu trừ khi chuyển hoa hồng vào Ví: `pct` (phân số) áp cho tổng các lần chuyển trong tháng VN khi tổng từ `threshold`; thiếu khi API cũ. */
  affiliatePitWithhold?: { pct: number; threshold: number };
  /** Số ngày giữ trước khi hoàn tiền sàn ngoài về Ví. */
  cashbackHoldDays: number;
  /** Cờ công khai của Đổi rác lấy quà (§11.5). */
  waste: WastePublicFlags;
  /** Khoảng ngày giao dự kiến — null/thiếu khi chủ shop chưa cấu hình (hoặc API cũ) → ẩn. */
  shippingEta?: ShippingEta | null;
  /** Mức giảm (% nguyên) và quy mô nhóm mua chung — thiếu khi API cũ → UI không hứa con số. */
  groupBuy?: { discountPct: number; targetSize: number };
  /** Số ngày được gửi yêu cầu đổi/trả kể từ khi giao (returns.window_days). */
  returnWindowDays?: number;
  /** Kênh hỗ trợ khách; từng trường null khi admin để trống. */
  support?: { hotline: string | null; email: string | null; zaloOaName: string | null };
  /** Đơn vị vận hành (tên, MST, địa chỉ, link đã thông báo Bộ Công Thương); từng trường null khi admin để trống, thiếu khi API cũ. */
  company?: {
    legalName: string | null;
    taxCode: string | null;
    address: string | null;
    bctNoticeUrl: string | null;
    /** Chữ huy hiệu do chủ điền; thiếu hoặc null thì dùng chữ cũ. */
    bctNoticeLabel?: string | null;
    /** Ảnh huy hiệu; API chỉ gửi khi cờ legal.bct_badge_image_enabled bật và link là link xác nhận. */
    bctBadgeImageUrl?: string | null;
    /** Người đại diện theo pháp luật và Giấy chứng nhận ĐKDN (số, ngày cấp dd/mm/yyyy, nơi cấp); thiếu khi API cũ, null khi admin để trống. */
    representative?: string | null;
    registrationNumber?: string | null;
    registrationDate?: string | null;
    registrationPlace?: string | null;
  };
  /** Số cho khách mới (D2-07): voucher chào mừng và freeship đơn đầu (mặc định bật từ 199.000đ). Thiếu khi API cũ → không hứa con số. */
  newCustomer?: {
    welcomeVoucher: { amount: number; minOrder: number };
    firstOrderFreeShip: { enabled: boolean; minSubtotal: number };
  };
  /**
   * Chi tiêu cho 1 Điểm Xanh được tích, số đồng được giảm khi dùng 1 điểm, trần % giá trị đơn trả được bằng điểm thường (0 = tắt)
   * và số tháng điểm thường có hạn. Thiếu khi API cũ; hai trường sau thiếu khi API chưa phát hành bản có chúng.
   */
  loyalty?: { earnPct?: number; marketplaceEarnPct?: number; marketplaceClaimEnabled?: boolean; marketplaceClaimGuestEnabled?: boolean; marketplaceClaimGuestMaskedPhotoEnabled?: boolean; scanFunnelEventsEnabled?: boolean; scanShopShelfEnabled?: boolean; marketplaceClaimMaxAgeDays?: number; externalPendingDays?: number; vndPerPoint: number; vndPerPointRedeem: number; maxRedeemPct?: number; pointExpireMonths?: number; tierMultipliers?: Record<string, number>; tierNames?: Record<string, string> };
  /** AI tư vấn đang bật VÀ có provider dùng được (công tắc tắt khẩn cấp ở API). Thiếu khi API cũ → coi như tắt, ẩn lối vào. */
  aiAdvisorEnabled?: boolean;
  /** Lối vào các khu bán riêng (TB-83): chỉ có khi `zones.enabled` bật VÀ khu đó có gian hàng mở được. Thiếu/rỗng → không vẽ thẻ nào (API cũ cũng vậy). */
  zoneCards?: { key: 'food' | 'gifts'; slug: string }[];
  /** Giờ chốt đơn của khu (HH:MM giờ Việt Nam) cho dải giờ chốt (TB-84); chỉ có khi có `zoneCards`. Chỉ là chữ nhắc, không chặn đặt hàng. */
  zoneCutoff?: string;
  /** Ngày nghỉ giao của từng khu (`shipping.zone_days_off`), cùng hàm đọc với đặt đơn. Thiếu → giao mọi ngày. */
  zoneDaysOff?: ZoneDaysOff;
  /** Khu thực phẩm B2C (cờ zones.food_enabled): đối tác giao + nhãn. Thiếu → khu giữ giao diện chợ thường. */
  foodZone?: { partner: 'CHODELI'; badge: string };
  /** Cờ xem trước công khai bảng tin cộng đồng (community.public_preview). Thiếu khi API cũ → phải đăng nhập mới thấy. */
  communityPublicPreview?: boolean;
  /** Chiết khấu đại lý tối đa (phân số) và số giờ hẹn duyệt hồ sơ; null khi cấu hình hỏng, thiếu khi API cũ → UI bỏ con số. */
  dealer?: { maxDiscountPct: number | null; reviewHours: number | null };
  /** Trần Điểm Xanh thưởng một sự kiện cộng đồng (giới hạn của API). Thiếu khi API cũ. */
  community?: { eventRewardMaxPoints: number; zaloGroupUrl?: string | null; facebookUrl?: string | null; tiktokUrl?: string | null };
  /** Ngày mở bán (catalog.launch_date, YYYY-MM-DD giờ Việt Nam): sản phẩm tạo trước ngày này không gắn "Mới". Rỗng/thiếu → luật 30 ngày như cũ. */
  catalogLaunchDate?: string | null;
  /** Chat CSKH: bật/tắt và giờ làm việc (HH:MM). Thiếu khi API cũ → coi như tắt. */
  chat?: { enabled: boolean; hours: { start: string; end: string } };
  /** Giỏ cho khách chưa đăng nhập trên web (`web.guest_cart_enabled`). Thiếu khi API cũ → tắt, khách bấm mua thì sang đăng nhập như cũ. */
  webGuestCartEnabled?: boolean;
  /** Cờ `checkout.bank_transfer_paused`: đang tạm dừng nhận chuyển khoản, ẩn lựa chọn đó. Chỉ có khoá khi bật. */
  bankTransferPaused?: true;
  /** Khoá `checkout.ordering_paused`: không nhận đặt hàng, chỉ mời nhận tư vấn. Chỉ có khoá khi bật. */
  orderingPaused?: true;
  /** Cờ `web.guest_cart_reminder_enabled`: Trang chủ web nhắc khách chưa đăng nhập về giỏ còn bỏ dở. Chỉ có khoá khi bật. */
  guestCartReminderEnabled?: true;
  /** Cờ `cart.share_enabled`: nút "Gửi giỏ này" và trang nhận `/gio/<mã>`. Chỉ có khoá khi bật. */
  cartShareEnabled?: true;
  /** Trang quà Tết web `/tet` đang mở (`campaign.tet_landing_enabled` hoặc `campaign.tet_gift_sets_enabled`). Chỉ có khi mở; thiếu = tắt. */
  tetPageEnabled?: true;
  /** ID Meta Pixel (15–16 chữ số) do admin đặt; rỗng hay thiếu = pixel tắt. Chỉ web đọc, gắn cho mọi khách. */
  metaPixelId?: string;
  /** Đặt hàng trên web không cần đăng nhập Zalo (`web.guest_checkout_enabled`). Thiếu khi API cũ → tắt, /thanh-toan mời đăng nhập như cũ. */
  webGuestCheckoutEnabled?: boolean;
  /** Cờ `referral.share_card_enabled`: link mời trỏ trang đích `/moi/<mã>` và khối mời hiện tiến độ. API cũ chưa trả. */
  referralShareCardEnabled?: boolean;
  /** Cờ `commerce.freeship_booster_enabled`: dải bù đơn ở đầu giỏ lấy món từ `GET /upsell/freeship` (cửa sổ 45.000đ). Thiếu khi API cũ → dải cũ từ kệ Bán chạy nhất. */
  freeshipBoosterEnabled?: boolean;
  /** Vòng quay sự kiện theo mùa (cờ `event_wheel.enabled`). */
  eventWheelEnabled?: boolean;
  /** Cờ `event_wheel.entry_enabled`: dòng vào vòng quay / Túi quà ở Tài khoản và màn Đặt hàng thành công. Chỉ có khoá khi bật. */
  eventWheelEntryEnabled?: true;
  /** Cờ `checkout.gift_wrap_enabled`: ô "Gói quà + thiệp lời chúc" ở bước thanh toán (miễn phí). Thiếu khi API cũ → không có ô. */
  giftWrapEnabled?: boolean;
  /** Trang Quà tặng doanh nghiệp: chỉ có khi cờ `b2b.gifting_enabled` bật; `tiers` là bảng chiết khấu đã kiểm (tăng dần). Thiếu = trang và lối vào ẩn. */
  b2bGifting?: { tiers: { minQty: number; discountPct: number }[] };
  /** Cờ `seo.hide_genuine_claim`: bật thì thẻ meta (tiêu đề, mô tả) của web không có chữ "chính hãng". Thiếu khi API cũ → như tắt. */
  seoHideGenuineClaim?: boolean;
  /** Bình luận bài Cẩm nang đang bật (`articles.comments_enabled`); chỉ có khoá khi bật. Thiếu = tắt: web không gọi API bình luận (tắt thì API trả 404). */
  articleCommentsEnabled?: boolean;
  /** Địa điểm biên tập trong Cẩm nang đang bật (`articles.places_enabled`); chỉ có khoá khi bật. Thiếu = tắt: quản trị không có bảng Địa điểm. */
  articlePlacesEnabled?: boolean;
  /** Cờ `perf.rum_enabled` và `perf.rum_sample_pct`: đo tốc độ trên máy khách. Thiếu khi API cũ → không đo. */
  perfRum?: { enabled: boolean; samplePct: number };
  /** Cờ `checkout.return_packaging_nudge_enabled`: thẻ đổi rác kèm đơn điền sẵn bao bì của đơn đã giao. Thiếu khi API cũ → thẻ như trước. */
  returnPackagingNudgeEnabled?: boolean;
  /** Cờ `catalog.unit_price_enabled`: trang chi tiết hiện giá theo đơn vị và nhãn "Lợi hơn" giữa các cỡ. Thiếu khi API cũ → tắt. */
  unitPriceEnabled?: boolean;
  /** Cờ `web.nav_unified_back_enabled`: màn con của web chỉ một nút lùi (Sự kiện cộng đồng). Thiếu khi API cũ → tắt. */
  webNavUnifiedBackEnabled?: boolean;
  /** Cờ `product_story.v2_enabled`: trang chi tiết vẽ thêm cảnh câu chuyện v2. API chỉ trả khoá này khi bật; thiếu → tắt. */
  storyV2Enabled?: boolean;
  /** Khu Hoa & Quà tặng (`zones.flower_enabled`): chỉ có khoá khi bật. Thiếu = tắt. */
  flowerZoneEnabled?: boolean;
  /** Trợ lý chọn hoa + viết thiệp (/hoa-tuoi) và giỏ bữa cơm (/thuc-pham), cờ `zones.ai_concierge_enabled`: chỉ có khoá khi bật. Thiếu = tắt. */
  aiConciergeEnabled?: boolean;
  /** Cờ `shipping.pdp_eta_enabled`: trang chi tiết hiện "Nhận dự kiến …" và câu còn thiếu để miễn phí giao hàng. Thiếu khi API cũ → tắt. */
  pdpEtaEnabled?: boolean;
  /** `waste.pickup_min_points`: đổi vỏ kèm đơn đạt mức này thì miễn phí giao. Thiếu khi API cũ → câu giới thiệu không nêu số. */
  wastePickupMinPoints?: number;
  /** Cờ `catalog.pdp_nature_compare_enabled`: web hiện bảng "Enzyme tự nhiên so với hoá chất tổng hợp" ở trang chi tiết (chữ chờ duyệt). Thiếu khi API cũ → tắt. */
  pdpNatureCompareEnabled?: boolean;
  /** Cờ `catalog.green_starter_quiz_enabled`: web trang Bộ quà tặng hiện bài hỏi 3 câu chọn combo (bảng từ khoá chờ PO duyệt). Thiếu khi API cũ → tắt. */
  greenStarterQuizEnabled?: boolean;
  /** Cờ `catalog.eco_home_quiz_enabled`: Mini App + web mở bài hỏi 3 câu "Chọn đồ sạch cho nhà bạn". Thiếu khi API cũ → tắt. */
  ecoHomeQuizEnabled?: boolean;
  /** Lịch kho của ngày nhận dự kiến; thiếu khi API cũ → trang chi tiết và thanh toán dùng `shippingEta` như trước. */
  deliverySchedule?: DeliverySchedule;
  /** Cờ `catalog.refill_first_enabled`: gợi ý gói Refill cho chai khách đã có ở giỏ và kệ Mua lại (`GET /catalog/refill-pairs/mine`). Thiếu khi API cũ → tắt, không gọi. */
  refillFirstEnabled?: boolean;
  /** Cờ `catalog.refill_variant_ui_enabled`: chip "Túi/Can Refill" chung hàng chọn Loại ở trang sản phẩm (cần cả `refillFirstEnabled`). Thiếu khi API cũ → tắt. */
  refillVariantUiEnabled?: boolean;
  /** Cờ `waste.repeat_request_enabled`: thẻ "Gửi lại như lần trước" ở màn Đổi rác. Thiếu khi API cũ → tắt, màn như trước. */
  wasteRepeatRequestEnabled?: boolean;
  /** Cờ `waste.collect_guide_enabled`: hướng dẫn "Tubu thu gom những loại này" ở Đổi rác. API cũ chưa trả → tắt. */
  wasteCollectGuideEnabled?: boolean;
  /** Cờ `waste.simple_pick_enabled`: bước chọn món Đổi rác gọn. API cũ chưa trả → tắt. */
  wasteSimplePickEnabled?: boolean;
  /** Cờ `growth.referral_viral_enabled`: thẻ thành tích Sổ tay Xanh (`GET /me/green-card`) và thưởng đơn đầu cho cả hai phía. API cũ chưa trả. */
  referralViralEnabled?: boolean;
  /** Cờ `referral.guest_invite_enabled` (cùng cờ trên): khách đặt hàng không đăng nhập mời được bạn, nên web đưa đơn vãng lai về tài khoản ngay ở trang Tài khoản. Chỉ có khoá khi cả hai bật. */
  guestInviteEnabled?: true;
  /** Cờ `app.mobile_miniapp_redirect_enabled`: web điện thoại tự mở Zalo Mini App 1 lần mỗi 24 giờ. API cũ chưa trả → không tự mở. */
  mobileMiniappRedirectEnabled?: boolean;
  /** Cờ `auth.zalo_link_public`: "Xác minh bằng Zalo" mở cho mọi khách (Zalo đã duyệt đăng nhập web). Thiếu khi API cũ → tắt. */
  zaloLinkPublic?: boolean;
  /** Cờ `miniapp.live_enabled`: Mini App đã Live trên Zalo. Thiếu khi API cũ → tắt, web ẩn mọi lối mở Mini App. */
  miniappLiveEnabled?: boolean;
  /** Cờ `checkout.trust_strip_enabled`: dải cam kết ở trang thanh toán (đổi trả, kiểm hàng, hotline). Thiếu khi API cũ → tắt, trang thanh toán như trước. */
  checkoutTrustStrip?: boolean;
  /** Đăng nhập web bằng mã 6 số qua email (SMTP máy chủ gửi được thư). Chỉ `false` mới ẩn form email; API cũ chưa trả thì form vẫn hiện và API báo rõ khi bấm. */
  emailLoginConfigured?: boolean;
  /** Đăng nhập web bằng Google (máy chủ có GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET). API cũ chưa trả → ẩn nút. */
  googleLoginConfigured?: boolean;
  /** Cờ `auth.login_zalo_first`: /dang-nhap xếp Zalo (nút chính) > Google > liên kết "Dùng email" khi Zalo sẵn sàng. Thiếu khi API cũ → thứ tự cũ (Email đầu). */
  loginZaloFirst?: boolean;
  /** Cờ `me.data_export_enabled`: Tài khoản có nút "Tải dữ liệu của tôi" (GET /me/data-export). Thiếu khi API cũ → ẩn nút. */
  dataExportEnabled?: boolean;
  /** Cờ `subscriptions.box_enabled`: web có trang /hop-dinh-ky. Thiếu khi API cũ → như tắt. */
  subscriptionBoxEnabled?: boolean;
  /** Đăng nhập web bằng mã gửi tới SĐT (cờ PHONE_OTP_ENABLED bật và có nhà gửi thật). API cũ chưa trả → ẩn. */
  phoneLoginConfigured?: boolean;
  /** Cờ `auth.phone_link_enabled` VÀ kênh gửi mã SĐT dùng được: ô "Gắn số điện thoại" ở Hồ sơ và Kho quà trên web. API cũ chưa trả → ẩn. */
  phoneLinkEnabled?: boolean;
  /** Cờ `home.personal_feed_enabled`: Trang chủ có dải Đã xem gần đây cho cả khách chưa mua và lưới Gợi ý ưu tiên món theo lịch sử xem. Chỉ có khoá khi bật. */
  homePersonalFeedEnabled?: true;
  /** Khoá công khai Cloudflare Turnstile: web hiện ô kiểm tra chống spam trước khi gửi mã email. null/thiếu (API cũ) → không kiểm tra. */
  turnstileSiteKey?: string | null;
  /**
   * Tin hành trình đơn qua Zalo đang chạy cho một phần khách (`mss.order_events_enabled`, MSS nhận sự kiện, tỉ lệ > 0). Chỉ khi true
   * client mới hỏi GET /config/order-zalo. Thiếu khi API cũ → tắt.
   */
  orderZaloEnabled?: boolean;
  orderZaloPrechecked?: boolean;
  /** Ô đồng ý ở thanh toán khách vãng lai (web): cổng mở cho 100% khách. Thiếu khi API cũ → không hiện. */
  orderZaloGuest?: boolean;
  /** Số Zalo Tubu Tree cho nút kết bạn (`https://zalo.me/<số>`). */
  tubuZaloPhone?: string;
  /**
   * Góc Sống Xanh (`reviews.green_corner_enabled`): đánh giá có ảnh chờ admin duyệt, duyệt xong cộng `rewardPoints` Điểm Xanh (mỗi khách tối đa
   * `dailyCap` đánh giá được cộng trong số các đánh giá viết cùng ngày), tối đa `maxPhotos` ảnh. Thiếu khi API cũ → như tắt.
   */
  reviewGreenCorner?: { enabled: boolean; rewardPoints: number; dailyCap: number; maxPhotos: number };
  /**
   * Tải ảnh/video đánh giá có chữ ký đang bật (cờ `reviews.upload_signed_enabled` và đủ khoá). `false`: client không xin chữ ký, tải bằng preset như cũ.
   * Thiếu (API cũ) hoặc `true`: xin chữ ký như trước.
   */
  reviewUploadSigned?: boolean;
  /** Cờ `flashsale.green_hour_enabled`: khối Giờ vàng ở Trang chủ và Ưu đãi hiện dạng "Giờ Xanh Ưu Đãi" (tông xanh, nút thêm nhanh). Thiếu khi API cũ → như tắt. */
  flashGreenHourEnabled?: boolean;
  /**
   * Khoá `theme.seasonal`: giao diện mùa của Trang chủ ('none' | 'christmas' | 'tet', đọc qua `normalizeSeasonalTheme` ở seasonal/seasonal-theme).
   * Thiếu khi API cũ → như 'none' (không tải mã của mùa nào).
   */
  seasonalTheme?: string;
  /** Cờ `campaign.sale1212_home_enabled`: Trang chủ mới gọi `/campaigns/sale-1212` và vẽ khối 12.12. Thiếu khi API cũ → như tắt. */
  sale1212Enabled?: boolean;
  /** Cờ `reviews.image_shrink_enabled`: Mini nén ảnh đánh giá (đường base64 dự phòng) tới dưới trần 700.000 ký tự của API. Thiếu khi API cũ → như tắt. */
  reviewImageShrinkEnabled?: boolean;
  /** W346: cờ `web.client_error_report_enabled`, web gửi `client_error` (mã băm, route mẫu) khi màn lỗi hiện. Thiếu khi API cũ → tắt. */
  webClientErrorReportEnabled?: boolean;
  /** W323: đường dẫn https mở màn đơn ở MSS khi cờ `admin.orders_moved_banner_enabled` bật và `admin.mss_orders_url` hợp lệ; null hay API cũ không trả → admin web không hiện biển báo. */
  adminOrdersMssUrl?: string | null;
  /** W327: cờ `web.nav_labels_v2_enabled`, bộ nhãn đơn (không dấu "&") ở thanh đầu máy tính web. Thiếu khi API cũ → tắt. */
  webNavLabelsV2Enabled?: boolean;
}

export const getPublicConfig = (http: HttpClient) => http.get<PublicConfig>('/config/public');

/** Giờ máy chủ cho `ensureServerClock`. Route trả `no-store`; `anonymous` ở web thêm `cache: 'no-store'` và bỏ token (Mini bỏ qua cờ này, vẫn không cache). */
export const getServerTime = (http: HttpClient) => http.get<{ serverNow?: string }>('/config/time', { anonymous: true });

export interface FaqItem {
  q: string;
  a: string;
  cat: string;
}

interface FaqEntryDTO {
  id: string;
  category: string | null;
  question: string;
  answer: string;
}

export interface SupportContact {
  hotline: string | null;
  email: string | null;
  zaloOaName: string | null;
  /** Giờ trực lấy từ chat.hours (một nguồn duy nhất với giờ chat); null khi API cũ chưa trả. */
  hours: string | null;
}

const DEFAULT_FAQ_CAT = 'Chung';

export const fetchFaqs = async (http: HttpClient): Promise<FaqItem[]> => {
  const rows = await http.get<FaqEntryDTO[]>('/faqs');
  // Hình dạng lạ thì coi như chưa có FAQ để trang rơi về bản dự phòng thay vì ném lỗi.
  return (Array.isArray(rows) ? rows : []).map((r) => ({ q: r.question, a: r.answer, cat: r.category?.trim() || DEFAULT_FAQ_CAT }));
};

/** Chuỗi rỗng/toàn khoảng trắng hoặc sai kiểu = chưa có giá trị: trang ẩn dòng đó thay vì hiện nhãn trống. */
const cleanText = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export const fetchSupportContact = async (http: HttpClient): Promise<SupportContact> => {
  const cfg = (await getPublicConfig(http)) as { support?: Partial<Record<keyof SupportContact, unknown>>; chat?: { hours?: { start?: unknown; end?: unknown } } };
  return {
    hotline: cleanText(cfg.support?.hotline),
    email: cleanText(cfg.support?.email),
    zaloOaName: cleanText(cfg.support?.zaloOaName),
    hours: formatChatHours(cfg.chat?.hours),
  };
};
