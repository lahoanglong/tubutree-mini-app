/** Thay đổi nhỏ hơn mức này (số lượng tuyệt đối) không bị giữ lại để xác nhận, dù tỉ lệ lớn. */
export const SOLD_JUMP_MIN_ABS = 200;
/** Tăng hơn gấp đôi hoặc giảm quá nửa (kèm ≥ SOLD_JUMP_MIN_ABS) coi là bước nhảy. */
export const SOLD_JUMP_RATIO = 2;
/** Số "đã bán ngoài" của MỘT sản phẩm vượt mức này luôn cần xác nhận, kể cả lần nhập đầu từ 0 (gõ thừa số 0). */
export const SOLD_JUMP_CEILING = 1_000_000;

/**
 * Trần số đã bán ngoài cho một sản phẩm. Thấp hơn nhiều so với trần cột Int (2.147.483.647) vì danh sách và tìm kiếm của khách sắp theo
 * `soldExternal + soldApp` (int4 + int4): cộng vượt trần Int thì truy vấn nổ "integer out of range" với mọi khách. 1 tỷ + số bán trong app vẫn còn dư xa.
 */
export const SOLD_EXTERNAL_MAX = 1_000_000_000;

export type SoldJump = 'UP' | 'DOWN';

/**
 * Số nhập tay từ sàn ngoài không được ai đối chiếu, nên một dòng nhập nhầm (thừa số 0, dán lệch cột, đặt về 0) lên thẳng mọi thẻ sản phẩm.
 * Trả hướng của bước nhảy so với số đang lưu, hoặc null nếu ổn. Lần nhập đầu (đang 0) chỉ bị giữ khi vượt SOLD_JUMP_CEILING.
 */
export function jumpOf(from: number, to: number): SoldJump | null {
  if (to > SOLD_JUMP_CEILING && to > from) return 'UP';
  if (from > 0 && Math.abs(to - from) >= SOLD_JUMP_MIN_ABS) {
    if (to > from * SOLD_JUMP_RATIO) return 'UP';
    if (to * SOLD_JUMP_RATIO < from) return 'DOWN';
  }
  return null;
}

export const SOLD_EXTERNAL_AUDIT_ACTION = 'SOLD_EXTERNAL_SET';

/** Dòng bị giữ chờ xác nhận: nhập thật chỉ xảy ra khi admin gửi lại với confirmJump. */
export interface HeldSoldChange {
  productId: string;
  name: string;
  skus: string[];
  from: number;
  to: number;
  jump: SoldJump;
}

export interface SoldSourceRow {
  productId: string;
  name: string;
  soldApp: number;
  soldExternal: number;
  total: number;
  lastExternalChange: { at: string; by: string | null; from: number; to: number } | null;
}
