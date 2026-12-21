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
  function setup(opts: {
    current?: { basePrice?: number; salePrice?: number | null; [k: string]: unknown };
    variations?: { retailPrice: number; salePrice: number | null }[];
    pool?: object[];
    bought?: string[];
    categoryIds?: string[];
    storefront?: { id: string; slug: string } | null;
  }) {
    const findMany = jest.fn().mockResolvedValue([]);
    const variations = opts.variations ?? [{ retailPrice: opts.current?.basePrice ?? 50_000, salePrice: opts.current?.salePrice ?? null }];
    const prisma: any = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'self', categoryIds: opts.categoryIds ?? ['cat1'], storefront: opts.storefront ?? null, variations }),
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

  it('món mua chung khác kiện hay quá trần món kèm không giữ chỗ: vẫn bù đủ chỗ cho hàng "Mua kèm"', async () => {
    const { svc, findMany } = setup({ bought: ['m1', 'm2', 'm3', 'm4', 'big1', 'big2'], pool: [card('f1'), card('f2'), card('f3')] });
    svc.boughtTogetherCards = jest.fn((list: string[]) =>
      Promise.resolve(list.map((id) => (id.startsWith('m') ? card(id, { fulfiller: { kind: 'MERCHANT', name: 'Chợ Deli' } }) : card(id, { basePrice: 150_000 })))),
    );
    const out = await svc.boughtTogether('s', true);
    expect(findMany).toHaveBeenCalled();
    expect(ids(out)).toEqual(['m1', 'm2', 'm3', 'm4', 'big1', 'big2', 'f1', 'f2', 'f3']);
  });

  it('món bù quá trần món kèm (60% giá món đang xem, sàn 60.000đ) bị bỏ trước khi xếp', async () => {
    const { svc } = setup({ current: { basePrice: 50_000 }, pool: [card('dear', { basePrice: 150_000 }), card('edge', { basePrice: 60_000 }), card('ok', { basePrice: 20_000 })] });
    expect(ids(await svc.boughtTogether('s', true))).toEqual(['edge', 'ok']);
  });

  it('trần món kèm theo phân loại đắt nhất của món đang xem, như app (fbtAnchorPrice): thẻ đại diện 80k, phân loại 200k thì món 99k vẫn được bù', async () => {
    const { svc } = setup({
      current: { basePrice: 80_000 },
      variations: [{ retailPrice: 80_000, salePrice: null }, { retailPrice: 200_000, salePrice: null }],
      pool: [card('refill', { basePrice: 99_000 }), card('dear', { basePrice: 130_000 })],
    });
    expect(ids(await svc.boughtTogether('s', true))).toEqual(['refill']);
  });

  it('món mua chung hết hàng không giữ chỗ (app bỏ món hết hàng)', async () => {
    const { svc, findMany } = setup({ bought: ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'], pool: [card('f1')] });
    svc.boughtTogetherCards = jest.fn((list: string[]) => Promise.resolve(list.map((id) => card(id, { inStock: false }))));
    const out = await svc.boughtTogether('s', true);
    expect(findMany).toHaveBeenCalled();
    expect(ids(out)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'f1']);
  });

  it('đã đủ 6 món mua chung: không truy vấn bù', async () => {
    const { svc, findMany } = setup({ bought: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'] });
    expect(await svc.boughtTogether('s', true)).toHaveLength(6);
    expect(findMany).not.toHaveBeenCalled();
  });

  describe('món đang xem của gian hàng tự giao (Thực phẩm, Hoa): bù bằng hàng cùng gian hàng, cùng kiện', () => {
    const hoa = { kind: 'MERCHANT', name: 'Tiệm Hoa', freeShipFrom: 300_000 };
    const shop = (id: string, over: object = {}) => card(id, { fulfiller: hoa, ...over });

    it('chỉ truy vấn hàng của đúng gian hàng đó (không lọc danh mục: thiệp, bình đi cùng bó hoa), không áp loại trừ khu', async () => {
      const { svc, findMany } = setup({ current: { fulfiller: hoa }, storefront: { id: 'sf-hoa', slug: 'tiem-hoa' }, pool: [shop('f1'), shop('f2')] });
      svc.zoneExcluded.mockResolvedValue(['sf-hoa']);
      const out = await svc.boughtTogether('s', true);
      expect(ids(out)).toEqual(['f1', 'f2']);
      expect(out.every((c: any) => c.fill === true)).toBe(true);
      const where = findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({ storefrontId: 'sf-hoa', fulfilment: 'MERCHANT' }));
      expect(where.categoryIds).toBeUndefined();
      expect(JSON.stringify(where)).not.toContain('"sf-hoa"]');
      expect(svc.withoutClosedZones).toHaveBeenCalled();
    });

    it('bỏ món hết hàng, món Tubu giao và món của gian hàng khác', async () => {
      const { svc } = setup({
        current: { fulfiller: hoa },
        storefront: { id: 'sf-hoa', slug: 'tiem-hoa' },
        pool: [shop('out', { inStock: false }), card('tubu'), shop('other', { fulfiller: { ...hoa, name: 'Tiệm khác' } }), shop('ok')],
      });
      expect(ids(await svc.boughtTogether('s', true))).toEqual(['ok']);
    });

    it('xếp theo mốc miễn phí giao của gian hàng: món rẻ nhất chạm mốc lên đầu', async () => {
      const { svc } = setup({
        current: { fulfiller: hoa, basePrice: 250_000 },
        storefront: { id: 'sf-hoa', slug: 'tiem-hoa' },
        pool: [shop('a', { basePrice: 20_000 }), shop('b', { basePrice: 80_000 }), shop('c', { basePrice: 55_000 })],
      });
      expect(ids(await svc.boughtTogether('s', true))).toEqual(['c', 'a', 'b']);
    });

    it('không cần danh mục; không biết gian hàng hay gian hàng đang nghỉ: không bù', async () => {
      const noCat = setup({ current: { fulfiller: hoa }, categoryIds: [], storefront: { id: 'sf-hoa', slug: 'tiem-hoa' }, pool: [shop('f1')] });
      expect(ids(await noCat.svc.boughtTogether('s', true))).toEqual(['f1']);
      const noStore = setup({ current: { fulfiller: hoa }, storefront: null, pool: [shop('f1')] });
      expect(await noStore.svc.boughtTogether('s', true)).toEqual([]);
      expect(noStore.findMany).not.toHaveBeenCalled();
      const paused = setup({ current: { fulfiller: { kind: 'UNAVAILABLE', name: 'Tiệm Hoa' } }, storefront: { id: 'sf-hoa', slug: 'tiem-hoa' }, pool: [shop('f1')] });
      expect(await paused.svc.boughtTogether('s', true)).toEqual([]);
      expect(paused.findMany).not.toHaveBeenCalled();
    });
  });

  it('món đang xem không có danh mục: không bù', async () => {
    const { svc, findMany } = setup({ categoryIds: [], pool: [card('f1')] });
    expect(await svc.boughtTogether('s', true)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
