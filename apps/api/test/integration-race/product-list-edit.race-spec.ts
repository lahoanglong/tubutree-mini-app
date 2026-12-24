import { PrismaService } from '../../src/prisma/prisma.service';
import { ProductListEditService } from '../../src/modules/catalog/list-edit/product-list-edit.service';
import type { ListEditKind } from '../../src/modules/catalog/list-edit/product-list-edit';
import type { CatalogService } from '../../src/modules/catalog/catalog.service';
import type { HomeService } from '../../src/modules/catalog/home.service';
import { createUser, randCode, warmPool } from './helpers';

/** "Dán danh sách sửa món" trên Postgres THẬT: ghi nhiều hơn 100 món, sổ từng dòng, hoàn tác cả lượt, không đè bản người khác vừa sửa. */
describe('Dán danh sách sửa món (real Postgres)', () => {
  const run = randCode(6).toLowerCase();
  const LONG = 'Mô tả đủ dài để đồng bộ Pancake không ghi đè: rau củ sơ chế sạch, đóng túi trong ngày, giữ mát từ kho tới cửa.';
  let prisma: PrismaService;
  let svc: ProductListEditService;
  let admin: string;
  let foodStore: string;
  let otherStore: string;
  const invalidate = jest.fn();
  let n = 0;

  const product = async (over: Record<string, unknown> = {}, attributes: object = {}) => {
    const slug = `le-${run}-${(n += 1)}`;
    return prisma.product.create({
      data: { slug, name: `Món ${slug}`, brand: 'IT', description: LONG, images: [], tags: [], basePrice: 50_000, variations: { create: { sku: `SKU-${slug}`, name: 'Mặc định', attributes, retailPrice: 50_000, stock: 9 } }, ...over } as never,
    });
  };
  const read = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });
  const go = async (kind: ListEditKind, text: string) => {
    const plan = await svc.preview(kind, text);
    return svc.apply(admin, kind, text, plan.planHash);
  };
  const store = async (slug: string) =>
    (await prisma.storefront.upsert({ where: { slug }, update: {}, create: { slug, type: 'MERCHANT', isPartner: true, title: slug } })).id;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    svc = new ProductListEditService(prisma, { invalidateCategoryCache: invalidate } as unknown as CatalogService, { invalidateStatic: invalidate } as unknown as HomeService);
    jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
    admin = (await createUser(prisma, { role: 'ADMIN' })).id;
    foodStore = await store('cho-deli');
    otherStore = await store(`doi-tac-${run}`);
  });
  afterAll(async () => {
    await prisma.product.deleteMany({ where: { slug: { startsWith: `le-${run}-` } } });
    await prisma.$disconnect();
  });

  it('250 món một lượt, mỗi món một dịp: ghi hết, có sổ và nhật ký, hoàn tác về đúng thẻ cũ', async () => {
    const items = [];
    for (let i = 0; i < 250; i += 1) items.push(await product({ tags: ['co-san'] }));
    const text = items.map((p, i) => `${p.slug}, ${i % 2 ? 'Noel' : 'Sinh nhật'}`).join('\n');
    const plan = await svc.preview('OCCASION_ADD', text);
    expect(plan.counts).toEqual({ total: 250, change: 250, same: 0, error: 0 });
    expect(plan.lines[1]).toMatchObject({ before: 'Chưa có dịp', after: 'Noel', status: 'CHANGE' });
    expect((await read(items[0]!.id)).tags).toEqual(['co-san']);

    const res = await svc.apply(admin, 'OCCASION_ADD', text, plan.planHash);
    expect(res).toMatchObject({ applied: 250, conflicts: [] });
    expect((await read(items[0]!.id)).tags).toEqual(['co-san', 'dip-sinh-nhat']);
    expect((await read(items[249]!.id)).tags).toEqual(['co-san', 'dip-noel']);
    expect(await prisma.productListEditLine.count({ where: { editId: res.id, state: 'APPLIED' } })).toBe(250);
    const log = await prisma.adminAuditLog.findFirstOrThrow({ where: { actorId: admin, action: 'PRODUCT_BULK_LIST_OCCASION_ADD' } });
    expect(log.targetIds).toHaveLength(250);
    expect((await svc.runs())[0]).toMatchObject({ id: res.id, applied: 250, undoneAt: null });

    expect(await svc.undo(admin, res.id)).toMatchObject({ undone: 250, skipped: [] });
    expect((await read(items[0]!.id)).tags).toEqual(['co-san']);
    expect((await read(items[249]!.id)).tags).toEqual(['co-san']);
    await expect(svc.undo(admin, res.id)).rejects.toThrow('đã được hoàn tác');
  });

  it('một món hai dòng dịp: cộng dồn, hoàn tác sạch cả hai', async () => {
    const p = await product();
    const res = await go('OCCASION_ADD', `${p.slug}, Sinh nhật\nSKU-${p.slug}, Tết`);
    expect(res.applied).toBe(2);
    expect((await read(p.id)).tags).toEqual(['dip-sinh-nhat', 'dip-tet']);
    await svc.undo(admin, res.id);
    expect((await read(p.id)).tags).toEqual([]);
  });

  it('dòng sai nói rõ lý do, dòng đúng vẫn áp dụng', async () => {
    const ok = await product();
    const funeral = await product({ name: 'Kệ hoa chia buồn trắng' });
    const plan = await svc.preview('OCCASION_ADD', [`${ok.slug}, Noel`, 'khong-co-mon, Noel', `${funeral.slug}, Sinh nhật`, `${ok.slug}, Trung thu`, `${ok.slug}, 185000`, `${ok.slug}`].join('\n'));
    expect(plan.counts).toEqual({ total: 6, change: 1, same: 0, error: 5 });
    expect(plan.lines.map((l) => l.reason)).toEqual([
      null,
      expect.stringContaining('Không tìm thấy'),
      expect.stringContaining('hoa chia buồn'),
      expect.stringContaining('Không có dịp "Trung thu"'),
      expect.stringContaining('Pancake'),
      expect.stringContaining('Thiếu giá trị'),
    ]);
  });

  it('ẩn/hiện và mô tả: gian hàng Tubu vận hành sửa được, gian hàng đối tác khác thì không; giá và tồn kho không đổi', async () => {
    const food = await product({ storefrontId: foodStore, fulfilment: 'MERCHANT' });
    const other = await product({ storefrontId: otherStore, fulfilment: 'MERCHANT' });
    const hide = await go('VISIBILITY', `${food.slug}, ẩn\n${other.slug}, ẩn`);
    expect(hide.applied).toBe(1);
    expect([(await read(food.id)).isActive, (await read(other.id)).isActive]).toEqual([false, true]);
    await svc.undo(admin, hide.id);
    expect((await read(food.id)).isActive).toBe(true);

    const text = `${food.slug}\t"${LONG}\nDòng hai, có phẩy"\n${other.slug}\t${LONG} khác`;
    const plan = await svc.preview('DESCRIPTION', text);
    expect(plan.lines.map((l) => l.status)).toEqual(['CHANGE', 'ERROR']);
    await svc.apply(admin, 'DESCRIPTION', text, plan.planHash);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: food.id }, include: { variations: true } });
    expect(after.description).toBe(`${LONG}\nDòng hai, có phẩy`);
    expect([after.basePrice, after.salePrice, after.variations[0]!.retailPrice, after.variations[0]!.stock]).toEqual([50_000, null, 50_000, 9]);
  });

  it('món bộ đồng bộ đối tác đang tạm ẩn: từ chối mọi loại sửa, kể cả thẻ', async () => {
    const held = await product({ storefrontId: foodStore, fulfilment: 'MERCHANT', isActive: false }, { partnerSync: { hold: 'MISSING' } });
    for (const [kind, v] of [['OCCASION_ADD', 'Noel'], ['VISIBILITY', 'hiện']] as const) {
      expect((await svc.preview(kind, `${held.slug}, ${v}`)).lines[0]).toMatchObject({ status: 'ERROR', reason: expect.stringContaining('tạm ẩn') });
    }
  });

  it('hàng Pancake: mô tả ngắn hoặc chép tên bị đồng bộ đè nên không nhận', async () => {
    const p = await product({ pancakeId: `pc-${run}` });
    const plan = await svc.preview('DESCRIPTION', `pc-${run}, Nước rửa chén`);
    expect(plan.lines[0]).toMatchObject({ productId: p.id, status: 'ERROR', reason: expect.stringContaining('ghi đè') });
  });

  it('dữ liệu đổi sau lúc xem trước: 409, không ghi gì', async () => {
    const p = await product();
    const text = `${p.slug}, Noel`;
    const plan = await svc.preview('OCCASION_ADD', text);
    await prisma.product.update({ where: { id: p.id }, data: { tags: ['nguoi-khac'] } });
    await expect(svc.apply(admin, 'OCCASION_ADD', text, plan.planHash)).rejects.toThrow('Dữ liệu đã đổi');
    expect((await read(p.id)).tags).toEqual(['nguoi-khac']);
  });

  it('món đổi đúng lúc đang ghi: dòng đó báo lại và giữ bản mới, các dòng khác vẫn ghi', async () => {
    const [a, b] = [await product(), await product()];
    const text = `${a.slug}, Noel\n${b.slug}, Noel`;
    const plan = await svc.preview('OCCASION_ADD', text);
    const create = prisma.productListEdit.create.bind(prisma.productListEdit);
    const spy = jest.spyOn(prisma.productListEdit, 'create').mockImplementationOnce((async (args: never) => {
      await prisma.product.update({ where: { id: a.id }, data: { tags: ['xen-giua'] } });
      return create(args);
    }) as never);
    const res = await svc.apply(admin, 'OCCASION_ADD', text, plan.planHash);
    spy.mockRestore();
    expect(res.applied).toBe(1);
    expect(res.conflicts).toEqual([{ line: 1, productName: a.name, reason: expect.stringContaining('nơi khác') }]);
    expect([(await read(a.id)).tags, (await read(b.id)).tags]).toEqual([['xen-giua'], ['dip-noel']]);
  });

  it('hoàn tác: mô tả đã sửa tiếp thì giữ bản mới; thẻ người khác gắn sau thì còn nguyên', async () => {
    const [a, b] = [await product(), await product()];
    const d = await go('DESCRIPTION', `${a.slug}, ${LONG} bản hai\n${b.slug}, ${LONG} bản hai`);
    await prisma.product.update({ where: { id: a.id }, data: { description: 'Người khác viết lại' } });
    expect(await svc.undo(admin, d.id)).toMatchObject({ undone: 1, skipped: [{ line: 1, reason: expect.stringContaining('sửa tiếp') }] });
    expect([(await read(a.id)).description, (await read(b.id)).description]).toEqual(['Người khác viết lại', LONG]);

    const t = await go('OCCASION_ADD', `${b.slug}, Noel`);
    await prisma.product.update({ where: { id: b.id }, data: { tags: { push: '12.12' } } });
    await svc.undo(admin, t.id);
    expect((await read(b.id)).tags).toEqual(['12.12']);
  });

  it('hai người cùng bấm hoàn tác: mỗi dòng chỉ hoàn tác một lần', async () => {
    const items = await Promise.all(Array.from({ length: 120 }, () => product()));
    const t = await go('OCCASION_ADD', items.map((p) => `${p.slug}, Noel`).join('\n'));
    const res = await Promise.allSettled([svc.undo(admin, t.id), svc.undo(admin, t.id)]);
    const undone = res.reduce((s, r) => s + (r.status === 'fulfilled' ? r.value.undone : 0), 0);
    expect(undone).toBe(120);
    expect(await prisma.product.count({ where: { id: { in: items.map((p) => p.id) }, tags: { has: 'dip-noel' } } })).toBe(0);
  });

  it('danh mục: thay bằng danh sách mới, mục cha bị từ chối, trùng tên phải ghi rõ mục cha', async () => {
    const cat = (name: string, parentId?: string) => prisma.category.create({ data: { name, slug: `${run}-${(n += 1)}`, ...(parentId ? { parentId } : {}) } });
    const [r1, r2] = [await cat(`Gốc một ${run}`), await cat(`Gốc hai ${run}`)];
    const [c1, c2, old] = [await cat(`Rau ${run}`, r1.id), await cat(`Rau ${run}`, r2.id), await cat(`Củ ${run}`, r1.id)];
    const p = await product({ categoryIds: [old.id] });
    const plan = await svc.preview('CATEGORY', `${p.slug}, Rau ${run}`);
    expect(plan.lines[0]).toMatchObject({ status: 'ERROR', reason: expect.stringContaining('Có 2 danh mục') });
    expect((await svc.preview('CATEGORY', `${p.slug}, Gốc một ${run}`)).lines[0]!.reason).toContain('có mục con');
    const res = await go('CATEGORY', `${p.slug}, Gốc hai ${run} > Rau ${run}`);
    expect((await read(p.id)).categoryIds).toEqual([c2.id]);
    expect((await svc.runLines(res.id))[0]).toMatchObject({ before: `Củ ${run}`, after: `Rau ${run}`, state: 'APPLIED' });
    await svc.undo(admin, res.id);
    expect((await read(p.id)).categoryIds).toEqual([old.id]);
    await prisma.category.deleteMany({ where: { id: { in: [c1.id, c2.id, old.id] } } });
    await prisma.category.deleteMany({ where: { id: { in: [r1.id, r2.id] } } });
  });
});
