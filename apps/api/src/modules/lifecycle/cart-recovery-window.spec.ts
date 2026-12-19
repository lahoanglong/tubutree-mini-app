import {
  CART_RECOVERY_JITTER_MINUTES,
  decideCartRecovery,
  inSendWindow,
  isValidSendWindow,
  jitterMinutes,
  snapToSendWindow,
  type CartRecoveryDecisionInput,
} from './cart-recovery-window';

const W = { startHour: 9, endHour: 20 };
/** Giờ VN → Date (UTC = VN − 7 giờ). */
const vn = (iso: string) => new Date(`${iso}+07:00`);

describe('khung giờ gửi nhắc giỏ', () => {
  it('trong khung: từ giờ mở tới trước giờ đóng (giờ VN)', () => {
    expect(inSendWindow(vn('2026-12-20T08:59:59'), W)).toBe(false);
    expect(inSendWindow(vn('2026-12-20T09:00:00'), W)).toBe(true);
    expect(inSendWindow(vn('2026-12-20T19:59:59'), W)).toBe(true);
    expect(inSendWindow(vn('2026-12-20T20:00:00'), W)).toBe(false);
    expect(inSendWindow(vn('2026-12-20T03:00:00'), W)).toBe(false);
  });

  it('trong khung thì giữ nguyên mốc', () => {
    const t = vn('2026-12-20T14:37:00');
    expect(snapToSendWindow(t, W, 'cart1')).toEqual(t);
  });

  it('trước giờ mở thì dời tới giờ mở cùng ngày cộng phút lệch; sau giờ đóng thì sang giờ mở hôm sau', () => {
    const j = jitterMinutes('cart1');
    expect(snapToSendWindow(vn('2026-12-20T02:10:00'), W, 'cart1')).toEqual(new Date(vn('2026-12-20T09:00:00').getTime() + j * 60_000));
    expect(snapToSendWindow(vn('2026-12-20T21:30:00'), W, 'cart1')).toEqual(new Date(vn('2026-12-21T09:00:00').getTime() + j * 60_000));
    // 00:30 VN là 17:30 UTC ngày hôm trước: vẫn phải ra 09:00 VN đúng ngày VN.
    expect(snapToSendWindow(vn('2026-12-21T00:30:00'), W, 'cart1')).toEqual(new Date(vn('2026-12-21T09:00:00').getTime() + j * 60_000));
  });

  it('mốc sau khi dời luôn nằm trong khung, kể cả khung một giờ', () => {
    const narrow = { startHour: 9, endHour: 10 };
    for (let i = 0; i < 200; i++) {
      const t = snapToSendWindow(vn('2026-12-20T22:00:00'), narrow, `cart-${i}`);
      expect(inSendWindow(t, narrow)).toBe(true);
    }
  });

  it('phút lệch cố định theo giỏ và rải trong khoảng cho phép', () => {
    expect(jitterMinutes('abc')).toBe(jitterMinutes('abc'));
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const m = jitterMinutes(`c${i}`);
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThan(CART_RECOVERY_JITTER_MINUTES);
      seen.add(m);
    }
    expect(seen.size).toBeGreaterThan(CART_RECOVERY_JITTER_MINUTES / 2);
  });

  it('khung hợp lệ: số nguyên 0–23, giờ mở nhỏ hơn hẳn giờ đóng', () => {
    expect(isValidSendWindow(W)).toBe(true);
    expect(isValidSendWindow({ startHour: 20, endHour: 9 })).toBe(false);
    expect(isValidSendWindow({ startHour: 9, endHour: 9 })).toBe(false);
    expect(isValidSendWindow({ startHour: 9.5, endHour: 20 })).toBe(false);
    expect(isValidSendWindow({ startHour: -1, endHour: 20 })).toBe(false);
    expect(isValidSendWindow({ startHour: 9, endHour: 24 })).toBe(false);
  });
});

