import { BadRequestException } from '@nestjs/common';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { XMAS_2026_COUPONS, XMAS_2026_GIFTS, XMAS_2026_SLUG } from './event-wheel-preset-xmas-2026';

jest.mock('./event-wheel-audit', () => jest.requireActual('./event-wheel-audit.fixtures').auditPassthrough());

const GIFT_SLUGS = [
  'nuoc-rua-chen-fuwa3e-100ml-c1337b',
  'nuoc-ngam-rua-thuc-pham-fuwa3e-100ml-8b4cd8',
  'mixed-nuts-granola-tui-tien-loi-hat-dinh-duong-nuong-moc-ddfea1',
];

function harness(opts: { existing?: object | null; stock?: Record<string, number>; missing?: string[]; coupons?: { id: string; code: string; type: string; value: number; minOrder: number | null }[]; held?: number } = {}) {
  const stock = opts.stock ?? { [GIFT_SLUGS[0]!]: 500, [GIFT_SLUGS[1]!]: 500, [GIFT_SLUGS[2]!]: 500 };
  const variations = GIFT_SLUGS.filter((s) => !opts.missing?.includes(s)).map((slug, i) => ({ id: `v${i}`, productId: `pr${i}`, stock: stock[slug] ?? 0, product: { slug } }));
  const createdCoupons: any[] = [];
  const createEvent = jest.fn(async ({ data }: any) => ({ id: 'e1', ...data }));
  const tx: any = {
    coupon: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `c-${data.code}`, ...data };
        createdCoupons.push(row);
        return row;
      }),
    },
    seasonalEvent: { create: createEvent },
  };
  const prisma: any = {
    seasonalEvent: { findUnique: jest.fn(async () => opts.existing ?? null) },
    variation: { findMany: jest.fn(async () => variations) },
    seasonalEventGiftClaim: { count: jest.fn(async () => opts.held ?? 0) },
    coupon: { findMany: jest.fn(async () => opts.coupons ?? []) },
    $transaction: async (fn: (t: any) => Promise<unknown>) => fn(tx),
  };
  return { svc: new EventWheelAdminService(prisma), prisma, tx, createEvent, createdCoupons };
}

