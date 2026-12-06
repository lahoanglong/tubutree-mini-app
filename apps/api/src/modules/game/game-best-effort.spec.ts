import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { bestEffort } from './game-best-effort';

describe('bestEffort (việc phụ của game)', () => {
  const logger = new Logger('t');
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(logger, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('thành công: trả giá trị, không log', async () => {
    await expect(bestEffort(logger, 'X', 'u1', Promise.resolve(7))).resolves.toBe(7);
    expect(warn).not.toHaveBeenCalled();
  });

  it('lỗi: không ném, trả undefined, đúng 1 dòng log có nhãn và userId', async () => {
    await expect(bestEffort(logger, 'Góp hồ cộng đồng', 'u1', Promise.reject(new Error('redis down')))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe('Góp hồ cộng đồng lỗi (user=u1): redis down');
  });

  it('lỗi Prisma kèm SĐT trong message: log không chứa số điện thoại', async () => {
    const err = new Prisma.PrismaClientValidationError('Invalid `prisma.gameProfile.update()` invocation: Argument `phone`: 0912345678 is not valid', { clientVersion: 'x' });
    await bestEffort(logger, 'Sưu tập', 'u1', Promise.reject(err));
    expect(String(warn.mock.calls[0]![0])).not.toContain('0912345678');
    expect(String(warn.mock.calls[0]![0])).toContain('user=u1');
  });
});
