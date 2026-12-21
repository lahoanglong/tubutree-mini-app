import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockWheelUserOfOwner } from './event-wheel-tickets';

function fakeTx() {
  const keys: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async (_s: TemplateStringsArray, key: string) => {
      keys.push(key);
      return 1;
    }),
  } as unknown as Prisma.TransactionClient;
  return { tx, keys };
}

describe('lockWheelUserOfOwner', () => {
  it('khoá chủ hiện tại một lần khi chủ không đổi', async () => {
    const { tx, keys } = fakeTx();
    const read = jest.fn().mockResolvedValue('T');
    await expect(lockWheelUserOfOwner(tx, read)).resolves.toBe('T');
    expect(keys).toEqual(['event-wheel:user:T']);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('chủ đổi sau lần khoá đầu (gộp vừa commit): khoá thêm chủ mới rồi mới trả', async () => {
    const { tx, keys } = fakeTx();
    const read = jest.fn().mockResolvedValueOnce('G').mockResolvedValueOnce('T').mockResolvedValue('T');
    await expect(lockWheelUserOfOwner(tx, read)).resolves.toBe('T');
    expect(keys).toEqual(['event-wheel:user:G', 'event-wheel:user:T']);
  });

  it('dòng không có chủ hoặc đã mất: không khoá gì', async () => {
    const { tx, keys } = fakeTx();
    await expect(lockWheelUserOfOwner(tx, jest.fn().mockResolvedValue(null))).resolves.toBeNull();
    await expect(lockWheelUserOfOwner(tx, jest.fn().mockResolvedValue(undefined))).resolves.toBeNull();
    expect(keys).toEqual([]);
  });

  it('chủ cứ đổi mãi: dừng sau số lần giới hạn, báo đang bận', async () => {
    const { tx, keys } = fakeTx();
    let n = 0;
    const read = jest.fn(async () => `U${n++}`);
    await expect(lockWheelUserOfOwner(tx, read)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(keys).toHaveLength(4);
  });
});
