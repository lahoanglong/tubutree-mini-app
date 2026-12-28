import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { SearchMatchService } from '../../src/modules/catalog/search-match.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PROD_CATALOG_2026_11_12 } from '../../../../packages/app-core/src/commerce/prod-catalog-full.fixture';

/**
 * Tìm kiếm tiếng Việt trên Postgres THẬT, cờ `catalog.search_fuzzy_enabled` bật: bốn cách gõ không dấu của khách phải ra ĐÚNG món bán chạy
 * nhất (30 ngày) ở vị trí đầu, và p95 của cả lượt `CatalogService.list` (trang 1, không đệm khớp) dưới 50 ms trên ~5.200 món.
 *
 * Dữ liệu: 111 tên PROD (fixture) + món khu Thực phẩm/Hoa theo tên thật của nguồn (Chợ Deli "Thịt ba rọi rút sườn 500g", thẻ dịp của La Vie)
 * + 5.000 món lấp chỗ ghép từ cùng bộ chữ (để LIKE và regex có nhiều dòng ứng viên như catalog lớn). Món lấp không có lượt bán 30 ngày.
 */
const P = 'vnr';
const FILLER = 5000;
const RUNS = 30;
const BUDGET_MS = 50;

interface Seed {
  key: string;
  name: string;
  sold30d: number;
  sold?: number;
  stock?: number;
  tags?: string[];
}

const SEEDS: Seed[] = [
  { key: 'chen-top', name: 'Nước rửa chén Fuwa3e hương sả chanh 3,8L', sold30d: 120, sold: 300 },
  { key: 'chen-oos', name: 'Nước rửa chén Fuwa3e 5L', sold30d: 500, sold: 2000, stock: 0 },
  { key: 'chen-low', name: 'Rửa chén sinh học bồ hòn 500ml', sold30d: 5, sold: 900 },
  // Thẻ như PROD: đồng bộ đầy đủ chỉ gắn bộ sưu tập nguồn (dd0cc8a6b), chỉ importer cũ gắn dip-*.
  { key: 'hong-top', name: 'Bó hoa hồng đỏ Ecuador 20 bông', sold30d: 40, tags: ['bo-hoa', 'hoa-hong-ecuador'] },
  { key: 'hong-box', name: 'Hộp hoa hồng pastel', sold30d: 10, tags: ['dip-sinh-nhat'] },
  { key: 'bong-tay', name: 'Bông tẩy trang màu hồng 100 miếng', sold30d: 90 },
  { key: 'roi-top', name: 'Thịt ba rọi rút sườn 500g', sold30d: 80 },
  { key: 'chi-low', name: 'Thịt ba chỉ heo 300g', sold30d: 20 },
  { key: 'bday-box', name: 'Hộp hoa sinh nhật', sold30d: 15, tags: ['set-hoa-qua'] },
  { key: 'nen', name: 'Nến sinh nhật số vàng', sold30d: 200 },
  { key: 'goi', name: 'Dầu gội thảo mộc Pơ Lang', sold30d: 2 },
  { key: 'go', name: 'Dầu lau sàn gỗ hương quế', sold30d: 60 },
  // "tra" không dấu là đầu của "trái", "trang" và là trọn từ trong "cá tra".
  { key: 'tra', name: 'Trà gạo lứt rang 500g', sold30d: 1 },
  { key: 'say', name: 'Trái cây sấy dẻo thập cẩm', sold30d: 70 },
  { key: 'trang', name: 'Nước tẩy trang hoa cúc', sold30d: 150 },
  { key: 'ca-tra', name: 'Cá tra phi lê 500g', sold30d: 300 },
  { key: 'chi-oos', name: 'Thịt ba chỉ bò 300g', sold30d: 2, stock: 0 },
  { key: 'non-oos', name: 'Nón sinh nhật giấy', sold30d: 0, stock: 0 },
];

const CASES: { q: string; top: string }[] = [
  { q: 'trà', top: 'tra' },
  { q: 'rua chen', top: 'chen-top' },
  { q: 'bong hong', top: 'hong-top' },
  { q: 'thit ba chi', top: 'roi-top' },
  { q: 'qua sinh nhat', top: 'hong-top' },
];

/**
 * Câu có hai từ vùng miền: `name` là món viết theo cặp từ kia, chỉ khớp chính xác khi thay CẢ hai cụm (câu cuối còn khớp nhờ chữ thừa
 * "20 bông"). Soạn tay theo cách ghép tên hàng thực phẩm và hoa, không lấy từ nhật ký tìm kiếm.
 */
