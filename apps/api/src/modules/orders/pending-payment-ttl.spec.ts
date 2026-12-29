import {
  DEALER_PENDING_PAYMENT_TTL_KEY,
  DEFAULT_DEALER_PENDING_PAYMENT_TTL_HOURS,
  DEFAULT_FLASH_HOLD_MINUTES,
  DEFAULT_PENDING_PAYMENT_TTL_HOURS,
  FLASH_HOLD_MINUTES_KEY,
  MAX_FLASH_HOLD_MINUTES,
  MAX_TTL_HOURS,
  MIN_FLASH_HOLD_MINUTES,
  MIN_TTL_HOURS,
  PENDING_PAYMENT_TTL_KEY,
  pendingPaymentDeadline,
  pendingPaymentDeadlines,
  readDealerPendingPaymentTtlHours,
  readFlashHoldMinutes,
  readPendingPaymentTtlHours,
  customerPayBy,
  transferAutoCancelAt,
  type PaymentDeadlineFacts,
} from './pending-payment-ttl';
import { holdPastNight, nightHoldWindow } from './night-transfer-hold';

/** P-T-TG-ORDERS: hạn thanh toán đơn trả trước: kẹp TTL, điều kiện có hạn, đọc cấu hình mỗi khoá một lần. */
const cfg = (values: Record<string, unknown>) => ({ get: jest.fn(async (key: string, fallback?: unknown) => (key in values ? values[key] : fallback)) }) as never;
const CREATED = new Date('2026-12-01T02:00:00.000Z');
const facts = (over: Partial<PaymentDeadlineFacts> = {}): PaymentDeadlineFacts => ({ type: 'RETAIL', status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', createdAt: CREATED, fulfiller: 'TUBU', ...over });
const vn = (at: string) => new Date(`${at}:00+07:00`);

describe('readPendingPaymentTtlHours: kẹp trong [1, 720] giờ', () => {
  it('hằng số', () => {
    expect([MIN_TTL_HOURS, MAX_TTL_HOURS, DEFAULT_PENDING_PAYMENT_TTL_HOURS, DEFAULT_DEALER_PENDING_PAYMENT_TTL_HOURS]).toEqual([1, 720, 24, 72]);
    // Tên khoá ghim nguyên văn: đổi tên là mất giá trị admin đã lưu trong SystemConfig.
    expect(PENDING_PAYMENT_TTL_KEY).toBe('orders.pending_payment_ttl_hours');
    expect(DEALER_PENDING_PAYMENT_TTL_KEY).toBe('orders.dealer_pending_payment_ttl_hours');
  });
  it('số trong khoảng giữ nguyên, kể cả số lẻ và đúng hai biên', async () => {
    for (const v of [1, 1.5, 24, 720]) expect(await readPendingPaymentTtlHours(cfg({ [PENDING_PAYMENT_TTL_KEY]: v }))).toBe(v);
  });
  it('0, âm → sàn 1 giờ (lỡ tay đặt 0 không được huỷ ngay đơn vừa đặt); quá lớn → trần 720', async () => {
    expect(await readPendingPaymentTtlHours(cfg({ [PENDING_PAYMENT_TTL_KEY]: 0 }))).toBe(1);
    expect(await readPendingPaymentTtlHours(cfg({ [PENDING_PAYMENT_TTL_KEY]: -5 }))).toBe(1);
    expect(await readPendingPaymentTtlHours(cfg({ [PENDING_PAYMENT_TTL_KEY]: 99999 }))).toBe(720);
  });
  it('chuỗi, null, NaN, Infinity, thiếu khoá → mặc định 24', async () => {
    for (const v of ['48', null, Number.NaN, Number.POSITIVE_INFINITY, undefined]) expect(await readPendingPaymentTtlHours(cfg({ [PENDING_PAYMENT_TTL_KEY]: v }))).toBe(24);
    expect(await readPendingPaymentTtlHours(cfg({}))).toBe(24);
  });
  it('đơn đại lý đọc khoá riêng với mặc định 72', async () => {
    expect(await readDealerPendingPaymentTtlHours(cfg({}))).toBe(72);
    expect(await readDealerPendingPaymentTtlHours(cfg({ [DEALER_PENDING_PAYMENT_TTL_KEY]: 96, [PENDING_PAYMENT_TTL_KEY]: 5 }))).toBe(96);
    expect(await readDealerPendingPaymentTtlHours(cfg({ [DEALER_PENDING_PAYMENT_TTL_KEY]: 'x' }))).toBe(72);
  });
});

describe('pendingPaymentDeadline', () => {
  it('đơn lẻ trả trước chờ tiền: createdAt + 24 giờ (ISO); createdAt dạng chuỗi cũng được', async () => {
    expect(await pendingPaymentDeadline(facts(), cfg({}))).toBe('2026-12-02T02:00:00.000Z');
    expect(await pendingPaymentDeadline(facts({ createdAt: '2026-12-01T02:00:00.000Z' }), cfg({}))).toBe('2026-12-02T02:00:00.000Z');
  });

  it('đơn đại lý dùng TTL riêng (72 giờ), đơn lẻ không bị ảnh hưởng', async () => {
    expect(await pendingPaymentDeadline(facts({ type: 'DEALER' }), cfg({}))).toBe('2026-12-04T02:00:00.000Z');
    expect(await pendingPaymentDeadline(facts({ type: 'DEALER' }), cfg({ [DEALER_PENDING_PAYMENT_TTL_KEY]: 48 }))).toBe('2026-12-03T02:00:00.000Z');
    expect(await pendingPaymentDeadline(facts({ type: 'RETAIL' }), cfg({ [DEALER_PENDING_PAYMENT_TTL_KEY]: 48 }))).toBe('2026-12-02T02:00:00.000Z');
  });

  it('TTL cấu hình được kẹp: đặt 0 → 1 giờ', async () => {
    expect(await pendingPaymentDeadline(facts(), cfg({ [PENDING_PAYMENT_TTL_KEY]: 0 }))).toBe('2026-12-01T03:00:00.000Z');
  });

  it.each([
    ['đã thanh toán', { paymentStatus: 'PAID' }],
    ['không còn chờ thanh toán', { status: 'CANCELLED' }],
    ['đã xác nhận', { status: 'CONFIRMED' }],
    ['loại đơn khác (WHOLESALE)', { type: 'WHOLESALE' }],
    ['đơn COD đã xác nhận', { paymentMethod: 'COD', status: 'CONFIRMED' }],
    ['đã thôi tự huỷ vì hàng đã bàn giao', { autoCancelBlockedAt: new Date('2026-12-01T05:00:00Z') }],
  ])('không có hạn khi %s', async (_n, over) => {
    expect(await pendingPaymentDeadline(facts(over as Partial<PaymentDeadlineFacts>), cfg({}))).toBeNull();
  });

  it('COD còn PENDING_PAYMENT (chờ khách xác nhận trong Zalo) có hạn như đơn chờ thanh toán', async () => {
    expect(await pendingPaymentDeadline(facts({ paymentMethod: 'COD' }), cfg({}))).toBe('2026-12-02T00:00:00.000Z');
  });

  it('autoCancelBlockedAt = null vẫn có hạn', async () => {
    expect(await pendingPaymentDeadline(facts({ autoCancelBlockedAt: null }), cfg({}))).toBe('2026-12-02T02:00:00.000Z');
  });

  it('đơn Giờ vàng: hạn là mốc SỚM hơn giữa hạn giữ hàng và hạn thường (đúng mốc cron flash-hold huỷ)', async () => {
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: new Date('2026-12-01T02:15:00.000Z') }), cfg({}))).toBe('2026-12-01T02:15:00.000Z');
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: '2026-12-01T02:15:00.000Z' }), cfg({}))).toBe('2026-12-01T02:15:00.000Z');
    // Admin hạ hạn thường xuống dưới hạn giữ hàng: hạn thường thắng (cron 10 phút cũng huỷ theo mốc đó).
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: new Date('2026-12-01T05:00:00.000Z') }), cfg({ [PENDING_PAYMENT_TTL_KEY]: 1 }))).toBe('2026-12-01T03:00:00.000Z');
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: null }), cfg({}))).toBe('2026-12-02T02:00:00.000Z');
  });

  it('đơn Giờ vàng đã thôi tự huỷ (bàn giao) hay đã trả tiền thì không có hạn, dù còn paymentHoldUntil', async () => {
    const hold = new Date('2026-12-01T02:15:00.000Z');
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: hold, autoCancelBlockedAt: new Date() }), cfg({}))).toBeNull();
    expect(await pendingPaymentDeadline(facts({ paymentHoldUntil: hold, paymentStatus: 'PAID' }), cfg({}))).toBeNull();
  });
});

