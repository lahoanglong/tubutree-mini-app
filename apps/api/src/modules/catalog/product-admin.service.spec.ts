import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { getMetadataStorage, validateSync } from 'class-validator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { CATEGORY_MSG } from './category-tree';
import { ProductAdminController, UpdateProductDto } from './product-admin.controller';
import { createValidationPipe } from '../../common/validation-pipe';
import { activeChangeProblem, ProductAdminService } from './product-admin.service';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  name: 'Tinh dầu sả',
  slug: 'tinh-dau-sa',
  brand: 'Tubu Tree',
  pancakeId: 'pc-1',
  storefrontId: null,
  approvalStatus: 'APPROVED',
  pancakeHold: null,
  isActive: true,
  isFeatured: false,
  description: 'Mô tả cũ',
  shortDesc: null,
  images: [],
  thumbnail: null,
  categoryIds: [],
  basePrice: 120000,
  salePrice: null,
  ...over,
});

function setup(current: ReturnType<typeof row> | null = row(), alive: string[] | 'all' = 'all', sellableVariations = 1, parents: { name: string }[] = []) {
  const update = jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...current, ...data }));
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    product: { findUnique: jest.fn().mockResolvedValue(current), update, updateMany },
    category: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] }; children?: unknown } }) =>
        Promise.resolve(where.children ? parents : where.id.in.filter((i) => alive === 'all' || alive.includes(i)).map((id) => ({ id }))),
      ),
    },
    variation: { count: jest.fn().mockResolvedValue(sellableVariations), findMany: jest.fn().mockResolvedValue([]) },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  const imageResize = { invalidateRegistry: jest.fn() };
  return { svc: new ProductAdminService(prisma as never, imageResize as never), update, updateMany, prisma, imageResize };
}

