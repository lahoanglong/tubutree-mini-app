import { FLOWER_LEAD_HOURS, FLOWER_STOREFRONT_SLUG, PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { slugifyVi } from '../../brand/brand.service';
import { legacyChodeliSuffix } from '../../integrations/partner-catalog-sync/partner-sync.plan';

export type PilotZone = 'food' | 'flower';

/** Số món thử nghiệm tối đa mỗi mảng (10 đến 20 món theo yêu cầu duyệt A2). */
export const PILOT_MAX_ITEMS = 20;
const INT32_MAX = 2_147_483_647;

/** Hằng của hai mảng thử nghiệm. Luật giao hàng của chủ (07:54 09/12): cả hai chỉ giao TP.HCM; Thực phẩm nay đặt mai giao (D+1), Hoa hỗ trợ giao hoả tốc trong ngày. */
export const PILOT_ZONES = {
  food: { storefrontSlug: 'cho-deli', title: 'Chợ Deli (TP.HCM)', brand: 'Chợ Deli', skuPrefix: 'CDL-', productSlugPrefix: 'cdl-', delivery: 'D+1', city: 'TP.HCM' },
  flower: { storefrontSlug: FLOWER_STOREFRONT_SLUG, title: 'La Vie Est Belle - Flower & Gift (TP.HCM)', brand: 'La Vie Est Belle', skuPrefix: 'LVEB-', productSlugPrefix: 'lveb-', delivery: 'SAME_DAY', city: 'TP.HCM' },
} as const;

/** Một món thử nghiệm: CHỈ giá bán lẻ B2C. Khoá giá sỉ, giá vốn, đại lý bị từ chối. */
export interface PilotItemInput {
  sku: string;
  name: string;
  description: string;
  retailPrice: number;
  stock: number;
  images: string[];
}

const FORBIDDEN_KEYS = ['wholesalePrice', 'dealerPrices', 'costPrice', 'giaSi', 'b2bPrice', 'supplierPrice', 'purchasePrice'];

export function validatePilotItems(zone: PilotZone, items: readonly PilotItemInput[]): string[] {
  const z = PILOT_ZONES[zone];
  const errs: string[] = [];
  if (items.length === 0) errs.push('Cần ít nhất 1 món thử nghiệm.');
  if (items.length > PILOT_MAX_ITEMS) errs.push(`Tối đa ${PILOT_MAX_ITEMS} món thử nghiệm mỗi mảng (đang ${items.length}).`);
  const seen = new Set<string>();
  for (const raw of items) {
    const it = raw as PilotItemInput & Record<string, unknown>;
    const tag = String(it.sku ?? '?');
    for (const k of FORBIDDEN_KEYS) if (k in it) errs.push(`${tag}: có khoá giá sỉ/giá vốn "${k}", kế hoạch thử nghiệm chỉ nhận giá bán lẻ B2C.`);
    if (it.example === true) errs.push(`${tag}: là dòng mẫu (example), thay bằng món thật trước khi dựng kế hoạch.`);
    if (typeof it.sku !== 'string' || !it.sku.startsWith(z.skuPrefix)) errs.push(`${tag}: SKU của mảng ${zone} phải bắt đầu bằng ${z.skuPrefix}.`);
    if (legacyChodeliSuffix(tag)) errs.push(`${tag}: mã rút 8 ký tự, ERP từ chối đơn. Dùng mã ERP đầy đủ: CDL-<mã ERP>.`);
    if (seen.has(tag)) errs.push(`${tag}: SKU trùng trong danh sách.`);
    seen.add(tag);
    if (typeof it.name !== 'string' || it.name.trim().length < 2) errs.push(`${tag}: tên quá ngắn.`);
    if (typeof it.description !== 'string' || it.description.trim() === '') errs.push(`${tag}: thiếu mô tả.`);
    if (!Number.isInteger(it.retailPrice) || it.retailPrice <= PRICE_ANOMALY_MAX_VND || it.retailPrice > INT32_MAX) errs.push(`${tag}: giá bán lẻ phải là số nguyên đồng lớn hơn ${PRICE_ANOMALY_MAX_VND}đ và nhỏ hơn 2.147.483.647đ.`);
    if (!Number.isInteger(it.stock) || it.stock < 0) errs.push(`${tag}: tồn kho phải là số nguyên không âm.`);
    if (!Array.isArray(it.images) || it.images.length === 0) errs.push(`${tag}: cần ít nhất 1 ảnh.`);
    else if (it.images.some((u) => typeof u !== 'string' || !u.startsWith('https://'))) errs.push(`${tag}: ảnh phải là đường dẫn https.`);
  }
  return errs;
}

/** Món còn dùng ảnh giữ chỗ (example.com) hoặc chữ B2B ("sỉ"): chỉ được dry-run, phải thay trước khi ghi vào DB (`--apply`). Trả mã SKU kèm lý do. */
export function pilotApplyBlockers(items: readonly PilotItemInput[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.images.some((u) => /^https:\/\/([^/]*\.)?example\.(com|org|net)(\/|$)/i.test(u))) out.push(`${it.sku}: còn ảnh giữ chỗ (example.com), thay ảnh thật trước khi ghi DB.`);
    if (/(^|[^\p{L}])sỉ([^\p{L}]|$)/iu.test(`${it.name} ${it.description}`)) out.push(`${it.sku}: tên/mô tả còn chữ "sỉ", đây là gian hàng bán lẻ B2C.`);
  }
  return out;
}

