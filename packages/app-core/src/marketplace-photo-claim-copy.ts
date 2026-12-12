import type { ExternalPhotoChannel } from '@tubutree/shared-types';

/**
 * R52: chữ bước "Chụp ảnh đơn hàng" khi mã đơn sàn chưa có trên hệ thống (sàn chưa nối Pancake). Dùng ở web `/quet-ma` (Mini App dùng lại khi
 * thêm bước này). Câu ngắn, xưng "Tubu Tree", không chữ nội bộ (Pancake, REVIEW...).
 */
export const PHOTO_CLAIM_COPY = {
  /** Tiêu đề thẻ, ≤ 30 ký tự. */
  title: 'Chụp ảnh đơn hàng',
  /** Dưới tiêu đề, ≤ 200 ký tự. */
  intro: 'Bạn gửi ảnh chụp màn hình đơn trên ứng dụng sàn (thấy mã đơn và trạng thái đã giao) hoặc ảnh tem vận đơn. Nhân viên Tubu Tree sẽ kiểm tra và cộng điểm.',
  channelLabel: 'Bạn mua đơn này trên',
  photosLabel: 'Ảnh đơn hàng',
  photosHint: 'cần ít nhất 1 ảnh',
  submit: 'Gửi ảnh cho Tubu Tree',
  needChannel: 'Bạn chọn sàn đã mua đơn này nhé.',
  needPhoto: 'Bạn thêm ít nhất 1 ảnh đơn hàng nhé.',
  photosBusy: 'Đang xử lý ảnh, bạn đợi một chút nhé.',
} as const;

export const PHOTO_CHANNEL_OPTIONS: readonly { value: ExternalPhotoChannel; label: string }[] = [
  { value: 'shopee', label: 'Shopee' },
  { value: 'tiktok', label: 'TikTok Shop' },
  { value: 'lazada', label: 'Lazada' },
  { value: 'other', label: 'Sàn khác' },
];
