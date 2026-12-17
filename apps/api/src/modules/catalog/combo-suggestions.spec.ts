import { CatalogService } from './catalog.service';
import { rankComboFillers } from './combo-suggestions';

const p = (id: string, basePrice: number, salePrice: number | null = null) => ({ id, basePrice, salePrice });
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('rankComboFillers', () => {
  const pool = [p('a', 30_000), p('b', 180_000), p('c', 140_000), p('d', 50_000)];

  it.each([
    ['món rẻ nhất chạm ngưỡng lên đầu, còn lại giữ thứ tự', p('x', 65_000), 199_000, ['c', 'a', 'b', 'd']],
    ['vừa khít ngưỡng cũng tính là chạm', p('x', 59_000), 199_000, ['c', 'a', 'b', 'd']],
    ['thiếu 1 đồng thì lấy món kế trên', p('x', 58_999), 199_000, ['b', 'a', 'c', 'd']],
    ['tính theo giá bán khi có giảm', p('x', 190_000, 160_000), 199_000, ['d', 'a', 'b', 'c']],
    ['món đang xem đã đủ ngưỡng', p('x', 250_000), 199_000, ['a', 'b', 'c', 'd']],
    ['ngưỡng tắt', p('x', 65_000), 0, ['a', 'b', 'c', 'd']],
    ['không món nào chạm được', p('x', 1_000), 999_000, ['a', 'b', 'c', 'd']],
  ])('%s', (_name, current, threshold, expected) => {
    expect(ids(rankComboFillers(pool, current, threshold))).toEqual(expected);
  });
});

describe('CatalogService.boughtTogether(fill)', () => {
  const card = (id: string, over: object = {}) => ({ id, basePrice: 50_000, salePrice: null, inStock: true, fulfiller: { kind: 'TUBU' }, ...over });
  function setup(opts: { current?: object; pool?: object[]; bought?: string[]; categoryIds?: string[] }) {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma: any = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'self', categoryIds: opts.categoryIds ?? ['cat1'], storefront: null }),
        findMany,
      },
      $queryRaw: jest.fn().mockResolvedValue((opts.bought ?? []).map((productId) => ({ productId }))),
    };
    const svc: any = new CatalogService(prisma);
    svc.assertPubliclyOpen = jest.fn();
    svc.withoutClosedZones = jest.fn((w: unknown) => Promise.resolve(w));
    svc.zoneExcluded = jest.fn().mockResolvedValue([]);
    svc.boughtTogetherCards = jest.fn((list: string[]) => Promise.resolve(list.map((id) => card(id))));
    svc.cardsByIds = jest.fn().mockResolvedValue([card('self', opts.current ?? {})]);
    svc.toCards = jest.fn().mockResolvedValue(opts.pool ?? []);
    return { svc, findMany };
  }

  it('không xin fill: chỉ món mua chung thật, không truy vấn bù', async () => {
    const { svc, findMany } = setup({ bought: ['b1'] });
    expect(ids(await svc.boughtTogether('s'))).toEqual(['b1']);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('món mua chung đứng trước, món bù đứng sau và gắn fill', async () => {
    const { svc, findMany } = setup({ bought: ['b1'], pool: [card('f1'), card('f2')] });
    const out = await svc.boughtTogether('s', true);
    expect(ids(out)).toEqual(['b1', 'f1', 'f2']);
    expect(out.map((c: any) => c.fill ?? false)).toEqual([false, true, true]);
    expect(findMany.mock.calls[0][0].where.AND[0]).toEqual(expect.objectContaining({ categoryIds: { hasSome: ['cat1'] } }));
  });

  it('món bù loại hàng thuộc khu riêng, như danh mục chung', async () => {
    const { svc, findMany } = setup({ pool: [card('f1')] });
    svc.zoneExcluded.mockResolvedValue(['khu-thuc-pham']);
    await svc.boughtTogether('s', true);
    expect(JSON.stringify(findMany.mock.calls[0][0].where.AND[1])).toContain('khu-thuc-pham');
  });

  it('bỏ món bù hết hàng và món gian hàng tự giao', async () => {
    const { svc } = setup({ pool: [card('out', { inStock: false }), card('shop', { fulfiller: { kind: 'MERCHANT' } }), card('ok')] });
    expect(ids(await svc.boughtTogether('s', true))).toEqual(['ok']);
  });

  it('tổng không quá 6 món', async () => {
    const { svc } = setup({ bought: ['b1', 'b2', 'b3', 'b4', 'b5'], pool: [card('f1'), card('f2'), card('f3')] });
    expect(ids(await svc.boughtTogether('s', true))).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'f1']);
  });

  it('đã đủ 6 món mua chung: không truy vấn bù', async () => {
    const { svc, findMany } = setup({ bought: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'] });
    expect(await svc.boughtTogether('s', true)).toHaveLength(6);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('món đang xem của gian hàng tự giao: không bù', async () => {
    const { svc, findMany } = setup({ current: { fulfiller: { kind: 'MERCHANT' } }, pool: [card('f1')] });
    expect(await svc.boughtTogether('s', true)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('món đang xem không có danh mục: không bù', async () => {
    const { svc, findMany } = setup({ categoryIds: [], pool: [card('f1')] });
    expect(await svc.boughtTogether('s', true)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
