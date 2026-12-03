import { BadRequestException, ConflictException } from '@nestjs/common';
import { ProductBulkService } from './product-bulk.service';
import type { ProductBulkOp } from './product-bulk';

interface P {
  id: string;
  name: string;
  isActive: boolean;
  storefrontId: string | null;
  pancakeHold: string | null;
  approvalStatus: string;
  fulfilment: string;
  tags: string[];
  _count: { variations: number };
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number; isActive: boolean }[];
}
const P1: P = { id: 'p1', name: 'Nước rửa chén', isActive: true, storefrontId: null, pancakeHold: null, approvalStatus: 'APPROVED', fulfilment: 'TUBU', tags: ['bán chạy'], _count: { variations: 2 }, variations: [{ id: 'v1', name: '500ml', retailPrice: 100_000, salePrice: null, stock: 50, isActive: true }, { id: 'v2', name: '1L', retailPrice: 180_000, salePrice: 150_000, stock: 4, isActive: true }] };
const P2: P = { ...P1, id: 'p2', name: 'Nước giặt', isActive: false, tags: [], _count: { variations: 1 }, variations: [{ id: 'v3', name: '2L', retailPrice: 200_000, salePrice: null, stock: 9, isActive: true }] };

function setup(products: P[], over: { flash?: Record<string, jest.Mock>; updateCount?: number } = {}) {
  const updateMany = jest.fn().mockResolvedValue({ count: over.updateCount ?? 1 });
  const auditCreate = jest.fn().mockResolvedValue({});
  const tx = { product: { updateMany }, adminAuditLog: { create: auditCreate } };
  const prisma = {
    product: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => products.filter((p) => where.id.in.includes(p.id))) },
    adminAuditLog: { create: auditCreate },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const flash = {
    assertWindow: jest.fn().mockResolvedValue(undefined),
    clashingVariationIds: jest.fn().mockResolvedValue(new Set<string>()),
    itemProblem: jest.fn().mockResolvedValue(null),
    createSale: jest.fn().mockResolvedValue({ id: 'sale-1' }),
    addItem: jest.fn().mockResolvedValue({}),
    ...over.flash,
  };
  return { svc: new ProductBulkService(prisma as never, flash as never), prisma, flash, updateMany, auditCreate };
}

describe('ProductBulkService — chọn sản phẩm', () => {
  it('không chọn gì / quá 100 → 400; id trùng được gộp', async () => {
    const { svc } = setup([P1]);
    await expect(svc.preview({ kind: 'VISIBILITY', productIds: [], isActive: false })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.preview({ kind: 'VISIBILITY', productIds: Array.from({ length: 101 }, (_, i) => `p${i}`), isActive: false })).rejects.toThrow('tối đa 100');
    const plan = await svc.preview({ kind: 'VISIBILITY', productIds: ['p1', 'p1', ' p1 '], isActive: false });
    expect(plan.lines).toHaveLength(1);
  });
});

