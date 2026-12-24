/**
 * Xếp hàng hai khu đối tác vào cây `ZONE_CATEGORY_TREE` cho lệnh `apps/api/scripts/classify-zone-products.ts`. Hàng đóng gói dùng chung bảng chữ đầu tên với
 * nút lọc (`zone-subcategories.ts`). Hàng tươi chặt hơn nút lọc vì kết quả được ghi vào danh mục: từ khoá không đứng đầu tên thì trả null kèm lý do để người xem, không đoán.
 */
import { classifyFlowerSub, classifyFoodPackaged, classifyFoodSub, foodWordAtHead } from './zone-subcategories';

export interface ZoneClassification {
  group: string | null;
  /** Căn cứ (khi có nhóm) hoặc lý do để riêng, cho người duyệt đọc. */
  basis: string;
}

export function classifyZoneFood(name: string): ZoneClassification {
  const packaged = classifyFoodPackaged(name);
  if (packaged) return { group: packaged.group, basis: `tên bắt đầu bằng "${packaged.head}"` };
  const fresh = classifyFoodSub(name);
  if (!fresh) return { group: null, basis: 'tên không nói rõ loại hàng trong cây' };
  if (!foodWordAtHead(name)) return { group: null, basis: `có chữ của nhóm "${fresh}" nhưng không đứng đầu tên` };
  return { group: fresh, basis: 'loại hàng tươi đứng đầu tên' };
}

/** Bộ sưu tập của tiệm nói hình thức. Loài hoa (tulip, mẫu đơn), dịp (cưới, trung thu) và "lan nữ hoàng" không nói hình thức nên không có ở đây. */
const FORM_BY_COLLECTION: Readonly<Record<string, string>> = {
  'bo-hoa': 'bo-hoa',
  'gio-hoa': 'gio-hoa',
  'binh-hoa': 'binh-hoa',
  'hop-hoa': 'hop-hoa',
  'lan-ho-diep': 'lan-ho-diep',
  'ke-hoa-chuc-mung': 'ke-chuc-mung',
  'thong-tuoi-noel': 'thong-noel',
  nen: 'nen-nuoc-hoa',
  'nuoc-hoa': 'nen-nuoc-hoa',
  'nuoc-hoa-toc': 'nen-nuoc-hoa',
  'nuoc-hoa-vai': 'nen-nuoc-hoa',
  'tinh-dau': 'nen-nuoc-hoa',
};
const CONDOLENCE_COLLECTION = 'ke-hoa-chia-buon';

export function classifyZoneFlower(name: string, collections: readonly string[]): ZoneClassification {
  if (collections.includes(CONDOLENCE_COLLECTION)) return { group: null, basis: 'hoa chia buồn: không xếp vào "Kệ chúc mừng"' };
  const forms = [...new Set(collections.flatMap((c) => FORM_BY_COLLECTION[c] ?? []))];
  if (forms.length > 1) return { group: null, basis: `tiệm xếp vào nhiều hình thức: ${forms.join(', ')}` };
  const form = forms[0];
  if (!form) return { group: null, basis: 'bộ sưu tập của tiệm không nói hình thức' };
  const byName = classifyFlowerSub(name);
  if (byName && byName !== form) return { group: null, basis: `tên gợi ý "${byName}", bộ sưu tập nói "${form}"` };
  return { group: form, basis: `bộ sưu tập của tiệm: ${collections.filter((c) => FORM_BY_COLLECTION[c] === form).join(', ')}` };
}
