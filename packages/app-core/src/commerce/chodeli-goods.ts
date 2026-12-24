export type ChodeliNonFoodKind = 'cleaning' | 'supply' | 'drink';

/**
 * Chỉ khớp ở ĐẦU tên: tên hàng của gian mở đầu bằng loại hàng, còn giữa tên hay có từ gây nhầm ("Lá trà xanh", "Ốc móng tay", "Mì gói giấy").
 */
const KINDS: readonly (readonly [ChodeliNonFoodKind, RegExp])[] = [
  ['cleaning', /^(nước (rửa|lau|giặt|xả|tẩy)|bột (giặt|tẩy)|xà (phòng|bông)|tẩy)(?!\p{L})/u],
  ['supply', /^(găng tay|bao tay|túi (rác|zip)|màng bọc|giấy (bạc|vệ sinh|ăn)|khăn giấy|ống hút)(?!\p{L})/u],
  ['drink', /^(bia|strongbow|coca|pepsi|sting|revive|soda|nước (tăng lực|ngọt|suối)|trà|(legend )?c[aà] phê)(?!\p{L})/u],
];

/** Loại hàng KHÔNG phải đồ ăn trong gian Chợ Deli (gian Thực phẩm bán kèm tẩy rửa, vật dụng, đồ uống đóng chai), đoán từ tên; null là không nhận ra, coi như đồ ăn. */
export function chodeliNonFoodKind(name: string): ChodeliNonFoodKind | null {
  const n = name.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  return KINDS.find(([, re]) => re.test(n))?.[0] ?? null;
}
