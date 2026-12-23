import { PrismaService } from '../../src/prisma/prisma.service';
import { applyOccasionPlan } from '../../src/modules/catalog/lveb/lveb-occasions';
import { randCode } from './helpers';

/** Bổ sung thẻ dịp trên Postgres THẬT: chỉ thêm thẻ, chạy lại không ghi gì, không đụng món ẩn, món gian khác hay món mang thẻ ngược nhóm. */
describe('Bổ sung thẻ dịp gian hoa (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = randCode(6).toLowerCase();
  const shop = `it-hoa-${tag}`;
  const slug = (n: string) => `lveb-it-${n}-${tag}`;
  const storefronts: string[] = [];

  const product = (storefrontId: string, n: string, tags: string[], isActive = true) =>
    prisma.product.create({ data: { storefrontId, fulfilment: 'MERCHANT', brand: 'IT', slug: slug(n), name: `IT ${n}`, description: 'mô tả gốc', basePrice: 1_000_000, salePrice: 900_000, isActive, tags } });
  const rows = () => prisma.product.findMany({ where: { storefrontId: { in: storefronts } }, orderBy: { slug: 'asc' } });
  const tagsOf = async (n: string) => (await prisma.product.findUniqueOrThrow({ where: { slug: slug(n) }, select: { tags: true } })).tags;
  const plan = () => [
    { slug: slug('bo'), name: 'IT bo', add: ['dip-sinh-nhat', 'dip-noel'] },
    { slug: slug('ke'), name: 'IT ke', add: ['dip-chia-buon'] },
    { slug: slug('an'), name: 'IT an', add: ['dip-noel'] },
    { slug: slug('khac'), name: 'IT khac', add: ['dip-noel'] },
    { slug: slug('buon-san'), name: 'IT buon-san', add: ['dip-sinh-nhat'] },
    { slug: slug('vui-san'), name: 'IT vui-san', add: ['dip-chia-buon'] },
    { slug: slug('khong-co'), name: 'IT khong-co', add: ['dip-noel'] },
  ];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    for (const s of [shop, `${shop}-khac`]) storefronts.push((await prisma.storefront.create({ data: { type: 'MERCHANT', isPartner: true, slug: s, title: 'IT hoa' }, select: { id: true } })).id);
    const [mine, other] = storefronts as [string, string];
    await product(mine, 'bo', ['hoa-tuoi-hcm', 'dip-noel']);
    await product(mine, 'ke', ['hoa-tuoi-hcm']);
    await product(mine, 'an', ['hoa-tuoi-hcm'], false);
    await product(other, 'khac', ['hoa-tuoi-hcm']);
    await product(mine, 'buon-san', ['hoa-tuoi-hcm', 'ke-hoa-chia-buon']);
    await product(mine, 'vui-san', ['hoa-tuoi-hcm', 'Sinh nhật']);
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { storefrontId: { in: storefronts } } });
    await prisma.storefront.deleteMany({ where: { id: { in: storefronts } } });
    await prisma.$disconnect();
  });

  it('chỉ thêm thẻ còn thiếu, mọi cột khác giữ nguyên', async () => {
    const before = await rows();
    const r = await applyOccasionPlan(prisma, plan(), shop);
    expect(r.added).toEqual({ 'dip-sinh-nhat': [slug('bo')], 'dip-chia-buon': [slug('ke')] });
    expect(r.skipped.map((s) => s.slug).sort()).toEqual([slug('an'), slug('buon-san'), slug('khac'), slug('khong-co'), slug('vui-san')].sort());
    expect(await tagsOf('bo')).toEqual(['hoa-tuoi-hcm', 'dip-noel', 'dip-sinh-nhat']);
    expect(await tagsOf('ke')).toEqual(['hoa-tuoi-hcm', 'dip-chia-buon']);
    const rest = (xs: Awaited<ReturnType<typeof rows>>) => xs.map((x) => ({ ...x, tags: null, updatedAt: null }));
    expect(rest(await rows())).toEqual(rest(before));
    for (const n of ['an', 'khac']) expect(await tagsOf(n)).toEqual(['hoa-tuoi-hcm']);
    expect(await tagsOf('buon-san')).toEqual(['hoa-tuoi-hcm', 'ke-hoa-chia-buon']);
    expect(await tagsOf('vui-san')).toEqual(['hoa-tuoi-hcm', 'Sinh nhật']);
  });

  it('chạy lại lần hai: không ghi dòng nào (kể cả updatedAt)', async () => {
    const before = await rows();
    expect((await applyOccasionPlan(prisma, plan(), shop)).added).toEqual({});
    expect(await rows()).toEqual(before);
  });

  it('hai lượt ghi cùng lúc: không thẻ nào bị thêm hai lần', async () => {
    const entry = [{ slug: slug('ke'), name: 'IT ke', add: ['dip-chia-buon'] }];
    await prisma.product.update({ where: { slug: slug('ke') }, data: { tags: ['hoa-tuoi-hcm'] } });
    await Promise.all([applyOccasionPlan(prisma, entry, shop), applyOccasionPlan(prisma, entry, shop)]);
    expect(await tagsOf('ke')).toEqual(['hoa-tuoi-hcm', 'dip-chia-buon']);
  });

  it('tên trong DB là hoa chia buồn thì không nhận dịp vui, dù tệp kế hoạch ghi tên khác', async () => {
    await prisma.product.update({ where: { slug: slug('ke') }, data: { name: 'Kệ hoa chia buồn', tags: ['hoa-tuoi-hcm'] } });
    const r = await applyOccasionPlan(prisma, [{ slug: slug('ke'), name: 'Bó hoa', add: ['dip-sinh-nhat'] }], shop);
    expect(r).toEqual({ added: {}, skipped: [{ slug: slug('ke'), reason: 'OPPOSITE_TAG' }] });
    expect(await tagsOf('ke')).toEqual(['hoa-tuoi-hcm']);
  });

  it('gian hàng không có: ném, không ghi', async () => {
    await expect(applyOccasionPlan(prisma, plan(), `${shop}-la`)).rejects.toThrow('gian hàng');
  });
});