describe('ProductBulkService — VISIBILITY', () => {
  it('xem trước: dòng đổi, dòng đã đúng trạng thái, hàng đối tác, đang bị Pancake giữ, chưa duyệt, không còn phân loại', async () => {
    const partner = { ...P2, id: 'pa', name: 'Đối tác', storefrontId: 'st1' };
    const held = { ...P2, id: 'ph', name: 'Bị giữ', pancakeHold: 'REMOVED' };
    const pending = { ...P2, id: 'pd', name: 'Chờ duyệt', approvalStatus: 'PENDING_REVIEW' };
    const empty = { ...P2, id: 'pe', name: 'Hết biến thể', _count: { variations: 0 } };
    const { svc, updateMany } = setup([P1, P2, partner, held, pending, empty]);
    const plan = await svc.preview({ kind: 'VISIBILITY', productIds: ['p1', 'p2', 'pa', 'ph', 'pd', 'pe', 'zz'], isActive: true });
    const by = Object.fromEntries(plan.lines.map((l) => [l.productId, l]));
    expect(by.p1!.skip).toBe('Đã hiện rồi.');
    expect(by.p2!.skip).toBeNull();
    expect(by.p2!.write).toEqual({ isActive: true });
    expect(by.pa!.skip).toContain('Hàng của đối tác');
    expect(by.ph!.skip).toContain('Pancake giữ lại');
    expect(by.pd!.skip).toContain('chưa được duyệt');
    expect(by.pe!.skip).toContain('không còn biến thể');
    expect(by.zz!.skip).toBe('Không tìm thấy sản phẩm.');
    expect(plan.counts).toEqual({ total: 7, apply: 1, skipped: 6 });
    expect(updateMany).not.toHaveBeenCalled(); // xem trước không ghi
  });

  it('ẩn: sản phẩm đang hiện đổi sang ẩn (không cần kiểm biến thể)', async () => {
    const { svc } = setup([P1]);
    const plan = await svc.preview({ kind: 'VISIBILITY', productIds: ['p1'], isActive: false });
    expect(plan.lines[0]).toMatchObject({ before: 'Đang hiện', after: 'Đang ẩn', skip: null, write: { isActive: false } });
  });

  it('thiếu isActive → 400', async () => {
    const { svc } = setup([P1]);
    await expect(svc.preview({ kind: 'VISIBILITY', productIds: ['p1'] })).rejects.toThrow('ẩn hay hiện');
  });

  it('áp dụng: cần đúng planHash; ghi có điều kiện theo trạng thái cũ và ghi AdminAuditLog trước/sau', async () => {
    const { svc, updateMany, auditCreate, prisma } = setup([P1, P2]);
    const op: ProductBulkOp = { kind: 'VISIBILITY', productIds: ['p1', 'p2'], isActive: true };
    const plan = await svc.preview(op);
    await expect(svc.apply('admin-1', op, 'sai')).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
    const res = await svc.apply('admin-1', op, plan.planHash);
    expect(res).toEqual({ kind: 'VISIBILITY', applied: 1, skipped: 1 });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'p2', isActive: false }, data: { isActive: true } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    const data = auditCreate.mock.calls[0]![0].data;
    expect(data).toMatchObject({ actorId: 'admin-1', action: 'PRODUCT_BULK_VISIBILITY', targetType: 'PRODUCT', targetIds: ['p2'] });
    expect(data.payload.lines).toEqual([{ productId: 'p2', name: 'Nước giặt', before: 'Đang ẩn', after: 'Đang hiện' }]);
    expect(JSON.stringify(data.payload.op)).not.toContain('productIds');
  });

  it('sản phẩm vừa bị sửa ở nơi khác (ghi có điều kiện trả 0) → 409 và cả lô quay lại (không ghi audit)', async () => {
    const { svc, auditCreate } = setup([P2], { updateCount: 0 });
    const op: ProductBulkOp = { kind: 'VISIBILITY', productIds: ['p2'], isActive: true };
    const plan = await svc.preview(op);
    await expect(svc.apply('a', op, plan.planHash)).rejects.toThrow('vừa được sửa ở nơi khác');
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('không có dòng nào áp dụng được → 400', async () => {
    const { svc } = setup([P1]);
    const op: ProductBulkOp = { kind: 'VISIBILITY', productIds: ['p1'], isActive: true };
    const plan = await svc.preview(op);
    await expect(svc.apply('a', op, plan.planHash)).rejects.toThrow('Không có dòng nào');
  });
});

describe('ProductBulkService — TAGS', () => {
  it('p1 đã có "bán chạy": chỉ thêm "12.12"; p2 chưa có nhãn: thêm cả hai', async () => {
    const { svc } = setup([P1, P2]);
    const plan = await svc.preview({ kind: 'TAGS', productIds: ['p1', 'p2'], add: ['12.12', 'BÁN CHẠY'] });
    const by = Object.fromEntries(plan.lines.map((l) => [l.productId, l]));
    expect(by.p1!.write).toEqual({ tagsBefore: ['bán chạy'], tagsAfter: ['bán chạy', '12.12'] });
    expect(by.p2!.write).toEqual({ tagsBefore: [], tagsAfter: ['12.12', 'BÁN CHẠY'] });
    expect(by.p2!.before).toBe('(không có nhãn)');
  });

  it('gỡ nhãn (không phân biệt hoa thường); không có gì đổi thì bỏ qua dòng', async () => {
    const { svc } = setup([P1]);
    const rm = await svc.preview({ kind: 'TAGS', productIds: ['p1'], remove: ['BÁN CHẠY'] });
    expect(rm.lines[0]!.write).toEqual({ tagsBefore: ['bán chạy'], tagsAfter: [] });
    const noop = await svc.preview({ kind: 'TAGS', productIds: ['p1'], add: ['bán chạy'] });
    expect(noop.lines[0]).toMatchObject({ skip: 'Không có gì đổi.', write: null });
  });

  it('nhãn sai, trống, vừa gắn vừa gỡ, quá 5 nhãn → 400; sản phẩm sẽ có hơn 20 nhãn thì bỏ qua dòng', async () => {
    const full = { ...P1, id: 'pf', tags: Array.from({ length: 20 }, (_, i) => `t${i}`) };
    const { svc } = setup([P1, full]);
    await expect(svc.preview({ kind: 'TAGS', productIds: ['p1'], add: ['<x>'] })).rejects.toThrow('Nhãn chỉ gồm');
    await expect(svc.preview({ kind: 'TAGS', productIds: ['p1'] })).rejects.toThrow('Nhập nhãn');
    await expect(svc.preview({ kind: 'TAGS', productIds: ['p1'], add: ['a'], remove: ['A'] })).rejects.toThrow('vừa gắn vừa gỡ');
    await expect(svc.preview({ kind: 'TAGS', productIds: ['p1'], add: ['a', 'b', 'c', 'd', 'e', 'f'] })).rejects.toThrow('tối đa 5');
    const plan = await svc.preview({ kind: 'TAGS', productIds: ['pf'], add: ['12.12'] });
    expect(plan.lines[0]!.skip).toContain('hơn 20 nhãn');
  });

  it('áp dụng: ghi có điều kiện theo mảng nhãn cũ, một audit cho cả lô', async () => {
    const { svc, updateMany, auditCreate } = setup([P1, P2]);
    const op: ProductBulkOp = { kind: 'TAGS', productIds: ['p1', 'p2'], add: ['12.12'] };
    const plan = await svc.preview(op);
    const res = await svc.apply('adm', op, plan.planHash);
    expect(res).toEqual({ kind: 'TAGS', applied: 2, skipped: 0 });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'p1', tags: { equals: ['bán chạy'] } }, data: { tags: ['bán chạy', '12.12'] } });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'p2', tags: { equals: [] } }, data: { tags: ['12.12'] } });
    expect(auditCreate.mock.calls[0]![0].data).toMatchObject({ action: 'PRODUCT_BULK_TAGS', targetIds: ['p1', 'p2'] });
  });

  it('nhãn của sản phẩm vừa đổi (ghi có điều kiện 0 dòng) → 409', async () => {
    const { svc } = setup([P1], { updateCount: 0 });
    const op: ProductBulkOp = { kind: 'TAGS', productIds: ['p1'], add: ['12.12'] };
    const plan = await svc.preview(op);
    await expect(svc.apply('a', op, plan.planHash)).rejects.toThrow('vừa được sửa ở nơi khác');
  });
});