describe('preset xmas-2026 (chủ chốt 20/12 ~11:00)', () => {
  it('tạo sự kiện TẮT, slug riêng, 22/12 00:00 đến 01/01 00:00 giờ VN, freeship 199.000đ, quà 7 ngày, 1 quà/SĐT, trần 5.000.000 tổng và 20.000/khách, chỉ Rương Bạc ở mốc 3', async () => {
    const h = harness();
    const out = await h.svc.presetXmas2026('ad1');
    expect(out.created).toBe(true);
    const data = h.createEvent.mock.calls[0]![0].data;
    expect(data).toMatchObject({ slug: XMAS_2026_SLUG, themeKey: 'christmas', isActive: false, freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1 });
    expect(XMAS_2026_SLUG).not.toBe('christmas-2026');
    expect(data.startsAt.toISOString()).toBe('2026-12-21T17:00:00.000Z');
    // v2 (chủ 20/12 ~13:45): quay tới hết 27/12 giờ VN.
    expect(data.endsAt.toISOString()).toBe('2026-12-27T16:59:59.000Z');
    expect(data.configJson).toMatchObject({ milestones: [3], pointsTotalCap: 5_000_000, pointsPerUserCap: 20_000 });
  });

  it('v2: chia quà theo ngày mở dần theo giờ; ngưỡng hạng mặc định 3 đơn/180 ngày hoặc 1.000.000đ', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    const cfg = h.createEvent.mock.calls[0]![0].data.configJson;
    expect(cfg.dailyPacing).toBe(true);
    expect(cfg.requireZalo).toBe(true);
    expect(cfg.tiers).toEqual({ loyalOrders: 3, loyalWindowDays: 180, loyalSpendVnd: 1_000_000 });
    expect(cfg.rules[0]).toMatch(/22\/12 đến hết 27\/12\/2026/);
  });

  it('v2: mỗi giải có trọng số theo hạng, mỗi hạng tổng 100 (cùng tỉ lệ trúng); khách mới ít quà hiện vật hơn, thân thiết nhiều hơn; quà gắn sản phẩm', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    const wheel = (h.createEvent.mock.calls[0]![0].data.prizes.create as any[]).filter((p) => !p.isMilestoneReward);
    for (const t of ['new', 'buyer', 'loyal']) expect(wheel.reduce((s, p) => s + p.tierWeights[t], 0)).toBe(100);
    const physical = (t: string) => wheel.filter((p) => p.type === 'PHYSICAL_GIFT').reduce((s, p) => s + p.tierWeights[t], 0);
    expect(physical('new')).toBeLessThan(physical('buyer'));
    expect(physical('buyer')).toBeLessThan(physical('loyal'));
    expect(wheel.filter((p) => p.type === 'PHYSICAL_GIFT').map((p) => p.productId)).toEqual(['pr0', 'pr1', 'pr2']);
  });

  it('bộ giải phần 1: 8 ô tổng trọng số 100, không có "Thêm 1 lượt"; 3 quà hiện vật 100/60/20 suất; Rương Bạc = mã 15.000đ cho đơn từ 199.000đ', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    const prizes = h.createEvent.mock.calls[0]![0].data.prizes.create as any[];
    const wheel = prizes.filter((p) => !p.isMilestoneReward);
    expect(wheel).toHaveLength(8);
    expect(wheel.reduce((s, p) => s + p.weight, 0)).toBe(100);
    expect(prizes.some((p) => p.type === 'EXTRA_SPIN')).toBe(false);
    expect(wheel.filter((p) => p.type === 'PHYSICAL_GIFT').map((p) => [p.variationId, p.weight, p.totalQuota, p.isActive])).toEqual([
      ['v0', 4, 100, true],
      ['v1', 2, 60, true],
      ['v2', 1, 20, true],
    ]);
    expect(wheel.filter((p) => p.type === 'POINTS').map((p) => [p.pointsAmount, p.weight])).toEqual([
      [2000, 33],
      [5000, 10],
    ]);
    const vouchers = wheel.filter((p) => p.type === 'VOUCHER');
    expect(vouchers.map((p) => [p.label, p.weight, p.totalQuota ?? null])).toEqual([
      ['Giảm 10.000đ', 25, null],
      ['Giảm 30.000đ', 10, null],
      ['Miễn phí giao hàng', 15, null],
    ]);
    const chest = prizes.filter((p) => p.isMilestoneReward);
    expect(chest).toHaveLength(1);
    expect(chest[0]).toMatchObject({ type: 'VOUCHER', milestoneAt: 3, label: 'Rương Bạc: Giảm 15.000đ' });
    const chestTpl = h.createdCoupons.find((c) => c.id === chest[0].couponId);
    expect(chestTpl).toMatchObject({ type: 'AMOUNT', value: 15_000, minOrder: 199_000 });
    expect(XMAS_2026_GIFTS.map((g) => g.productSlug)).toEqual(GIFT_SLUGS);
  });

  it('mã mẫu thiếu thì tạo ở trạng thái TẮT (không ai dùng thẳng được), chỉ để vòng quay chép điều kiện', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    expect(h.createdCoupons.map((c) => [c.type, c.value, c.minOrder])).toEqual([
      ['AMOUNT', 10_000, 99_000],
      ['AMOUNT', 30_000, 299_000],
      ['FREESHIP', 0, 99_000],
      ['AMOUNT', 15_000, 199_000],
    ]);
    expect(h.createdCoupons.every((c) => c.isActive === false && c.listed !== true && c.scope !== 'PUBLIC')).toBe(true);
  });

  it('mã mẫu đã có thì dùng lại, không tạo trùng; lệch điều kiện thì báo trong cảnh báo', async () => {
    const tpl = XMAS_2026_COUPONS[0]!;
    const h = harness({ coupons: [{ id: 'old', code: tpl.code, type: 'AMOUNT', value: 12_000, minOrder: 99_000 }] });
    const out = await h.svc.presetXmas2026('ad1');
    expect(h.createdCoupons.map((c) => c.code)).not.toContain(tpl.code);
    const prizes = h.createEvent.mock.calls[0]![0].data.prizes.create as any[];
    expect(prizes.find((p) => p.label === 'Giảm 10.000đ').couponId).toBe('old');
    expect(out.warnings.join(' ')).toContain(tpl.code);
  });

  it('chỉ giữ nhiệm vụ "Lượt quay chào mừng" 3 lượt; follow và đơn 199k +2 lượt TẮT (không xoá)', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    const missions = h.createEvent.mock.calls[0]![0].data.missions.create as any[];
    expect(missions.filter((m) => m.isActive).map((m) => [m.code, m.ticketsReward])).toEqual([['LOGIN_BONUS', 3]]);
    expect(missions.find((m) => m.code === 'ORDER_199K')).toMatchObject({ isActive: false });
    expect(missions.filter((m) => m.code.startsWith('FOLLOW_')).length).toBe(15);
  });

  it('tiêu đề và thể lệ lấy theo phần 2f', async () => {
    const h = harness();
    await h.svc.presetXmas2026('ad1');
    const data = h.createEvent.mock.calls[0]![0].data;
    expect(data.title).toBe('Vòng quay Giáng sinh Xanh 2026');
    expect(data.configJson.rules).toEqual([
      'Đăng nhập bằng Zalo để nhận 3 lượt quay, không cần số điện thoại. Chương trình từ 22/12 đến hết 27/12/2026.',
      'Mỗi tài khoản Zalo và mỗi số điện thoại nhận hàng được tối đa 1 quà hiện vật. Các lượt khác là mã giảm giá hoặc Điểm Xanh.',
      'Quà hiện vật được thêm vào giỏ và giữ 7 ngày, giao cùng đơn với giá 0đ. Quá 7 ngày quà tự huỷ.',
      'Đơn từ {nguong} được miễn phí giao (quà tặng không tính vào mức này). Đơn chỉ có quà: phí giao {phi}.',
      'Mã giảm giá dùng 1 lần trong 30 ngày. Điểm Xanh cộng ngay, mỗi khách tối đa 20.000 Điểm Xanh.',
    ]);
  });

  it('kho không đủ suất: vẫn tạo giải nhưng TẮT giải đó và báo cảnh báo (chủ còn phải xác nhận tồn kho)', async () => {
    const h = harness({ stock: { [GIFT_SLUGS[0]!]: 40, [GIFT_SLUGS[1]!]: 500, [GIFT_SLUGS[2]!]: 500 } });
    const out = await h.svc.presetXmas2026('ad1');
    const prizes = h.createEvent.mock.calls[0]![0].data.prizes.create as any[];
    expect(prizes.find((p) => p.variationId === 'v0')).toMatchObject({ isActive: false });
    expect(out.warnings.join(' ')).toMatch(/Nước rửa chén.*40/);
  });

  it('thiếu sản phẩm quà (không tìm thấy hoặc không còn bán): báo 400 và không tạo gì', async () => {
    const h = harness({ missing: [GIFT_SLUGS[2]!] });
    await expect(h.svc.presetXmas2026('ad1')).rejects.toBeInstanceOf(BadRequestException);
    expect(h.createEvent).not.toHaveBeenCalled();
    expect(h.createdCoupons).toHaveLength(0);
  });

  it('mã mẫu có sẵn mà đang BẬT: cảnh báo (khách nhập thẳng được), vẫn dùng', async () => {
    const tpl = XMAS_2026_COUPONS[1]!;
    const h = harness({ coupons: [{ id: 'live', code: tpl.code, type: tpl.type, value: tpl.value, minOrder: tpl.minOrder, isActive: true } as any] });
    const out = await h.svc.presetXmas2026('ad1');
    expect(out.warnings.join(' ')).toMatch(new RegExp(`${tpl.code}.*đang bật`));
  });

  it('hai lần bấm cùng lúc: lần sau dính trùng slug thì trả bản đã có, không báo lỗi 500', async () => {
    const h = harness();
    h.createEvent.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    h.prisma.seasonalEvent.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'e0', slug: XMAS_2026_SLUG });
    const out = await h.svc.presetXmas2026('ad1');
    expect(out).toMatchObject({ created: false, event: { id: 'e0' } });
  });

  it('bấm lại khi đã có: trả sự kiện đã có, không tạo thêm', async () => {
    const h = harness({ existing: { id: 'e0', slug: XMAS_2026_SLUG } });
    const out = await h.svc.presetXmas2026('ad1');
    expect(out).toMatchObject({ created: false, event: { id: 'e0' } });
    expect(h.createEvent).not.toHaveBeenCalled();
  });
});
