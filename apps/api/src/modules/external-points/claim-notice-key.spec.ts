import { claimNoticeKey } from './claim-notice-key';

describe('claimNoticeKey', () => {
  const T1 = new Date('2026-12-01T03:00:00.000Z');
  const T2 = new Date('2026-12-04T03:00:00.000Z');
  it('cùng claim cùng chu kỳ: cùng khoá; chu kỳ khác (mở lại): khoá khác', () => {
    expect(claimNoticeKey('ext-void', 'c1', T1)).toBe(claimNoticeKey('ext-void', 'c1', new Date(T1)));
    expect(claimNoticeKey('ext-void', 'c1', T1)).not.toBe(claimNoticeKey('ext-void', 'c1', T2));
  });
  it('khác claim hoặc khác loại tin: khoá khác', () => {
    expect(claimNoticeKey('ext-void', 'c1', T1)).not.toBe(claimNoticeKey('ext-void', 'c2', T1));
    expect(claimNoticeKey('ext-void', 'c1', T1)).not.toBe(claimNoticeKey('ext-reverse', 'c1', T1));
  });
  it('dạng khoá ổn định', () => {
    expect(claimNoticeKey('ext-pending', 'c1', T1)).toBe(`ext-pending:c1:${T1.getTime()}`);
  });
});
