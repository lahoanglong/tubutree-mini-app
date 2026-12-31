/**
 * Khoá cờ MSS trong `system_configs` (seed createOnly + migration INSERT, mặc định TẮT). Tên theo quy ước `module.snake_case`
 * (hợp đồng order-events, Phụ lục T10). Kiểu strangler (quyết định PO số 5): cờ tắt thì Tubu đi đúng đường Pancake trực tiếp như cũ.
 *
 * File chỉ có hằng, không import service: SystemConfigService đọc MSS_CONFIG_RANGES từ đây, import ngược sẽ thành vòng.
 */
export const MSS_FLAG_KEYS = {
  catalogEnrichment: 'mss.catalog_enrichment_enabled',
  orderEvents: 'mss.order_events_enabled',
  customerSync: 'mss.customer_sync_enabled',
  orderPush: 'mss.order_push_enabled',
  orderStatus: 'mss.order_status_enabled',
  invoice: 'mss.invoice_enabled',
  catalogShadow: 'mss.catalog_shadow_enabled',
  stockSync: 'mss.stock_sync_enabled',
  /** Thêm tin giao hàng không kèm giá cho số người nhận (PO A1). Chỉ có tác dụng khi `orderEvents` đang mở. */
  orderRecipient: 'mss.order_recipient_enabled',
  /** Giỏ bỏ quên gửi MSS để nhắc một lần qua Zalo (hợp đồng cart-events v1, w36-01). Độc lập với `orderEvents`. */
  cartAbandonedZalo: 'mss.cart_abandoned_zalo_enabled',
  /**
   * Kèm link xem đơn, tiền và danh sách món (MSS vẽ ảnh hoá đơn) vào tin đặt đơn và tin đã thanh toán của người mua (w37-01). Chỉ có tác dụng khi
   * `orderEvents` đang mở. Tắt thì thân sự kiện giống từng byte bản trước.
   */
  orderBill: 'mss.order_bill_enabled',
} as const;

export type MssFlag = keyof typeof MSS_FLAG_KEYS;
export const MSS_FLAGS = Object.keys(MSS_FLAG_KEYS) as MssFlag[];

/** Phần trăm đơn (0–100) được phát sự kiện tin Zalo khi `mss.order_events_enabled` bật. */
export const MSS_ORDER_EVENTS_ROLLOUT_PCT_KEY = 'mss.order_events_rollout_pct';
/** Ô đồng ý nhận tin đơn qua Zalo có được tick sẵn ở bước đặt hàng không. Mặc định không tick. */
export const MSS_ORDER_CONSENT_PRECHECKED_KEY = 'mss.order_consent_prechecked';
/**
 * Link xem đơn rút gọn `<gốc>/d/<mã>` cho đơn của TÀI KHOẢN trong tin Zalo và email xác nhận (W322). Tắt (mặc định): link dài `/tai-khoan/don-hang/<mã>` như trước.
 * Phía web `/d/<mã>` luôn chuyển 307 về trang đơn (không cần cờ), nên bật cờ chỉ đổi chuỗi link mới gửi. Khách vãng lai không đổi (link ký khoá).
 */
export const NOTIFY_SHORT_ORDER_LINKS_KEY = 'notify.short_order_links';
/**
 * Link rút gọn chung `<gốc>/t/<mã>` (W340, bảng `short_links`). Tắt (mặc định): mọi mã trả 404 như không tồn tại, admin vẫn tạo/thu hồi được để chuẩn bị.
 */
export const NOTIFY_SHORTLINKS_ENABLED_KEY = 'notify.shortlinks_enabled';
/** Nguồn SKU/giá/tồn: `pancake` (hiện tại) hoặc `mss` (bật sau cùng, hợp đồng commerce mục 0.4). */
export const MSS_CATALOG_SOURCE_KEY = 'mss.catalog_source';
/**
 * Huỷ đơn chuyển khoản chưa trả khi MSS báo `payment_rescue.state = "overdue"` trên webhook `order-status` (hợp đồng W4-02).
 * Không nằm trong MSS_FLAG_KEYS: không cần năng lực nào ở `GET /health` của MSS, MSS chỉ gửi khối này khi chính nó đã bật.
 */
export const MSS_PAYMENT_RESCUE_CANCEL_KEY = 'mss.payment_rescue_cancel_enabled';
/**
 * Nhận lệnh quản trị từ MSS (`POST /api/integrations/mss/admin-command/<lệnh>`, hợp đồng orders-console v1). Không nằm trong
 * MSS_FLAG_KEYS: chiều MSS gọi vào Tubu, không cần năng lực nào ở `GET /health` của MSS. Mặc định TẮT; tắt thì mọi lệnh bị từ chối 403.
 */
