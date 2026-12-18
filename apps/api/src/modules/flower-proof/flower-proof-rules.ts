/** Tối đa ảnh cho một đơn: đủ chụp vài góc và vài lần làm lại sau góp ý, không thành kho ảnh vô hạn. */
export const FLOWER_PROOF_MAX_PER_ORDER = 6;
export const FLOWER_PROOF_NOTE_MAX = 200;
export const FLOWER_PROOF_FEEDBACK_MAX = 300;

export type FlowerProofDecision = 'APPROVED' | 'CHANGE_REQUEST';

/** Ảnh chỉ tải được khi hoa chưa rời gian hàng: đã nhận đơn nhưng chưa giao. Đơn chờ thanh toán, đã giao, trả hay huỷ thì không. */
export function canUploadFlowerProof(status: string): boolean {
  return status === 'CONFIRMED' || status === 'PACKED';
}

/** Khách chỉ duyệt/góp ý khi hoa chưa giao đi (cùng điều kiện với tải ảnh): bó hoa đã lên đường thì không sửa được nữa. */
export function canDecideFlowerProof(status: string): boolean {
  return status === 'CONFIRMED' || status === 'PACKED';
}

export type FeedbackCheck = { ok: true; feedback: string | null } | { ok: false; reason: string };

/** Duyệt không cần chữ; góp ý bắt buộc có chữ (3–300 ký tự sau khi cắt khoảng trắng). */
export function checkFlowerProofFeedback(decision: FlowerProofDecision, raw: unknown): FeedbackCheck {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (decision === 'APPROVED') return { ok: true, feedback: text ? text.slice(0, FLOWER_PROOF_FEEDBACK_MAX) : null };
  if (text.length < 3) return { ok: false, reason: 'Bạn ghi giúp gian hàng muốn chỉnh gì nhé (ít nhất 3 ký tự).' };
  if (text.length > FLOWER_PROOF_FEEDBACK_MAX) return { ok: false, reason: `Góp ý tối đa ${FLOWER_PROOF_FEEDBACK_MAX} ký tự.` };
  return { ok: true, feedback: text };
}

export interface FlowerProofView {
  id: string;
  url: string;
  note: string | null;
  createdAt: string;
  /** Chỉ ảnh mới nhất mang quyết định còn hiệu lực; ảnh cũ luôn null để màn không hiện hai trạng thái. */
  decision: FlowerProofDecision | null;
  feedback: string | null;
  decidedAt: string | null;
}

export interface FlowerProofRow {
  id: string;
  url: string;
  note: string | null;
  createdAt: Date;
  decision: string | null;
  feedback: string | null;
  decidedAt: Date | null;
}

/** Danh sách mới nhất trước; chỉ dòng đầu giữ quyết định (ảnh thay thế mở lại vòng duyệt). */
export function presentFlowerProofs(rows: readonly FlowerProofRow[]): FlowerProofView[] {
  return [...rows]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((r, i) => ({
      id: r.id,
      url: r.url,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      decision: i === 0 && (r.decision === 'APPROVED' || r.decision === 'CHANGE_REQUEST') ? r.decision : null,
      feedback: i === 0 ? r.feedback : null,
      decidedAt: i === 0 && r.decidedAt ? r.decidedAt.toISOString() : null,
    }));
}
