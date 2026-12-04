/**
 * Báo cáo SKU trong catalog MẪU của seed (prisma/seed.ts, PRODUCTS): sản phẩm nào có và thiếu thông tin số công bố / ATTP.
 * Chỉ đọc dữ liệu mẫu trong mã nguồn: KHÔNG kết nối DB, KHÔNG có dữ liệu khách. Catalog thật trên PROD không nằm trong báo cáo này.
 *
 * Chạy: pnpm --filter @tubutree/api exec tsx scripts/report-sku-disclosure.ts [--json]
 *
 * Seed chưa có trường riêng cho số công bố/ATTP; dấu hiệu duy nhất là chữ trong `certifications` hoặc mô tả ngắn có dạng số công bố/ATTP.
 * Nhóm hồ sơ cần là GỢI Ý theo danh mục (pháp chế/chủ xác nhận), không phải kết luận pháp lý.
 */
import { PRODUCTS, type SeedProduct } from '../prisma/seed';

type Need = 'MY_PHAM' | 'THUC_PHAM' | 'HOA_CHAT_GIA_DUNG' | 'CHUA_RO';

const NEED_BY_CATEGORY: Record<string, Need> = {
  'cat-skincare': 'MY_PHAM',
  'cat-personal': 'MY_PHAM',
  'cat-coffee': 'THUC_PHAM',
  'cat-food': 'THUC_PHAM',
  'cat-cleaning': 'HOA_CHAT_GIA_DUNG',
  // Cho bé / Cho mẹ bầu gồm cả mỹ phẩm lẫn thực phẩm: chưa phân loại được theo danh mục.
  'cat-baby': 'CHUA_RO',
  'cat-mom': 'CHUA_RO',
};

const NEED_LABEL: Record<Need, string> = {
  MY_PHAM: 'Mỹ phẩm: số công bố sản phẩm mỹ phẩm',
  THUC_PHAM: 'Thực phẩm/đồ uống: tự công bố sản phẩm hoặc giấy ATTP',
  HOA_CHAT_GIA_DUNG: 'Hoá chất gia dụng: không thuộc hai nhóm trên, pháp chế xét riêng',
  CHUA_RO: 'Chưa rõ (danh mục lẫn mỹ phẩm và thực phẩm)',
};

/** Có dạng số công bố / ATTP: "Số công bố", "tự công bố", "ATTP", "CBMP", "SCB", hay số hiệu dạng 123/2024/... */
const DISCLOSURE = /(?<!(?:chưa|không|chờ)\s+(?:có\s+|được\s+|tự\s+)?(?:số\s+)?)(?:số\s*)?công bố|(?<!(?:chưa|không)\s+(?:có\s+|được\s+)?)tự công bố|(?<!(?:chưa|không)\s+(?:có\s+|được\s+)?(?:giấy\s+)?)\battp\b|vệ sinh an toàn thực phẩm|\bcbmp\b|\bscb\b|\d+\/\d{4}\/[A-ZĐ]+/iu;

export interface SkuRow {
  productId: string;
  brand: string;
  name: string;
  skuCount: number;
  need: Need;
  hasDisclosure: boolean;
  evidence: string[];
}

export function auditProducts(products: readonly SeedProduct[]): SkuRow[] {
  return products.map((p) => {
    const evidence = [...p.certifications, p.shortDesc].filter((t) => DISCLOSURE.test(t));
    const needs = [...new Set(p.categoryIds.map((c) => NEED_BY_CATEGORY[c] ?? 'CHUA_RO'))];
    return {
      productId: p.id,
      brand: p.brand,
      name: p.name,
      skuCount: p.variations.length,
      need: needs.length === 1 ? needs[0]! : 'CHUA_RO',
      hasDisclosure: evidence.length > 0,
      evidence,
    };
  });
}

function main(): void {
  const rows = auditProducts(PRODUCTS);
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }
  const skus = (rs: SkuRow[]) => rs.reduce((n, r) => n + r.skuCount, 0);
  const out: string[] = [];
  out.push(`Sản phẩm mẫu: ${rows.length}, SKU (phân loại): ${skus(rows)}. Có dấu hiệu số công bố/ATTP: ${rows.filter((r) => r.hasDisclosure).length} sản phẩm.`);
  out.push('');
  out.push('| Nhóm hồ sơ cần (gợi ý) | Sản phẩm | SKU | Có số công bố/ATTP | Thiếu |');
  out.push('|---|---|---|---|---|');
  for (const need of Object.keys(NEED_LABEL) as Need[]) {
    const g = rows.filter((r) => r.need === need);
    out.push(`| ${NEED_LABEL[need]} | ${g.length} | ${skus(g)} | ${g.filter((r) => r.hasDisclosure).length} | ${g.filter((r) => !r.hasDisclosure).length} |`);
  }
  out.push('');
  out.push('| Thương hiệu | Sản phẩm | SKU | Nhóm hồ sơ cần | Có số công bố/ATTP |');
  out.push('|---|---|---|---|---|');
  for (const r of rows) out.push(`| ${r.brand} | ${r.name} | ${r.skuCount} | ${r.need} | ${r.hasDisclosure ? 'có' : 'thiếu'} |`);
  process.stdout.write(`${out.join('\n')}\n`);
}

if (require.main === module) main();