describe('decideCartRecovery: kiểm lại ngay trước khi gửi', () => {
  const now = vn('2026-12-20T10:00:00');
  const abandonedAt = vn('2026-12-20T04:00:00');
  const base = (over: Partial<CartRecoveryDecisionInput> = {}): CartRecoveryDecisionInput => ({
    reminder: { cartId: 'cart1', abandonedAt },
    cart: { updatedAt: abandonedAt, abandonRemindedAt: null, sellableItemCount: 2 },
    eligibleUser: true,
    lastOrderAt: null,
    now,
    minHours: 4,
    maxHours: 72,
    window: W,
    ...over,
  });

  it('giỏ vẫn bỏ quên, còn món, chưa đặt đơn → gửi', () => {
    expect(decideCartRecovery(base())).toEqual({ kind: 'send', abandonedAt });
  });

  it('khách đặt đơn sau mốc bỏ quên → huỷ ORDERED; đơn trước mốc thì vẫn gửi', () => {
    expect(decideCartRecovery(base({ lastOrderAt: vn('2026-12-20T05:00:00') }))).toEqual({ kind: 'cancel', reason: 'ORDERED' });
    expect(decideCartRecovery(base({ lastOrderAt: vn('2026-12-20T03:00:00') })).kind).toBe('send');
  });

  it('giỏ mất hoặc hết món bán được → huỷ EMPTY', () => {
    expect(decideCartRecovery(base({ cart: null }))).toEqual({ kind: 'cancel', reason: 'EMPTY' });
    expect(decideCartRecovery(base({ cart: { updatedAt: abandonedAt, abandonRemindedAt: null, sellableItemCount: 0 } }))).toEqual({ kind: 'cancel', reason: 'EMPTY' });
  });

  it('tài khoản bị khoá hay không còn đăng nhập → huỷ INELIGIBLE', () => {
    expect(decideCartRecovery(base({ eligibleUser: false }))).toEqual({ kind: 'cancel', reason: 'INELIGIBLE' });
  });

  it('đường nhắc mỗi giờ đã nhắc sau khi xếp hàng → huỷ REMINDED (không hai tin)', () => {
    const remindedAt = vn('2026-12-20T09:00:00');
    expect(decideCartRecovery(base({ cart: { updatedAt: remindedAt, abandonRemindedAt: remindedAt, sellableItemCount: 2 } }))).toEqual({ kind: 'cancel', reason: 'REMINDED' });
    // Mốc nhắc cũ hơn lần bỏ quên này: không chặn.
    expect(decideCartRecovery(base({ cart: { updatedAt: abandonedAt, abandonRemindedAt: vn('2026-12-18T10:00:00'), sellableItemCount: 2 } })).kind).toBe('send');
  });

  it('giỏ quá trần giờ → huỷ EXPIRED', () => {
    const old = vn('2026-12-17T09:00:00');
    expect(decideCartRecovery(base({ reminder: { cartId: 'cart1', abandonedAt: old }, cart: { updatedAt: old, abandonRemindedAt: null, sellableItemCount: 1 } }))).toEqual({ kind: 'cancel', reason: 'EXPIRED' });
  });

  it('khách vừa sửa giỏ → dời lịch theo mốc sửa mới, vẫn một dòng (không gửi ngay)', () => {
    const touched = vn('2026-12-20T08:30:00');
    const d = decideCartRecovery(base({ cart: { updatedAt: touched, abandonRemindedAt: null, sellableItemCount: 2 } }));
    expect(d).toEqual({ kind: 'reschedule', abandonedAt: touched, dueAt: vn('2026-12-20T12:30:00') });
  });

  it('dời lịch rơi ra ngoài khung thì ép về giờ mở khung hôm sau', () => {
    const touched = vn('2026-12-20T17:00:00');
    const d = decideCartRecovery(base({ now: vn('2026-12-20T18:00:00'), cart: { updatedAt: touched, abandonRemindedAt: null, sellableItemCount: 2 } }));
    expect(d.kind).toBe('reschedule');
    if (d.kind === 'reschedule') {
      expect(inSendWindow(d.dueAt, W)).toBe(true);
      expect(d.dueAt.getTime()).toBeGreaterThanOrEqual(vn('2026-12-21T09:00:00').getTime());
    }
  });

  it('sửa giỏ đã lâu hơn ngưỡng → gửi với mốc bỏ quên mới', () => {
    const touched = vn('2026-12-20T05:30:00');
    expect(decideCartRecovery(base({ cart: { updatedAt: touched, abandonRemindedAt: null, sellableItemCount: 2 } }))).toEqual({ kind: 'send', abandonedAt: touched });
  });
});
