import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { SearchMatchService } from '../../src/modules/catalog/search-match.service';
import { foldVietnamese } from '../../src/modules/catalog/search-text';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PROD_CATALOG_2026_11_12 } from '../../../../packages/app-core/src/commerce/prod-catalog-full.fixture';

/**
 * Cách khách THẬT gõ (khác bộ 60 truy vấn sinh máy của search-fuzzy-bench): không dấu, thương hiệu gõ sai hay tách/dính, nhu cầu thay vì tên hàng,
 * kích cỡ, tiếng Anh. Chạy trên Postgres THẬT với tên 111 món PROD (fixture), cờ gõ sai BẬT, từ đồng nghĩa nạp sẵn bởi migration. Mỗi truy vấn
 * khai `must`: các chữ (đã gấp dấu) mà ít nhất một trong 5 món đầu phải chứa đủ. `known` = chưa đạt, ghi lại để wave sau xử lý (không làm đỏ).
 */
const RW = 'rw';

interface Case {
  q: string;
  must: string[];
  /** Chưa đạt ở bản hiện tại: ghi nhận trong báo cáo, không làm đỏ. */
  known?: boolean;
}

const CASES: Case[] = [
  // Không dấu và thiếu dấu
  { q: 'nuoc giat', must: ['nuoc', 'giat'] },
  { q: 'dau goi', must: ['dau', 'goi'] },
  { q: 'nuoc rua chen', must: ['rua', 'chen'] },
  { q: 'nuoc lau san', must: ['lau', 'san'] },
  { q: 'xit tram cho be', must: ['tram'] },
  { q: 'cà phê sữa dừa', must: ['dua'] },
  { q: 'nước giặt cho bé', must: ['giat', 'be'] },
  // Thương hiệu gõ sai, tách, dính
  { q: 'pinebo', must: ['pineboo'] },
  { q: 'pineboo', must: ['pineboo'] },
  { q: 'pinebooo', must: ['pineboo'] },
  { q: 'fuwa 3e', must: ['fuwa3e'] },
  { q: 'fuwa3', must: ['fuwa3e'] },
  { q: 'fuwae3', must: ['fuwa3e'] },
  { q: 'fuwa3e nuoc giat', must: ['giat', 'fuwa3e'] },
  { q: 'sofarm', must: ['sokfarm'] },
  { q: 'sok farm', must: ['sokfarm'] },
  { q: 'po lang', must: ['lang'] },
  { q: 'polang', must: ['lang'] },
  { q: 'hector', must: ['hector'] },
  { q: 'hecto', must: ['hector'] },
  { q: 'visante', must: ['visante'] },
  { q: 'bhnong', must: ['nong'] },
  { q: 'bh nong', must: ['nong'] },
  { q: 'kafedua', must: ['kafedua'] },
  { q: 'kafe dua', must: ['kafedua'] },
  // Nhu cầu thay vì tên hàng
  { q: 'rua bat', must: ['rua', 'chen'] },
  { q: 'lau nha', must: ['lau', 'san'] },
  { q: 'giat quan ao', must: ['giat'] },
  { q: 'nuoc xa vai', must: ['xa'] },
  { q: 'rua tay', must: ['rua', 'tay'] },
  { q: 'rua mat', must: ['rua', 'mat'] },
  { q: 'tam cho be', must: ['tam'] },
  { q: 'dau xa', must: ['xa'] },
  { q: 'khu mui xe', must: ['khu', 'mui'] },
  { q: 'rua rau cu', must: ['ngam', 'rua'] },
  { q: 'duong an kieng', must: ['duong'] },
  { q: 'mat ong', must: ['mat'] },
  { q: 'tay trang', must: ['tay', 'trang'] },
  { q: 'son duong moi', must: ['son', 'duong'] },
  // Kích cỡ, đơn vị
  { q: 'nuoc giat 2l', must: ['giat'] },
  { q: 'nuoc giat 10 lit', must: ['giat', 'refill'] },
  { q: 'refill', must: ['refill'] },
  { q: 'tui refill nuoc giat', must: ['refill', 'giat'] },
  // Tiếng Anh
  { q: 'shampoo', must: ['dau', 'goi'], known: true },
  { q: 'coffee', must: ['ca', 'phe'], known: true },
  { q: 'hand wash', must: ['rua', 'tay'], known: true },
  { q: 'collagen', must: ['collagen'] },
];

/** Thương hiệu của món theo tên (catalog PROD ghi thương hiệu trong tên); cột `brand` thật ở PROD cũng là các tên này. */
const BRANDS = ['Pineboo', 'Fuwa3e', 'Sokfarm', 'HECTOR', 'PƠ LANG', 'BH.NONG', 'VISANTE', 'KAFEDUA', 'CHOCO-OKE'];
const brandOf = (name: string) => BRANDS.find((b) => name.toLowerCase().includes(b.toLowerCase())) ?? 'Khác';

