import { draftDescriptionSections, parseDescriptionSections } from '@tubutree/shared-types';

export type DescriptionScope = 'core' | 'partner' | 'all';

export interface DescriptionSyncRow {
  id: string;
  slug?: string;
  name: string;
  brand: string;
  description: string;
  shortDesc: string | null;
  ingredients: unknown;
  certifications: string[];
  storefrontId: string | null;
  fulfilment: 'TUBU' | 'MERCHANT';
}

export interface DescriptionSyncPlan {
  changes: Array<{ id: string; name: string; before: string; after: string }>;
  alreadyStructured: number;
  outOfScope: number;
}

// Biên từ theo chữ cái Unicode: "củ" không khớp "của", "bò" không khớp "bòn". Câu "Bảo quản ngăn mát" ghi vào DB nên khớp nhầm là nói sai về món.
const CHILLED = /(?<![\p{L}])(?:thịt|cá|tôm|mực|cua|ghẹ|hải sản|trứng|sữa|rau|củ|quả|hoa|sườn|bò|gà|heo|vịt)(?![\p{L}])/iu;
/** Hàng gia dụng, chăm sóc cá nhân, hàng khô có chữ thực phẩm trong tên ("Sữa tắm", "Nước rửa rau củ quả", "Nến thơm hương hoa") không phải hàng tươi. */
const NOT_FRESH = /(?<![\p{L}])(?:rửa|giặt|xả|lau|tẩy|xịt|gội|tắm|dưỡng|nước hoa|tinh dầu|hương|hiệu quả|xà phòng|xà bông|nến|kem|son|serum|mặt nạ|khăn|giấy|bột|sấy|khô|sữa hạt|đóng hộp|sữa đặc|sáp|hoa giả|hoa lụa)(?![\p{L}])/iu;
// NFC trước khi so: tên lưu dạng tách dấu (NFD) làm dấu thanh không còn là chữ cái, biên từ khớp sai.
export const isChilledName = (name: string): boolean => {
  const n = name.normalize('NFC');
  return CHILLED.test(n) && !NOT_FRESH.test(n);
};

/** Tên thành phần từ cột Json `ingredients`: chấp nhận mảng chữ hoặc mảng `{ name }`. */
export function ingredientNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' ? (x as { name: string }).name : ''))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function inScope(row: Pick<DescriptionSyncRow, 'storefrontId' | 'fulfilment'>, scope: DescriptionScope): boolean {
  const partner = row.storefrontId !== null || row.fulfilment === 'MERCHANT';
  return scope === 'all' || (scope === 'partner' ? partner : !partner);
}

/** Kế hoạch đồng bộ: chỉ sản phẩm trong phạm vi và chưa có cấu trúc 5 mục; chạy lại không đổi gì thêm. */
export function planDescriptionSync(rows: DescriptionSyncRow[], scope: DescriptionScope): DescriptionSyncPlan {
  const plan: DescriptionSyncPlan = { changes: [], alreadyStructured: 0, outOfScope: 0 };
  for (const r of rows) {
    // Món Chợ Deli đi đường `--scope=food` (food-description-plan.ts): câu chung ở đây (bao bì, đổi trả, giao trong ngày) viết cho hàng Tubu.
    if (!inScope(r, scope) || r.slug?.startsWith('cdl-')) {
      plan.outOfScope++;
      continue;
    }
    if (parseDescriptionSections(r.description)) {
      plan.alreadyStructured++;
      continue;
    }
    const after = draftDescriptionSections({
      name: r.name,
      brand: r.brand,
      description: r.description,
      shortDesc: r.shortDesc,
      ingredients: ingredientNames(r.ingredients),
      certifications: r.certifications,
      chilled: isChilledName(r.name),
    });
    if (after && after !== r.description) plan.changes.push({ id: r.id, name: r.name, before: r.description, after });
  }
  return plan;
}
