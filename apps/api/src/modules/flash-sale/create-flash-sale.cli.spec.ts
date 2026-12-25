import 'reflect-metadata';
import { flashPriceOf, main, parseFlashSpec, planFlashSale, planUndo, renderFlashPlan, type FlashSpec } from './create-flash-sale.cli';

const NOW = new Date('2026-12-25T01:00:00Z');
const spec = (over: Partial<FlashSpec> = {}): FlashSpec => ({
  title: 'Giá sốc',
  startAt: 'now',
  endAt: '2026-12-31T23:59:00+07:00',
  discountPct: 15,
  items: [{ variationId: 'v1', standingPrice: 275_000, flashPrice: 233_000, quota: 8, perUserLimit: 2 }],
  ...over,
});

function db(over: { variation?: object; admins?: string[]; prizes?: object[]; held?: object[]; clash?: object[] } = {}) {
  return {
    variation: { findMany: async () => [{ id: 'v1', name: 'Hoa cam', retailPrice: 317_000, salePrice: 275_000, stock: 20, isActive: true, productId: 'p1', product: { name: 'Dầu gội', isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' }, ...over.variation }] },
    user: { findMany: async () => (over.admins ?? ['ad1']).map((id) => ({ id })) },
    wishlist: { findMany: async () => [] },
    flashSaleItem: { findMany: async () => over.clash ?? [] },
    seasonalEventPrize: { findMany: async () => over.prizes ?? [] },
    seasonalEventGiftClaim: { groupBy: async () => over.held ?? [] },
    systemConfig: { findUnique: async () => null, findMany: async () => [] },
  } as unknown as Parameters<typeof planFlashSale>[0];
}

describe('parseFlashSpec', () => {
  it('nhận tệp đúng; giá làm tròn xuống nghìn', () => {
    expect(flashPriceOf(275_000, 15)).toBe(233_000);
    expect(flashPriceOf(60_000, 15)).toBe(51_000);
    expect(parseFlashSpec(JSON.stringify(spec()))).toMatchObject({ ok: true });
  });

  it('chặn giá flash không đúng mức giảm, món trùng, giờ thiếu múi giờ và trường lạ', () => {
    const bad = {
      ...spec({ endAt: '2026-12-31T23:59:00', items: [{ ...spec().items[0]!, flashPrice: 23_300 }, spec().items[0]!] }),
      isActive: true,
    };
    const r = parseFlashSpec(JSON.stringify(bad));
    expect(r.ok).toBe(false);
    const text = r.ok ? '' : r.errors.join('\n');
    for (const part of ['Trường lạ ở gốc tệp: isActive', 'endAt', 'khác 233.000đ', 'xuất hiện hai lần']) expect(text).toContain(part);
  });
});

describe('planFlashSale', () => {
  it('kế hoạch sạch khi suất cộng quà còn phải trao vừa bằng tồn', async () => {
    const plan = await planFlashSale(db({ prizes: [{ variationId: 'v1', totalQuota: 10, claimedCount: 1 }], held: [{ variationId: 'v1', _count: { _all: 3 } }] }), spec(), { now: NOW });
    expect(plan.problems).toEqual([]);
    expect(plan.lines[0]).toMatchObject({ giftsToKeep: 12, stock: 20 });
    expect(renderFlashPlan(spec(), plan)).toContain('chừa 12 quà vòng quay');
  });

  it('dừng khi suất ăn vào quà vòng quay', async () => {
    const plan = await planFlashSale(db({ prizes: [{ variationId: 'v1', totalQuota: 13, claimedCount: 0 }] }), spec(), { now: NOW });
    expect(plan.problems.join()).toContain('8 suất + 13 quà vòng quay còn phải trao vượt tồn 20');
  });

  it('dừng khi giá đang bán khác giá chủ đã duyệt', async () => {
    const plan = await planFlashSale(db({ variation: { salePrice: 260_000 } }), spec(), { now: NOW });
    expect(plan.problems.join()).toContain('Cần duyệt lại món này');
  });

  it('chạy thử báo trước những gì lúc ghi sẽ từ chối: món đang tắt, đợt quá dài', async () => {
    const plan = await planFlashSale(db({ variation: { isActive: false } }), spec({ endAt: '2027-03-01T00:00:00+07:00' }), { now: NOW });
    expect(plan.problems.join('\n')).toContain('Đợt dài quá 31 ngày');
    expect(plan.problems).toHaveLength(2);
  });

  it('dừng khi món đã nằm trong đợt trùng giờ, hoặc không rõ quản trị viên đứng tên', async () => {
    const plan = await planFlashSale(db({ admins: ['a', 'b'], clash: [{ variationId: 'v1', flashSale: { id: 's0', title: 'Đợt cũ' } }] }), spec(), { now: NOW });
    expect(plan.adminId).toBeNull();
    expect(plan.problems.join('\n')).toContain('--admin-id=');
    expect(plan.problems.join('\n')).toContain('Đợt cũ');
  });
});

describe('planUndo', () => {
  const undoDb = (sale: object | null, made = true) =>
    ({ adminAuditLog: { findFirst: async () => (made ? { actorId: 'ad1' } : null) }, flashSale: { findUnique: async () => sale } }) as unknown as Parameters<typeof planUndo>[0];

  it('chưa bắt đầu và chưa bán thì xoá; đang chạy hoặc đã bán thì tắt', async () => {
    const later = new Date(NOW.getTime() + 60_000);
    expect((await planUndo(undoDb({ title: 'T', startAt: later, isActive: true, items: [{ soldCount: 0 }] }), 's1', NOW)).mode).toBe('DELETE');
    expect((await planUndo(undoDb({ title: 'T', startAt: later, isActive: true, items: [{ soldCount: 1 }] }), 's1', NOW)).mode).toBe('TURN_OFF');
    expect((await planUndo(undoDb({ title: 'T', startAt: NOW, isActive: true, items: [{ soldCount: 0 }] }), 's1', NOW)).mode).toBe('TURN_OFF');
    expect((await planUndo(undoDb({ title: 'T', startAt: NOW, isActive: false, items: [] }), 's1', NOW)).mode).toBe('ALREADY_OFF');
  });

  it('không đụng đợt do nhân viên tạo ở trang quản trị', async () => {
    await expect(planUndo(undoDb({ title: 'T', startAt: NOW, isActive: true, items: [] }, false), 's1', NOW)).rejects.toThrow('không do script này tạo');
  });
});

describe('main', () => {
  afterEach(() => {
    process.exitCode = undefined;
    jest.restoreAllMocks();
  });

  it('thiếu tệp, có cả tệp lẫn hoàn tác, hay cờ lạ thì chỉ in cách dùng', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const argv of [[], ['--file=a.json', '--undo=s1'], ['--file=a.json', '--force']]) {
      process.exitCode = undefined;
      await main(argv);
      expect(process.exitCode).toBe(2);
    }
    expect(err.mock.calls.every(([m]) => String(m).startsWith('Dùng:'))).toBe(true);
  });
});