export interface PilotPlan {
  zone: PilotZone;
  storefront: { slug: string; type: 'MERCHANT'; isPartner: true; isPublished: false; title: string; warehouseCity: string };
  products: {
    slug: string;
    name: string;
    brand: string;
    description: string;
    images: string[];
    thumbnail: string;
    basePrice: number;
    fulfilment: 'MERCHANT';
    approvalStatus: 'APPROVED';
    tags: string[];
    variations: { sku: string; name: string; retailPrice: number; stock: number }[];
  }[];
  /** Chỉ ghi chữ: các cờ cần bật SAU KHI chủ duyệt. Script không bao giờ ghi cờ. */
  flagChecklist: string[];
}

/**
 * Kế hoạch tạo gian hàng thử nghiệm cho một mảng. Thuần, không ngẫu nhiên: chạy lại cho đúng cùng kế hoạch (khoá theo slug gian hàng, slug sản phẩm, SKU) nên ghi lại là cập nhật,
 * không nhân đôi. Gian hàng KHÔNG công khai (isPublished false); cờ khu không được đụng tới.
 */
export function buildPilotPlan(zone: PilotZone, items: readonly PilotItemInput[]): PilotPlan {
  const errs = validatePilotItems(zone, items);
  if (errs.length > 0) throw new Error(`Danh sách món thử nghiệm không hợp lệ:\n- ${errs.join('\n- ')}`);
  const z = PILOT_ZONES[zone];
  // Slug sản phẩm có tiền tố riêng của mảng (cdl-, lveb-) nên không đụng sản phẩm Tubu; hai món khác tên nhưng cùng slug (bỏ dấu) sẽ gộp thành một nên bị chặn.
  const slugs = items.map((it) => `${z.productSlugPrefix}${slugifyVi(it.name)}`);
  const dup = slugs.find((s, i) => slugs.indexOf(s) !== i);
  if (dup) throw new Error(`Danh sách món thử nghiệm không hợp lệ:\n- hai món có cùng slug "${dup}" (tên chỉ khác dấu hoặc viết hoa), đổi tên để không gộp thành một.`);
  return {
    zone,
    storefront: { slug: z.storefrontSlug, type: 'MERCHANT', isPartner: true, isPublished: false, title: z.title, warehouseCity: 'TP.HCM' },
    products: items.map((it) => ({
      slug: `${z.productSlugPrefix}${slugifyVi(it.name)}`,
      name: it.name.trim(),
      brand: z.brand,
      description: it.description.trim(),
      images: [...it.images],
      thumbnail: it.images[0]!,
      basePrice: it.retailPrice,
      fulfilment: 'MERCHANT',
      approvalStatus: 'APPROVED',
      tags: [zone === 'food' ? 'thuc-pham-hcm' : 'hoa-tuoi-hcm'],
      variations: [{ sku: it.sku, name: it.name.trim(), retailPrice: it.retailPrice, stock: it.stock }],
    })),
    flagChecklist: [
      'zones.enabled = true',
      `catalog.zone_storefronts = { "${zone}": "<id gian hàng ${z.storefrontSlug} vừa tạo>" }`,
      zone === 'food' ? 'zones.food_enabled = true (giao diện Fresh-Market + nhãn "Giao bởi Chợ Deli")' : 'zones.flower_enabled = true (trang /hoa-tuoi và khu Hoa)',
      ...(zone === 'food' ? ['zones.cutoff_time = "HH:MM" (giờ chốt đơn trong ngày để giao ngày mai)'] : []),
      `Bật công khai gian hàng ${z.storefrontSlug} (isPublished) CHỈ sau khi chủ duyệt`,
      'Kích hoạt món (isActive) bằng lệnh `--apply --activate` SAU khi `zones.enabled` và `catalog.zone_storefronts` đã khai (cờ công khai của khu còn TẮT) và TRƯỚC khi mở công khai: món tạo ra ở trạng thái TẮT nên không lộ ra danh sách/tìm kiếm trước đó',
    ],
  };
}

