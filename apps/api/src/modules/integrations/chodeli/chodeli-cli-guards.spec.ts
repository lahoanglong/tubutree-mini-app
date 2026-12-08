import { applyHostGuard } from './chodeli-cli-guards';

describe('applyHostGuard', () => {
  it('máy local ghi được không cần xác nhận', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(applyHostGuard(`postgresql://u:p@${host}:5432/tubu`, undefined)).toEqual({ ok: true });
  });
  it('máy không phải local cần --confirm-host đúng tên máy', () => {
    const url = 'postgresql://u:p@db.prod.example.com:5432/tubu';
    expect(applyHostGuard(url, undefined)).toMatchObject({ ok: false, host: 'db.prod.example.com' });
    expect(applyHostGuard(url, 'db.other.example.com')).toMatchObject({ ok: false });
    expect(applyHostGuard(url, 'db.prod.example.com')).toEqual({ ok: true });
  });
  it('DATABASE_URL thiếu hoặc không đọc được thì từ chối ghi', () => {
    expect(applyHostGuard(undefined, 'x')).toMatchObject({ ok: false });
    expect(applyHostGuard('không phải url', 'x')).toMatchObject({ ok: false });
  });
  it('không in mật khẩu trong lý do từ chối', () => {
    const r = applyHostGuard('postgresql://u:SECRETPW@db.prod.example.com/tubu', undefined);
    expect(JSON.stringify(r)).not.toContain('SECRETPW');
  });
});