const foldedNames = PROD_CATALOG_2026_11_12.map((r) => foldVietnamese(r.name));

describe('Tìm kiếm với cách gõ của khách thật (real Postgres, cờ gõ sai bật)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let catalog: CatalogService;
  const config = { get: async (key: string, fb: unknown) => (key === 'catalog.search_fuzzy_enabled' ? true : fb) } as unknown as SystemConfigService;
  const slugOf = new Map<string, string>();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await prisma.variation.deleteMany({ where: { productId: { startsWith: RW } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: RW } } });
    const rows = PROD_CATALOG_2026_11_12;
    await prisma.product.createMany({
      data: rows.map((r, i) => ({
        id: `${RW}${String(i).padStart(4, '0')}`,
        pancakeId: `${RW}-${i}`,
        brand: brandOf(r.name),
        slug: `${RW}-${r.slug}`,
        name: r.name,
        description: 'rw',
        basePrice: 100_000,
        isActive: true,
        approvalStatus: 'APPROVED' as const,
        soldApp: (i * 7) % 13,
      })),
    });
    await prisma.variation.createMany({
      data: rows.map((_, i) => ({
        pancakeId: `${RW}-v-${i}`,
        productId: `${RW}${String(i).padStart(4, '0')}`,
        sku: `RW-${i}`,
        name: 'Mặc định',
        attributes: {},
        retailPrice: 100_000,
        stock: 5,
        isActive: true,
      })),
    });
    rows.forEach((r, i) => slugOf.set(`${RW}-${r.slug}`, foldedNames[i]!));
    await prisma.$executeRawUnsafe('ANALYZE products');
    catalog = new CatalogService(prisma, undefined, undefined, undefined, new SearchMatchService(prisma, config));
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.variation.deleteMany({ where: { productId: { startsWith: RW } } });
      await prisma.product.deleteMany({ where: { id: { startsWith: RW } } });
    }
    await moduleRef?.close();
  });

  async function run(cases: Case[], svc: CatalogService) {
    const hits: string[] = [];
    const misses: string[] = [];
    const knownMisses: string[] = [];
    for (const c of cases) {
      const res = await svc.list({ page: 1, limit: 60, q: c.q });
      const top = res.data.filter((d: { slug: string }) => d.slug.startsWith(`${RW}-`)).slice(0, 5);
      const ok = top.some((d: { slug: string }) => c.must.every((m) => (slugOf.get(d.slug) ?? '').includes(m)));
      if (ok) hits.push(c.q);
      else (c.known ? knownMisses : misses).push(`${c.q} → [${top.map((d: { name: string }) => d.name).join(' | ')}]`);
    }
    return { hits, misses, knownMisses };
  }

  it('kết quả: mọi truy vấn không đánh dấu `known` có món đúng trong 5 món đầu', async () => {
    const { hits, misses, knownMisses } = await run(CASES, catalog);
    // eslint-disable-next-line no-console
    console.log(`REALWORLD hit ${hits.length}/${CASES.length}; known misses ${knownMisses.length}\nMISSES:\n${misses.join('\n')}\nKNOWN:\n${knownMisses.join('\n')}`);
    expect(misses).toEqual([]);
    expect(hits.length / CASES.length).toBeGreaterThanOrEqual(0.9);
  });

  // Các ca `known` là khoảng trống của từ đồng nghĩa nạp sẵn (tiếng Anh, đơn vị lít): chủ thêm ở thẻ admin "Từ khoá tìm kiếm" (không cần migration).
  // Bằng chứng rằng đúng các cặp khuyến nghị đó lấp được chỗ trống, và dọn sau khi đo.
  it('thêm các từ đồng nghĩa khuyến nghị ở thẻ admin thì các ca `known` đều đạt', async () => {
    const pairs: [string, string][] = [['shampoo', 'dau goi'], ['coffee', 'ca phe'], ['hand wash', 'rua tay'], ['10 lit', 'refill']];
    const created = await Promise.all(pairs.map(([term, canonical]) => prisma.searchSynonym.create({ data: { term, canonical, isActive: true } })));
    try {
      const fresh = new CatalogService(prisma, undefined, undefined, undefined, new SearchMatchService(prisma, config));
      const known = CASES.filter((c) => c.known);
      const { misses, knownMisses } = await run(known.map((c) => ({ ...c, known: false })), fresh);
      expect({ misses, knownMisses }).toEqual({ misses: [], knownMisses: [] });
    } finally {
      await prisma.searchSynonym.deleteMany({ where: { id: { in: created.map((r) => r.id) } } });
    }
  });
});
