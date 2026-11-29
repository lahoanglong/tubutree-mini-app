import { describe, expect, it } from 'vitest';
import { hasPhoneOrZalo, needsPhoneForPlay } from './play-account';

const EMAIL_ZALO = 'email_3f9a0c1d2e';

describe('hasPhoneOrZalo', () => {
  it.each([
    ['có SĐT', { phone: '0912345678', zaloId: null }, true],
    ['tài khoản Email đã thêm SĐT', { phone: '0912345678', zaloId: EMAIL_ZALO }, true],
    ['có SĐT, Zalo tạm guest_', { phone: '0912345678', zaloId: 'guest_abc' }, true],
    ['Zalo thật, không SĐT', { phone: null, zaloId: '7812345678' }, true],
    ['tài khoản đăng nhập bằng Email (zaloId email_)', { phone: null, zaloId: EMAIL_ZALO }, false],
    ['Zalo tạm guest_, không SĐT', { phone: null, zaloId: 'guest_abc' }, false],
    ['không SĐT, không zaloId', { phone: null, zaloId: null }, false],
    ['SĐT rỗng', { phone: '', zaloId: null }, false],
    ['chưa có hồ sơ', null, false],
  ] as const)('%s', (_label, user, expected) => {
    expect(hasPhoneOrZalo(user)).toBe(expected);
  });
});

describe('needsPhoneForPlay', () => {
  it.each([
    ['tài khoản Email chưa có SĐT', { id: 'u1', phone: null, zaloId: EMAIL_ZALO }, true],
    ['zaloId null, không SĐT', { id: 'u1', phone: null, zaloId: null }, true],
    ['có SĐT', { id: 'u1', phone: '0912345678', zaloId: EMAIL_ZALO }, false],
    ['Zalo thật', { id: 'u1', phone: null, zaloId: '7812345678' }, false],
    ['API cũ chưa trả zaloId: không đoán', { id: 'u1', phone: null }, false],
    ['hồ sơ chưa về hay tải lỗi', undefined, false],
  ] as const)('%s', (_label, me, expected) => {
    expect(needsPhoneForPlay(me)).toBe(expected);
  });
});