describe('ProductBulkService — FLASH (giá khuyến mãi theo khung giờ)', () => {
  const START = '2026-12-12T00:00:00.000Z';
  const END = '2026-12-12T23:00:00.000Z';
  const base = (over: Partial<ProductBulkOp> = {}): ProductBulkOp => ({ kind: 'FLASH', productIds: ['p1'], title: 'Mừng 12.12', startAt: START, endAt: END, discountPct: 20, quota: 10, ...over });

  it('xem trước từng phân loại: giá đang bán (ưu tiên giá khuyến mãi), giá Giờ vàng làm tròn, suất bị cắt theo tồn kho; không ghi gì', async () => {
    const { svc, flash } = setup([P1]);
    const plan = await svc.preview(base());
    const [v1, v2] = plan.lines;
    expect(v1).toMatchObject({ variationId: 'v1', before: '100.000đ', after: '80.000đ · 10 suất', skip: null, write: { flashPrice: 80_000, quota: 10 } });
    expect(v2).toMatchObject({ variationId: 'v2', before: '150.000đ', write: { flashPrice: 120_000, quota: 4 } }); // 150.000 × 0,8, tồn 4
    expect(flash.createSale).not.toHaveBeenCalled();
    expect(flash.addItem).not.toHaveBeenCalled();
    expect(flash.assertWindow).toHaveBeenCalledWith(new Date(START), new Date(END));
  });

  it('khung giờ sai (ném từ luật của đợt flash) → lỗi lan ra, không dựng kế hoạch', async () => {
    const { svc } = setup([P1], { flash: { assertWindow: jest.fn().mockRejectedValue(new BadRequestException('Thời gian kết thúc phải ở tương lai.')) } });
    await expect(svc.preview(base())).rejects.toThrow('ở tương lai');
  });

  it('bỏ qua kèm lý do: hết hàng, trùng đợt khác, luật giá của flash từ chối, hàng đối tác, đang ẩn, giá bất thường, không có phân loại', async () => {
    const oos = { ...P1, id: 'po', name: 'Hết', variations: [{ id: 'vo', name: 'a', retailPrice: 100_000, salePrice: null, stock: 0, isActive: true }] };
    const partner = { ...P1, id: 'pa', name: 'Đối tác', storefrontId: 's' };
    const mer = { ...P1, id: 'pm', name: 'Tự giao', fulfilment: 'MERCHANT' };
    const hidden = { ...P1, id: 'ph', name: 'Ẩn', isActive: false };
    const noVar = { ...P1, id: 'pn', name: 'Rỗng', variations: [] };
    const weird = { ...P1, id: 'pw', name: 'Giá lạ', variations: [{ id: 'vw', name: 'a', retailPrice: 880, salePrice: null, stock: 5, isActive: true }] };
    const clash = { ...P1, id: 'pc', name: 'Trùng', variations: [{ id: 'vc', name: 'a', retailPrice: 100_000, salePrice: null, stock: 5, isActive: true }] };
    const rule = { ...P1, id: 'pr', name: 'Luật', variations: [{ id: 'vr', name: 'a', retailPrice: 100_000, salePrice: null, stock: 5, isActive: true }] };
    // Chỉ dòng của "Luật" tới được bước kiểm giá (các dòng khác đã bị bỏ qua trước đó).
    const itemProblem = jest.fn().mockResolvedValueOnce('Mức giảm phải ≥ 30%.');
    const { svc } = setup([oos, partner, mer, hidden, noVar, weird, clash, rule], {
      flash: { clashingVariationIds: jest.fn().mockResolvedValue(new Set(['vc'])), itemProblem },
    });
    const plan = await svc.preview(base({ productIds: ['po', 'pa', 'pm', 'ph', 'pn', 'pw', 'pc', 'pr'] }));
    const skip = Object.fromEntries(plan.lines.map((l) => [l.productId, l.skip]));
    expect(skip.po).toBe('Hết hàng.');
    expect(skip.pa).toContain('đối tác');
    expect(skip.pm).toContain('đối tác');
    expect(skip.ph).toContain('đang ẩn');
    expect(skip.pn).toContain('Không có phân loại');
    expect(skip.pw).toContain('bất thường');
    expect(skip.pc).toContain('trùng khung giờ');
    expect(skip.pr).toBe('Mức giảm phải ≥ 30%.');
    expect(plan.counts.apply).toBe(0);
  });

  it.each([
    [{ title: 'ab' }, 'Tên đợt'],
    [{ discountPct: 0 }, 'số nguyên từ 1 tới 90'],
    [{ discountPct: 95 }, 'số nguyên từ 1 tới 90'],
    [{ discountPct: 12.5 }, 'số nguyên'],
    [{ quota: 0 }, 'Số suất'],
    [{ startAt: 'khong-phai-ngay' }, undefined],
  ])('tham số sai %j → 400', async (over, msg) => {
    const { svc } = setup([P1], { flash: { assertWindow: jest.fn().mockRejectedValue(new BadRequestException('Thời gian bắt đầu/kết thúc không hợp lệ.')) } });
    const p = svc.preview(base(over as Partial<ProductBulkOp>));
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    if (msg) await expect(svc.preview(base(over as Partial<ProductBulkOp>))).rejects.toThrow(msg);
  });

  it('áp dụng: dựng MỘT đợt rồi thêm từng dòng bằng addItem (luật đầy đủ chạy lại), không phải nhân viên; ghi audit với lỗi từng dòng', async () => {
    const addItem = jest.fn().mockImplementationOnce(async () => ({})).mockImplementationOnce(async () => {
      throw new BadRequestException('Sản phẩm đã có trong đợt flash khác.');
    });
    const { svc, flash, auditCreate } = setup([P1], { flash: { addItem } });
    const op = base();
    const plan = await svc.preview(op);
    await expect(svc.apply('adm', op, 'sai')).rejects.toBeInstanceOf(ConflictException);
    expect(flash.createSale).not.toHaveBeenCalled();
    const res = await svc.apply('adm', op, plan.planHash);
    expect(flash.createSale).toHaveBeenCalledWith('adm', { title: 'Mừng 12.12', startAt: START, endAt: END });
    expect(addItem).toHaveBeenNthCalledWith(1, 'sale-1', { variationId: 'v1', flashPrice: 80_000, quota: 10 }, { id: 'adm', staff: false });
    expect(res).toMatchObject({ kind: 'FLASH', applied: 1, saleId: 'sale-1', failed: [{ variationId: 'v2', message: 'Sản phẩm đã có trong đợt flash khác.' }] });
    const data = auditCreate.mock.calls[0]![0].data;
    expect(data).toMatchObject({ actorId: 'adm', action: 'PRODUCT_BULK_FLASH', targetIds: ['p1'] });
    expect(data.payload).toMatchObject({ saleId: 'sale-1', failed: [{ variationId: 'v2' }] });
    expect(data.payload.lines).toHaveLength(1);
  });

  it('không có dòng nào hợp lệ → 400 và KHÔNG tạo đợt rỗng', async () => {
    const { svc, flash } = setup([{ ...P1, variations: [{ id: 'v1', name: 'a', retailPrice: 100_000, salePrice: null, stock: 0, isActive: true }] }]);
    const op = base();
    const plan = await svc.preview(op);
    await expect(svc.apply('a', op, plan.planHash)).rejects.toThrow('Không có dòng nào');
    expect(flash.createSale).not.toHaveBeenCalled();
  });

  it('không sửa giá gốc: không có lệnh ghi nào lên bảng product/variation trong FLASH', async () => {
    const { svc, prisma, updateMany } = setup([P1]);
    const op = base();
    const plan = await svc.preview(op);
    await svc.apply('a', op, plan.planHash);
    expect(updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
