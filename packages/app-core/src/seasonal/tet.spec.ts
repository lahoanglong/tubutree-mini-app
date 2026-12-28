import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { christmasCopy } from './christmas-copy';
import { christmasHeroView, type HeroInput } from './christmas-hero';
import { LIXI_ART, MAI_ART, PETALS } from './tet-art';
import { tetCopy } from './tet-copy';
import { TET_DAYS, tetHeroView, tetSeasonRow } from './tet-hero';

const at = (iso: string) => Date.parse(iso);
const base: HeroInput = { authed: true, status: null, statusFailed: false, phase: 'idle', gift: null, advent: null };

describe('tetHeroView (tubu-w75-03): cùng luật thẻ Noel, chữ Tết', () => {
  it('mỗi pha cùng nút và cùng hành động như thẻ Noel, chỉ khác chữ', () => {
    for (const phase of ['idle', 'shaking', 'dropped', 'opening', 'opened'] as const) {
      for (const authed of [true, false]) {
        const t = tetHeroView({ ...base, authed, phase });
        const x = christmasHeroView({ ...base, authed, phase });
        expect(t.cta?.action, `${phase}/${authed}`).toBe(x.cta?.action);
        expect(t.gift).toBe(x.gift);
        expect(t.nextClock).toBe(x.nextClock);
      }
    }
    expect(tetHeroView(base)).toMatchObject({ title: 'Tết Xanh', line: tetCopy.subtitle, cta: { label: 'Rung mai hái lộc', action: 'shake' } });
    expect(tetHeroView({ ...base, phase: 'dropped', authed: false }).cta).toMatchObject({ label: 'Mở lì xì', action: 'open' });
    expect(tetHeroView({ ...base, phase: 'opened', authed: false })).toMatchObject({ title: 'Chúc mừng năm mới!', cta: { label: 'Đăng nhập nhận lộc', action: 'login' } });
  });

  it('đã hái lộc hôm nay: không còn nút, chỉ đồng hồ lộc mới', () => {
    const v = tetHeroView({ ...base, status: { checkedInToday: true, todayPoints: 0, todayWater: 0, tankFull: false, pointsDone: true, waterDone: true } });
    expect(v).toMatchObject({ cta: null, line: tetCopy.doneToday, nextClock: true, gift: 'open' });
    expect(tetCopy.nextGift('05:12:09')).toBe('Lộc mới sau 05:12:09');
  });

  it('chữ không lẫn chữ Noel', () => {
    for (const k of ['title', 'subtitle', 'shake', 'open', 'opened', 'guestWish', 'login'] as const) expect(tetCopy[k]).not.toBe(christmasCopy[k]);
  });
});

