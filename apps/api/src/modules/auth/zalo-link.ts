import { BadRequestException, ConflictException } from '@nestjs/common';
import type { LoginResponse } from '@tubutree/shared-types';
import { EMAIL_LOGIN_ZALO_PREFIX } from './web-login/email-otp.rules';

/**
 * Tài khoản Email gắn Zalo (W75-01, PO 30/11): web "Xác minh bằng Zalo" đăng nhập Zalo một lần, Zalo ID vào chính tài khoản Email đang
 * dùng. Zalo Web Login chỉ trả id/tên/ảnh (zalo.service fetchMe), không có SĐT: SĐT đã xác minh chỉ có khi khách đăng nhập Mini App và
 * cho số (zaloPhoneFields), lúc đó số Zalo thay số tự gõ như mọi tài khoản Zalo.
 *  - LINKED: vừa gắn xong. ALREADY_LINKED: tài khoản đã mang một Zalo ID (gọi lại sau khi gắn, hai tab, tải lại trang nhận mã).
 */
export type ZaloLinkOutcome = 'LINKED' | 'ALREADY_LINKED';
export type ZaloLinkResponse = LoginResponse & { zaloLink: ZaloLinkOutcome };

export const ZALO_LINKED_ELSEWHERE_CODE = 'ZALO_LINKED_ELSEWHERE';
export const ZALO_LINKED_ELSEWHERE_MESSAGE =
  'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác. Bạn đăng nhập bằng Zalo để dùng tài khoản đó, hoặc nhắn CSKH nếu muốn gộp hai tài khoản.';
export const ZALO_LINK_FAILED_CODE = 'ZALO_LINK_FAILED';
export const ZALO_LINK_FAILED_MESSAGE = 'Zalo chưa xác nhận được tài khoản của bạn. Bạn bấm "Xác minh bằng Zalo" lại nhé.';
export const ZALO_LINK_EMAIL_ONLY_CODE = 'ZALO_LINK_EMAIL_ONLY';
export const ZALO_LINK_RETRY_CODE = 'ZALO_LINK_RETRY';
export const ZALO_LINK_OTHER_ZALO_CODE = 'ZALO_LINK_OTHER_ZALO';

export function isEmailLoginAccount(zaloId: string | null | undefined): zaloId is string {
  return !!zaloId && zaloId.startsWith(EMAIL_LOGIN_ZALO_PREFIX);
}

/** Zalo ID thật (không phải phiên khách `guest_`, không phải tài khoản Email `email_`). */
export function hasRealZaloId(zaloId: string | null | undefined): boolean {
  return !!zaloId && !zaloId.startsWith('guest_') && !isEmailLoginAccount(zaloId);
}

export function zaloLinkedElsewhere(): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', code: ZALO_LINKED_ELSEWHERE_CODE, message: ZALO_LINKED_ELSEWHERE_MESSAGE });
}

/** Mã Zalo sai/hết hạn ở lượt gắn: 400 chứ không 401, vì 401 làm web tưởng phiên Email chết và đăng xuất khách. */
export function zaloLinkFailed(): BadRequestException {
  return new BadRequestException({ statusCode: 400, error: 'Bad Request', code: ZALO_LINK_FAILED_CODE, message: ZALO_LINK_FAILED_MESSAGE });
}

export function zaloLinkEmailOnly(): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: ZALO_LINK_EMAIL_ONLY_CODE,
    message: 'Chỉ tài khoản đăng nhập bằng Email mới cần xác minh bằng Zalo.',
  });
}

/** Tài khoản đã gắn một Zalo, khách lại chọn Zalo khác (tab cũ còn ô xác minh): không báo "đã xác minh" cho Zalo không được gắn. */
export function zaloLinkOtherZalo(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: ZALO_LINK_OTHER_ZALO_CODE,
    message: 'Tài khoản này đã xác minh bằng một tài khoản Zalo khác. Bạn dùng đúng tài khoản Zalo đó, hoặc nhắn CSKH nếu cần đổi.',
  });
}

export function zaloLinkRetry(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: ZALO_LINK_RETRY_CODE,
    message: 'Tài khoản vừa thay đổi ở nơi khác. Bạn tải lại trang rồi thử lại nhé.',
  });
}
