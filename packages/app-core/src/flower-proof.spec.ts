import { describe, expect, it, vi } from 'vitest';
import { FORBIDDEN_TERMS } from './shop-copy';
import {
  FLOWER_PROOF_COPY,
  fetchOrderFlowerProof,
  flowerProofStatusText,
  hasFlowerProof,
  isValidFlowerFeedback,
  submitFlowerProofFeedback,
  wantsFlowerProof,
  type FlowerProofPhoto,
  type OrderFlowerProof,
} from './flower-proof';

const photo = (over: Partial<FlowerProofPhoto> = {}): FlowerProofPhoto => ({ id: 'a', url: 'https://x/a.jpg', note: null, createdAt: '2026-12-18T01:00:00.000Z', decision: null, feedback: null, decidedAt: null, ...over });
const data = (over: Partial<OrderFlowerProof> = {}): OrderFlowerProof => ({ proofs: [photo()], canDecide: true, ...over });

describe('flower-proof (app-core)', () => {
  it('chỉ đơn đối tác tự giao còn sống mới gọi API', () => {
    expect(wantsFlowerProof({ status: 'CONFIRMED', fulfilment: { kind: 'MERCHANT' } })).toBe(true);
    expect(wantsFlowerProof({ status: 'DELIVERED', fulfilment: { kind: 'MERCHANT' } })).toBe(true);
    expect(wantsFlowerProof({ status: 'CONFIRMED', fulfilment: { kind: 'TUBU' } })).toBe(false);
    expect(wantsFlowerProof({ status: 'CONFIRMED' })).toBe(false);
    expect(wantsFlowerProof({ status: 'CANCELLED', fulfilment: { kind: 'MERCHANT' } })).toBe(false);
    expect(wantsFlowerProof({ status: 'PENDING_PAYMENT', fulfilment: { kind: 'MERCHANT' } })).toBe(false);
  });

  it('hasFlowerProof: cần ít nhất một ảnh', () => {
    expect(hasFlowerProof(undefined)).toBe(false);
    expect(hasFlowerProof({ proofs: [], canDecide: false })).toBe(false);
    expect(hasFlowerProof(data())).toBe(true);
  });

  it('câu trạng thái theo quyết định và theo còn chỉnh được không', () => {
    expect(flowerProofStatusText(data())).toBeNull();
    expect(flowerProofStatusText(data({ canDecide: false }))).toBe(FLOWER_PROOF_COPY.closed);
    expect(flowerProofStatusText(data({ proofs: [photo({ decision: 'APPROVED' })] }))).toBe(FLOWER_PROOF_COPY.approved);
    expect(flowerProofStatusText(data({ proofs: [photo({ decision: 'CHANGE_REQUEST' })], canDecide: false }))).toBe(FLOWER_PROOF_COPY.changeSent);
  });

  it('ô góp ý 3–300 ký tự sau khi cắt khoảng trắng', () => {
    expect(isValidFlowerFeedback('  ab ')).toBe(false);
    expect(isValidFlowerFeedback(' abc ')).toBe(true);
    expect(isValidFlowerFeedback('a'.repeat(300))).toBe(true);
    expect(isValidFlowerFeedback('a'.repeat(301))).toBe(false);
  });

  it('gọi đúng đường dẫn, mã đơn được mã hoá, góp ý rỗng không gửi', async () => {
    const http = { get: vi.fn().mockResolvedValue(data()), post: vi.fn().mockResolvedValue(data()) } as never as Parameters<typeof fetchOrderFlowerProof>[0] & { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
    await fetchOrderFlowerProof(http, 'TT 1/2');
    expect(http.get).toHaveBeenCalledWith('/orders/TT%201%2F2/flower-proof');
    await submitFlowerProofFeedback(http, 'TT1', 'p1', 'APPROVED', '   ');
    expect(http.post).toHaveBeenLastCalledWith('/orders/TT1/flower-proof/feedback', { proofId: 'p1', decision: 'APPROVED' });
    await submitFlowerProofFeedback(http, 'TT1', 'p2', 'CHANGE_REQUEST', ' thêm hồng ');
    expect(http.post).toHaveBeenLastCalledWith('/orders/TT1/flower-proof/feedback', { proofId: 'p2', decision: 'CHANGE_REQUEST', feedback: 'thêm hồng' });
  });

  it('chữ không dùng thuật ngữ kỹ thuật và vừa độ dài ghi chú', () => {
    expect(FLOWER_PROOF_COPY.title.length).toBeLessThanOrEqual(24);
    expect(FLOWER_PROOF_COPY.hint.length).toBeLessThanOrEqual(60);
    expect(FLOWER_PROOF_COPY.approve.length).toBeLessThanOrEqual(12);
    expect(FLOWER_PROOF_COPY.change.length).toBeLessThanOrEqual(12);
    expect(FLOWER_PROOF_COPY.closed.length).toBeLessThanOrEqual(60);
    for (const text of Object.values(FLOWER_PROOF_COPY)) {
      for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(text), `${text} ~ ${t.pattern}`).toBe(false);
    }
  });
});