const TWO_DIALECT: { q: string; name: string }[] = [
  { q: 'thịt lợn ba rọi', name: 'Thịt heo ba chỉ 500g' },
  { q: 'thit lon ba roi', name: 'Thịt heo ba chỉ tươi 300g' },
  { q: 'ba rọi thịt lợn', name: 'Ba chỉ thịt heo cắt lát' },
  { q: 'thịt heo ba chỉ', name: 'Thịt lợn ba rọi khay 500g' },
  { q: 'thịt lợn ba chỉ', name: 'Thịt heo ba rọi cắt lát 300g' },
  { q: 'thịt heo ba rọi', name: 'Thịt lợn ba chỉ khay 1kg' },
  { q: 'thịt lợn ba rọi rút sườn', name: 'Thịt heo ba chỉ rút sườn 500g' },
  { q: 'sườn lợn ba rọi', name: 'Sườn heo ba chỉ 500g' },
  { q: 'giò heo thịt heo', name: 'Combo giò lợn và thịt lợn xay' },
  { q: 'mỡ lợn thịt lợn', name: 'Combo mỡ heo và thịt heo xay' },
  { q: 'dưa leo ngò rí', name: 'Combo dưa chuột, rau mùi' },
  { q: 'cá lóc ngò rí', name: 'Cá quả làm sạch kèm rau mùi' },
  { q: 'khoai mì bắp mỹ', name: 'Combo khoai sắn, ngô Mỹ' },
  { q: 'trái cây dưa leo', name: 'Set hoa quả dưa chuột ăn liền' },
  { q: 'bông hồng bông cúc', name: 'Bó hoa hồng mix hoa cúc tana' },
  { q: 'bó bông hồng bông ly', name: 'Bó hoa hồng và hoa ly trắng' },
  { q: 'bông hướng dương bông hồng', name: 'Giỏ hoa hướng dương, hoa hồng cam' },
  { q: 'bông cẩm chướng bông hồng', name: 'Hộp hoa cẩm chướng, hoa hồng pastel' },
  { q: 'hoa tulip hoa hồng', name: 'Bó bông tulip và bông hồng' },
  { q: 'bông lan bông cúc', name: 'Chậu hoa lan kèm hoa cúc 20 bông' },
];

const WORDS = ['nuoc', 'rua', 'chen', 'hoa', 'hong', 'thit', 'ba', 'chi', 'qua', 'sinh', 'nhat', 'bong', 'giat', 'tam', 'goi', 'dau', 'xa', 'lau', 'san', 'be'];
const fillerName = (i: number) => `Hàng ${[0, 1, 2].map((k) => WORDS[(i * (k + 3) + k * 7) % WORDS.length]).join(' ')} ${i}`;

const flag = (on: boolean) => ({ get: async (key: string, fb: unknown) => (key === 'catalog.search_fuzzy_enabled' ? on : fb) }) as unknown as SystemConfigService;

function p95(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]!;
}

