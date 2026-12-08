import {
  CYCLE_FALLBACK_DAYS,
  CYCLE_MAX_DAYS,
  CYCLE_MIN_DAYS,
  cycleQueryWindow,
  cycleState,
  cycleWindow,
  earliestCycleDays,
  estimateCycleDays,
  volumeMlOf,
} from './refill-cycle';

const D = (s: string) => new Date(`${s}T02:00:00.000Z`);

describe('volumeMlOf', () => {
  it('đọc ml và lít từ tên biến thể trước, tên sản phẩm sau', () => {
    expect(volumeMlOf('500ml', 'Nước rửa chén Fuwa3e')).toBe(500);
    expect(volumeMlOf('', 'Nước rửa chén Fuwa3e can 3,8L')).toBe(3800);
    expect(volumeMlOf('Can 3.8 lít', 'Nước rửa chén')).toBe(3800);
  });
  it('không có lượng, hoặc là khối lượng (g/kg): null', () => {
    expect(volumeMlOf('', 'Nước rửa chén Fuwa3e')).toBeNull();
    expect(volumeMlOf('500g', 'Bột giặt')).toBeNull();
  });
});

describe('estimateCycleDays', () => {
  it('hai mốc đã chốt: 500ml 21 ngày, can 3,8L 45 ngày', () => {
    expect(estimateCycleDays({ volumeMl: 500 })).toBe(21);
    expect(estimateCycleDays({ volumeMl: 3800 })).toBe(45);
  });
  it('ở giữa nội suy, tăng dần theo dung tích', () => {
    const a = estimateCycleDays({ volumeMl: 1000 });
    const b = estimateCycleDays({ volumeMl: 2000 });
    expect(a).toBeGreaterThan(21);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(45);
  });
  it('nhỏ hơn 500ml giữ 21 ngày; lớn hơn 3,8L có trần 60 ngày', () => {
    expect(estimateCycleDays({ volumeMl: 250 })).toBe(21);
    expect(estimateCycleDays({ volumeMl: 20_000 })).toBeLessThanOrEqual(CYCLE_MAX_DAYS);
    expect(estimateCycleDays({ volumeMl: 20_000, quantity: 5 })).toBe(CYCLE_MAX_DAYS);
  });
  it('mua nhiều đơn vị kéo dài chu kỳ nhưng không nhân đôi', () => {
    expect(estimateCycleDays({ volumeMl: 500, quantity: 2 })).toBeGreaterThan(21);
    expect(estimateCycleDays({ volumeMl: 500, quantity: 2 })).toBeLessThan(42);
  });
  it('không biết dung tích, hoặc số bậy: mốc 21 ngày', () => {
    for (const v of [null, 0, -5, Number.NaN]) expect(estimateCycleDays({ volumeMl: v })).toBe(CYCLE_FALLBACK_DAYS);
    expect(estimateCycleDays({ volumeMl: 500, quantity: 0 })).toBe(21);
    expect(estimateCycleDays({ volumeMl: 500, quantity: Number.NaN })).toBe(21);
  });
  it('luôn nằm trong [14, 60] ngày', () => {
    for (const ml of [1, 100, 500, 900, 3800, 1e6]) for (const q of [1, 3, 50]) {
      const d = estimateCycleDays({ volumeMl: ml, quantity: q });
      expect(d).toBeGreaterThanOrEqual(CYCLE_MIN_DAYS);
      expect(d).toBeLessThanOrEqual(CYCLE_MAX_DAYS);
    }
  });
});

describe('cycleState', () => {
  const delivered = D('2026-12-01');
  it('chưa tới hạn → hạn → quá hạn thôi nhắc', () => {
    expect(cycleState(delivered, 21, D('2026-12-21'))).toBe('NOT_YET');
    expect(cycleState(delivered, 21, D('2026-12-22'))).toBe('DUE');
    expect(cycleState(delivered, 21, D('2026-12-29'))).toBe('DUE');
    expect(cycleState(delivered, 21, D('2026-12-30'))).toBe('LAPSED');
  });
  it('can 45 ngày chưa nhắc ở ngày 21', () => {
    expect(cycleState(delivered, 45, D('2026-12-22'))).toBe('NOT_YET');
    expect(cycleState(delivered, 45, D('2027-01-16'))).toBe('DUE');
  });
  it('cycleWindow: hạn và cuối thời gian bù cách nhau 7 ngày', () => {
    const w = cycleWindow(delivered, 21);
    expect(w.lapsesAt.getTime() - w.dueAt.getTime()).toBe(7 * 864e5);
  });
});

describe('earliestCycleDays / cycleQueryWindow', () => {
  it('đơn nhiều dòng: dòng hết sớm nhất quyết định; rỗng thì mốc 21', () => {
    expect(earliestCycleDays([{ volumeMl: 3800, quantity: 1 }, { volumeMl: 500, quantity: 1 }])).toBe(21);
    expect(earliestCycleDays([])).toBe(CYCLE_FALLBACK_DAYS);
  });
  it('cửa sổ truy vấn bao trọn mọi chu kỳ hợp lệ', () => {
    const now = D('2027-03-01');
    const w = cycleQueryWindow(now);
    expect(now.getTime() - w.dueBefore.getTime()).toBe(CYCLE_MIN_DAYS * 864e5);
    expect(now.getTime() - w.oldest.getTime()).toBe((CYCLE_MAX_DAYS + 7) * 864e5);
  });
});
