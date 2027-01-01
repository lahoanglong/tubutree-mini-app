import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import * as ts from 'typescript';
import type { PrismaService } from '../../prisma/prisma.service';
import type { EcoFactsReader } from '../eco-impact/eco-facts.reader';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogController } from './catalog.controller';
import { CatalogService, PDP_ECO_SWAP_KEY } from './catalog.service';

/**
 * Hợp đồng GET /products và GET /products/:slug với web và Mini App: mọi trường bên đọc khai (hoặc đọc qua ép kiểu) phải có trong phản hồi của chính
 * controller. Test từng app dùng dữ liệu giả có sẵn trường nên vẫn xanh khi API lọc mất trường (`categoryIds`, `appRating`, `subscribeProgram`).
 */
const ROOT = path.resolve(__dirname, '../../../../..');
const CLIENT_DIRS = ['apps/web/src', 'apps/miniapp/src', 'packages/app-core/src'];
const TYPE_FILES = ['apps/web/src/lib/api.ts', 'apps/miniapp/src/services/shop-api.ts', 'packages/app-core/src/api/catalog.ts'];

/** Trường khai trên kiểu thẻ dùng chung nhưng do endpoint khác trả, không phải GET /products. */
const CARD_FROM_OTHER_ENDPOINTS: Record<string, string> = {
  savedPrice: 'GET /me/wishlist',
  fill: 'GET /products/:slug/bought-together',
  pinnedVariationId: 'GET /storefront/public/:slug',
};

const parse = (file: string, text = readFileSync(path.join(ROOT, file), 'utf8')) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const memberNames = (members: ts.NodeArray<ts.TypeElement>) => members.flatMap((m) => (m.name && ts.isIdentifier(m.name) ? [m.name.text] : []));

function declared(file: string, name: string): string[] {
  const found = parse(file).statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === name);
  if (!found) throw new Error(`${file} không còn interface ${name}: sửa lại hợp đồng này theo chỗ khai mới`);
  return memberNames(found.members);
}

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return sources(rel);
    return /\.tsx?$/.test(e.name) && !/\.(spec|test|d)\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

/** Tên biến mang nguyên sản phẩm ở ba bên đọc (`full`: sản phẩm đủ trường của phần Câu chuyện trên web). */
const PRODUCT_VARS = 'p|product|full';
/** Trường đọc lách kiểu khai: `(product as { x?: unknown }).x`, `(p as {...}).x`. */
function castReads(): { file: string; key: string }[] {
  const out: { file: string; key: string }[] = [];
  // Màn quản trị đọc API /admin riêng, `p` ở đó không phải sản phẩm công khai.
  for (const file of CLIENT_DIRS.flatMap(sources).filter((f) => !f.includes('/admin/'))) {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    if (!new RegExp(`\\((?:${PRODUCT_VARS}) as (?:unknown as )?\\{`).test(text)) continue;
    const visit = (n: ts.Node): void => {
      if (ts.isAsExpression(n) && ts.isTypeLiteralNode(n.type)) {
        const inner = ts.isAsExpression(n.expression) ? n.expression.expression : n.expression;
        if (ts.isIdentifier(inner) && PRODUCT_VARS.split('|').includes(inner.text)) for (const key of memberNames(n.type.members)) out.push({ file, key });
      }
      ts.forEachChild(n, visit);
    };
    visit(parse(file, text));
  }
  return out;
}

type Row = Record<string, unknown>;
/** Như Prisma: chỉ trả cột nằm trong `select`, để quên chọn cột cũng làm đỏ hợp đồng. */
function pick(row: Row, select: Row): Row {
  const out: Row = {};
  for (const [k, want] of Object.entries(select)) {
    if (!want || !(k in row)) continue;
    const v = row[k];
    const nested = typeof want === 'object' ? (want as { select?: Row }).select : undefined;
    if (!nested || v === null) out[k] = v;
    else out[k] = Array.isArray(v) ? v.map((x) => pick(x as Row, nested)) : pick(v as Row, nested);
  }
  return out;
}

