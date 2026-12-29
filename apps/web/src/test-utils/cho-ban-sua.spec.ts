import { describe, expect, it } from 'vitest';
import { choBanSua } from './cho-ban-sua';

const fail = (message: string) => () => {
  throw new Error(message);
};

describe('choBanSua', () => {
  it('đỏ đúng lỗi đã biết thì cho qua, kể cả khi lời báo có mã màu', async () => {
    await expect(choBanSua('fix/x', /thò 34px/, fail('chữ \u001b[31mthò \u001b[39m34px'))).resolves.toBe(false);
  });

  it('đỏ vì lý do khác thì ném lại nguyên lỗi', async () => {
    await expect(choBanSua('fix/x', /thò 34px/, fail('Timeout'))).rejects.toThrow('Timeout');
  });

  it('bản sửa đã vào thì đòi gỡ dấu, nêu tên nhánh', async () => {
    await expect(choBanSua('fix/x', /thò/, () => undefined)).rejects.toThrow(/fix\/x đã có: gỡ choBanSua/);
  });
});