describe('tetSeasonRow: hàng dưới đếm ngày tới Tết theo giờ VN', () => {
  it('30/11/2026 22:00: còn trọn 67 ngày tới hết giao thừa Đinh Mùi', () => {
    expect(tetSeasonRow(at('2026-11-30T22:00:00+07:00'))).toEqual({ kind: 'countdown', line: 'Còn 67 ngày đến Tết', cta: 'Xem quà Tết' });
    expect(tetSeasonRow(at('2027-02-05T23:59:00+07:00'))).toMatchObject({ kind: 'countdown', line: 'Còn 1 ngày đến Tết' });
  });
  it('cùng cách đếm với đồng hồ ở /tet (số ngày trọn tới 23:59:59 ngày 05/02/2027)', () => {
    for (const iso of ['2026-12-28T00:00:00+07:00', '2026-12-28T12:00:00+07:00', '2026-12-28T23:59:59+07:00', '2027-01-20T09:30:00+07:00']) {
      const days = Math.floor((Date.parse('2027-02-05T16:59:59.000Z') - at(iso)) / 86_400_000);
      expect(tetSeasonRow(at(iso)).line, iso).toBe(`Còn ${days} ngày đến Tết`);
    }
  });
  it('giờ VN, không theo UTC: 17:30 UTC ngày 5/2 đã là mùng 1', () => {
    expect(tetSeasonRow(at('2027-02-05T17:30:00Z'))).toMatchObject({ kind: 'newYear', line: 'Mùng 1 Tết · An khang' });
  });
  it('mùng 1–3 chúc Tết, từ mùng 4 mời xem quà', () => {
    expect(tetSeasonRow(at('2027-02-06T08:00:00+07:00')).line).toBe('Mùng 1 Tết · An khang');
    expect(tetSeasonRow(at('2027-02-08T08:00:00+07:00')).line).toBe('Mùng 3 Tết · An khang');
    expect(tetSeasonRow(at('2027-02-09T08:00:00+07:00'))).toEqual({ kind: 'gifts', line: 'Quà Tết xanh', cta: 'Xem quà Tết' });
  });
  it('xa Tết hơn 75 ngày (giao diện Tết để quên tới tháng 3–10) không đếm hàng trăm ngày', () => {
    expect(tetSeasonRow(at('2027-06-01T08:00:00+07:00')).kind).toBe('gifts');
    expect(tetSeasonRow(at('2026-11-20T08:00:00+07:00')).kind).toBe('gifts');
    expect(tetSeasonRow(at('2027-11-15T08:00:00+07:00'))).toMatchObject({ kind: 'countdown', line: 'Còn 71 ngày đến Tết' });
  });
  it('năm chưa có trong bảng: không đoán ngày Tết', () => {
    expect(TET_DAYS[2030]).toBeUndefined();
    expect(tetSeasonRow(at('2029-01-20T08:00:00+07:00')).kind).toBe('gifts');
  });
  it('bảng ngày Tết đúng khuôn YYYY-MM-DD, rơi vào tháng 1–2 của đúng năm', () => {
    for (const [y, d] of Object.entries(TET_DAYS)) {
      expect(d).toMatch(new RegExp(`^${y}-0[12]-\\d{2}$`));
    }
  });
});

describe('chữ Tết vừa thẻ 288px ở khổ 320', () => {
  it('dòng phụ một dòng ~26 ký tự; tiêu đề, nút không quá dài', () => {
    for (const s of [tetCopy.subtitle, tetCopy.guestLead, tetCopy.doneToday, tetCopy.loadFailed, tetCopy.openFailed, tetCopy.nextGift('23:59:59')]) expect(s.length, s).toBeLessThanOrEqual(26);
    for (const s of [tetCopy.title, tetCopy.opened, tetCopy.guestWish]) expect(s.length, s).toBeLessThanOrEqual(20);
    for (const s of [tetCopy.shake, tetCopy.shaking, tetCopy.open, tetCopy.opening, tetCopy.login]) expect(s.length, s).toBeLessThanOrEqual(20);
  });
  it('hàng dưới: chữ + lối đi vừa một hàng', () => {
    for (const line of [tetCopy.countdown(75), tetCopy.newYear(3), tetCopy.gifts]) expect(line.length + tetCopy.giftsCta.length, line).toBeLessThanOrEqual(44);
  });
});

describe('hình Tết và CSS', () => {
  it('mỗi bông có nhuỵ; cánh rơi nằm trong khung thẻ', () => {
    expect(MAI_ART.blossoms).toHaveLength(MAI_ART.centers.length);
    for (const d of MAI_ART.blossoms) expect(d).not.toMatch(/NaN/);
    for (const p of PETALS) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(50);
    }
    expect(LIXI_ART.seal.r).toBeGreaterThan(0);
  });

  it('seasonal-tet.css: mọi màu chỉ sống dưới [data-season="tet"], cùng chiều cao thẻ Noel, tắt chuyển động khi máy giảm chuyển động', () => {
    const css = readFileSync(new URL('../../../design-tokens/src/seasonal-tet.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-season='tet'\]\s*\{/);
    expect(css).toMatch(/\.tubu-tet-hero\s*\{[^}]*height:\s*160px/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    const hexOutsideScope = css.replace(/\[data-season='tet'\]\s*\{[^}]*\}/, '').match(/#[0-9a-f]{3,8}\b/gi);
    expect(hexOutsideScope).toBeNull();
  });
});
