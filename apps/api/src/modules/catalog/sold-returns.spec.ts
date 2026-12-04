import { returnedByVariation } from './sold-returns';

const since = new Date('2026-11-01T00:00:00Z');
const row = (id: string, variationId: string, quantity: number, deliveredAt: string | null) => ({
  id,
  variationId,
  quantity,
  deliveredAt: deliveredAt ? new Date(deliveredAt) : null,
});

describe('returnedByVariation', () => {
  it('cộng số lượng đã trả theo biến thể; chỉ tính vào cửa sổ 30 ngày khi đơn giao trong cửa sổ', () => {
    const r = returnedByVariation(
      [row('i1', 'v1', 5, '2026-11-20T00:00:00Z'), row('i2', 'v1', 4, '2026-09-01T00:00:00Z'), row('i3', 'v2', 2, null)],
      new Map([['i1', 2], ['i2', 1], ['i3', 1]]),
      since,
    );
    expect(Object.fromEntries(r.total)).toEqual({ v1: 3, v2: 1 });
    expect(Object.fromEntries(r.recent)).toEqual({ v1: 2 });
  });

  it('không trừ quá số lượng của dòng (dữ liệu trả lặp) và bỏ số âm/NaN/0', () => {
    const r = returnedByVariation(
      [row('i1', 'v1', 3, '2026-11-20T00:00:00Z'), row('i2', 'v2', 3, '2026-11-20T00:00:00Z'), row('i3', 'v3', 3, '2026-11-20T00:00:00Z')],
      new Map([['i1', 9], ['i2', -2], ['i3', Number.NaN]]),
      since,
    );
    expect(Object.fromEntries(r.total)).toEqual({ v1: 3 });
  });

  it('dòng không có trong danh sách trả thì bỏ qua', () => {
    expect(returnedByVariation([row('i1', 'v1', 3, null)], new Map(), since).total.size).toBe(0);
  });
});