export const MSS_ADMIN_COMMANDS_KEY = 'mss.admin_commands_enabled';
/**
 * Lệnh TIỀN `order.confirm_payment` cần CẢ `mss.admin_commands_enabled` và cờ này. Mặc định TẮT; tắt thì lệnh bị từ chối 403
 * `payment_commands_disabled`, trạng thái và ghi chú vẫn chạy theo cờ chung.
 */
export const MSS_ADMIN_PAYMENT_COMMANDS_KEY = 'mss.admin_commands_payment_enabled';
/**
 * Danh sách id tài khoản Tubu mà MSS được hành động thay (`actor.tubu_user_id`), mảng chuỗi. Rỗng (mặc định) = từ chối mọi lệnh: lộ
 * khoá ký của MSS cũng không ký được lệnh dưới một tài khoản quản trị tuỳ ý.
 */
export const MSS_ADMIN_COMMAND_ACTORS_KEY = 'mss.admin_command_actors';
export const MSS_ADMIN_COMMAND_ACTORS_MAX = 50;

/**
 * Phản chiếu đơn Tubu sang MSS (`PUT /orders/{mã}/mirror`, TB-48). Không nằm trong MSS_FLAG_KEYS: chưa có tên năng lực ở `GET /health` của
 * MSS để chặn; MSS tự trả 503 khi ORDERS_MIRROR_ENABLED của nó tắt, dòng gửi lùi lại theo lịch thử. Mặc định TẮT: tắt thì không ghi dòng
 * mới và sender không gửi gì.
 */
export const MSS_ORDER_MIRROR_KEY = 'mss.order_mirror_enabled';

/**
 * Báo tin tích điểm đơn sàn (chờ cộng, đã cộng, chờ duyệt, huỷ) sang MSS để MSS nhắn Zalo (`POST /points-events`). Không nằm trong
 * MSS_FLAG_KEYS: MSS chưa công bố năng lực ở `GET /health`. Mặc định TẮT: tắt thì không có lời gọi MSS nào, tin trong app vẫn như cũ.
 */
export const MSS_EXTERNAL_POINTS_ZALO_KEY = 'mss.external_points_zalo_enabled';

/**
 * Báo tin nhắc châm Refill (21 ngày hoặc theo chu kỳ chai) sang MSS để MSS nhắn Zalo (`POST /refill-events`, đề xuất hợp đồng refill-events v1).
 * Không nằm trong MSS_FLAG_KEYS: MSS chưa công bố năng lực ở `GET /health`. Mặc định TẮT: tắt thì không có lời gọi MSS nào, tin trong app như cũ.
 */
export const MSS_REFILL_ZALO_KEY = 'mss.refill_zalo_enabled';

/**
 * Báo đơn mới và đơn khách tự huỷ cho người phụ trách qua Zalo (`POST /staff-events`, đề xuất hợp đồng staff-events v1). Không nằm trong
 * MSS_FLAG_KEYS: MSS chưa công bố năng lực ở `GET /health`. Mặc định TẮT; bật mà chưa khai người nhận thì cũng không gửi.
 */
export const MSS_STAFF_ORDER_ZALO_KEY = 'mss.staff_order_zalo_enabled';
export const MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY = 'mss.staff_order_zalo_recipient';
/**
 * Báo đơn quá 24 giờ chưa rời kho và đơn lệch tổng tiền Pancake vào cùng nơi nhận `mss.staff_order_zalo_recipient`. Mặc định TẮT, độc lập với cờ
 * báo đơn mới.
 */
export const MSS_STAFF_ORDER_LATE_ZALO_KEY = 'mss.staff_order_late_zalo_enabled';
export const STAFF_ZALO_GROUP_RE = /^\d{15,25}$/;
export const STAFF_ZALO_PHONE_RE = /^0[35789]\d{8}$/;

/**
 * Nút "Mở MSS" ở trang quản trị (`POST /staff-signin`, hợp đồng một tài khoản v1). Không nằm trong MSS_FLAG_KEYS: hợp đồng không có năng lực ở
 * `GET /health`. Mặc định TẮT; tắt thì không cấp vé, còn thu hồi quyền vẫn chạy.
 */
export const MSS_STAFF_SIGNIN_KEY = 'mss.staff_signin_enabled';

/** Luật ghi của khoá số MSS, trải vào SystemConfigService.RANGES (cùng cách WASTE_RANGES): admin không lưu được giá trị ngoài khoảng. */
export const MSS_CONFIG_RANGES: Record<string, { min: number; max: number; note: string; integer?: true }> = {
  [MSS_ORDER_EVENTS_ROLLOUT_PCT_KEY]: { min: 0, max: 100, note: 'phần trăm đơn được phát sự kiện tin Zalo (0 = không đơn nào)', integer: true },
};