/** Danh sách việc cho người chạy và chủ duyệt, theo thứ tự an toàn. */
export function pilotChecklist(zone: PilotZone): string {
  const z = PILOT_ZONES[zone];
  const rule = zone === 'food' ? 'Thực phẩm Chợ Deli: Chỉ giao TP.HCM, nay đặt mai giao (D+1), nêu rõ giờ chốt đơn.' : `Hoa La Vie Est Belle: Chỉ giao TP.HCM, hoả tốc từ ${FLOWER_LEAD_HOURS} giờ khi hôm nay còn khung, có lời chúc và SĐT người nhận.`;
  return [
    `# Checklist gian hàng thử nghiệm: ${z.title}`,
    '',
    `Luật bắt buộc: ${rule}`,
    '',
    '1. Chuẩn bị tệp món thử nghiệm (JSON, tối đa 20 món): chỉ giá BÁN LẺ B2C, không giá sỉ. SKU bắt đầu bằng ' + z.skuPrefix + '.',
    '2. Chạy dry-run (mặc định, không ghi gì): `pnpm --filter @tubutree/api tsx scripts/storefront-pilot-seed.ts --zone=' + zone + ' --items=<tệp.json>`. Đọc kế hoạch in ra.',
    '3. Chủ duyệt kế hoạch (danh sách món, giá, ảnh) bằng văn bản trước khi ghi.',
    '4. Chỉ khi có lệnh của chủ: chạy lại với `--apply` trên DB THỬ trước (không phải PROD). Gian hàng được tạo ở chế độ KHÔNG công khai (isPublished false).',
    '5. Xem thử ở chế độ ẩn (đăng nhập quản trị): thẻ món, nhãn Chỉ giao TP.HCM, ' + (zone === 'food' ? 'lịch giao D+1 và giờ chốt' : 'khung giờ hoả tốc, lời chúc, SĐT người nhận') + '.',
    '6. Bật cờ theo đúng thứ tự trong "flagChecklist" của kế hoạch, từng cờ một, kiểm sau mỗi cờ. Script không bao giờ ghi cờ. Món tạo ra ở trạng thái TẮT (isActive false); khai `zones.enabled` + `catalog.zone_storefronts` (cờ công khai của khu còn TẮT) rồi chạy lại `--apply --activate` để kích hoạt món.',
    '7. Việc khôi phục: tắt cờ khu và đặt lại isPublished false; dữ liệu thử nghiệm xoá được theo SKU (không đụng sản phẩm Tubu giao toàn quốc).',
    '8. Ghi nhận: không chạy script này trên PROD khi chưa có lệnh rõ của chủ.',
  ].join('\n');
}
