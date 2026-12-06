import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { logAndSwallow } from './log-and-swallow';

describe('logAndSwallow', () => {
  const logger = new Logger('t');
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(logger, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('thành công: trả giá trị, không log', async () => {
    await expect(logAndSwallow(logger, 'X', 'id=1', Promise.resolve(5))).resolves.toBe(5);
    expect(warn).not.toHaveBeenCalled();
  });

  it('lỗi: trả fallback (hoặc undefined), không ném, đúng 1 dòng log có nhãn và ngữ cảnh', async () => {
    await expect(logAndSwallow(logger, 'Tra sản phẩm', 'product=p1', Promise.reject(new Error('boom')), null)).resolves.toBeNull();
    await expect(logAndSwallow(logger, 'Tra sản phẩm', 'product=p1', Promise.reject(new Error('boom')))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]![0]).toBe('Tra sản phẩm lỗi (product=p1): boom');
  });

  it('lỗi Prisma kèm SĐT: log không chứa số điện thoại', async () => {
    const err = new Prisma.PrismaClientValidationError('Invalid `prisma.user.update()` invocation: Argument `phone`: 0912345678', { clientVersion: 'x' });
    await logAndSwallow(logger, 'Ghi', 'u=1', Promise.reject(err));
    expect(String(warn.mock.calls[0]![0])).not.toContain('0912345678');
  });

  it('việc phụ của game (đã gộp từ bestEffort): ngữ cảnh user=<id>, đúng chuỗi log cũ', async () => {
    await expect(logAndSwallow(logger, 'Góp hồ cộng đồng', 'user=u1', Promise.reject(new Error('redis down')))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe('Góp hồ cộng đồng lỗi (user=u1): redis down');
  });
});
