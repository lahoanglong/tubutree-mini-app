// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from './client-api';
import {
  clearZaloLinkIntent,
  hasZaloLinkIntent,
  zaloLinkIntentUser,
  markZaloLinkIntent,
  saveZaloLinkResult,
  takeZaloLinkResult,
  ZALO_VERIFY_PATH,
  zaloLinkFailure,
  zaloLinkOAuthErrorMessage,
  zaloVerifyCopy,
} from './zalo-link';
import { safeReturnPath } from './return-to';

beforeEach(() => sessionStorage.clear());

describe('ý định "gắn Zalo" qua vòng OAuth', () => {
  it('đánh dấu kèm id tài khoản đã bấm, đọc, xoá', () => {
    expect(hasZaloLinkIntent()).toBe(false);
    expect(zaloLinkIntentUser()).toBeNull();
    markZaloLinkIntent('u-mail');
    expect(hasZaloLinkIntent()).toBe(true);
    expect(zaloLinkIntentUser()).toBe('u-mail');
    clearZaloLinkIntent();
    expect(hasZaloLinkIntent()).toBe(false);
  });

  it('đường quay lại là đường nội bộ hợp lệ, return-to giữ nguyên #xac-minh-zalo', () => {
    expect(safeReturnPath(ZALO_VERIFY_PATH)).toBe('/tai-khoan/ho-so#xac-minh-zalo');
  });
});

describe('kết quả mang về trang hồ sơ', () => {
  it('đọc đúng một lần', () => {
    saveZaloLinkResult({ kind: 'conflict', message: 'Zalo này đã dùng cho tài khoản khác.' });
    expect(takeZaloLinkResult()).toEqual({ kind: 'conflict', message: 'Zalo này đã dùng cho tài khoản khác.' });
    expect(takeZaloLinkResult()).toBeNull();
    saveZaloLinkResult({ kind: 'linked' });
    expect(takeZaloLinkResult()).toEqual({ kind: 'linked' });
  });

  it('giá trị hỏng hay lạ: bỏ qua, không ném', () => {
    sessionStorage.setItem('tubu_zalo_link_result', '{oops');
    expect(takeZaloLinkResult()).toBeNull();
    sessionStorage.setItem('tubu_zalo_link_result', JSON.stringify({ kind: 'failed' }));
    expect(takeZaloLinkResult()).toBeNull();
    sessionStorage.setItem('tubu_zalo_link_result', JSON.stringify({ kind: 'hacked', message: 'x' }));
    expect(takeZaloLinkResult()).toBeNull();
  });
});

describe('câu báo cho khách', () => {
  it('Zalo trả lỗi về callback: từ chối cấp quyền có câu riêng, lỗi khác dùng câu chung', () => {
    expect(zaloLinkOAuthErrorMessage('access_denied')).toBe(zaloVerifyCopy.denied);
    expect(zaloLinkOAuthErrorMessage('server_error')).toBe(zaloVerifyCopy.unfinished);
    expect(zaloLinkOAuthErrorMessage(null)).toBe(zaloVerifyCopy.unfinished);
  });

  it('Zalo thuộc tài khoản khác: dùng nguyên câu máy chủ, kiểu conflict', () => {
    const msg = 'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác.';
    expect(zaloLinkFailure(new ApiError(msg, 409, 'ZALO_LINKED_ELSEWHERE'))).toEqual({ kind: 'conflict', message: msg });
  });

  it('ứng dụng Zalo chưa duyệt, quá nhiều lần, phiên hết, mất mạng, lỗi tiếng Anh, lỗi tiếng Việt', () => {
    expect(zaloLinkFailure(new ApiError('x', 503, 'ZALO_APP_NOT_APPROVED'))).toEqual({ kind: 'failed', message: zaloVerifyCopy.notApproved });
    expect(zaloLinkFailure(new ApiError('Too Many Requests', 429))).toEqual({ kind: 'failed', message: zaloVerifyCopy.rateLimited });
    expect(zaloLinkFailure(new ApiError('Unauthorized', 401))).toEqual({ kind: 'failed', message: zaloVerifyCopy.signedOut });
    const offline = new NetworkError(false);
    expect(zaloLinkFailure(offline)).toEqual({ kind: 'failed', message: offline.message });
    expect(zaloLinkFailure(new ApiError('Internal server error', 500))).toEqual({ kind: 'failed', message: zaloVerifyCopy.generic });
    expect(zaloLinkFailure(new ApiError('Zalo chưa xác nhận được tài khoản của bạn.', 400, 'ZALO_LINK_FAILED'))).toEqual({
      kind: 'failed',
      message: 'Zalo chưa xác nhận được tài khoản của bạn.',
    });
  });
});
