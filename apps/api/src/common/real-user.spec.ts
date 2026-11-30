import { EMAIL_LOGIN_ZALO_PREFIX, emailLoginZaloId } from '../modules/auth/web-login/email-otp.rules';
import { EMAIL_ZALO_PREFIX, isRealUser, isSignedInUser, REAL_USER_REQUIRED_MSG, REAL_USER_SQL, SIGNED_IN_USER_SQL } from './real-user';

describe('isRealUser', () => {
  it('khách guest_ không SĐT → không phải user thật', () => {
    expect(isRealUser({ zaloId: 'guest_dev1', phone: null })).toBe(false);
    expect(isRealUser({ zaloId: 'guest_dev1_merged_x', phone: null })).toBe(false);
  });
  it('guest đã có SĐT xác thực → user thật', () => {
    expect(isRealUser({ zaloId: 'guest_dev1', phone: '0912345678' })).toBe(true);
  });
  it('zaloId Zalo thật → user thật', () => {
    expect(isRealUser({ zaloId: '123456789', phone: null })).toBe(true);
  });
  it('không zaloId, không SĐT, hoặc null → không phải user thật', () => {
    expect(isRealUser({ zaloId: null, phone: null })).toBe(false);
    expect(isRealUser(null)).toBe(false);
  });
  // PO A3 (30/11): tài khoản web đăng nhập bằng email chưa chứng minh SĐT hay Zalo không nhận quyền lợi khuyến mãi.
  it('tài khoản Email (zaloId email_) không SĐT → không phải user thật; có SĐT → user thật', () => {
    const zaloId = emailLoginZaloId('lan@example.com');
    expect(isRealUser({ zaloId, phone: null })).toBe(false);
    expect(isRealUser({ zaloId, phone: undefined })).toBe(false);
    expect(isRealUser({ zaloId, phone: '0912345678' })).toBe(true);
  });
  it('tiền tố email_ khớp đúng tiền tố đăng nhập email của auth', () => {
    expect(EMAIL_ZALO_PREFIX).toBe(EMAIL_LOGIN_ZALO_PREFIX);
  });
  it('bản SQL loại cả guest_ và email_, cùng độ dài 6 ký tự của left()', () => {
    expect(REAL_USER_SQL.sql).toContain(`NOT IN ('guest_', 'email_')`);
    expect('guest_'.length).toBe(6);
    expect(EMAIL_ZALO_PREFIX.length).toBe(6);
  });
});

describe('isSignedInUser (luật trước PO A3: chỉ loại phiên guest_)', () => {
  it('tài khoản Email không SĐT vẫn là tài khoản đã đăng nhập', () => {
    expect(isSignedInUser({ zaloId: emailLoginZaloId('lan@example.com'), phone: null })).toBe(true);
  });
  it('Zalo thật, hay guest có SĐT → đã đăng nhập; guest_ không SĐT, không zaloId, null → không', () => {
    expect(isSignedInUser({ zaloId: '123456789', phone: null })).toBe(true);
    expect(isSignedInUser({ zaloId: 'guest_dev1', phone: '0912345678' })).toBe(true);
    expect(isSignedInUser({ zaloId: 'guest_dev1', phone: null })).toBe(false);
    expect(isSignedInUser({ zaloId: null, phone: null })).toBe(false);
    expect(isSignedInUser(null)).toBe(false);
  });
  it('bản SQL chỉ loại guest_', () => {
    expect(SIGNED_IN_USER_SQL.sql).toContain(`<> 'guest_'`);
    expect(SIGNED_IN_USER_SQL.sql).not.toContain('email_');
  });
});

describe('REAL_USER_REQUIRED_MSG', () => {
  // Mini App và web bản cũ mở cổng đăng nhập Zalo khi lời nhắn khớp `/đăng nhập Zalo/i` (coupon-claim-gate, coupon-claim.ts): đổi câu không được làm mất cụm này.
  it('còn cụm "đăng nhập Zalo" mà client cũ so khớp, và không còn "Vui lòng"', () => {
    expect(REAL_USER_REQUIRED_MSG).toMatch(/đăng nhập Zalo/i);
    expect(REAL_USER_REQUIRED_MSG).not.toMatch(/vui lòng/i);
  });
});