const INTERNAL = { pancakeId: 'NOI-BO', pancakeLinkCode: 'NOI-BO', rejectReason: 'NOI-BO', nameSearch: 'NOI-BO', dealerPrices: ['NOI-BO'] };
const ROW: Row = {
  ...INTERNAL,
  id: 'p1',
  slug: 'rau-cai',
  brand: 'Chợ Deli',
  brandId: 'NOI-BO',
  name: 'Rau cải',
  shortDesc: 'Tươi',
  description: 'Rau cải tươi mỗi sáng',
  images: ['https://cdn/a.jpg'],
  videos: ['https://cdn/v.mp4', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  thumbnail: 'https://cdn/a.jpg',
  // Món khu đã phân loại: API chỉ gửi khoá nhóm khu trên thẻ khi món có danh mục khu.
  categoryIds: ['cat-zone-food-rau-cu'],
  tags: ['rau'],
  isActive: true,
  isFeatured: false,
  isCombo: false,
  ratingAvg: 4.7,
  reviewCount: 3,
  soldExternal: 7,
  soldApp: 5,
  basePrice: 45_000,
  salePrice: null,
  metaTitle: 'Rau cải',
  metaDesc: 'Rau cải tươi',
  forSegment: [],
  ingredients: [{ name: 'Rau cải' }],
  storyConfig: null,
  quantityTiers: [],
  quickSpecs: null,
  imageIllustrative: true,
  certifications: ['VietGAP'],
  fulfilment: 'MERCHANT',
  storefrontId: 'sf1',
  approvalStatus: 'APPROVED',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  variations: [
    { ...INTERNAL, id: 'v1', sku: 'CDL-1', name: 'Bó 300g', attributes: {}, retailPrice: 45_000, salePrice: null, stock: 5, weight: 300, imageUrl: 'https://cdn/a.jpg', soldApp: 5, soldExternal: 7 },
    // Hai dung tích khác nhau: `sold` theo phân loại và `soldRank` trên thẻ chỉ có ở món trộn.
    { ...INTERNAL, id: 'v2', sku: 'CDL-2', name: 'Bó 1kg', attributes: {}, retailPrice: 120_000, salePrice: null, stock: 5, weight: 1000, imageUrl: null, soldApp: 0, soldExternal: 0 },
  ],
  brandRef: { slug: 'cho-deli', isPublished: true, ownerUserId: 'NOI-BO' },
  mssEnrichment: null,
  reviews: [{ ...INTERNAL, userId: 'NOI-BO', orderId: 'NOI-BO', rating: 5, comment: 'Ngon', videoUrl: null, isVerified: true, createdAt: new Date('2026-12-02T00:00:00Z') }],
  storefront: {
    id: 'sf1',
    slug: 'cho-deli',
    title: 'Chợ Deli',
    type: 'MERCHANT',
    shippingFee: 25_000,
    freeShipFrom: 300_000,
    ordersPausedAt: null,
    isPartner: true,
    owner: { role: 'DEALER', isBlocked: false },
  },
};
const FACT = {
  kind: 'PLASTIC_AVOIDED',
  variationId: null,
  valueGrams: 120,
  baselineText: 'so với 2 chai 500ml',
  label: null,
  co2Grams: null,
  sourceUrl: 'https://www.pannature.org/a',
};

/** Controller và service thật, mọi cờ thêm trường đều bật; chỉ DB là giả. */
function controller(row: Row = ROW): CatalogController {
  const prisma = {
    product: {
      findUnique: async (a: { select: Row }) => pick(row, a.select),
      findMany: async (a: { select: Row }) => [pick(row, a.select)],
      count: async () => 1,
    },
    review: { aggregate: async () => ({ _avg: { rating: 4.66 }, _count: { _all: 3 } }) },
    storefront: { findMany: async (a: { select: Row }) => [pick(row.storefront as Row, a.select)] },
    category: { findMany: async () => [{ id: 'c1', name: 'Rau', slug: 'rau', parentId: null, sortOrder: 0 }] },
    variation: { findMany: async () => (row.variations as Row[]).map((v) => ({ ...v, productId: row.id })) },
    $queryRaw: async () => [],
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  } as unknown as PrismaService;
  const flags: Row = { [PDP_ECO_SWAP_KEY]: true, 'zones.enabled': true, 'zones.food_enabled': true, 'zones.flower_enabled': true, 'catalog.zone_storefronts': { food: 'sf1' }, 'catalog.sold_by_size_enabled': true };
  const config = { get: async (k: string, fb?: unknown) => flags[k] ?? fb } as unknown as SystemConfigService;
  const eco = { productFacts: async () => [FACT], cardFactsFor: async () => new Map([['p1', [FACT]]]) } as unknown as EcoFactsReader;
  return new CatalogController(new CatalogService(prisma, config, undefined, eco));
}
const wire = async (p: Promise<unknown>) => JSON.parse(JSON.stringify(await p)) as Row;

const missing = (reads: string[], served: Row) => [...new Set(reads)].filter((k) => !(k in served)).sort();

describe('hợp đồng sản phẩm: bên đọc chỉ dùng trường API có trả', () => {
  let detail: Row;
  let paused: Row;
  let card: Row;

  beforeAll(async () => {
    // Hai món: `subscribeProgram` chỉ có ở món gian hàng khu, `categoryTrail` chỉ có ở món Tubu (danh sách chung không bày món của khu).
    const tubu = await wire(controller({ ...ROW, categoryIds: ['c1'], fulfilment: 'TUBU', storefrontId: null, storefront: null }).detail('rau-cai'));
    detail = { ...tubu, ...(await wire(controller().detail('rau-cai'))) };
    paused = await wire(controller({ ...ROW, storefront: { ...(ROW.storefront as Row), ordersPausedAt: new Date() } }).detail('rau-cai'));
    card = ((await wire(controller().list({ page: 1, limit: 10, sort: 'newest' }))).data as Row[])[0]!;
  });

  it.each(TYPE_FILES)('%s: ProductDetail, phân loại và nơi giao', (file) => {
    expect(missing(declared(file, 'ProductDetail'), detail)).toEqual([]);
    expect(missing(declared(file, 'VariationDetail'), (detail.variations as Row[])[0]!)).toEqual([]);
    expect(missing(declared(file, 'ProductFulfiller'), paused.fulfiller as Row)).toEqual([]);
  });

  it('web: tiêu đề và mô tả SEO đã duyệt (ApprovedSeo)', () => {
    expect(missing(declared('apps/web/src/lib/product-seo.ts', 'ApprovedSeo'), detail)).toEqual([]);
  });

  it.each(TYPE_FILES)('%s: ProductCard của GET /products', (file) => {
    // `preorder` chỉ gửi khi mọi phân loại là SKU Mua hộ, hàng mẫu không phải loại đó.
    const reads = declared(file, 'ProductCard').filter((k) => k !== 'preorder' && !(k in CARD_FROM_OTHER_ENDPOINTS));
    expect(missing(reads, card)).toEqual([]);
  });

  it('trường đọc qua ép kiểu trên `p`/`product` cũng phải có trong trang chi tiết hoặc thẻ', () => {
    const reads = castReads();
    expect(reads.length).toBeGreaterThan(0);
    // `curated` chỉ có trên kệ Bán chạy chọn tay (catalog.service `listCurated`), không có ở thẻ thường.
    // Tệp dựng thẻ chỉ nhận dữ liệu thẻ: trường có ở trang chi tiết mà thiếu trên thẻ vẫn là thiếu.
    const forCard = (file: string) => /card/.test(path.basename(file));
    const unserved = reads.filter(({ file, key }) => key !== 'curated' && !(key in card) && (forCard(file) || !(key in detail)));
    expect(unserved).toEqual([]);
  });

  it('điểm đánh giá trong app và chương trình định kỳ tới tay khách với đúng giá trị', () => {
    expect(detail).toMatchObject({ appRating: { average: 4.7, count: 3 }, subscribeProgram: 'food' });
  });

  it('không lộ trường nội bộ, kể cả trong phân loại, đánh giá và thẻ', () => {
    expect(JSON.stringify([detail, paused, card])).not.toContain('NOI-BO');
    for (const k of [
      'approvalStatus',
      'brandId',
      'categoryIds',
      'forSegment',
      'isActive',
      'soldApp',
      'soldExternal',
      'storefront',
      'storefrontId',
      'mssEnrichment',
      'internalPreviewOnly',
    ]) {
      expect(detail).not.toHaveProperty(k);
    }
  });
});
