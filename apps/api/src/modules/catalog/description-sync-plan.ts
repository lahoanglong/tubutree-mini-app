import { draftDescriptionSections, parseDescriptionSections } from '@tubutree/shared-types';

export type DescriptionScope = 'core' | 'partner' | 'all';

export interface DescriptionSyncRow {
  id: string;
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

const CHILLED = /thịt|cá |tôm|mực|cua|ghẹ|hải sản|trứng|sữa|rau|củ|quả|hoa|sườn|bò|gà|heo|vịt/i;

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
    if (!inScope(r, scope)) {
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
      chilled: CHILLED.test(r.name),
    });
    if (after && after !== r.description) plan.changes.push({ id: r.id, name: r.name, before: r.description, after });
  }
  return plan;
}
