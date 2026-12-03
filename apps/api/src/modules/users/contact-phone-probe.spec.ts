import { HttpException } from '@nestjs/common';
import { CONTACT_PHONE_PROBE_MESSAGE, ContactPhoneProbeGuard, PROBE_MAX_CONFLICTS, PROBE_WINDOW_MS } from './contact-phone-probe';

const T0 = 1_000_000;

describe('ContactPhoneProbeGuard', () => {
  it(`cho tới ${PROBE_MAX_CONFLICTS} lần 409, lượt kế tiếp bị 429 CONTACT_PHONE_PROBE_LIMIT kèm số giây còn lại`, () => {
    const g = new ContactPhoneProbeGuard();
    for (let i = 0; i < PROBE_MAX_CONFLICTS; i++) {
      g.assertAllowed('u1', T0);
      g.recordConflict('u1', T0);
    }
    let err: HttpException | undefined;
    try {
      g.assertAllowed('u1', T0 + 1000);
    } catch (e) {
      err = e as HttpException;
    }
    expect(err?.getStatus()).toBe(429);
    expect(err?.getResponse()).toMatchObject({ code: 'CONTACT_PHONE_PROBE_LIMIT', message: CONTACT_PHONE_PROBE_MESSAGE, retryAfterSec: Math.ceil((PROBE_WINDOW_MS - 1000) / 1000) });
  });

  it('chưa đủ số lần thì không chặn; tài khoản khác không bị ảnh hưởng', () => {
    const g = new ContactPhoneProbeGuard();
    g.recordConflict('u1', T0);
    g.recordConflict('u1', T0);
    expect(() => g.assertAllowed('u1', T0)).not.toThrow();
    for (let i = 0; i < PROBE_MAX_CONFLICTS; i++) g.recordConflict('u2', T0);
    expect(() => g.assertAllowed('u2', T0)).toThrow(HttpException);
    expect(() => g.assertAllowed('u1', T0)).not.toThrow();
  });

  it('hết cửa sổ 24 giờ thì đếm lại từ đầu', () => {
    const g = new ContactPhoneProbeGuard();
    for (let i = 0; i < PROBE_MAX_CONFLICTS; i++) g.recordConflict('u1', T0);
    expect(() => g.assertAllowed('u1', T0 + PROBE_WINDOW_MS - 1)).toThrow(HttpException);
    expect(() => g.assertAllowed('u1', T0 + PROBE_WINDOW_MS)).not.toThrow();
    g.recordConflict('u1', T0 + PROBE_WINDOW_MS);
    expect(() => g.assertAllowed('u1', T0 + PROBE_WINDOW_MS)).not.toThrow(); // mới 1 lần
  });

  it('cửa sổ tính từ lần 409 đầu tiên, các lần sau không kéo dài thêm', () => {
    const g = new ContactPhoneProbeGuard();
    g.recordConflict('u1', T0);
    g.recordConflict('u1', T0 + PROBE_WINDOW_MS - 10);
    g.recordConflict('u1', T0 + PROBE_WINDOW_MS - 5);
    expect(() => g.assertAllowed('u1', T0 + PROBE_WINDOW_MS - 1)).toThrow(HttpException);
    expect(() => g.assertAllowed('u1', T0 + PROBE_WINDOW_MS)).not.toThrow();
  });

  it('bộ nhớ có trần: không phình vô hạn khi có rất nhiều tài khoản', () => {
    const g = new ContactPhoneProbeGuard();
    for (let i = 0; i < 12_000; i++) g.recordConflict(`u${i}`, T0);
    expect((g as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(10_000);
  });
});
