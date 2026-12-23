import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from '../shop-copy';
import {
  PARCEL_COPY,
  PARCEL_COPY_MAX,
  parcelCopy,
  parcelHeadShown,
  parcelHeadView,
  parcelLineNote,
  parcelSummary,
  type ParcelCopyKey,
} from './parcel-badges';

const TUBU = { kind: 'TUBU' as const, name: 'Tubu Tree' };
const FOOD = { kind: 'MERCHANT' as const, name: 'Chợ Deli' };
const FLOWER = { kind: 'MERCHANT' as const, name: 'La Vie Est Belle' };
const VN = (hhmm: string) => new Date(`2026-12-18T${hhmm}:00+07:00`);

describe('parcelHeadView: đầu kiện một dòng badge', () => {
  it('kiện Thực phẩm trước giờ chốt: "Mai giao · chốt 21:00" + "Chỉ TP.HCM"', () => {
    const v = parcelHeadView(FOOD, [{ foodLine: true }], {
      cartHasZone: true,
      now: VN('10:00'),
      cutoff: '21:00',
    });
    expect(v).toEqual({
      name: 'Chợ Deli',
      blocked: false,
      badges: [
        { key: 'food', text: 'Mai giao · chốt 21:00', tone: 'success' },
        { key: 'hcm', text: 'Chỉ TP.HCM', tone: 'neutral' },
      ],
    });
  });

  it('Thực phẩm sau giờ chốt: nói ngày giao (ngày kia, giờ Việt Nam)', () => {
    const v = parcelHeadView(FOOD, [{ foodLine: true }], {
      cartHasZone: true,
      now: VN('21:00'),
      cutoff: '21:00',
    });
    expect(v.badges[0]).toEqual({ key: 'food', text: 'Giao ngày 20/12', tone: 'success' });
  });

  it('chưa có giờ thật (lượt dựng đầu): không đoán ngày, chỉ nói theo giờ chốt; giờ chốt hỏng thì 21:00', () => {
    expect(
      parcelHeadView(FOOD, [{ foodLine: true }], { cartHasZone: true, cutoff: '25:99' }).badges[0]
        ?.text,
    ).toBe('Mai giao · chốt 21:00');
  });

  it('khu Thực phẩm tắt ở cấu hình (hay cấu hình chưa về): bỏ ngày giao, vẫn giữ "Chỉ TP.HCM" vì máy chủ vẫn chặn đơn ngoài TP.HCM theo dòng', () => {
    expect(
      parcelHeadView(FOOD, [{ foodLine: true }], {
        cartHasZone: true,
        now: VN('10:00'),
        foodOn: false,
      }).badges.map((b) => b.text),
    ).toEqual(['Chỉ TP.HCM']);
  });

  it('kiện Hoa: "Hoả tốc từ 2 giờ" chỉ khi hôm nay còn khung kịp 120 phút (tới 16:00); sau đó hoặc chưa biết giờ: "Chọn giờ giao"', () => {
    const flower = (now: Date | null) =>
      parcelHeadView(FLOWER, [{ flowerLine: true }], { cartHasZone: true, now }).badges.map(
        (b) => b.text,
      );
    expect(flower(VN('08:00'))).toEqual(['Hoả tốc từ 2 giờ', 'Chỉ TP.HCM']);
    expect(flower(VN('16:00'))[0]).toBe('Hoả tốc từ 2 giờ');
    // 16:30: khung cuối 18:00 không còn kịp 120 phút, trước đây vẫn hứa "2–4 giờ".
    for (const t of ['16:01', '16:30', '20:00']) expect(flower(VN(t))[0]).toBe('Chọn giờ giao');
    expect(flower(null)[0]).toBe('Chọn giờ giao');
  });

  it('kiện Tubu Tree: "Giao toàn quốc" chỉ khi giỏ có kiện khu; giỏ thường không badge', () => {
    expect(parcelHeadView(TUBU, [{}], { cartHasZone: true }).badges).toEqual([
      { key: 'nationwide', text: 'Giao toàn quốc', tone: 'neutral' },
    ]);
    expect(parcelHeadView(TUBU, [{}], { cartHasZone: false })).toEqual({
      name: 'Tubu Tree',
      blocked: false,
      badges: [],
    });
  });

  it('kiện không giao được: tên là lời báo ngắn, đánh dấu blocked, không badge', () => {
    expect(
      parcelHeadView(
        { kind: 'UNAVAILABLE', name: 'Chợ Deli', reason: 'STORE_PAUSED' },
        [{ foodLine: true }],
        { cartHasZone: true },
      ),
    ).toEqual({ name: 'Chợ Deli tạm nghỉ', blocked: true, badges: [] });
    expect(
      parcelHeadView({ kind: 'UNAVAILABLE', name: 'Gian A', reason: 'STORE_CLOSED' }, [], {
        cartHasZone: false,
      }).name,
    ).toBe('Gian A ngừng bán');
    expect(
      parcelHeadView({ kind: 'UNAVAILABLE', name: null, reason: null }, [], { cartHasZone: false })
        .name,
    ).toBe('Không giao được');
  });
});