export const MSS_CATALOG_SOURCES = ['pancake', 'mss'] as const;
export type MssCatalogSource = (typeof MSS_CATALOG_SOURCES)[number];

const booleanOnly = (value: unknown): string | null => (typeof value === 'boolean' ? null : 'phải là true hoặc false');

/**
 * Luật ghi của khoá MSS không phải số, trải vào SystemConfigService.JSON_RULES. Chỗ đọc chỉ coi `=== true` là bật,
 * nên chuỗi "true" admin gõ nhầm sẽ âm thầm thành tắt: chặn ngay lúc lưu.
 */
export const MSS_JSON_RULES: Record<string, (value: unknown) => string | null> = {
  ...Object.fromEntries(Object.values(MSS_FLAG_KEYS).map((k) => [k, booleanOnly])),
  [MSS_ORDER_CONSENT_PRECHECKED_KEY]: booleanOnly,
  [MSS_PAYMENT_RESCUE_CANCEL_KEY]: booleanOnly,
  [NOTIFY_SHORT_ORDER_LINKS_KEY]: booleanOnly,
  [NOTIFY_SHORTLINKS_ENABLED_KEY]: booleanOnly,
  [MSS_ADMIN_COMMANDS_KEY]: booleanOnly,
  [MSS_EXTERNAL_POINTS_ZALO_KEY]: booleanOnly,
  [MSS_REFILL_ZALO_KEY]: booleanOnly,
  [MSS_STAFF_SIGNIN_KEY]: booleanOnly,
  [MSS_STAFF_ORDER_ZALO_KEY]: booleanOnly,
  [MSS_STAFF_ORDER_LATE_ZALO_KEY]: booleanOnly,
  [MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY]: (value) =>
    typeof value === 'string' && (value === '' || STAFF_ZALO_GROUP_RE.test(value) || STAFF_ZALO_PHONE_RE.test(value))
      ? null
      : 'phải là mã nhóm Zalo (15 đến 25 chữ số), số di động dạng 0xxxxxxxxx, hoặc để trống',
  [MSS_ADMIN_PAYMENT_COMMANDS_KEY]: booleanOnly,
  [MSS_ADMIN_COMMAND_ACTORS_KEY]: (value) =>
    Array.isArray(value) && value.length <= MSS_ADMIN_COMMAND_ACTORS_MAX && value.every((v) => typeof v === 'string' && v.trim() !== '' && v.length <= 64)
      ? null
      : `phải là mảng tối đa ${MSS_ADMIN_COMMAND_ACTORS_MAX} id tài khoản (chuỗi không rỗng)`,
  [MSS_CATALOG_SOURCE_KEY]: (value) =>
    (MSS_CATALOG_SOURCES as readonly unknown[]).includes(value) ? null : `phải là một trong: ${MSS_CATALOG_SOURCES.join(', ')}`,
};

/**
 * Tên năng lực MSS công bố ở `GET /health` (hợp đồng commerce mục 5) cho từng cờ. Cờ bật mà MSS chưa công bố năng lực tương ứng
 * thì Tubu coi như tắt (MssHealthService.assertCapability).
 */
export const MSS_FLAG_CAPABILITY: Record<MssFlag, string> = {
  catalogEnrichment: 'catalog.enrichment',
  orderEvents: 'order_events',
  customerSync: 'customers',
  orderPush: 'orders',
  orderStatus: 'orders',
  invoice: 'invoice',
  catalogShadow: 'catalog.source',
  // MSS chỉ công bố `catalog.source` khi đã bật gương Pancake (có SKU, giá, tồn): không có gương thì không có số tồn để đẩy.
  stockSync: 'catalog.source',
  // MSS cũ trả 422 `unexpected_field` cho `recipient.role`: chỉ ghi dòng người nhận khi MSS đã công bố năng lực này.
  orderRecipient: 'order_events.recipient_role',
  // MSS chỉ công bố khi cả công tắc kênh Tubu và công tắc nhắc giỏ (CART_ABANDONED_ZALO_ENABLED) của nó cùng bật.
  cartAbandonedZalo: 'cart.abandoned_zalo',
  // MSS cũ trả 422 `unexpected_field` cho `detail_url`, `items`…: dòng outbox thành DEAD và tin bị mất. Chỉ gửi khi MSS đã công bố.
  orderBill: 'order_events.bill_v1',
};

export function clampRolloutPct(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.floor(n)));
}

export function parseCatalogSource(v: unknown): MssCatalogSource {
  return (MSS_CATALOG_SOURCES as readonly unknown[]).includes(v) ? (v as MssCatalogSource) : 'pancake';
}
