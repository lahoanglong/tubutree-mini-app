import { describe, expect, it } from 'vitest';
import { memberCardErrorText } from './member-card-error';

describe('memberCardErrorText', () => {
  it('có lý do: nói kèm lý do', () => {
    expect(memberCardErrorText('Máy chủ đang bận')).toBe('Chưa tải được mã thành viên: Máy chủ đang bận');
  });
  it('không có lý do (null, undefined, rỗng, chỉ khoảng trắng): câu đủ ý, không treo dấu hai chấm', () => {
    for (const r of [null, undefined, '', '   ']) {
      const t = memberCardErrorText(r);
      expect(t).toBe('Chưa tải được mã thành viên.');
      expect(t).not.toMatch(/:\s*$/);
    }
  });
});
