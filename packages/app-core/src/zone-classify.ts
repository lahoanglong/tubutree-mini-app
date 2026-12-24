/**
 * Xếp hàng hai khu đối tác vào cây `ZONE_CATEGORY_TREE` cho lệnh `apps/api/scripts/classify-zone-products.ts`. Kết quả sẽ được ghi vào danh mục, nên chặt hơn phần
 * đoán tạm lúc hiển thị (`zone-subcategories.ts`): không có căn cứ rõ thì trả null kèm lý do để người xem, không đoán.
 */
import { classifyFlowerSub, classifyFoodSub, foodWordAtHead } from './zone-subcategories';

export interface ZoneClassification {
  group: string | null;
  /** Căn cứ (khi có nhóm) hoặc lý do để riêng, cho người duyệt đọc. */
  basis: string;
}

/** Chữ đầu tên → nhóm hàng đóng gói. Chỉ kê cụm nói đủ loại hàng: "nước", "bột", "dầu", "muối" đứng một mình có thể là nước rửa chén, bột giặt, dầu gội, muối tắm. */
const PACKAGED: readonly (readonly [group: string, heads: readonly string[]])[] = [
  ['gia-vi', [
    'nước mắm', 'nước tương', 'nước chấm', 'nước màu', 'mắm', 'tương ớt', 'tương cà', 'tương đen', 'tương hột', 'tương xí muội', 'sốt', 'xốt', 'bột xốt',
    'dầu ăn', 'dầu hào', 'dầu mè', 'dầu ớt', 'dầu giấm', 'dầu dừa tường an', 'dầu cái lân', 'dầu happy koki', 'dầu meizan', 'dầu olita', 'dầu tường an', 'giấm',
    'muối iốt', 'muối ớt', 'muối tiêu', 'muối tôm', 'muối chấm', 'muối sấy', 'đường an khê', 'đường biên hòa', 'đường cô ba', 'đường đen', 'đường làm bánh', 'đường mía', 'đường phèn',
    'đường thốt nốt', 'đường vàng', 'bột ngọt', 'bột canh', 'bột chanh', 'bột ngũ vị hương', 'ngũ vị hương', 'hạt nêm', 'gia vị', 'sa tế', 'chao', 'mayonnaise', 'mù tạt', 'hắc xì dầu',
    'súp nền', 'tiêu đen',
  ]],
  ['do-kho', [
    'mì', 'nui', 'bún', 'phở', 'miến', 'hủ tiếu', 'cháo', 'bánh tráng', 'bánh phở', 'bánh đa', 'sợi bánh canh', 'hoành thánh', 'lá hoành thánh', 'gạo',
    'bột bắp', 'bột chiên', 'bột mì', 'bột năng', 'bột nếp',
  ]],
  ['do-uong', ['bia', 'coca', 'trà', 'cà phê', 'ca phê', 'nước tăng lực', 'nước dừa', 'nước ngọt', 'nước suối', 'nước ép', 'revive', 'soda', 'sting', 'sữa đặc', 'sữa đậu nành', 'sữa tươi', 'sữa milo']],
];

const norm = (s: string): string => s.normalize('NFC').toLowerCase().trim();
const startsWithWord = (name: string, head: string): boolean => name.startsWith(head) && !/^[\p{L}\p{N}]/u.test(name.slice(head.length));

export function classifyZoneFood(name: string): ZoneClassification {
  const n = norm(name);
  for (const [group, heads] of PACKAGED) {
    const head = heads.find((h) => startsWithWord(n, h));
    if (head) return { group, basis: `tên bắt đầu bằng "${head}"` };
  }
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
