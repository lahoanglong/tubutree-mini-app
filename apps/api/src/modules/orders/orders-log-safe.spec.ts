import { Prisma } from '@prisma/client';
import { announceDeletedAccountRefund } from './refund-queue';

const PHONE = '0912345678';
const leak = () =>
  new Prisma.PrismaClientKnownRequestError(`Raw query failed. DETAIL: Key (phone)=(${PHONE}) already exists.`, {
    code: 'P2010',
    clientVersion: 'test',
    meta: { modelName: 'User' },
  });

describe('log lỗi ở luồng tiền/đơn không để lộ giá trị cột (P-T-305)', () => {
  it('refund-queue: báo admin khoản hoàn lỗi bằng lỗi Prisma có SĐT → log warn không chứa SĐT, vẫn nêu mã đơn và mã lỗi', async () => {
    const warn = jest.fn();
    const prisma = { user: { findMany: jest.fn().mockRejectedValue(leak()) } } as never;
    await announceDeletedAccountRefund({ prisma, notifications: { notify: jest.fn() } as never, logger: { warn } }, { orderCode: 'TB100', amount: 300_000 });
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('Không báo được admin khoản hoàn đơn TB100');
    expect(logged).toContain('P2010');
    expect(logged).not.toContain(PHONE);
  });

  it('refund-queue: lỗi thường vẫn giữ message để gỡ lỗi', async () => {
    const warn = jest.fn();
    const prisma = { user: { findMany: jest.fn().mockRejectedValue(new Error('redis timeout')) } } as never;
    await announceDeletedAccountRefund({ prisma, notifications: { notify: jest.fn() } as never, logger: { warn } }, { orderCode: 'TB100', amount: 300_000 });
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('redis timeout');
  });
});
