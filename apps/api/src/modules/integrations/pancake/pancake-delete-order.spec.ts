import { PancakeOrderService } from './pancake-order.service';

const deletedOrder = { id: 'o1', code: 'TBTEST1', deletedAt: new Date(), pancakeDeleteStatus: 'PENDING', pancakeOrderId: 'pk-1' };

function setup(opts: { order?: Record<string, unknown>; reads?: unknown[]; updateError?: Error } = {}) {
  const writes: Record<string, unknown>[] = [];
  const reads = [...(opts.reads ?? [{ status: 6 }, { status: 7 }])];
  const client = {
    isConfigured: () => true,
    getOrder: jest.fn(async () => reads.shift() ?? null),
    updateOrder: jest.fn(async () => {
      if (opts.updateError) throw opts.updateError;
      return { status: 7 };
    }),
  };
  const prisma = {
    order: {
      findUniqueOrThrow: jest.fn(async () => ({ ...deletedOrder, ...opts.order })),
      updateMany: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        writes.push(data);
        return { count: 1 };
      }),
    },
  };
  const run = (final = false) => PancakeOrderService.prototype.deleteOnPancake.call({ prisma, client } as never, 'o1', final);
  return { client, writes, run };
}

describe('deleteOnPancake', () => {
  it('PUT status 7 một lần, đọc lại thấy 7 mới ghi đã xoá', async () => {
    const t = setup();
    await t.run();
    expect(t.client.updateOrder).toHaveBeenCalledTimes(1);
    expect(t.client.updateOrder).toHaveBeenCalledWith('pk-1', { status: 7 });
    expect(t.writes).toEqual([{ pancakeDeleteStatus: 'DELETED', pancakeDeleteError: null }]);
  });

  it.each([[[{ status: 7 }]], [[null]]])('đơn Pancake đã xoá hoặc không còn (%j): không gửi lần hai', async (reads) => {
    const t = setup({ reads });
    await t.run();
    expect(t.client.updateOrder).not.toHaveBeenCalled();
    expect(t.writes).toEqual([{ pancakeDeleteStatus: 'DELETED', pancakeDeleteError: null }]);
  });

  it.each([2, 3, 4, 5, 15, 16])('Pancake đã giao vận chuyển (%i): không xoá', async (status) => {
    const t = setup({ reads: [{ status }] });
    await t.run();
    expect(t.client.updateOrder).not.toHaveBeenCalled();
    expect(t.writes[0]).toMatchObject({ pancakeDeleteStatus: 'FAILED' });
  });

  it('đơn Pancake đã ghi nhận tiền: không xoá, giữ lại dấu tiền', async () => {
    const t = setup({ reads: [{ status: 6, bank_payment: 50000 }] });
    await t.run();
    expect(t.client.updateOrder).not.toHaveBeenCalled();
    expect(t.writes[0]).toMatchObject({ pancakeDeleteStatus: 'FAILED' });
  });

  it('PUT êm mà đơn không đổi: ghi chưa xoá', async () => {
    const t = setup({ reads: [{ status: 6 }, { status: 6 }] });
    await t.run();
    expect(t.writes[0]).toMatchObject({ pancakeDeleteStatus: 'FAILED' });
  });

  it.each([
    [false, 'PENDING'],
    [true, 'FAILED'],
  ])('lỗi mạng (lượt cuối %s): ghi %s và ném để hàng đợi thử lại', async (final, status) => {
    const t = setup({ updateError: new Error('mất mạng') });
    await expect(t.run(final as boolean)).rejects.toThrow('mất mạng');
    expect(t.writes[0]).toMatchObject({ pancakeDeleteStatus: status });
  });

  it.each([{ deletedAt: null }, { pancakeDeleteStatus: 'DELETED' }])('đã khôi phục hoặc đã xong (%o): không gọi Pancake', async (order) => {
    const t = setup({ order });
    await t.run();
    expect(t.client.getOrder).not.toHaveBeenCalled();
    expect(t.writes).toEqual([]);
  });
});
