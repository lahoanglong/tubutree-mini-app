import { CartService } from './cart.service';

type Row = { userId: string; couponCode: string | null; couponSource: string | null };
type Cond = { couponSource?: string | null | { not: string }; couponCode?: { not: null } | string | null; OR?: Cond[]; userId?: string };

/** Giả lập cột `carts` đủ cho các điều kiện removeCoupon dùng, kể cả luật SQL: `<> 'OFF'` không khớp NULL. */
function matches(row: Row, w: Cond): boolean {
  if (w.OR && !w.OR.some((c) => matches(row, c))) return false;
  if ('couponSource' in w) {
    const v = w.couponSource;
    if (v !== null && typeof v === 'object') {
      if (row.couponSource === null || row.couponSource === v.not) return false;
    } else if (row.couponSource !== v) return false;
  }
  if ('couponCode' in w && w.couponCode !== null && typeof w.couponCode === 'object' && row.couponCode === null) return false;
  return true;
}

function build(row: Row) {
  const prisma = {
    cart: {
      updateMany: jest.fn(async ({ where, data }: { where: Cond; data: Partial<Row> }) => {
        if (!matches(row, where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
  };
  const svc = new CartService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  jest.spyOn(svc, 'getCart').mockResolvedValue({} as never);
  return svc;
}

describe('removeCoupon: gỡ mã tự áp thì không bị áp lại', () => {
  it.each(['AUTO', 'MEMBER_AUTO'])('mã %s: gỡ xong nguồn là OFF và mã rỗng', async (source) => {
    const row: Row = { userId: 'u1', couponCode: 'TUBU10', couponSource: source };
    await build(row).removeCoupon('u1');
    expect(row).toEqual({ userId: 'u1', couponCode: null, couponSource: 'OFF' });
  });

  it('mã khách tự chọn (nguồn NULL): gỡ xong nguồn vẫn NULL, không thành OFF', async () => {
    const row: Row = { userId: 'u1', couponCode: 'TAYCHON', couponSource: null };
    await build(row).removeCoupon('u1');
    expect(row).toEqual({ userId: 'u1', couponCode: null, couponSource: null });
  });

  it('nguồn OFF còn mã (trạng thái cũ): bỏ mã, giữ OFF', async () => {
    const row: Row = { userId: 'u1', couponCode: 'CU', couponSource: 'OFF' };
    await build(row).removeCoupon('u1');
    expect(row).toEqual({ userId: 'u1', couponCode: null, couponSource: 'OFF' });
  });
});
