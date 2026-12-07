import { describe, expect, it } from 'vitest';
import { SALE_1212_COPY, remainingUntil, sale1212Title, sale1212View } from './sale-1212-view';

const ENDS = '2026-12-12T16:59:59.000Z';
const ON = { enabled: true, endsAt: ENDS, coupon: null };
const at = (iso: string) => Date.parse(iso);

describe('remainingUntil', () => {
  it('tách ngày/giờ/phút/giây, làm tròn xuống giây', () => {
    expect(remainingUntil(at('2026-12-12T16:59:59.000Z'), at('2026-12-10T14:56:56.500Z'))).toEqual({ d: 2, h: 2, m: 3, s: 2 });
  });
  it('đúng mốc, quá mốc, hay số hỏng: null, không số âm', () => {
    expect(remainingUntil(1000, 1000)).toBeNull();
    expect(remainingUntil(1000, 5000)).toBeNull();
    expect(remainingUntil(Number.NaN, 5)).toBeNull();
    expect(remainingUntil(10, Number.NaN)).toBeNull();
  });
});

describe('sale1212View', () => {
  it('tắt, thiếu dữ liệu, thiếu hạn hoặc hạn hỏng: không hiện', () => {
    const now = at('2026-12-05T00:00:00Z');
    for (const d of [null, undefined, { enabled: false, endsAt: null, coupon: null }, { enabled: true, endsAt: null, coupon: null }, { enabled: true, endsAt: 'hỏng', coupon: null }, { enabled: 'true' as never, endsAt: ENDS, coupon: null }]) {
      expect(sale1212View(d, now)).toBeNull();
    }
  });
  it('mã đã quá hạn riêng (khối còn chạy): không đưa mã ra, khối vẫn hiện', () => {
    const coupon = { code: 'TUBU1212', type: 'AMOUNT' as const, value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: '2026-12-12T16:59:59.000Z' };
    const view = sale1212View({ enabled: true, endsAt: '2027-01-30T16:59:59.000Z', coupon }, at('2026-12-13T02:00:00Z'));
    expect(view).not.toBeNull();
    expect(view!.coupon).toBeNull();
  });
  it('bật và chưa quá hạn: hiện, giữ mã; qua hạn theo giờ máy khách (HTML cũ) thì tự ẩn', () => {
    const coupon = { code: 'TUBU1212', type: 'AMOUNT' as const, value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: ENDS };
    expect(sale1212View({ ...ON, coupon }, at('2026-12-12T16:59:58Z'))).toEqual({ endsAtMs: at(ENDS), coupon });
    expect(sale1212View(ON, at('2026-12-12T17:00:00Z'))).toBeNull();
  });
});

describe('sale1212Title: tiêu đề theo mốc hết 12/12 giờ VN và theo hạn thật', () => {
  const after = Date.parse('2026-12-13T03:00:00.000Z');
  const ends = (iso: string) => Date.parse(iso);
  it('hạn 12/12: tới hết 12/12 giữ bản gốc, sau đó (hạn vẫn 12/12) không hứa gì thêm', () => {
    const end = ends('2026-12-12T16:59:59.000Z');
    expect(sale1212Title(Date.parse('2026-12-12T16:59:59.999Z'), end)).toBe(SALE_1212_COPY.title);
    expect(sale1212Title(after, end)).toBe('Ưu đãi 12.12 kéo dài đến hết ngày 12/12');
  });
  it('hạn kéo tới 14/12: tiêu đề ghi hết ngày 14/12, không ghi Tết', () => {
    const end = ends('2026-12-14T16:59:59.000Z');
    expect(sale1212Title(after, end)).toBe('Ưu đãi 12.12 kéo dài đến hết ngày 14/12');
    expect(sale1212Title(after, end)).not.toMatch(/Tết/);
    expect(sale1212Title(Date.parse('2026-12-12T10:00:00.000Z'), end)).toBe(SALE_1212_COPY.title);
  });
  it('hạn từ mùng 1 Tết trở đi: bản "đến Tết"; trước mốc đó một giây vẫn ghi ngày', () => {
    expect(sale1212Title(after, ends('2027-02-05T17:00:00.000Z'))).toBe(SALE_1212_COPY.titleExtended);
    expect(sale1212Title(after, ends('2027-03-01T00:00:00.000Z'))).toBe(SALE_1212_COPY.titleExtended);
    expect(sale1212Title(after, ends('2027-02-05T16:59:59.000Z'))).toBe('Ưu đãi 12.12 kéo dài đến hết ngày 05/02');
    expect(SALE_1212_COPY.titleExtended).toBe('Ưu đãi 12.12 kéo dài đến Tết');
  });
  it('mốc hiện tại hỏng, hoặc qua 12/12 mà thiếu hạn: giữ bản gốc', () => {
    expect(sale1212Title(Number.NaN, ends('2026-12-14T16:59:59.000Z'))).toBe(SALE_1212_COPY.title);
    expect(sale1212Title(after)).toBe(SALE_1212_COPY.title);
    expect(sale1212Title(after, Number.NaN)).toBe(SALE_1212_COPY.title);
  });
});

describe('SALE_1212_COPY', () => {
  it('không ghi số tiền hay phần trăm cứng (mức giảm lấy từ mã)', () => {
    const fixed = [SALE_1212_COPY.title, SALE_1212_COPY.countdownLead, SALE_1212_COPY.couponLead, SALE_1212_COPY.couponCopy].join(' ');
    expect(fixed).not.toMatch(/\d{2,}[.,]?\d*\s?(đ|k|%|tr)/i);
  });
});
