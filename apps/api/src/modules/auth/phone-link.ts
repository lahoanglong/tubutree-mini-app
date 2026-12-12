import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { LoginResponse } from '@tubutree/shared-types';

/**
 * Gắn SĐT vào tài khoản đang đăng nhập bằng mã 6 số (tubu-r60): tài khoản Email, Google hay Zalo web chưa có số đã xác minh tự gắn số,
 * thành user thật (`isRealUser`) mà không phải đăng nhập Mini App. Mã đi cùng kênh PHONE_OTP_CHANNEL, cùng kho mã và trần gửi với đăng nhập SĐT.
 * Số đã thuộc tài khoản khác thì không gộp: báo khách nhắn Tubu Tree, và ghi sổ admin ở cả hai tài khoản.
 *  - LINKED: vừa gắn (hoặc vừa xác minh số tự gõ trước đó). ALREADY_LINKED: tài khoản đã mang đúng số này, đã xác minh (bấm lại, hai tab).
 */
export type PhoneLinkOutcome = 'LINKED' | 'ALREADY_LINKED';
export type PhoneLinkResponse = LoginResponse & { phoneLink: PhoneLinkOutcome };

export const PHONE_LINKED_ELSEWHERE_CODE = 'PHONE_LINKED_ELSEWHERE';
// Không hứa gộp hay chỉ cách đăng nhập: chủ số có thể là tài khoản Email, Zalo hay chỉ-SĐT, công cụ gộp của admin chỉ nhận ca Zalo (W81-04).
export const PHONE_LINKED_ELSEWHERE_MESSAGE = 'Số này đã gắn với một tài khoản Tubu Tree khác nên chưa gắn được vào tài khoản này. Bạn nhắn Tubu Tree để được hỗ trợ nhé.';
export const PHONE_LINK_HAS_OTHER_PHONE_CODE = 'PHONE_LINK_HAS_OTHER_PHONE';
export const PHONE_LINK_NOT_ALLOWED_CODE = 'PHONE_LINK_NOT_ALLOWED';
export const PHONE_LINK_RETRY_CODE = 'PHONE_LINK_RETRY';
export const PHONE_LINK_OFF_CODE = 'PHONE_LINK_OFF';
export const PHONE_ALREADY_LINKED_CODE = 'PHONE_ALREADY_LINKED';

export function phoneLinkedElsewhere(): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', code: PHONE_LINKED_ELSEWHERE_CODE, message: PHONE_LINKED_ELSEWHERE_MESSAGE });
}

/** Tài khoản đã có một số khác (đã xác minh, hoặc tài khoản Zalo): đổi số là việc của Tubu Tree, khách không tự đổi. */
export function phoneLinkHasOtherPhone(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: PHONE_LINK_HAS_OTHER_PHONE_CODE,
    message: 'Tài khoản này đã có một số điện thoại khác. Bạn cần đổi số thì nhắn Tubu Tree nhé.',
  });
}

/**
 * Số còn lời mời nhân sự (role_grants), hay tài khoản không gắn được số (phiên khách, bị khoá). Không nói lý do: lời mời theo số được áp ở mọi lần
 * đăng nhập (`applyGrants`), nên cho gắn là cho tài khoản này lên quyền nhân viên chỉ nhờ một mã SIM.
 */
export function phoneLinkNotAllowed(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: PHONE_LINK_NOT_ALLOWED_CODE,
    message: 'Số này chưa gắn được vào tài khoản của bạn. Bạn nhắn Tubu Tree để được hỗ trợ nhé.',
  });
}

/** Xin mã cho đúng số tài khoản đã xác minh: không gửi tin. */
export function phoneLinkAlreadyLinked(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: PHONE_ALREADY_LINKED_CODE,
    message: 'Số này đã gắn với tài khoản của bạn rồi.',
  });
}

export function phoneLinkRetry(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: PHONE_LINK_RETRY_CODE,
    message: 'Tài khoản vừa thay đổi ở nơi khác. Bạn tải lại trang rồi thử lại nhé.',
  });
}

/** Cờ tắt hay kênh gửi chưa sẵn sàng: như chưa có tính năng. */
export function phoneLinkOff(): NotFoundException {
  return new NotFoundException({ statusCode: 404, error: 'Not Found', code: PHONE_LINK_OFF_CODE, message: 'Tính năng gắn số điện thoại chưa mở.' });
}
