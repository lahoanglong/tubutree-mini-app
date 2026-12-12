import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import { EXTERNAL_CLAIM_REJECT_CODES, externalClaimRejectCode, getMyExternalClaims, phoneConfirmPrompt, retryExternalClaimPhone, submitExternalClaim, submitGuestExternalClaim } from './external-points';

describe('external-points — hợp đồng gọi API', () => {
  it('gửi mã và xem lịch sử (mặc định trang 1, 10 dòng)', async () => {
    const { http, calls } = fakeHttp();
    await submitExternalClaim(http, 'SPXVN123');
    await submitExternalClaim(http, 'SPXVN124', 'scan');
    await submitExternalClaim(http, 'SPXVN125', 'typed', '8326');
    await getMyExternalClaims(http);
    await getMyExternalClaims(http, 3, 5);
    expect(calls).toEqual([
      { method: 'post', path: '/me/external-points/claims', body: { code: 'SPXVN123' } },
      { method: 'post', path: '/me/external-points/claims', body: { code: 'SPXVN124', via: 'scan' } },
      { method: 'post', path: '/me/external-points/claims', body: { code: 'SPXVN125', via: 'typed', recipientPhoneLast4: '8326' } },
      { method: 'get', path: '/me/external-points/claims', opts: { query: { page: 1, limit: 10 } } },
      { method: 'get', path: '/me/external-points/claims', opts: { query: { page: 3, limit: 5 } } },
    ]);
  });
  it('W59: nhập lại 4 số cuối từ dòng lịch sử gửi đúng một khoá (claimId hoặc attemptId)', async () => {
    const { http, calls } = fakeHttp();
    await retryExternalClaimPhone(http, { claimId: 'c1' }, '8326');
    await retryExternalClaimPhone(http, { attemptId: 'a1' }, '0011');
    expect(calls).toEqual([
      { method: 'post', path: '/me/external-points/claims/phone-retry', body: { claimId: 'c1', recipientPhoneLast4: '8326' } },
      { method: 'post', path: '/me/external-points/claims/phone-retry', body: { attemptId: 'a1', recipientPhoneLast4: '0011' } },
    ]);
  });
});

describe('externalClaimRejectCode', () => {
  it('nhận mọi mã từ chối đã biết', () => {
    for (const c of EXTERNAL_CLAIM_REJECT_CODES) expect(externalClaimRejectCode(c)).toBe(c);
    expect(EXTERNAL_CLAIM_REJECT_CODES).toHaveLength(18);
  });
  it('mã lạ, rỗng, null đều trả undefined', () => {
    expect(externalClaimRejectCode('WHATEVER')).toBeUndefined();
    expect(externalClaimRejectCode('')).toBeUndefined();
    expect(externalClaimRejectCode(null)).toBeUndefined();
    expect(externalClaimRejectCode(undefined)).toBeUndefined();
  });
});

describe('phoneConfirmPrompt (W46)', () => {
  it('đọc mã, sàn và lượt còn lại của PHONE_CONFIRM_*', () => {
    expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_REQUIRED', channel: 'shopee', requiredDigits: 4 })).toEqual({ code: 'PHONE_CONFIRM_REQUIRED', channel: 'shopee', remainingAttempts: null, requiredDigits: 4 });
    expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_WRONG', channel: 'lazada', remainingAttempts: 2 })).toEqual({ code: 'PHONE_CONFIRM_WRONG', channel: 'lazada', remainingAttempts: 2 });
    expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_LOCKED', channel: null, remainingAttempts: 0 })).toEqual({ code: 'PHONE_CONFIRM_LOCKED', channel: null, remainingAttempts: 0 });
  });
  it('mã khác, thân rỗng hay giá trị lạ: null hoặc bỏ phần lạ', () => {
    expect(phoneConfirmPrompt({ code: 'PHONE_MISMATCH' })).toBeNull();
    expect(phoneConfirmPrompt(null)).toBeNull();
    expect(phoneConfirmPrompt('PHONE_CONFIRM_REQUIRED')).toBeNull();
    expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_WRONG', channel: '<b>Shopee</b>', remainingAttempts: -1 })).toEqual({ code: 'PHONE_CONFIRM_WRONG', channel: null, remainingAttempts: null });
  });
});

describe('R52: nhập đủ 10 số SĐT người nhận', () => {
  it('10 số (0xxxxxxxxx) gửi recipientPhone; 4 số (Mini App) vẫn recipientPhoneLast4', async () => {
    const { http, calls } = fakeHttp();
    await submitExternalClaim(http, 'SPXVN1', 'typed', '0912345678');
    await submitExternalClaim(http, 'SPXVN2', 'typed', '5678');
    await submitGuestExternalClaim(http, { code: 'SPXVN3', phone: '0900000000', last4: '0912345678' });
    expect(calls.map((c) => c.body)).toEqual([
      { code: 'SPXVN1', via: 'typed', recipientPhone: '0912345678' },
      { code: 'SPXVN2', via: 'typed', recipientPhoneLast4: '5678' },
      { code: 'SPXVN3', phone: '0900000000', recipientPhone: '0912345678' },
    ]);
  });
  it('đọc requiredDigits và gợi ý đã che; gợi ý sai dạng (lộ đủ số, ký tự lạ) bị bỏ', () => {
    expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_REQUIRED', channel: 'shopee', requiredDigits: 10, phoneHint: '09•• ••• •26' })).toEqual({
      code: 'PHONE_CONFIRM_REQUIRED',
      channel: 'shopee',
      remainingAttempts: null,
      requiredDigits: 10,
      phoneHint: '09•• ••• •26',
    });
    for (const bad of ['0981234526', '<b>09</b>', 42, '•••• ••• ••••']) {
      expect(phoneConfirmPrompt({ code: 'PHONE_CONFIRM_REQUIRED', requiredDigits: 7, phoneHint: bad })).toEqual({ code: 'PHONE_CONFIRM_REQUIRED', channel: null, remainingAttempts: null });
    }
  });
});
