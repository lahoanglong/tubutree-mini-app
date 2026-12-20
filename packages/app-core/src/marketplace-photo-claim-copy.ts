import type { ExternalPhotoChannel } from '@tubutree/shared-types';

/**
 * R52: chữ bước "Chụp ảnh đơn hàng" khi mã đơn sàn chưa có trên hệ thống (sàn chưa nối Pancake). Dùng ở web `/quet-ma` (Mini App dùng lại khi
 * thêm bước này). Câu ngắn, xưng "Tubu Tree", không chữ nội bộ (Pancake, REVIEW...).
 */
export const PHOTO_CLAIM_COPY = {
  /** Tiêu đề thẻ, ≤ 30 ký tự. */
  title: 'Chụp ảnh đơn hàng',
  /** Dưới tiêu đề, ≤ 200 ký tự. */
  intro: 'Bạn gửi ảnh chụp màn hình đơn trên ứng dụng sàn (thấy mã đơn và trạng thái đã giao) hoặc ảnh tem vận đơn. Nhân viên Tubu Tree sẽ kiểm tra, đơn đủ điều kiện sẽ được cộng điểm.',
  channelLabel: 'Bạn mua đơn này trên',
  photosLabel: 'Ảnh đơn hàng',
  photosHint: 'cần ít nhất 1 ảnh (tối đa 3)',
  submit: 'Gửi ảnh cho Tubu Tree',
  needChannel: 'Bạn chọn sàn đã mua đơn này nhé.',
  needPhoto: 'Bạn thêm ít nhất 1 ảnh đơn hàng nhé.',
  photosBusy: 'Đang xử lý ảnh, bạn đợi một chút nhé.',
  /** R66: dòng dẫn khi khách chưa đăng nhập không xác nhận được đơn bằng số điện thoại. Câu điều kiện, không nói mã có thật hay không. */
  maskedLead: 'Nếu sàn đã che số điện thoại trên đơn của bạn, Tubu Tree không đối chiếu tự động được. Bạn gửi ảnh đơn để nhân viên kiểm tra.',
} as const;

/**
 * R52 (chủ chốt 12/12): hộp xác nhận SĐT người nhận trên web đòi ĐỦ 10 số, kèm gợi ý đã che do máy chủ gửi (`09•• ••• •12`). Tiêu đề, nút và lối
 * nhắn CSKH dùng lại PHONE_CONFIRM_COPY; ở đây chỉ phần nói về số chữ số.
 */
export const PHONE_FULL_COPY = {
  label: (channelName: string) => `Nhập số điện thoại người nhận trên đơn ${channelName} (đủ 10 số)`,
  /** Gợi ý đã che, ≤ 60 ký tự. */
  hint: (masked: string) => `Gợi ý: số trên đơn có dạng ${masked}`,
  placeholder: '0xxx xxx xxx',
  empty: 'Bạn nhập đủ 10 số điện thoại nhé.',
  wrong: (remaining: number) => `Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng (còn ${remaining} lượt).`,
  wrongNoCount: 'Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng.',
} as const;

/**
 * R62b A2: câu sai SĐT cho khách web chưa đăng nhập. Máy chủ không nói mã có thật hay không, nên câu này đúng cả khi đơn chưa về hệ thống (thường vài
 * giờ sau khi giao). Đứng riêng (không trong PHONE_FULL_COPY, không trong `phoneFullErrorText`) để gói Mini, vốn không có khách chưa đăng nhập, không mang theo.
 */
export const PHONE_FULL_GUEST_WRONG =
  'Tubu Tree chưa xác nhận được đơn này. Đơn mới giao có thể chưa về hệ thống, bạn thử lại sau vài giờ nhé. Hoặc xem lại số người nhận trên phiếu giao hàng.';

/** R52: câu lỗi của hộp nhập đủ 10 số; null khi mã không phải lỗi SĐT (nơi gọi dùng câu chung). */
export function phoneFullErrorText(code: string, remaining: number | null, lockedText: string): string | null {
  if (code === 'PHONE_CONFIRM_LOCKED') return lockedText;
  if (code === 'PHONE_CONFIRM_WRONG') return remaining != null && remaining > 0 ? PHONE_FULL_COPY.wrong(remaining) : PHONE_FULL_COPY.wrongNoCount;
  return null;
}

/** Như `phoneFullErrorText`, cho khách web chưa đăng nhập: sai SĐT thì báo `PHONE_FULL_GUEST_WRONG`. */
export function phoneFullGuestErrorText(code: string, remaining: number | null, lockedText: string): string | null {
  return code === 'PHONE_CONFIRM_WRONG' ? PHONE_FULL_GUEST_WRONG : phoneFullErrorText(code, remaining, lockedText);
}

export const PHOTO_CHANNEL_OPTIONS: readonly { value: ExternalPhotoChannel; label: string }[] = [
  { value: 'shopee', label: 'Shopee' },
  { value: 'tiktok', label: 'TikTok Shop' },
  { value: 'lazada', label: 'Lazada' },
  { value: 'other', label: 'Sàn khác' },
];
