/** Cờ bình luận bài Cẩm nang (mặc định TẮT): tắt thì mọi route bình luận trả 404 và trang danh sách bài không có số đếm. */
export const ARTICLE_COMMENTS_ENABLED_KEY = 'articles.comments_enabled';
/** Duyệt trước (mặc định TẮT = hiện ngay): bật thì MỌI bình luận mới vào chờ duyệt. Chữ dính từ cấm/link ngoài và bình luận bị đủ báo luôn vào chờ duyệt dù cờ này tắt. */
export const ARTICLE_COMMENTS_PREMODERATE_KEY = 'articles.comments_premoderate';
/** Huy hiệu "Đã mua hàng" cạnh tên (mặc định TẮT: tiết lộ khách đã mua nên chủ duyệt chữ trước khi bật). Chỉ bật khi giá trị đúng boolean true. */
export const ARTICLE_COMMENTS_PURCHASE_BADGE_KEY = 'articles.comments_purchase_badge';
/** Đơn đã giao (enum OrderStatus không có PARTIAL_RETURN; trả hàng là RETURNED nên không tính). */
export const COMMENT_PURCHASE_ORDER_STATUSES = ['DELIVERED'] as const;
/** Khoá danh sách từ cấm dùng chung với cộng đồng (admin sửa ở trang Cấu hình). */
export const BANNED_KEYWORDS_KEY = 'community.banned_keywords';

/** Tối đa trong 10 phút / trong 24 giờ cho mỗi khách (đếm DB dưới khoá tư vấn theo khách). */
export const COMMENT_BURST_MAX = 5;
export const COMMENT_BURST_WINDOW_MS = 10 * 60_000;
export const COMMENT_DAILY_MAX = 30;
/** Cùng một chữ, cùng bài, cùng khách trong khoảng này là trùng (409). */
export const COMMENT_DUPLICATE_WINDOW_MS = 24 * 3_600_000;
/** Số lượt thích mới tối đa mỗi khách trong 24 giờ. */
export const COMMENT_LIKE_DAILY_MAX = 300;
/** Đủ ngần này NGƯỜI KHÁC NHAU báo thì bình luận tự vào chờ duyệt. */
export const COMMENT_REPORT_AUTO_HOLD = 3;
export const COMMENT_PINNED_MAX = 3;
export const COMMENT_REPLIES_MAX = 20;
export const COMMENT_PAGE_DEFAULT = 20;
export const COMMENT_PAGE_MAX = 50;
export const COMMENT_COUNTS_MAX_SLUGS = 30;
export const COMMENT_ADMIN_PAGE = 50;
/** Trần thô của thân request (trước khi làm sạch): thẻ HTML dài vẫn gỡ được rồi mới kiểm 1000 ký tự. */
export const COMMENT_BODY_MAX_INPUT = 5000;

export const COMMENT_REPORT_REASONS = ['spam', 'lua_dao', 'tho_tuc', 'sai_su_that', 'khac'] as const;
export type CommentReportReason = (typeof COMMENT_REPORT_REASONS)[number];

export type CommentSort = 'new' | 'top';
export const COMMENT_ADMIN_ACTIONS = ['hide', 'show', 'remove', 'pin', 'unpin'] as const;
export type CommentAdminAction = (typeof COMMENT_ADMIN_ACTIONS)[number];

/** Cảm xúc của một bình luận. Mỗi khách một cảm xúc cho mỗi bình luận (đổi được); `likeCount` là TỔNG mọi cảm xúc, dùng cho sắp xếp "Hay nhất". */
export const COMMENT_REACTIONS = ['like', 'love', 'thanks'] as const;
export type CommentReaction = (typeof COMMENT_REACTIONS)[number];