describe('parcelSummary / parcelHeadShown', () => {
  it('tóm tắt chỉ khi từ hai kiện', () => {
    expect(parcelSummary(1)).toBeNull();
    expect(parcelSummary(3)).toBe('3 kiện giao riêng');
  });

  it('một kiện Tubu không badge: không vẽ đầu kiện; kiện gian hàng hay có badge thì vẽ', () => {
    expect(parcelHeadShown(1, TUBU, parcelHeadView(TUBU, [{}], { cartHasZone: false }))).toBe(
      false,
    );
    expect(parcelHeadShown(1, FOOD, parcelHeadView(FOOD, [{}], { cartHasZone: false }))).toBe(true);
    expect(parcelHeadShown(2, TUBU, parcelHeadView(TUBU, [{}], { cartHasZone: false }))).toBe(true);
  });
});

describe('món đặt trước trong kiện Thực phẩm', () => {
  const FRESH = { foodLine: true };
  const PRE = { foodLine: true, preorderLine: true };
  const ctx = { cartHasZone: true, now: VN('10:00'), cutoff: '21:00' };
  const texts = (lines: (typeof FRESH)[], over = {}) =>
    parcelHeadView(FOOD, lines, { ...ctx, ...over }).badges.map((b) => b.text);

  it('kiện toàn món đặt trước: nói báo ngày sau, không "Mai giao", kể cả sau giờ chốt hay khi khu tắt', () => {
    expect(texts([PRE, PRE])).toEqual(['Đặt trước · báo ngày sau', 'Chỉ TP.HCM']);
    expect(texts([PRE], { now: VN('22:00') })).toEqual(['Đặt trước · báo ngày sau', 'Chỉ TP.HCM']);
    expect(texts([PRE], { foodOn: false })).toEqual(['Đặt trước · báo ngày sau', 'Chỉ TP.HCM']);
  });

  it('kiện lẫn hai loại: đầu kiện không hứa ngày cho cả kiện, từng dòng nói lịch của mình', () => {
    const lines = [FRESH, PRE];
    expect(texts(lines)).toEqual(['Chỉ TP.HCM']);
    expect(parcelLineNote(FRESH, lines, ctx)).toBe('Mai giao · chốt 21:00');
    expect(parcelLineNote(PRE, lines, ctx)).toBe('Đặt trước · báo ngày sau');
    expect(parcelLineNote(FRESH, lines, { ...ctx, now: VN('21:00') })).toBe('Giao ngày 20/12');
  });

  it('khu tắt ở cấu hình: dòng hàng thường không nói ngày, dòng đặt trước vẫn nói', () => {
    expect(parcelLineNote(FRESH, [FRESH, PRE], { ...ctx, foodOn: false })).toBeNull();
    expect(parcelLineNote(PRE, [FRESH, PRE], { ...ctx, foodOn: false })).toBe(
      'Đặt trước · báo ngày sau',
    );
  });

  it('ngày mai khu nghỉ giao: dòng hàng thường nói đúng ngày dời, món đặt trước giữ nguyên câu', () => {
    const off = { ...ctx, daysOff: { food: { dates: ['2026-12-19'], weekdays: [] } } };
    expect(parcelLineNote(FRESH, [FRESH, PRE], off)).toBe('Giao ngày 20/12');
    expect(parcelLineNote(PRE, [FRESH, PRE], off)).toBe('Đặt trước · báo ngày sau');
    expect(parcelLineNote(FRESH, [FRESH, PRE], { ...off, now: null })).toBeNull();
    expect(texts([PRE], off)).toEqual(['Đặt trước · báo ngày sau', 'Chỉ TP.HCM']);
  });

  it('kiện một loại, và dòng không phải thực phẩm: không có chữ ở dòng', () => {
    expect(parcelLineNote(FRESH, [FRESH], ctx)).toBeNull();
    expect(parcelLineNote(PRE, [PRE], ctx)).toBeNull();
    expect(parcelLineNote({}, [{}, FRESH, PRE], ctx)).toBeNull();
  });
});

describe('PARCEL_COPY: chữ ngắn, đúng thuật ngữ', () => {
  const vars: Record<string, string | number> = {
    cutoff: '21:00',
    date: '20/12',
    n: 9,
    name: 'La Vie Est Belle',
  };
  it.each(Object.keys(PARCEL_COPY) as ParcelCopyKey[])(
    '%s trong trần độ dài, không thuật ngữ cấm',
    (key) => {
      const text = parcelCopy(key, vars);
      expect(text.length, key).toBeLessThanOrEqual(PARCEL_COPY_MAX[key]);
      for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(text), `${key}: ${t.use}`).toBe(false);
    },
  );
});