describe('đơn chuyển khoản mà lượt tự huỷ rơi từ 21:00: khách có tới 12:00 trưa', () => {
  it.each([
    ['20:29, huỷ lúc 20:59 còn người trực', '2026-12-31T20:29', '2026-12-31T20:29'],
    ['20:30, huỷ lúc 21:00', '2026-12-31T20:30', '2027-01-01T12:00'],
    ['20:44', '2026-12-31T20:44', '2027-01-01T12:00'],
    ['20:45', '2026-12-31T20:45', '2027-01-01T12:00'],
    ['21:00', '2026-12-31T21:00', '2027-01-01T12:00'],
    ['23:59', '2026-12-31T23:59', '2027-01-01T12:00'],
    ['00:13', '2027-01-01T00:13', '2027-01-01T12:00'],
    ['07:59', '2027-01-01T07:59', '2027-01-01T12:00'],
    ['08:00 đã vào giờ làm việc', '2027-01-01T08:00', '2027-01-01T08:00'],
  ])('hạn gốc %s', async (_n, raw, shown) => {
    const byTtl = facts({ createdAt: new Date(vn(raw).getTime() - 24 * 3_600_000) });
    const byHold = facts({ createdAt: new Date(vn(raw).getTime() - 15 * 60_000), paymentHoldUntil: vn(raw) });
    expect(await pendingPaymentDeadline(byTtl, cfg({}))).toBe(vn(shown).toISOString());
    expect(await pendingPaymentDeadline(byHold, cfg({}))).toBe(vn(shown).toISOString());
  });

  it.each([
    ['20:14', '2026-12-31T20:59'],
    ['20:15', '2027-01-01T12:30'],
    ['20:29', '2027-01-01T12:30'],
    ['20:30', '2027-01-01T12:30'],
    ['20:44', '2027-01-01T12:30'],
    ['20:45', '2027-01-01T12:30'],
    ['21:00', '2027-01-01T12:30'],
  ])('đơn Giá sốc đặt lúc %s, giữ 15 phút: tự huỷ lúc %s', (placed, cancelled) => {
    const createdAt = vn(`2026-12-31T${placed}`);
    const o = facts({ createdAt, paymentHoldUntil: new Date(createdAt.getTime() + 15 * 60_000) });
    expect(new Date(transferAutoCancelAt(o, 24))).toEqual(vn(cancelled));
  });

  it('không đơn chuyển khoản nào tự huỷ từ 21:00 tới 08:00, đặt phút nào và giữ bao lâu cũng vậy', () => {
    const start = vn('2026-12-31T00:00').getTime();
    const bad: string[] = [];
    for (let m = 0; m < 24 * 60; m += 1) {
      for (const holdMinutes of [null, 5, 15, 60, 240]) {
        const createdAt = new Date(start + m * 60_000);
        const o = facts({ createdAt, paymentHoldUntil: holdMinutes === null ? null : new Date(createdAt.getTime() + holdMinutes * 60_000) });
        const hour = new Date(transferAutoCancelAt(o, 24) + 7 * 3_600_000).getUTCHours();
        if (hour >= 21 || hour < 8) bad.push(`${createdAt.toISOString()} giữ ${holdMinutes}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('đúng nhịp cron (giây 30 mỗi phút, huỷ sau hạn 30 phút): không hạn giữ hàng nào, tính tới từng giây, bị huỷ từ 21:00 tới 08:00', () => {
    const day = vn('2026-12-31T00:00').getTime();
    const bad: string[] = [];
    for (let s = 0; s < 86_400; s += 1) {
      const deadline = day + s * 1_000;
      const due = deadline + 30 * 60_000;
      const firstRun = Math.ceil((due - 30_000) / 60_000) * 60_000 + 30_000;
      const w = nightHoldWindow(new Date(firstRun - 30 * 60_000));
      const held = !!w && deadline >= w.gte.getTime() && deadline < w.lt.getTime();
      const hour = new Date(firstRun + 7 * 3_600_000).getUTCHours();
      if (!held && (hour >= 21 || hour < 8)) bad.push(new Date(deadline).toISOString());
    }
    expect(bad).toEqual([]);
  });

  it('đơn ZaloPay giữ hạn gốc; đơn hoa giữ hạn gốc trước khung giao', async () => {
    const hold = vn('2027-01-01T06:00');
    const at = { createdAt: vn('2026-12-31T20:00'), paymentHoldUntil: hold };
    expect(await pendingPaymentDeadline(facts({ ...at, paymentMethod: 'ZALOPAY' }), cfg({}))).toBe(hold.toISOString());
    expect(await pendingPaymentDeadline(facts({ ...at, fulfiller: 'MERCHANT' }), cfg({}))).toBe(hold.toISOString());
  });

  it('hạn chung hết trong giờ làm việc trước khi hạn giữ hàng rơi vào đêm: vẫn huỷ theo hạn chung', () => {
    const o = facts({ createdAt: vn('2026-12-31T17:00'), paymentHoldUntil: vn('2026-12-31T21:00') });
    expect(new Date(transferAutoCancelAt(o, 1))).toEqual(vn('2026-12-31T18:00'));
    expect(new Date(transferAutoCancelAt(o, 24))).toEqual(vn('2027-01-01T12:30'));
  });

  it('hạn ghi cho khách không bao giờ muộn hơn lúc hệ thống tự huỷ, và luật giữ khớp với câu quét ở mọi giờ trong ngày', () => {
    const start = vn('2026-12-31T00:00').getTime();
    for (let m = 0; m < 48 * 60; m += 7) {
      const at = start + m * 60_000;
      for (const ttl of [1, 24]) {
        for (const hold of [null, new Date(at + 15 * 60_000), new Date(at + 240 * 60_000)]) {
          const o = facts({ createdAt: new Date(at), paymentHoldUntil: hold });
          expect(customerPayBy(o, ttl)).toBeLessThanOrEqual(transferAutoCancelAt(o, ttl));
        }
      }
      for (let n = 0; n < 36 * 60; n += 53) {
        const now = new Date(at + n * 60_000);
        const w = nightHoldWindow(now);
        expect(!!w && at >= w.gte.getTime() && at < w.lt.getTime()).toBe(holdPastNight(at) > now.getTime() && holdPastNight(at) !== at);
      }
    }
  });
});

describe('readFlashHoldMinutes: 0 = tắt, còn lại kẹp [5, 240] phút', () => {
  it('hằng số và tên khoá ghim nguyên văn', () => {
    expect([DEFAULT_FLASH_HOLD_MINUTES, MIN_FLASH_HOLD_MINUTES, MAX_FLASH_HOLD_MINUTES]).toEqual([15, 5, 240]);
    expect(FLASH_HOLD_MINUTES_KEY).toBe('orders.flash_hold_minutes');
  });
  it('thiếu cấu hình hay đọc lỗi → 15; 0 → tắt', async () => {
    expect(await readFlashHoldMinutes(undefined)).toBe(15);
    expect(await readFlashHoldMinutes(cfg({}))).toBe(15);
    expect(await readFlashHoldMinutes({ get: jest.fn().mockRejectedValue(new Error('db')) } as never)).toBe(15);
    expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: 0 }))).toBe(0);
  });
  it('kẹp biên, làm tròn; sai kiểu → mặc định', async () => {
    expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: 1 }))).toBe(5);
    expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: -3 }))).toBe(5);
    expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: 30.4 }))).toBe(30);
    expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: 9999 }))).toBe(240);
    for (const v of ['20', null, Number.NaN, true]) expect(await readFlashHoldMinutes(cfg({ [FLASH_HOLD_MINUTES_KEY]: v }))).toBe(15);
  });
});

describe('pendingPaymentDeadlines (cả trang)', () => {
  it('mỗi khoá TTL chỉ đọc một lần dù nhiều đơn; khoá theo id đơn', async () => {
    const config = cfg({});
    const out = await pendingPaymentDeadlines(
      [
        { ...facts(), id: 'a' },
        { ...facts(), id: 'b' },
        { ...facts({ type: 'DEALER' }), id: 'c' },
        { ...facts({ type: 'DEALER' }), id: 'd' },
        { ...facts({ paymentStatus: 'PAID' }), id: 'e' },
      ],
      config,
    );
    expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledTimes(2);
    expect(out.get('a')).toBe('2026-12-02T02:00:00.000Z');
    expect(out.get('b')).toBe('2026-12-02T02:00:00.000Z');
    expect(out.get('c')).toBe('2026-12-04T02:00:00.000Z');
    expect(out.get('e')).toBeNull();
    expect(out.size).toBe(5);
  });

  it('trang không có đơn cần hạn: không đọc cấu hình; trang rỗng: Map rỗng', async () => {
    const config = cfg({});
    const out = await pendingPaymentDeadlines([{ ...facts({ status: 'CONFIRMED' }), id: 'x' }], config);
    expect(out.get('x')).toBeNull();
    expect((config as unknown as { get: jest.Mock }).get).not.toHaveBeenCalled();
    expect((await pendingPaymentDeadlines([], config)).size).toBe(0);
  });
});
