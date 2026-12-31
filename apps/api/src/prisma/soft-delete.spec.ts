import type { Prisma } from '@prisma/client';
import { hideDeletedOrders, INCLUDE_DELETED } from './soft-delete';

async function sent(params: Partial<Prisma.MiddlewareParams>) {
  let seen: Prisma.MiddlewareParams | undefined;
  const full = { dataPath: [], runInTransaction: false, args: undefined, action: 'findMany', model: 'Order', ...params } as Prisma.MiddlewareParams;
  await hideDeletedOrders(full, async (p) => {
    seen = p;
  });
  return seen?.args;
}

describe('hideDeletedOrders', () => {
  it.each(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy'] as const)('%s ẩn đơn đã xoá', async (action) => {
    expect((await sent({ action })).where).toEqual({ deletedAt: null });
    expect((await sent({ action, args: { where: { userId: 'u' } } })).where).toEqual({ userId: 'u', deletedAt: null });
  });

  it('INCLUDE_DELETED hay điều kiện deletedAt riêng được giữ nguyên', async () => {
    const all = await sent({ action: 'findFirst', args: { where: { code: 'c', ...INCLUDE_DELETED } } });
    expect(all.where.deletedAt).toBeUndefined();
    const only = await sent({ args: { where: { deletedAt: { not: null } } } });
    expect(only.where).toEqual({ deletedAt: { not: null } });
  });

  it('tra theo khoá duy nhất, ghi, và model khác không bị lọc', async () => {
    for (const action of ['findUnique', 'update', 'updateMany'] as const) {
      expect((await sent({ action, args: { where: { code: 'c' } } })).where).toEqual({ code: 'c' });
    }
    expect(await sent({ model: 'User', args: { where: { id: 'u' } } })).toEqual({ where: { id: 'u' } });
  });
});
