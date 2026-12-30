import type { HttpClient } from './http';

/**
 * "Ảnh bó hoa thật" (Live Flower Proof): gian hàng Hoa chụp bó hoa trước khi giao, khách xem ngay ở trang theo dõi đơn rồi bấm "Duyệt" hay
 * "Muốn chỉnh". Mini App (`FlowerProofCard`), web (cùng tên) và cổng gian hàng dùng chung kiểu và chữ ở đây. Khách: GET /orders/:code/flower-proof,
 * POST /orders/:code/flower-proof/feedback. Chữ nằm ở đây (không ở shop-copy) để chỉ trang Chi tiết đơn tải.
 */

export type FlowerProofDecision = 'APPROVED' | 'CHANGE_REQUEST';

export interface FlowerProofPhoto {
  id: string;
  url: string;
  note: string | null;
  createdAt: string;
  /** Chỉ ảnh mới nhất mang quyết định. */
  decision: FlowerProofDecision | null;
  feedback: string | null;
  decidedAt: string | null;
}

export interface OrderFlowerProof {
  /** Mới nhất trước. */
  proofs: FlowerProofPhoto[];
  /** Khách còn duyệt/góp ý được (có ảnh, hoa chưa giao đi). */
  canDecide: boolean;
}

export const FLOWER_PROOF_FEEDBACK_MAX = 300;

export const FLOWER_PROOF_COPY = {
  /** ≤ 24 ký tự. */
  title: 'Ảnh bó hoa của bạn',
  /** Dòng phụ khi chưa trả lời, ≤ 60 ký tự. */
  hint: 'Gian hàng vừa chụp bó hoa thật. Bạn xem giúp nhé.',
  /** Nút, ≤ 12 ký tự. */
  approve: 'Duyệt hoa',
  change: 'Muốn chỉnh',
  send: 'Gửi góp ý',
  cancel: 'Thôi',
  /** Nhãn ô góp ý, ≤ 30 ký tự. */
  feedbackLabel: 'Bạn muốn gian hàng chỉnh gì?',
  feedbackPlaceholder: 'Ví dụ: thêm hoa hồng, bớt lá',
  approved: 'Bạn đã duyệt bó hoa. Gian hàng sẽ giao đúng như ảnh.',
  changeSent: 'Đã gửi góp ý. Gian hàng sẽ chỉnh và chụp lại cho bạn.',
  /** Khi hoa đã rời gian hàng, ≤ 60 ký tự. */
  closed: 'Bó hoa đã đi giao nên không chỉnh được nữa.',
  error: 'Chưa gửi được, bạn thử lại nhé.',
  /** Không đọc được ảnh: đơn gian hàng nào cũng gọi API nên câu không khẳng định đã có ảnh. */
  loadError: 'Chưa kiểm tra được ảnh chờ bạn duyệt.',
  retry: 'Thử lại',
  earlier: 'Ảnh trước đó',
} as const;

/** Chỉ đơn do gian hàng đối tác tự giao mới có ảnh bó hoa; đơn kho Tubu không gọi API. */
export function wantsFlowerProof(o: { status: string; fulfilment?: { kind: string } }): boolean {
  return o.fulfilment?.kind === 'MERCHANT' && o.status !== 'CANCELLED' && o.status !== 'PENDING_PAYMENT';
}

/** Thẻ chỉ hiện khi đã có ít nhất một ảnh. */
export const hasFlowerProof = (d: OrderFlowerProof | undefined): d is OrderFlowerProof => !!d && d.proofs.length > 0;

/** Câu trạng thái dưới ảnh mới nhất; null = chưa trả lời (hiện hai nút nếu còn `canDecide`). */
export function flowerProofStatusText(d: OrderFlowerProof): string | null {
  const latest = d.proofs[0];
  if (latest?.decision === 'APPROVED') return FLOWER_PROOF_COPY.approved;
  if (latest?.decision === 'CHANGE_REQUEST') return FLOWER_PROOF_COPY.changeSent;
  return d.canDecide ? null : FLOWER_PROOF_COPY.closed;
}

/** Ô góp ý hợp lệ khi có 3–300 ký tự sau khi cắt khoảng trắng (cùng luật máy chủ). */
export const isValidFlowerFeedback = (text: string): boolean => {
  const t = text.trim();
  return t.length >= 3 && t.length <= FLOWER_PROOF_FEEDBACK_MAX;
};

export const orderFlowerProofKey = (code: string) => ['order', code, 'flower-proof'] as const;

export const fetchOrderFlowerProof = (http: HttpClient, code: string) =>
  http.get<OrderFlowerProof>(`/orders/${encodeURIComponent(code)}/flower-proof`);

export const submitFlowerProofFeedback = (http: HttpClient, code: string, proofId: string, decision: FlowerProofDecision, feedback?: string) =>
  http.post<OrderFlowerProof>(`/orders/${encodeURIComponent(code)}/flower-proof/feedback`, { proofId, decision, ...(feedback?.trim() ? { feedback: feedback.trim() } : {}) });
