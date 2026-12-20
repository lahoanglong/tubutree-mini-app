import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api: { post, get: vi.fn() } }));

import { externalClaimRejectCode, submitExternalClaim } from './external-points-api';

describe('submitExternalClaim', () => {
  beforeEach(() => post.mockReset());

  it('trả nguyên trạng thái CLAIMED_BY_OTHER (mã đang được tài khoản khác chờ) cho trang quyết chữ', async () => {
    const body = { status: 'CLAIMED_BY_OTHER', claimId: null, channel: null, maskedCode: 'SPX***789', points: null, expectedCreditAt: null, message: 'm' };
    post.mockResolvedValue({ data: body });
    await expect(submitExternalClaim('SPXVN123456789')).resolves.toEqual(body);
    expect(post).toHaveBeenCalledWith('/me/external-points/claims', { code: 'SPXVN123456789' });
  });

  it('C7: đủ 10 số SĐT người nhận gửi `recipientPhone` (máy chủ đối chiếu đủ số), không gửi `recipientPhoneLast4`', async () => {
    post.mockResolvedValue({ data: {} });
    await submitExternalClaim('SPXVN123456789', 'typed', '0912348326');
    expect(post).toHaveBeenCalledWith('/me/external-points/claims', { code: 'SPXVN123456789', via: 'typed', recipientPhone: '0912348326' });
  });
});

describe('externalClaimRejectCode', () => {
  it('nhận PHONE_MISMATCH (403) để trang hiện câu riêng thay cho câu lỗi chung', () => {
    const err = { isHttpError: true, response: { status: 403, data: { code: 'PHONE_MISMATCH' } } };
    expect(externalClaimRejectCode(err)).toBe('PHONE_MISMATCH');
  });
});
