import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { currentClientChannel } from '../../common/client-channel';

/**
 * Đơn COD có tiền đặt trong Mini App phải được khách xác nhận trong Checkout SDK của Zalo. Tới lúc máy chủ nhận được xác nhận đó, đơn nằm ở
 * PENDING_PAYMENT với cách trả COD (đơn COD của web vào thẳng CONFIRMED nên cặp này chỉ có nghĩa "chờ xác nhận trong Zalo"): không đẩy kho, không
 * đặt bưu tá, không báo gian hàng, và tự huỷ theo hạn của đơn chờ thanh toán.
 */
export function isAwaitingZaloCod(o: { status?: string | null; paymentMethod: string }): boolean {
  return o.status === 'PENDING_PAYMENT' && o.paymentMethod === 'COD';
}

export const AWAITING_ZALO_COD_WHERE = { status: 'PENDING_PAYMENT', paymentMethod: 'COD' } as const satisfies Prisma.OrderWhereInput;

/** Cách trả Mini App được dùng cho đơn có tiền. Máy chủ vừa chào danh sách này vừa từ chối cách ngoài danh sách. */
export const MINI_CHECKOUT_METHODS = ['COD'] as const;

/** `configured`: máy chủ đã có Private Key và Mini App ID để ký phiên Checkout SDK. */
export interface MiniCheckoutGate {
  configured: boolean;
}

/** Câu cho khách khi máy chủ chưa có khoá Checkout SDK: không tạo đơn, không cho đặt ngoài SDK. */
export const ZALO_COD_UNAVAILABLE_MESSAGE = 'Chưa đặt hàng được trong Mini App, bạn thử lại sau nhé';
export const MINI_COD_ONLY_MESSAGE = 'Đặt trong Mini App hiện chỉ trả tiền khi nhận hàng (COD). Bạn chọn lại cách trả nhé.';
export const MINI_ORDER_PATH_CLOSED_MESSAGE = 'Mini App chưa hỗ trợ việc này. Bạn đặt hàng từ giỏ hàng nhé.';

/**
 * Các đường tạo hay chuyển đơn có tiền mà không mở được Checkout SDK (đặt định kỳ, lên đơn hộ, đơn đại lý, đổi chuyển khoản sang COD) đóng với
 * Mini App, kể cả bản cũ còn hiện nút. Web không gửi kênh `miniapp` nên không đổi.
 */
export function assertWebOrderPath(): void {
  if (currentClientChannel()?.miniapp) throw new ForbiddenException(MINI_ORDER_PATH_CLOSED_MESSAGE);
}

/** Cron tự huỷ ghi câu này vào lịch sử đơn; `customerCancelReason` đọc lại nên sửa ở đây là sửa cả hai. */
export const ZALO_COD_EXPIRED_NOTE = 'Tự huỷ: khách chưa xác nhận đặt hàng trong Zalo';
/** Quá giờ nơi bán nhận đơn cho ngày giao khách đã chọn, kể cả khi khách bấm xác nhận sau giờ đó. */
export const ZALO_COD_LATE_NOTE = 'Tự huỷ: quá giờ nhận đơn cho ngày giao đã chọn, khách chưa kịp xác nhận trong Zalo';
export const ZALO_COD_LATE_CUSTOMER_NOTE = ' Đơn đã quá giờ nhận cho ngày giao bạn chọn nên đã tự huỷ, bạn không mất khoản nào. Bạn đặt lại với ngày giao mới nhé.';
export const ZALO_COD_SESSION_OVER_MESSAGE = 'Đơn đã quá hạn xác nhận và sẽ tự huỷ trong ít phút. Bạn đặt lại nhé.';
export const ZALO_COD_EXPIRED_CUSTOMER_NOTE =' Đơn chưa được xác nhận trong Zalo nên đã tự huỷ, bạn không mất khoản nào.';