describe('ProductAdminService — sửa sản phẩm', () => {
  it('lưu ảnh thì báo làm mới danh sách URL ảnh; sửa trường khác thì không', async () => {
    const { svc, imageResize } = setup();
    await svc.update('a1', 'p1', { isFeatured: true });
    expect(imageResize.invalidateRegistry).not.toHaveBeenCalled();
    await svc.update('a1', 'p1', { images: ['https://cdn.example.com/a.jpg'] });
    expect(imageResize.invalidateRegistry).toHaveBeenCalledTimes(1);
  });


  it('chỉ ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ProductAdminController)).toEqual(['ADMIN']);
  });

  it('xem: nói rõ hàng Pancake và lý do chưa bật bán lại được', async () => {
    const { svc } = setup(row({ pancakeHold: 'REMOVED', isActive: false }));
    expect(await svc.get('p1')).toMatchObject({ managedByPancake: true, partnerOwned: false, cannotShowReason: expect.stringContaining('Pancake') });
    const seed = setup(row({ pancakeId: 'seed-1' }));
    expect(await seed.svc.get('p1')).toMatchObject({ managedByPancake: false, cannotShowReason: null });
    await expect(setup(null).svc.get('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('đặt ảnh: ảnh đầu thành ảnh đại diện, xoá hết ảnh thì ảnh đại diện về trống', async () => {
    const { svc, update } = setup();
    await svc.update('a1', 'p1', { images: ['https://cdn.example.com/a.jpg', PNG] });
    expect(update.mock.calls[0][0].data).toEqual({ images: ['https://cdn.example.com/a.jpg', PNG], thumbnail: 'https://cdn.example.com/a.jpg' });
    await svc.update('a1', 'p1', { images: [PNG] });
    const stored = update.mock.calls[1][0].data as { images: string[]; thumbnail: string };
    expect(stored.images).toEqual([PNG]);
    expect(stored.thumbnail).toMatch(/^\/public-image\/product\/p1\/0\?v=[0-9a-f]{16}$/);
    expect(stored.thumbnail).not.toContain('data:');
    await svc.update('a1', 'p1', { images: [] });
    expect(update.mock.calls[2][0].data).toEqual({ images: [], thumbnail: null });
  });

  it('ifImagesEmpty: sản phẩm đã có ảnh (người khác vừa thêm) → 409 nói rõ, không ghi đè; chưa có ảnh thì ghi; không cờ thì vẫn thay như cũ', async () => {
    const withImages = setup(row({ images: ['https://cdn.example.com/cu.jpg'] }));
    await expect(withImages.svc.update('a1', 'p1', { images: [PNG], ifImagesEmpty: true })).rejects.toBeInstanceOf(ConflictException);
    await expect(withImages.svc.update('a1', 'p1', { images: [PNG], ifImagesEmpty: true })).rejects.toThrow('Sản phẩm này vừa có ảnh');
    expect(withImages.update).not.toHaveBeenCalled();
    await withImages.svc.update('a1', 'p1', { images: [PNG] });
    expect(withImages.update).toHaveBeenCalledTimes(1);

    const empty = setup(row({ images: [] }));
    await empty.svc.update('a1', 'p1', { images: [PNG], ifImagesEmpty: true });
    expect(empty.update).toHaveBeenCalledTimes(1);
    expect((empty.update.mock.calls[0][0].data as { images: string[] }).images).toEqual([PNG]);
  });

  it('ifImagesEmpty không ảnh hưởng lần sửa không đụng tới ảnh (sản phẩm đã có ảnh vẫn sửa được mô tả)', async () => {
    const { svc, update } = setup(row({ images: ['https://cdn.example.com/cu.jpg'] }));
    await svc.update('a1', 'p1', { description: 'Mô tả mới', ifImagesEmpty: true });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['http thường', ['http://x/a.jpg']],
    ['SVG', ['data:image/svg+xml;base64,PHN2Zz4=']],
    ['javascript', ['javascript:alert(1)']],
    ['dòng rỗng', ['   ']],
    ['quá 8 ảnh', Array.from({ length: 9 }, (_, i) => `https://x/${i}.jpg`)],
  ])('từ chối ảnh: %s', async (_l, images) => {
    const { svc, update } = setup();
    await expect(svc.update('a1', 'p1', { images })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('sản phẩm đã có hơn 8 ảnh (đồng bộ Pancake gộp ảnh): lưu lại được số ảnh đó, không thêm lên nữa', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `https://x/${i}.jpg`);
    const { svc, update } = setup(row({ images: ten }));
    await svc.update('a1', 'p1', { images: [...ten].reverse() });
    expect(update.mock.calls[0][0].data).toMatchObject({ images: [...ten].reverse(), thumbnail: 'https://x/9.jpg' });
    await expect(svc.update('a1', 'p1', { images: [...ten, 'https://x/10.jpg'] })).rejects.toThrow('Tối đa 10 ảnh');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('mô tả, mô tả ngắn, nổi bật và danh mục: cắt khoảng trắng, bỏ trùng, kiểm danh mục tồn tại', async () => {
    const { svc, update, prisma } = setup();
    await svc.update('a1', 'p1', { description: '  Mô tả mới  ', shortDesc: '   ', isFeatured: true, categoryIds: ['c1', 'c1'] });
    expect(prisma.category.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['c1'] } });
    expect(update.mock.calls[0][0].data).toEqual({ description: 'Mô tả mới', shortDesc: null, isFeatured: true, categoryIds: ['c1'] });
  });

  it('mô tả 5400 ký tự và mô tả ngắn 350 ký tự (Pancake ghi không cắt) lưu được: trần duy nhất là của DTO (6000 và 400)', async () => {
    const { svc, update } = setup();
    const description = 'a'.repeat(5400);
    const shortDesc = 'b'.repeat(350);
    await svc.update('a1', 'p1', { description, shortDesc });
    expect(update.mock.calls[0][0].data).toEqual({ description, shortDesc });
  });

  it('mọi trường chữ của UpdateProductDto lưu được ở đúng trần @MaxLength: service không giữ trần riêng thấp hơn DTO', async () => {
    const caps = (getMetadataStorage() as unknown as { getTargetValidationMetadatas: (t: unknown, s: unknown, a: boolean, b: boolean) => Array<{ propertyName: string; name?: string; each?: boolean; constraints?: number[] }> })
      .getTargetValidationMetadatas(UpdateProductDto, null, false, false)
      .filter((m) => m.name === 'maxLength' && !m.each)
      .map((m) => [m.propertyName, m.constraints![0]!] as const);
    expect(caps.map(([f]) => f)).toEqual(expect.arrayContaining(['description', 'shortDesc']));
    for (const [field, max] of caps) {
      const { svc, update } = setup();
      await svc.update('a1', 'p1', { [field]: 'a'.repeat(max) });
      expect(update.mock.calls[0][0].data).toEqual({ [field]: 'a'.repeat(max) });
    }
  });

  it('mô tả 6000 ký tự có khoảng trắng hai đầu qua pipe và được cắt khoảng trắng (đo sau trim như mô tả ngắn); 6001 ký tự thật vẫn bị chặn', async () => {
    const pipe = createValidationPipe();
    const run = (body: object) => pipe.transform(body, { type: 'body', metatype: UpdateProductDto, data: undefined }).then((v) => v as UpdateProductDto, (e: { response: { message: string[] } }) => e.response.message);
    const core = 'a'.repeat(6000);
    expect(await run({ description: `  ${core}\n ` })).toMatchObject({ description: core });
    expect(await run({ description: `  ${core}b ` })).toEqual(['Mô tả không được dài quá 6000 ký tự.']);
  });

  it('chặn mô tả hoặc mô tả ngắn hứa đổi trả khác 7 ngày, không ghi gì; đúng 7 ngày thì ghi', async () => {
    const { svc, update } = setup();
    await expect(svc.update('a1', 'p1', { description: 'Hỗ trợ đổi trả trong 15 ngày nếu có lỗi.' })).rejects.toThrow('15 ngày');
    await expect(svc.update('a1', 'p1', { shortDesc: 'Đổi trả 30 ngày' })).rejects.toThrow('30 ngày');
    expect(update).not.toHaveBeenCalled();
    await svc.update('a1', 'p1', { description: 'Hỗ trợ đổi trả trong 7 ngày nếu có lỗi.' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('pipe chặn mô tả 6001 ký tự và mô tả ngắn 401 ký tự bằng câu tiếng Việt', async () => {
    const pipe = createValidationPipe();
    const run = (body: object) => pipe.transform(body, { type: 'body', metatype: UpdateProductDto, data: undefined }).then(() => null, (e: { response: { message: string[] } }) => e.response.message);
    expect(await run({ description: 'a'.repeat(6001) })).toEqual(['Mô tả không được dài quá 6000 ký tự.']);
    expect(await run({ shortDesc: 'b'.repeat(401) })).toEqual(['Mô tả ngắn không được dài quá 400 ký tự.']);
  });

  it('thêm danh mục có mục con vào sản phẩm → 400 nêu tên, không ghi; kiểm lá chỉ với id mới thêm', async () => {
    const { svc, update, prisma } = setup(row({ categoryIds: ['cu'] }), 'all', 1, [{ name: 'Gia dụng' }]);
    await expect(svc.update('a1', 'p1', { categoryIds: ['cu', 'cha'] })).rejects.toThrow(CATEGORY_MSG.notLeaf('Gia dụng'));
    expect(update).not.toHaveBeenCalled();
    // `cu` đã có sẵn trên sản phẩm nên không bị hỏi lại (dữ liệu gán vào cha từ trước vẫn giữ được khi sửa trường khác).
    expect(prisma.category.findMany.mock.calls[1][0].where).toEqual({ id: { in: ['cha'] }, children: { some: {} } });
  });

  it('giữ nguyên danh mục cũ (kể cả cha có con) khi sửa: không kiểm lá, không lỗi', async () => {
    const { svc, update, prisma } = setup(row({ categoryIds: ['cha'] }), 'all', 1, [{ name: 'Gia dụng' }]);
    await svc.update('a1', 'p1', { categoryIds: ['cha'] });
    expect(prisma.category.findMany).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalled();
  });

  it('danh mục không tồn tại → 400, không ghi', async () => {
    const { svc, update } = setup(row(), []);
    await expect(svc.update('a1', 'p1', { categoryIds: ['ghost'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('ghi danh mục trong transaction giữ khoá cây, rồi mới kiểm và ghi', async () => {
    const order: string[] = [];
    const { svc, prisma } = setup();
    prisma.$executeRaw.mockImplementation((async (sql: readonly string[]) => void order.push(sql.join('?').includes('FOR UPDATE') ? 'row-lock' : 'lock')) as never);
    prisma.category.findMany.mockImplementation((async ({ where }: { where: { children?: unknown } }) => (where.children ? [] : (order.push('check'), [{ id: 'c1' }]))) as never);
    prisma.product.update.mockImplementation((async ({ data }: { data: object }) => (order.push('write'), { ...row(), ...data })) as never);
    await svc.update('a1', 'p1', { categoryIds: ['c1'] });
    expect(order).toEqual(['lock', 'row-lock', 'check', 'write']);
  });

  it('danh mục ma đã nằm trên sản phẩm (bị xoá từ trước) được bỏ khi lưu, không chặn mãi mãi', async () => {
    const { svc, update } = setup(row({ categoryIds: ['ghost', 'c1'] }), ['c1', 'c2']);
    await svc.update('a1', 'p1', { categoryIds: ['ghost', 'c1', 'c2'] });
    expect(update.mock.calls[0][0].data.categoryIds).toEqual(['c1', 'c2']);
  });

  it('danh mục ma mới thêm vào vẫn bị chặn', async () => {
    const { svc, update } = setup(row({ categoryIds: ['c1'] }), ['c1']);
    await expect(svc.update('a1', 'p1', { categoryIds: ['c1', 'ghost'] })).rejects.toThrow(/không còn tồn tại/);
    expect(update).not.toHaveBeenCalled();
  });

  it('trần 10 danh mục chỉ chặn khi số danh mục tăng; đang quá trần (do gán hàng loạt cũ) mà bỏ bớt thì lưu được', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `c${i}`);
    const down = setup(row({ categoryIds: eleven }));
    await down.svc.update('a1', 'p1', { categoryIds: eleven.slice(0, 10) });
    expect(down.update.mock.calls[0][0].data.categoryIds).toHaveLength(10);
    const stillOver = setup(row({ categoryIds: eleven }));
    await stillOver.svc.update('a1', 'p1', { categoryIds: eleven.slice(0, 11) });
    expect(stillOver.update).toHaveBeenCalled();
    const ten = eleven.slice(0, 10);
    const up = setup(row({ categoryIds: ten }));
    await expect(up.svc.update('a1', 'p1', { categoryIds: [...ten, 'c10'] })).rejects.toThrow(/Tối đa 10 danh mục/);
    expect(up.update).not.toHaveBeenCalled();
  });

  it('trần 10 tính trên danh mục còn sống đã có, không tính danh mục ma: 10 sống + 3 ma, thêm 2 mới thì bị chặn', async () => {
    const live = Array.from({ length: 10 }, (_, i) => `c${i}`);
    const stored = [...live, 'g1', 'g2', 'g3'];
    const { svc, update } = setup(row({ categoryIds: stored }), [...live, 'n1', 'n2']);
    await expect(svc.update('a1', 'p1', { categoryIds: [...stored, 'n1', 'n2'] })).rejects.toThrow(/Tối đa 10 danh mục/);
    expect(update).not.toHaveBeenCalled();
  });

  it('ẩn sản phẩm luôn được; bật lại bị chặn khi Pancake đang giữ hoặc chưa duyệt', async () => {
    const held = setup(row({ isActive: false, pancakeHold: 'NO_PRICE' }));
    await expect(held.svc.update('a1', 'p1', { isActive: true })).rejects.toBeInstanceOf(ConflictException);
    const pending = setup(row({ isActive: false, approvalStatus: 'PENDING' }));
    await expect(pending.svc.update('a1', 'p1', { isActive: true })).rejects.toBeInstanceOf(BadRequestException);
    expect(held.update).not.toHaveBeenCalled();
    const hide = setup(row({ pancakeHold: 'NO_PRICE' }));
    await hide.svc.update('a1', 'p1', { isActive: false });
    expect(hide.update.mock.calls[0][0].data).toEqual({ isActive: false });
    const show = setup(row({ isActive: false }));
    await show.svc.update('a1', 'p1', { isActive: true });
    expect(show.update.mock.calls[0][0].data).toEqual({ isActive: true });
  });

  it('sản phẩm của đối tác: không sửa ảnh/mô tả được, vẫn ẩn/hiện, nổi bật, danh mục', async () => {
    const { svc, update } = setup(row({ storefrontId: 'sf1', pancakeId: null }));
    await expect(svc.update('a1', 'p1', { description: 'x' })).rejects.toThrow('đối tác tự sửa');
    await expect(svc.update('a1', 'p1', { images: [] })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
    await svc.update('a1', 'p1', { isFeatured: true });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('hàng đối tác: bật hay tắt đều bị chặn ở đây (đi qua luồng gian hàng/duyệt), gửi lại đúng trạng thái hiện tại thì không sao', async () => {
    const off = setup(row({ storefrontId: 'sf1', pancakeId: null, isActive: false }));
    await expect(off.svc.update('a1', 'p1', { isActive: true })).rejects.toThrow('qua gian hàng');
    const on = setup(row({ storefrontId: 'sf1', pancakeId: null, isActive: true }));
    await expect(on.svc.update('a1', 'p1', { isActive: false })).rejects.toThrow('qua gian hàng');
    expect(on.update).not.toHaveBeenCalled();
    await on.svc.update('a1', 'p1', { isActive: true, isFeatured: true });
    expect(on.update.mock.calls[0][0].data).toEqual({ isFeatured: true });
  });

  it('bật sản phẩm không còn biến thể nào đang bán (ví dụ đã chuyển hết sang đối tác) → 400, không ghi', async () => {
    const { svc, update, prisma } = setup(row({ isActive: false }), 'all', 0);
    await expect(svc.update('a1', 'p1', { isActive: true })).rejects.toThrow('không còn biến thể');
    expect(prisma.variation.count).toHaveBeenCalledWith({ where: { productId: 'p1', isActive: true } });
    expect(update).not.toHaveBeenCalled();
  });

  it('không có gì đổi thì không ghi; tên và giá không có đường nào để sửa', async () => {
    const { svc, update } = setup();
    await svc.update('a1', 'p1', {});
    expect(update).not.toHaveBeenCalled();
    const body = { name: 'Tên khác', basePrice: 1, salePrice: 1, pancakeId: 'x' };
    const dto = plainToInstance(UpdateProductDto, body);
    expect(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).length).toBe(4);
  });

  it('báo ngay khi sản phẩm không tồn tại', async () => {
    await expect(setup(null).svc.update('a1', 'zz', { isFeatured: true })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('UpdateProductDto', () => {
  const bad = (b: object) => validateSync(plainToInstance(UpdateProductDto, b), { whitelist: true, forbidNonWhitelisted: true }).length;
  it('nhận body hợp lệ và shortDesc null', () => {
    expect(bad({ images: ['https://x/a.jpg'], description: 'a', shortDesc: null, isActive: false, isFeatured: true, categoryIds: ['c'] })).toBe(0);
  });
  it('nhận ifImagesEmpty boolean, từ chối chuỗi', () => {
    expect(bad({ images: ['https://x/a.jpg'], ifImagesEmpty: true })).toBe(0);
    expect(bad({ ifImagesEmpty: 'yes' })).toBeGreaterThan(0);
  });
  it.each([
    ['description không phải chuỗi', { description: 5 }],
    ['isActive không phải boolean', { isActive: 'yes' }],
    ['quá 40 ảnh', { images: Array.from({ length: 41 }, () => 'https://x/a.jpg') }],
    ['mô tả quá dài', { description: 'x'.repeat(6001) }],
    ['images null', { images: null }],
  ])('từ chối: %s', (_l, b) => expect(bad(b)).toBeGreaterThan(0));
});

describe('ProductAdminService — nhật ký sửa một sản phẩm', () => {
  it('ghi ai sửa món nào, từng trường cũ và mới, cùng giao dịch với lệnh ghi', async () => {
    const { svc, prisma } = setup();
    await svc.update('a1', 'p1', { description: ' Mô tả mới ', isFeatured: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'a1',
        action: 'PRODUCT_EDIT',
        targetType: 'PRODUCT',
        targetIds: ['p1'],
        payload: { name: 'Tinh dầu sả', before: { description: 'Mô tả cũ', isFeatured: false }, after: { description: 'Mô tả mới', isFeatured: true } },
      },
    });
  });

  it('người khác vừa lưu xen giữa: giá trị cũ trong sổ là bản thật sự bị thay, đọc lại sau khi khoá dòng', async () => {
    const { svc, prisma } = setup();
    prisma.product.findUnique.mockResolvedValueOnce(row()).mockResolvedValue(row({ description: 'Bản người khác vừa lưu' }));
    await svc.update('a1', 'p1', { description: 'Mô tả mới' });
    expect(prisma.adminAuditLog.create.mock.calls[0][0].data.payload.before).toEqual({ description: 'Bản người khác vừa lưu' });
  });

  it('sổ không thành thì sửa cũng không thành: lỗi ghi sổ trả ra ngoài', async () => {
    const { svc, prisma } = setup();
    prisma.adminAuditLog.create.mockRejectedValue(new Error('sổ hỏng'));
    await expect(svc.update('a1', 'p1', { isFeatured: true })).rejects.toThrow('sổ hỏng');
  });

  it('ảnh tải lên (base64) chỉ ghi dung lượng, không chép cả ảnh vào sổ; link ảnh giữ nguyên', async () => {
    const { svc, prisma } = setup();
    await svc.update('a1', 'p1', { images: [PNG, 'https://cdn.example.com/a.jpg'] });
    const { payload } = prisma.adminAuditLog.create.mock.calls[0][0].data;
    expect(payload.after.images).toEqual([`(ảnh tải lên, ${PNG.length} ký tự)`, 'https://cdn.example.com/a.jpg']);
    expect(JSON.stringify(payload)).not.toContain('base64');
  });

  it('bấm Lưu mà không đổi gì: không ghi sổ; danh mục ghi đúng bản đã lưu', async () => {
    const { svc, prisma } = setup(row({ categoryIds: ['c0'] }));
    await svc.update('a1', 'p1', { isFeatured: false, description: 'Mô tả cũ' });
    expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
    await svc.update('a1', 'p1', { categoryIds: ['c1'] });
    expect(prisma.adminAuditLog.create.mock.calls[0][0].data.payload).toMatchObject({ before: { categoryIds: ['c0'] }, after: { categoryIds: ['c1'] } });
  });
});

describe('ProductAdminService — câu chuyện sản phẩm (storyConfig)', () => {
  const story = {
    version: 1,
    enabled: true,
    scenes: [{ kind: 'variant_arc', items: [{ label: '300ml', ambient: 'leaf' }] }],
  };

  it('lưu storyConfig hợp lệ, không đụng thumbnail', async () => {
    const { svc, update } = setup();
    await svc.update('a1', 'p1', { storyConfig: story });
    const data = update.mock.calls[0][0].data;
    expect(data.storyConfig).toEqual(story);
    expect(data).not.toHaveProperty('thumbnail');
  });

  it('null xoá storyConfig', async () => {
    const { svc, update } = setup(row({ storyConfig: story }));
    await svc.update('a1', 'p1', { storyConfig: null });
    expect(update.mock.calls[0][0].data.storyConfig).toBeDefined();
    expect(update.mock.calls[0][0].data.storyConfig).not.toEqual(story);
  });

  it('từ chối storyConfig sai bằng 400 và không ghi', async () => {
    const { svc, update } = setup();
    const bad = { ...story, scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 't', body: 'b', layers: [{ id: 'l', imageUrl: 'javascript:alert(1)', label: 'x', from: 'top', xPct: 1, yPct: 1, scale: 1, rotateDeg: 0 }] }] }] };
    await expect(svc.update('a1', 'p1', { storyConfig: bad })).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('ảnh của câu chuyện trỏ vào ô không còn ảnh: 400, không ghi', async () => {
    const { svc, update } = setup();
    const broken = { version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 't', body: 'b', layers: [], part: 'what', photoUrl: '/public-image/product/p1/9' }] }] };
    await expect(svc.update('a1', 'p1', { storyConfig: broken })).rejects.toThrow('ảnh sản phẩm không còn');
    expect(update).not.toHaveBeenCalled();
  });

  it('hàng đối tác vẫn được admin gắn storyConfig (khác ảnh và mô tả)', async () => {
    const { svc, update } = setup(row({ storefrontId: 'sf1' }));
    await svc.update('a1', 'p1', { storyConfig: story });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('xem trả storyConfig, thiếu thì null', async () => {
    expect(await setup(row({ storyConfig: story })).svc.get('p1')).toMatchObject({ storyConfig: story });
    expect(await setup().svc.get('p1')).toMatchObject({ storyConfig: null });
  });

  it('DTO nhận object và null, từ chối chuỗi', () => {
    const bad = (b: object) => validateSync(plainToInstance(UpdateProductDto, b), { whitelist: true, forbidNonWhitelisted: true }).length;
    expect(bad({ storyConfig: story })).toBe(0);
    expect(bad({ storyConfig: null })).toBe(0);
    expect(bad({ storyConfig: 'x' })).toBeGreaterThan(0);
  });
});

describe('ProductAdminService — dữ liệu cho Story Studio', () => {
  it('xem trả thành phần, chứng nhận và biến thể (id, tên) để tự sinh kịch bản', async () => {
    const ingredients = [{ name: 'Bồ kết', benefit: 'Làm sạch dịu nhẹ' }];
    const { svc } = setup(row({ ingredients, certifications: ['Vegan'], variations: [{ id: 'v1', name: '300ml' }, { id: 'v2', name: '500ml' }] }));
    expect(await svc.get('p1')).toMatchObject({
      ingredients,
      certifications: ['Vegan'],
      variations: [{ id: 'v1', name: '300ml' }, { id: 'v2', name: '500ml' }],
    });
  });

  it('thiếu thì trả null, mảng rỗng, mảng rỗng', async () => {
    expect(await setup().svc.get('p1')).toMatchObject({ ingredients: null, certifications: [], variations: [] });
  });

  it('GET chỉ đọc biến thể đang bán, theo thứ tự ổn định', async () => {
    const { svc, prisma } = setup();
    await svc.get('p1');
    const select = (prisma.product.findUnique as jest.Mock).mock.calls[0][0].select;
    expect(select.variations).toMatchObject({ where: { isActive: true }, select: { id: true, name: true } });
  });
});

describe('ProductAdminService — tồn web theo phân loại', () => {
  it('xem trả tồn của mọi phân loại, kể cả đang tắt và hết hàng, theo thứ tự ổn định', async () => {
    const stored = [
      { id: 'v1', name: '300ml', sku: 'A-300', stock: 12, isActive: true },
      { id: 'v2', name: '500ml', sku: 'A-500', stock: 0, isActive: true },
      { id: 'v3', name: '5L', sku: 'A-5L', stock: 3, isActive: false },
    ];
    const { svc, prisma } = setup();
    prisma.variation.findMany.mockResolvedValue(stored);
    expect(await svc.get('p1')).toMatchObject({ webStock: stored });
    expect(prisma.variation.findMany).toHaveBeenCalledWith({
      where: { productId: 'p1' },
      select: { id: true, name: true, sku: true, stock: true, isActive: true },
      orderBy: [{ retailPrice: 'asc' }, { sku: 'asc' }, { id: 'asc' }],
    });
  });
});

describe('ProductAdminService — video YouTube', () => {
  const MP4 = 'https://content.pancake.vn/v/a.mp4';
  const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

  it('chuẩn hoá mọi dạng link, bỏ trùng và dòng trống, giữ video Pancake đứng trước', async () => {
    const { svc, updateMany } = setup(row({ videos: [MP4, 'https://youtu.be/aaaaaaaaaaa'] }));
    await svc.update('a1', 'p1', { youtubeVideos: ['https://youtu.be/dQw4w9WgXcQ?t=3', '', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'youtube.com/watch?v=bbbbbbbbbbb'] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', videos: { equals: [MP4, 'https://youtu.be/aaaaaaaaaaa'] } },
      data: { videos: [MP4, YT, 'https://www.youtube.com/watch?v=bbbbbbbbbbb'] },
    });
  });

  it('mảng rỗng gỡ hết YouTube, giữ video Pancake; không đổi gì thì không ghi', async () => {
    const { svc, updateMany, update } = setup(row({ videos: [MP4, YT] }));
    await svc.update('a1', 'p1', { youtubeVideos: [] });
    expect(updateMany.mock.calls[0][0].data).toEqual({ videos: [MP4] });
    const same = setup(row({ videos: [MP4, YT] }));
    expect(await same.svc.update('a1', 'p1', { youtubeVideos: ['https://youtu.be/dQw4w9WgXcQ'] })).toMatchObject({ youtubeVideos: [YT], fileVideoCount: 1 });
    expect(same.updateMany).not.toHaveBeenCalled();
    expect(same.update).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('7 dòng nhưng chỉ 6 video khác nhau thì lưu được', async () => {
    const { svc, updateMany } = setup(row({ videos: [] }));
    const six = Array.from({ length: 6 }, (_, i) => `https://youtu.be/${String(i).repeat(11)}`);
    await svc.update('a1', 'p1', { youtubeVideos: [...six, six[0]!] });
    expect((updateMany.mock.calls[0]![0] as { data: { videos: string[] } }).data.videos).toHaveLength(6);
  });

  it('link không phải YouTube hoặc quá 6 video → 400, không ghi', async () => {
    const { svc, updateMany } = setup(row({ videos: [] }));
    await expect(svc.update('a1', 'p1', { youtubeVideos: ['https://vimeo.com/123'] })).rejects.toThrow(/không phải một video YouTube/);
    const seven = Array.from({ length: 7 }, (_, i) => `https://youtu.be/${String(i).repeat(11)}`);
    await expect(svc.update('a1', 'p1', { youtubeVideos: seven })).rejects.toThrow(/Tối đa 6 video/);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đồng bộ Pancake vừa đổi cột videos giữa lúc đọc và ghi → 409, không ghi các trường khác', async () => {
    const { svc, updateMany, update } = setup(row({ videos: [MP4] }));
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.update('a1', 'p1', { youtubeVideos: [YT], isFeatured: true })).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('hàng đối tác: không sửa video ở đây', async () => {
    const { svc } = setup(row({ storefrontId: 'sf1', videos: [] }));
    await expect(svc.update('a1', 'p1', { youtubeVideos: [YT] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('xem: tách link YouTube và đếm video tệp', async () => {
    const { svc } = setup(row({ videos: [MP4, YT] }));
    expect(await svc.get('p1')).toMatchObject({ youtubeVideos: [YT], fileVideoCount: 1 });
    expect(await setup(row()).svc.get('p1')).toMatchObject({ youtubeVideos: [], fileVideoCount: 0 });
  });

  it('DTO: dán 7 dòng có dòng trùng vẫn qua DTO (service bỏ trùng rồi mới đếm); thân quá lớn bị chặn bằng câu tiếng Việt', () => {
    const ok = validateSync(plainToInstance(UpdateProductDto, { youtubeVideos: [YT] }));
    expect(ok).toHaveLength(0);
    expect(validateSync(plainToInstance(UpdateProductDto, { youtubeVideos: Array(7).fill(YT) }))).toHaveLength(0);
    const tooMany = validateSync(plainToInstance(UpdateProductDto, { youtubeVideos: Array(13).fill(YT) }));
    expect(JSON.stringify(tooMany)).toContain('Tối đa 6 video YouTube');
    expect(validateSync(plainToInstance(UpdateProductDto, { youtubeVideos: 'x' })).length).toBeGreaterThan(0);
  });
});

describe('activeChangeProblem (W138: luật bật/tắt dùng chung với sửa hàng loạt)', () => {
  const ok = { storefrontId: null, pancakeHold: null, approvalStatus: 'APPROVED' };
  it('tắt sản phẩm của mình luôn được; hàng đối tác không đổi ở đây (cả bật lẫn tắt)', () => {
    expect(activeChangeProblem(ok, 0, false)).toBeNull();
    expect(activeChangeProblem({ ...ok, storefrontId: 's' }, 3, false)?.message).toContain('Hàng của đối tác');
    expect(activeChangeProblem({ ...ok, storefrontId: 's' }, 3, true)?.kind).toBe('bad');
  });
  it('bật: Pancake giữ → conflict; chưa duyệt, không còn biến thể → bad; đủ điều kiện → null', () => {
    expect(activeChangeProblem({ ...ok, pancakeHold: 'REMOVED' }, 3, true)?.kind).toBe('conflict');
    expect(activeChangeProblem({ ...ok, approvalStatus: 'PENDING_REVIEW' }, 3, true)?.message).toContain('chưa được duyệt');
    expect(activeChangeProblem(ok, 0, true)?.message).toContain('không còn biến thể');
    expect(activeChangeProblem(ok, 2, true)).toBeNull();
  });
});