describe('Tìm kiếm tiếng Việt: đúng món chuyển đổi cao nhất, dưới 50 ms (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const keyOf = new Map<string, string>();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await prisma.variation.deleteMany({ where: { productId: { startsWith: P } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: P } } });

    const rows = [
      ...SEEDS.map((s) => ({ ...s, id: `${P}s-${s.key}` })),
      ...TWO_DIALECT.map((c, i) => ({ key: `two${i}`, name: c.name, sold30d: 0, id: `${P}t-${i}` })),
      ...PROD_CATALOG_2026_11_12.map((r, i) => ({ key: `prod${i}`, name: r.name, sold30d: 0, sold: (i * 7) % 13, id: `${P}p-${i}` })),
      ...Array.from({ length: FILLER }, (_, i) => ({ key: `f${i}`, name: fillerName(i), sold30d: 0, sold: i % 50, id: `${P}f-${i}` })),
    ] as (Seed & { id: string })[];
    for (const r of rows) keyOf.set(`${P}-${r.key}`, r.key);
    await prisma.product.createMany({
      data: rows.map((r) => ({
        id: r.id,
        pancakeId: `${r.id}-pc`,
        brand: 'Khác',
        slug: `${P}-${r.key}`,
        name: r.name,
        description: P,
        basePrice: 100_000,
        isActive: true,
        approvalStatus: 'APPROVED' as const,
        soldApp: r.sold ?? 0,
        soldApp30d: r.sold30d,
        tags: r.tags ?? [],
      })),
    });
    await prisma.variation.createMany({
      data: rows.map((r) => ({
        pancakeId: `${r.id}-v`,
        productId: r.id,
        sku: `${r.id}-sku`,
        name: 'Mặc định',
        attributes: {},
        retailPrice: 100_000,
        stock: r.stock ?? 5,
        isActive: true,
      })),
    });
    await prisma.$executeRawUnsafe('ANALYZE products');
    await prisma.$executeRawUnsafe('ANALYZE variations');
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.variation.deleteMany({ where: { productId: { startsWith: P } } });
      await prisma.product.deleteMany({ where: { id: { startsWith: P } } });
    }
    await moduleRef?.close();
  });

  const catalog = (on: boolean) => new CatalogService(prisma, undefined, undefined, undefined, new SearchMatchService(prisma, flag(on)));
  const ours = (data: { slug: string }[]) => data.filter((d) => d.slug.startsWith(`${P}-`)).map((d) => keyOf.get(d.slug));

  it.each(CASES)('cờ bật: "$q" ra $top đầu tiên', async ({ q, top }) => {
    const res = await catalog(true).list({ page: 1, limit: 20, q });
    expect(ours(res.data)[0]).toBe(top);
  });

  /** Mốc so: cùng mã, bỏ biến thể thay hai nhóm. */
  function singleSwapCatalog(): CatalogService {
    const match = new SearchMatchService(prisma, flag(true));
    const full = match.expansion.bind(match);
    match.expansion = async (raw) => {
      const exp = await full(raw);
      return exp && { ...exp, variants: exp.variants.filter((v) => !v.also) };
    };
    return new CatalogService(prisma, undefined, undefined, undefined, match);
  }

  it('20 câu có hai từ vùng miền: câu nào cũng ra món viết theo cặp từ kia, không câu nào tụt hạng', async () => {
    const before = singleSwapCatalog();
    const after = catalog(true);
    const rank = async (svc: CatalogService, q: string, key: string) => ours((await svc.list({ page: 1, limit: 60, q })).data).indexOf(key) + 1;
    const table: { q: string; name: string; before: number; after: number }[] = [];
    for (const [i, c] of TWO_DIALECT.entries()) {
      table.push({ q: c.q, name: c.name, before: await rank(before, c.q, `two${i}`), after: await rank(after, c.q, `two${i}`) });
    }
    console.log(`TWO-DIALECT (vị trí, 0 = không ra):\n${table.map((r) => `${r.q} | ${r.name} | ${r.before} | ${r.after}`).join('\n')}`);
    expect(table.filter((r) => r.after === 0).map((r) => r.q)).toEqual([]);
    expect(table.filter((r) => r.before > 0 && r.after > r.before).map((r) => r.q)).toEqual([]);
  });

  it('cờ bật: hàng hết không chiếm đầu dù bán nhiều hơn; "bông tẩy trang" không lên trước hoa hồng; nến không lọt "quà sinh nhật"', async () => {
    const svc = catalog(true);
    const chen = ours((await svc.list({ page: 1, limit: 20, q: 'rua chen' })).data);
    expect(chen.indexOf('chen-oos')).toBeGreaterThan(chen.indexOf('chen-top'));
    const hong = ours((await svc.list({ page: 1, limit: 20, q: 'bong hong' })).data);
    expect(hong.indexOf('hong-box')).toBeGreaterThan(-1);
    expect(hong.indexOf('bong-tay') === -1 || hong.indexOf('bong-tay') > hong.indexOf('hong-box')).toBe(true);
    const bday = ours((await svc.list({ page: 1, limit: 60, q: 'qua sinh nhat' })).data);
    expect(bday).toEqual(expect.arrayContaining(['hong-top', 'hong-box', 'bday-box']));
    expect(bday).not.toContain('nen');
  });

  it('gợi ý khi gõ dở: "dau go" đưa dầu gội lên trước dầu lau sàn gỗ dù bán ít hơn', async () => {
    const slugs = (await catalog(true).suggest('dau go')).map((r: { slug: string }) => r.slug);
    const keys = slugs.filter((s) => s.startsWith(`${P}-`)).map((s) => keyOf.get(s));
    expect(keys.indexOf('goi')).toBeGreaterThan(-1);
    expect(keys.indexOf('go') === -1 || keys.indexOf('goi') < keys.indexOf('go')).toBe(true);
  });

  it('"tra" không dấu: món trọn từ đứng trên "trái cây sấy" và "tẩy trang" dù bán ít hơn', async () => {
    const res = ours((await catalog(true).list({ page: 1, limit: 60, q: 'tra' })).data);
    expect(res.indexOf('tra')).toBeGreaterThan(-1);
    for (const lower of ['say', 'trang']) expect(res.indexOf(lower) === -1 || res.indexOf('tra') < res.indexOf(lower)).toBe(true);
  });

  it('gợi ý "trà": món trà đứng đầu', async () => {
    const slugs = (await catalog(true).suggest('trà')).map((r: { slug: string }) => r.slug);
    expect(slugs[0]).toBe(`${P}-tra`);
  });

  // Món khớp nhờ từ vùng miền hay thẻ dịp không chứa chữ khách gõ: gõ có dấu không được đẩy chúng xuống.
  it('gõ có dấu "thịt ba chỉ", "sinh nhật": thứ tự còn hàng và bán chạy giữ nguyên', async () => {
    const svc = catalog(true);
    const rank = async (q: string) => {
      const res = ours((await svc.list({ page: 1, limit: 60, q })).data);
      return (key: string) => {
        expect(res).toContain(key);
        return res.indexOf(key);
      };
    };
    const meat = await rank('thịt ba chỉ');
    expect(meat('roi-top')).toBeLessThan(meat('chi-low'));
    expect(meat('chi-low')).toBeLessThan(meat('chi-oos'));
    const bday = await rank('sinh nhật');
    expect(bday('hong-top')).toBeLessThan(bday('bday-box'));
    expect(bday('hong-box')).toBeLessThan(bday('non-oos'));
  });

  it('cờ tắt: kết quả như trước (không biến thể vùng miền, không thẻ dịp)', async () => {
    const svc = catalog(false);
    expect(ours((await svc.list({ page: 1, limit: 20, q: 'thit ba chi' })).data)).not.toContain('roi-top');
    expect(ours((await svc.list({ page: 1, limit: 20, q: 'qua sinh nhat' })).data)).not.toContain('hong-top');
  });

  it(`p95 cả lượt /products trang 1 dưới ${BUDGET_MS} ms cho từng truy vấn (cờ bật, không dùng đệm khớp)`, async () => {
    const svc = catalog(true);
    for (const c of CASES) await svc.list({ page: 1, limit: 20, q: c.q });
    const out: string[] = [];
    const worst: number[] = [];
    for (const c of CASES) {
      const ms: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        const t = process.hrtime.bigint();
        await svc.list({ page: 1, limit: 20, q: c.q });
        ms.push(Number(process.hrtime.bigint() - t) / 1e6);
      }
      worst.push(p95(ms));
      out.push(`${c.q}: p95 ${p95(ms).toFixed(1)} ms, median ${[...ms].sort((a, b) => a - b)[Math.floor(RUNS / 2)]!.toFixed(1)} ms`);
    }
    console.log(`VN-SEARCH latency (${FILLER + SEEDS.length + PROD_CATALOG_2026_11_12.length} món):\n${out.join('\n')}`);
    expect(Math.max(...worst)).toBeLessThan(BUDGET_MS);
  });

  // Hai bản chạy xen kẽ từng lượt để tải máy ảnh hưởng như nhau. Tỉ lệ chỉ in ra (dao động theo máy); trần tuyệt đối mới làm đỏ.
  it(`p95 câu có hai từ vùng miền dưới ${BUDGET_MS} ms, in tỉ lệ so với bản chỉ thay một cụm`, async () => {
    const before = singleSwapCatalog();
    const after = catalog(true);
    const ms = { before: [] as number[], after: [] as number[] };
    const time = async (svc: CatalogService, q: string, into: number[]) => {
      const t = process.hrtime.bigint();
      await svc.list({ page: 1, limit: 20, q });
      into.push(Number(process.hrtime.bigint() - t) / 1e6);
    };
    for (const c of TWO_DIALECT) await before.list({ page: 1, limit: 20, q: c.q });
    for (let i = 0; i < RUNS / 2; i++) {
      for (const c of TWO_DIALECT) {
        if (i % 2) await time(before, c.q, ms.before);
        await time(after, c.q, ms.after);
        if (!(i % 2)) await time(before, c.q, ms.before);
      }
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const line = (k: 'before' | 'after') => `${k}: p95 ${p95(ms[k]).toFixed(1)} ms, median ${median(ms[k]).toFixed(1)} ms`;
    console.log(`TWO-DIALECT latency (${ms.after.length} lượt mỗi bản)\n${line('before')}\n${line('after')}\np95 after/before ${(p95(ms.after) / p95(ms.before)).toFixed(2)}`);
    expect(p95(ms.after)).toBeLessThan(BUDGET_MS);
  });
});
