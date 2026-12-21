import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MerchOrderQuery, SaveMerchOrderDto } from './dto/merch-shelf.dto';
import { orderVersion, planReorder, type VersionedOrderRow } from './merch-order';

describe('DTO xếp thứ tự', () => {
  const errs = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body))).map((e) => e.property);

  it('chỉ nhận hai loại; tối đa 40 id; mỗi id ≤ 64 ký tự, không rỗng', async () => {
    expect(await errs(MerchOrderQuery, { kind: 'home_banners' })).toEqual([]);
    expect(await errs(MerchOrderQuery, { kind: 'category:son' })).toEqual(['kind']);
    const ok = { kind: 'home_combos', version: 'v', ids: Array.from({ length: 40 }, (_, i) => `b${i}`) };
    expect(await errs(SaveMerchOrderDto, ok)).toEqual([]);
    expect(await errs(SaveMerchOrderDto, { ...ok, ids: [...ok.ids, 'b40'] })).toEqual(['ids']);
    expect(await errs(SaveMerchOrderDto, { ...ok, ids: ['x'.repeat(65)] })).toEqual(['ids']);
    expect(await errs(SaveMerchOrderDto, { ...ok, ids: [''] })).toEqual(['ids']);
    expect(await errs(SaveMerchOrderDto, { ...ok, version: '' })).toEqual(['version']);
  });
});

const row = (id: string, sortOrder: number, over: Partial<VersionedOrderRow> = {}): VersionedOrderRow => ({
  id,
  sortOrder,
  startAt: new Date('2026-12-20T00:00:00Z'),
  endAt: new Date('2027-01-05T00:00:00Z'),
  isActive: true,
  updatedAt: new Date('2026-12-20T01:00:00Z'),
  ...over,
});

describe('planReorder', () => {
  const current = [row('a', 0), row('b', 0), row('c', 5)];

  it('mục ở vị trí i nhận sortOrder i; chỉ trả mục đổi giá trị', () => {
    expect(planReorder(current, ['c', 'a', 'b'])).toEqual({
      ok: true,
      updates: [
        { id: 'c', sortOrder: 0 },
        { id: 'a', sortOrder: 1 },
        { id: 'b', sortOrder: 2 },
      ],
    });
    expect(planReorder([row('a', 0), row('b', 1)], ['a', 'b'])).toEqual({ ok: true, updates: [] });
  });

  it('id lặp: DUPLICATE', () => {
    expect(planReorder(current, ['a', 'a', 'b'])).toEqual({ ok: false, reason: 'DUPLICATE' });
  });

  it('thiếu, thừa hay lạ id so với danh sách đang có: SET_CHANGED (không xếp nửa vời)', () => {
    expect(planReorder(current, ['a', 'b'])).toEqual({ ok: false, reason: 'SET_CHANGED' });
    expect(planReorder(current, ['a', 'b', 'c', 'd'])).toEqual({ ok: false, reason: 'SET_CHANGED' });
    expect(planReorder(current, ['a', 'b', 'x'])).toEqual({ ok: false, reason: 'SET_CHANGED' });
  });
});

describe('orderVersion', () => {
  const base = [row('a', 0), row('b', 1)];

  it('cùng dữ liệu thì cùng dấu', () => {
    expect(orderVersion(base)).toBe(orderVersion([row('a', 0), row('b', 1)]));
  });

  it('đổi thứ tự, sortOrder, khung giờ, bật/tắt hay updatedAt thì dấu đổi', () => {
    const v = orderVersion(base);
    expect(orderVersion([row('b', 1), row('a', 0)])).not.toBe(v);
    expect(orderVersion([row('a', 0), row('b', 2)])).not.toBe(v);
    expect(orderVersion([row('a', 0), row('b', 1, { endAt: new Date('2027-02-01T00:00:00Z') })])).not.toBe(v);
    expect(orderVersion([row('a', 0), row('b', 1, { updatedAt: new Date('2026-12-21T00:00:00Z') })])).not.toBe(v);
    expect(orderVersion([row('a', 0)])).not.toBe(v);
  });
});
