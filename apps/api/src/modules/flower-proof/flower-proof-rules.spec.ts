import { canDecideFlowerProof, canUploadFlowerProof, checkFlowerProofFeedback, FLOWER_PROOF_FEEDBACK_MAX, presentFlowerProofs } from './flower-proof-rules';

const row = (id: string, at: string, over: Partial<Parameters<typeof presentFlowerProofs>[0][number]> = {}) => ({
  id, url: `https://x/${id}.jpg`, note: null, createdAt: new Date(at), decision: null, feedback: null, decidedAt: null, ...over,
});

describe('flower-proof-rules', () => {
  it.each([
    ['CONFIRMED', true], ['PACKED', true], ['PENDING_PAYMENT', false], ['SHIPPING', false], ['DELIVERED', false], ['CANCELLED', false], ['RETURNED', false],
  ])('tải ảnh và duyệt: %s → %s', (status, ok) => {
    expect(canUploadFlowerProof(status)).toBe(ok);
    expect(canDecideFlowerProof(status)).toBe(ok);
  });

  it('duyệt không cần chữ, chữ thừa được cắt', () => {
    expect(checkFlowerProofFeedback('APPROVED', undefined)).toEqual({ ok: true, feedback: null });
    expect(checkFlowerProofFeedback('APPROVED', '  đẹp quá  ')).toEqual({ ok: true, feedback: 'đẹp quá' });
    const long = checkFlowerProofFeedback('APPROVED', 'a'.repeat(FLOWER_PROOF_FEEDBACK_MAX + 50));
    expect(long.ok && long.feedback?.length).toBe(FLOWER_PROOF_FEEDBACK_MAX);
  });

  it('góp ý bắt buộc có chữ 3–300 ký tự', () => {
    expect(checkFlowerProofFeedback('CHANGE_REQUEST', '  ').ok).toBe(false);
    expect(checkFlowerProofFeedback('CHANGE_REQUEST', 'ab').ok).toBe(false);
    expect(checkFlowerProofFeedback('CHANGE_REQUEST', 42).ok).toBe(false);
    expect(checkFlowerProofFeedback('CHANGE_REQUEST', 'a'.repeat(FLOWER_PROOF_FEEDBACK_MAX + 1)).ok).toBe(false);
    expect(checkFlowerProofFeedback('CHANGE_REQUEST', ' thêm hoa hồng ')).toEqual({ ok: true, feedback: 'thêm hoa hồng' });
  });

  it('mới nhất trước, chỉ ảnh mới nhất giữ quyết định', () => {
    const out = presentFlowerProofs([
      row('old', '2026-12-18T01:00:00Z', { decision: 'CHANGE_REQUEST', feedback: 'chỉnh', decidedAt: new Date('2026-12-18T01:30:00Z') }),
      row('new', '2026-12-18T02:00:00Z'),
    ]);
    expect(out.map((p) => p.id)).toEqual(['new', 'old']);
    expect(out[0]).toMatchObject({ decision: null, feedback: null, decidedAt: null });
    expect(out[1]).toMatchObject({ decision: null, feedback: null, decidedAt: null });
  });

  it('ảnh mới nhất đã duyệt thì lộ quyết định; giá trị lạ trong DB bị bỏ', () => {
    const ok = presentFlowerProofs([row('a', '2026-12-18T01:00:00Z', { decision: 'APPROVED', decidedAt: new Date('2026-12-18T03:00:00Z') })]);
    expect(ok[0]).toMatchObject({ decision: 'APPROVED', decidedAt: '2026-12-18T03:00:00.000Z' });
    expect(presentFlowerProofs([row('a', '2026-12-18T01:00:00Z', { decision: 'WEIRD' })])[0]!.decision).toBeNull();
  });
});
