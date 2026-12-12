import { EMAIL_LOGIN_ZALO_PREFIX, emailLoginZaloId } from '../modules/auth/web-login/email-otp.rules';
import {
  EMAIL_ZALO_PREFIX,
  isRealUser,
  isSignedInUser,
  REAL_USER_REQUIRED_MSG,
  GUEST_POINTS_MSG,
  VERIFY_PHONE_MSG,
  realUserRequiredMsgFor,
  guestPointsMsgFor,
  REAL_USER_SQL,
  REAL_USER_WHERE,
  type RealUserFacts,
  SIGNED_IN_ACTIVE_USER_SQL,
  SIGNED_IN_ACTIVE_USER_WHERE,
  SIGNED_IN_USER_SQL,
  SIGNED_IN_USER_WHERE,
} from './real-user';
import { evalUserWhere } from './user-where.fixtures';

const VERIFIED = new Date('2026-11-01T00:00:00Z');
const EMAIL = emailLoginZaloId('lan@example.com');

describe('isRealUser', () => {
  it('khách guest_ không SĐT → không phải user thật', () => {
    expect(isRealUser({ zaloId: 'guest_dev1', phone: null, phoneVerifiedAt: null })).toBe(false);
    expect(isRealUser({ zaloId: 'guest_dev1_merged_x', phone: null, phoneVerifiedAt: null })).toBe(false);
  });
  it('guest có SĐT → user thật (luật Zalo/Mini giữ nguyên, không cần phoneVerifiedAt)', () => {
    expect(isRealUser({ zaloId: 'guest_dev1', phone: '0912345678', phoneVerifiedAt: null })).toBe(true);
  });
  it('zaloId Zalo thật → user thật, có hay không SĐT', () => {
    expect(isRealUser({ zaloId: '123456789', phone: null, phoneVerifiedAt: null })).toBe(true);
    expect(isRealUser({ zaloId: '123456789', phone: '0912345678', phoneVerifiedAt: null })).toBe(true);
  });
  it('không zaloId: có SĐT là user thật; không SĐT hay null → không', () => {
    expect(isRealUser({ zaloId: null, phone: '0912345678', phoneVerifiedAt: null })).toBe(true);
    expect(isRealUser({ zaloId: null, phone: null, phoneVerifiedAt: null })).toBe(false);
    expect(isRealUser(null)).toBe(false);
  });
  // W71 (PO 30/11 "Chỉ tính SĐT đã OTP"): SĐT liên hệ tự gõ (setContactPhone, phoneVerifiedAt null) không mở lại quyền lợi khuyến mãi.
  it('tài khoản Email: không SĐT → không; SĐT chưa xác minh → không; SĐT đã xác minh → user thật', () => {
    expect(isRealUser({ zaloId: EMAIL, phone: null, phoneVerifiedAt: null })).toBe(false);
    expect(isRealUser({ zaloId: EMAIL, phone: undefined, phoneVerifiedAt: undefined })).toBe(false);
    expect(isRealUser({ zaloId: EMAIL, phone: '0912345678', phoneVerifiedAt: null })).toBe(false);
    expect(isRealUser({ zaloId: EMAIL, phone: '0912345678', phoneVerifiedAt: undefined })).toBe(false);
    expect(isRealUser({ zaloId: EMAIL, phone: '0912345678', phoneVerifiedAt: VERIFIED })).toBe(true);
    expect(isRealUser({ zaloId: EMAIL, phone: '0912345678', phoneVerifiedAt: VERIFIED.toISOString() })).toBe(true);
  });
  it('tài khoản Email có mốc xác minh nhưng đã mất SĐT → không phải user thật', () => {
    expect(isRealUser({ zaloId: EMAIL, phone: null, phoneVerifiedAt: VERIFIED })).toBe(false);
  });
  it('tiền tố email_ khớp đúng tiền tố đăng nhập email của auth', () => {
    expect(EMAIL_ZALO_PREFIX).toBe(EMAIL_LOGIN_ZALO_PREFIX);
  });
  it('bản SQL: tài khoản email_ có SĐT phải có phoneVerifiedAt; nhánh không SĐT loại cả guest_ và email_ (cùng 6 ký tự của left())', () => {
    expect(REAL_USER_SQL.sql).toContain(`left(u."zaloId", 6) <> 'email_' OR u."phoneVerifiedAt" IS NOT NULL`);
    expect(REAL_USER_SQL.sql).toContain(`NOT IN ('guest_', 'email_')`);
    expect('guest_'.length).toBe(6);
    expect(EMAIL_ZALO_PREFIX.length).toBe(6);
  });
});

describe('REAL_USER_WHERE khớp isRealUser trên mọi tổ hợp', () => {
  const zaloIds = [null, '123456789', 'guest_dev1', 'guest_dev1_merged_x', EMAIL];
  const phones = [null, '0912345678'];
  const verified = [null, VERIFIED];
  const rows: RealUserFacts[] = zaloIds.flatMap((zaloId) => phones.flatMap((phone) => verified.map((phoneVerifiedAt) => ({ zaloId, phone, phoneVerifiedAt }))));
  it.each(rows.map((r) => [JSON.stringify(r), r] as const))('%s', (_label, row) => {
    expect(evalUserWhere(REAL_USER_WHERE, row) === true).toBe(isRealUser(row));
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

describe('câu báo theo loại tài khoản', () => {
  it('tài khoản email: bảo xác minh SĐT, không bảo đăng nhập Zalo', () => {
    const email = { zaloId: 'email_abc123' };
    expect(realUserRequiredMsgFor(email)).toBe(VERIFY_PHONE_MSG);
    expect(guestPointsMsgFor(email)).toBe(VERIFY_PHONE_MSG);
    expect(VERIFY_PHONE_MSG).toBe('Ưu đãi này cần tài khoản đã xác minh số điện thoại. Bạn nhắn Tubu Tree để được hỗ trợ nhé.');
    expect(VERIFY_PHONE_MSG).not.toMatch(/Zalo/i);
  });
  it('khách vãng lai, không có tài khoản, hay chỉ có SĐT: giữ câu đăng nhập Zalo', () => {
    for (const u of [{ zaloId: 'guest_x' }, null, undefined, { zaloId: null }]) {
      expect(realUserRequiredMsgFor(u)).toBe(REAL_USER_REQUIRED_MSG);
      expect(guestPointsMsgFor(u)).toBe(GUEST_POINTS_MSG);
    }
  });
});

describe('SIGNED_IN_ACTIVE_USER_* (nơi gửi tin/nhắc cho khách: đăng nhập thật VÀ chưa bị khoá)', () => {
  it('bản SQL = luật đăng nhập thật + `isBlocked = false`; bản Prisma = AND của SIGNED_IN_USER_WHERE và isBlocked:false', () => {
    expect(SIGNED_IN_ACTIVE_USER_SQL.sql).toContain(SIGNED_IN_USER_SQL.sql);
    expect(SIGNED_IN_ACTIVE_USER_SQL.sql).toContain('u."isBlocked" = false');
    expect(SIGNED_IN_ACTIVE_USER_WHERE).toEqual({ AND: [SIGNED_IN_USER_WHERE, { isBlocked: false }] });
  });

  it('SIGNED_IN_USER_SQL KHÔNG xét isBlocked: community-feed dùng `NOT SIGNED_IN_USER_SQL` để nhận ra khách vãng lai, người bị khoá không được rơi vào nhóm đó', () => {
    expect(SIGNED_IN_USER_SQL.sql).not.toContain('isBlocked');
    expect(JSON.stringify(SIGNED_IN_USER_WHERE)).not.toContain('isBlocked');
  });
});
