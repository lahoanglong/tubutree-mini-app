import { EMAIL_LOGIN_ZALO_PREFIX, emailLoginZaloId } from '../modules/auth/web-login/email-otp.rules';
import type { Prisma } from '@prisma/client';
import {
  EMAIL_ZALO_PREFIX,
  isRealUser,
  isSignedInUser,
  REAL_USER_REQUIRED_MSG,
  REAL_USER_SQL,
  REAL_USER_WHERE,
  type RealUserFacts,
  SIGNED_IN_USER_SQL,
} from './real-user';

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

/** Diễn giải đúng phần Prisma where mà REAL_USER_WHERE dùng (OR/AND/NOT, null, not null, startsWith), theo ngữ nghĩa NULL của SQL. */
function evalWhere(w: Prisma.UserWhereInput, row: Record<string, unknown>): boolean | null {
  const parts: (boolean | null)[] = [];
  for (const [key, cond] of Object.entries(w)) {
    if (key === 'OR') {
      const r = (cond as Prisma.UserWhereInput[]).map((c) => evalWhere(c, row));
      parts.push(r.includes(true) ? true : r.includes(null) ? null : false);
    } else if (key === 'AND') {
      const r = (cond as Prisma.UserWhereInput[]).map((c) => evalWhere(c, row));
      parts.push(r.includes(false) ? false : r.includes(null) ? null : true);
    } else if (key === 'NOT') {
      const r = evalWhere(cond as Prisma.UserWhereInput, row);
      parts.push(r === null ? null : !r);
    } else {
      const v = row[key];
      if (cond === null) parts.push(v == null);
      else if (typeof cond === 'object' && cond && 'not' in cond && (cond as { not: unknown }).not === null) parts.push(v != null);
      else if (typeof cond === 'object' && cond && 'startsWith' in cond) parts.push(v == null ? null : String(v).startsWith((cond as { startsWith: string }).startsWith));
      else throw new Error(`evalWhere: điều kiện chưa hỗ trợ ở ${key}`);
    }
  }
  return parts.includes(false) ? false : parts.includes(null) ? null : true;
}

describe('REAL_USER_WHERE khớp isRealUser trên mọi tổ hợp', () => {
  const zaloIds = [null, '123456789', 'guest_dev1', 'guest_dev1_merged_x', EMAIL];
  const phones = [null, '0912345678'];
  const verified = [null, VERIFIED];
  const rows: RealUserFacts[] = zaloIds.flatMap((zaloId) => phones.flatMap((phone) => verified.map((phoneVerifiedAt) => ({ zaloId, phone, phoneVerifiedAt }))));
  it.each(rows.map((r) => [JSON.stringify(r), r] as const))('%s', (_label, row) => {
    expect(evalWhere(REAL_USER_WHERE, row) === true).toBe(isRealUser(row));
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
