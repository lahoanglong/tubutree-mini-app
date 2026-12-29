// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZALO_ATTEMPT_TTL_MS, findZaloAttempt, pendingZaloLogin, saveZaloAttempt, settleZaloAttempts, takeZaloAttempt } from './zalo-oauth-attempt';

const base = { verifier: 'v', to: '/quay-qua', link: null };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('lượt xin quyền Zalo', () => {
  it('sống ngoài tab đã bấm: trang nhận mã mở ở tab khác (sessionStorage trống) vẫn thấy đủ verifier và nơi quay lại', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    sessionStorage.clear();
    expect(takeZaloAttempt('s1')).toMatchObject({ verifier: 'v', to: '/quay-qua' });
  });

  it('bấm hai lần: lượt sau không đè lượt trước, trang nhận mã của lượt nào cũng khớp', () => {
    saveZaloAttempt({ ...base, state: 's1', verifier: 'v1' });
    saveZaloAttempt({ ...base, state: 's2', verifier: 'v2' });
    expect(takeZaloAttempt('s1')?.verifier).toBe('v1');
    expect(takeZaloAttempt('s2')?.verifier).toBe('v2');
  });

  it('mỗi lượt chỉ đổi mã một lần; lần sau chỉ còn dấu nơi quay lại, không còn verifier', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    takeZaloAttempt('s1');
    expect(takeZaloAttempt('s1')).toBeNull();
    expect(findZaloAttempt('s1')).toMatchObject({ used: true, to: '/quay-qua', verifier: '' });
  });

  it('state lạ, thiếu state hoặc quá hạn: không đổi mã (chống login CSRF)', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    expect(takeZaloAttempt('khac')).toBeNull();
    expect(takeZaloAttempt(null)).toBeNull();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + ZALO_ATTEMPT_TTL_MS + 1);
    expect(takeZaloAttempt('s1')).toBeNull();
    expect(pendingZaloLogin()).toBeNull();
  });

  it('dữ liệu hỏng trong storage không làm hỏng trang', () => {
    localStorage.setItem('tubu_zalo_attempts', '{"x":1}');
    expect(pendingZaloLogin()).toBeNull();
    localStorage.setItem('tubu_zalo_attempts', 'hỏng');
    expect(findZaloAttempt('s1')).toBeNull();
  });

  it('pendingZaloLogin: lượt đăng nhập mới nhất chưa về; bỏ qua lượt gắn Zalo của tài khoản Email', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    saveZaloAttempt({ ...base, state: 's2', link: 'u-mail' });
    expect(pendingZaloLogin()?.state).toBe('s1');
  });

  it('settle dọn mọi lượt dở, giữ dấu của lượt đã dùng', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    saveZaloAttempt({ ...base, state: 's2' });
    takeZaloAttempt('s2');
    settleZaloAttempts();
    expect(findZaloAttempt('s1')).toBeNull();
    expect(findZaloAttempt('s2')?.used).toBe(true);
    expect(pendingZaloLogin()).toBeNull();
  });

  it('Zalo báo lỗi rồi khách lùi lại bấm Cho phép: cùng state quay về vẫn đổi mã được, nhưng không còn là "lượt chưa về"', () => {
    saveZaloAttempt({ ...base, state: 's1' });
    settleZaloAttempts({ keep: true });
    expect(pendingZaloLogin()).toBeNull();
    expect(takeZaloAttempt('s1')).toMatchObject({ verifier: 'v', to: '/quay-qua' });
    expect(takeZaloAttempt('s1')).toBeNull();
  });

  it('localStorage bị chặn: dùng sessionStorage như trước', () => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (this === localStorage) throw new DOMException('blocked');
      real.call(this, k, v);
    });
    saveZaloAttempt({ ...base, state: 's1' });
    expect(takeZaloAttempt('s1')?.verifier).toBe('v');
  });
});
