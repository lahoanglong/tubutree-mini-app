import type { PromoConsent } from './api/account';

/**
 * Ô "Đăng ký nhận tin ưu đãi" (tubu-w142), dùng chung web + Mini App. Đồng ý RÕ RÀNG theo NĐ 13/2023: khách phải bấm nút đăng ký (không tích sẵn), câu đồng ý nêu
 * nội dung, kênh, mục đích và cách huỷ; hệ thống ghi mốc, nguồn và phiên bản câu chữ vào bằng chứng của công tắc `notifyPromo`. Huỷ một chạm, không hỏi lại.
 * Chữ là BẢN NHÁP chờ chủ (và tư vấn pháp lý) duyệt. Chỉ nêu kênh thật sự có: thông báo trong ứng dụng và Zalo; chưa có thư tiếp thị qua email nên không hứa email.
 * Đổi câu chữ đồng ý thì đổi `NEWSLETTER_CONSENT_TEXT_VERSION` (bằng chứng ghi đúng bản khách đã thấy).
 */
export const NEWSLETTER_CONSENT_TEXT_VERSION = 'newsletter-v1-2026-12-04';

export const NEWSLETTER_COPY = {
  title: 'Nhận tin ưu đãi từ Tubu Tree',
  /** Câu đồng ý hiện ngay trên nút đăng ký: nội dung, kênh, mục đích, cách huỷ. */
  consent:
    'Khi bấm "Đăng ký nhận tin", bạn đồng ý để Tubu Tree gửi tin khuyến mãi, mã giảm giá và ưu đãi qua thông báo trong ứng dụng và Zalo. Tubu Tree dùng thông tin tài khoản của bạn chỉ cho việc này. Bạn huỷ được bất cứ lúc nào chỉ bằng một chạm.',
  subscribe: 'Đăng ký nhận tin',
  subscribed: 'Bạn đang nhận tin ưu đãi từ Tubu Tree.',
  unsubscribe: 'Huỷ nhận tin',
  unsubscribed: 'Đã huỷ. Tubu Tree sẽ không gửi tin ưu đãi nữa.',
  declined: 'Không nhận tin',
  loginPrompt: 'Đăng nhập để đăng ký nhận tin ưu đãi.',
  login: 'Đăng nhập',
  privacyLink: 'Chính sách bảo mật',
  error: 'Chưa lưu được lựa chọn của bạn. Bạn thử lại nhé.',
} as const;

/** Nơi khách thấy ô: ghi vào bằng chứng đồng ý (`notifyPromoSource`). */
export type NewsletterPlace = 'footer_signup' | 'post_order';

/**
 * Trạng thái ô theo bằng chứng của máy chủ. `invite`: công tắc đang bật theo MẶC ĐỊNH (chưa có mốc đồng ý) nên mời khách xác nhận rõ ràng, không coi là đã đồng ý.
 * `on`: có mốc đồng ý và công tắc bật. `off`: đã tắt. `guest`: chưa đăng nhập, không lưu được đồng ý. `unknown`: chưa có dữ liệu (đang tải/lỗi): không vẽ gì.
 */
export type NewsletterState = 'guest' | 'invite' | 'on' | 'off' | 'unknown';

export function newsletterState(authed: boolean, consent: PromoConsent | null | undefined): NewsletterState {
  if (!authed) return 'guest';
  if (!consent) return 'unknown';
  if (!consent.promo) return 'off';
  return consent.confirmedAt ? 'on' : 'invite';
}
