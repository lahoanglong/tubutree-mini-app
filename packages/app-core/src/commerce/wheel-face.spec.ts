import { describe, expect, it } from 'vitest';
import {
  WHEEL_CTA,
  WHEEL_FACE,
  wheelChord,
  wheelFacePalette,
  wheelItemLayout,
  wheelLights,
  wheelPrizeLabel,
  wheelShortLines,
  wheelSlicePath,
  wheelSpinButton,
  wheelSubline,
  wheelTextWidth,
} from './wheel-face';

const gift = (label: string, shortLabel?: string | null) => ({ label, type: 'PHYSICAL_GIFT' as const, shortLabel });

describe('nhãn ngắn trên ô vòng quay', () => {
  it('admin đặt nhãn: dùng đúng, "/" ngăn 2 dòng', () => {
    expect(wheelShortLines(gift('Nước giặt cho bé Pineboo 2,1L', 'Pineboo/2,1L'))).toEqual(['Pineboo', '2,1L']);
    expect(wheelShortLines(gift('Xịt thơm hương Xuân Fuwa3e 300ml', 'Xịt thơm'))).toEqual(['Xịt thơm']);
  });

  it('nhãn admin dài quá 12 ký tự mỗi dòng: cắt, thêm …', () => {
    const lines = wheelShortLines(gift('x', 'Nước tẩy trang rất dài/abcdefghijklmnop'));
    expect(lines).toHaveLength(2);
    for (const l of lines) expect([...l].length).toBeLessThanOrEqual(12);
    expect(lines[0]!.endsWith('…')).toBe(true);
  });

  it('nhãn trống: tên ngắn vừa 12 ký tự giữ nguyên một dòng', () => {
    expect(wheelShortLines(gift('Dầu xả'))).toEqual(['Dầu xả']);
    expect(wheelShortLines(gift('Dầu xả', '  '))).toEqual(['Dầu xả']);
    expect(wheelShortLines(gift('Dầu xả', null))).toEqual(['Dầu xả']);
  });

  it('nhãn trống, tên dài: dòng đầu lấy từ đầu tên, dòng hai lấy phần cuối (nhãn hiệu, dung tích); mỗi dòng ≤12 ký tự', () => {
    expect(wheelShortLines(gift('Nước giặt cho bé Pineboo 2,1L'))).toEqual(['Nước giặt', 'Pineboo 2,1L']);
    expect(wheelShortLines(gift('Sữa rửa mặt tạo bọt PƠ LANG 150ml'))).toEqual(['Sữa rửa mặt', 'LANG 150ml']);
    for (const name of [
      'Nước giặt cho bé Pineboo 500ml',
      'Xịt thơm hương Xuân Fuwa3e 300ml',
      'Dầu gội Fuselab 500g, Hoa cam',
      'Một cái tên cực kỳ dài không có chỗ nào để ngắt cho vừa',
      'Siêuđạidàikhôngdấucách1234567890',
    ]) {
      const lines = wheelShortLines(gift(name));
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.length).toBeLessThanOrEqual(2);
      for (const l of lines) expect([...l].length).toBeLessThanOrEqual(12);
    }
  });

  it('Điểm Xanh: số gọn + "điểm"; Chúc may mắn: May mắn / lần sau', () => {
    expect(wheelShortLines({ label: '2.000 Điểm Xanh', type: 'POINTS' })).toEqual(['2.000', 'điểm']);
    expect(wheelShortLines({ label: '500 Điểm Xanh', type: 'POINTS' })).toEqual(['500', 'điểm']);
    expect(wheelShortLines({ label: 'Chúc may mắn lần sau', type: 'NONE' })).toEqual(['May mắn', 'lần sau']);
    expect(wheelShortLines({ label: 'Thêm 1 lượt quay', type: 'EXTRA_SPIN' })).toEqual(['+1', 'lượt quay']);
  });

  it('nhãn admin đặt thắng quy tắc theo loại giải', () => {
    expect(wheelShortLines({ label: '500 Điểm Xanh', type: 'POINTS', shortLabel: '500đ/xanh' })).toEqual(['500đ', 'xanh']);
  });

  it('aria-label của ô luôn là tên đầy đủ', () => {
    expect(wheelPrizeLabel({ label: 'Nước giặt cho bé Pineboo 2,1L' })).toBe('Nước giặt cho bé Pineboo 2,1L');
  });
});

describe('hình học mặt vòng', () => {
  it('đường múi: múi 0 bắt đầu ở 12 giờ, đủ n múi khép kín', () => {
    const d = wheelSlicePath(0, 4, 100);
    expect(d.startsWith('M0 0L0 -100A100 100 0 0 1 100 0Z')).toBe(true);
    expect(wheelSlicePath(0, 1, 100)).toContain('A100 100');
  });

  it('ô hình: nhỏ lại khi nhiều múi, chữ không nhỏ hơn 5', () => {
    const few = wheelItemLayout(6);
    const many = wheelItemLayout(11);
    const lots = wheelItemLayout(20);
    expect(few.imgR).toBeLessThanOrEqual(22);
    expect(many.imgR).toBeLessThanOrEqual(22);
    expect(lots.imgR).toBeLessThan(many.imgR);
    expect(lots.font).toBeGreaterThanOrEqual(5);
    expect(lots.font2).toBeGreaterThanOrEqual(5);
  });

  it('nhãn không vượt bề rộng múi: 11 ô thật với nhãn ngắn của chủ, mỗi dòng vừa dây cung ở đúng bán kính của dòng', () => {
    const n = 11;
    const lines = ['Pineboo/2,1L', 'Pineboo/500ml', 'Xịt thơm/Fuwa3e', 'Dầu gội/Fuselab', 'Dầu xả/Fuselab', 'Dầu gội/Pơ Lang', 'Rửa mặt/Pơ Lang', 'Tẩy trang/Pơ Lang'].map((s) =>
      wheelShortLines({ label: s, type: 'PHYSICAL_GIFT', shortLabel: s }),
    );
    lines.push(['2.000', 'điểm'], ['500', 'điểm'], ['May mắn', 'lần sau']);
    const len1 = Math.max(...lines.map((l) => [...l[0]!].length));
    const len2 = Math.max(...lines.map((l) => [...(l[1] ?? '')].length));
    const { font, font2 } = wheelItemLayout(n, len1, len2);
    expect(wheelTextWidth(len1, font)).toBeLessThanOrEqual(wheelChord(n, 74));
    expect(wheelTextWidth(len2, font2)).toBeLessThanOrEqual(wheelChord(n, 63));
    expect(font).toBeGreaterThanOrEqual(7);
    expect(font2).toBeGreaterThanOrEqual(7);
  });

  it('nhãn tự rút gọn dài 12 ký tự: chữ co lại tới sàn 5 thay vì tràn khi còn co được', () => {
    const { font } = wheelItemLayout(8, 12, 12);
    expect(wheelTextWidth(12, font)).toBeLessThanOrEqual(wheelChord(8, 74));
    expect(font).toBeGreaterThanOrEqual(5);
  });

  it('đèn vành: số chẵn, nằm trên đường tròn, xen kẽ hai pha', () => {
    const l = wheelLights(22, 156);
    expect(l).toHaveLength(22);
    expect(l.map((x) => x.phase)).toEqual(l.map((_, i) => i % 2));
    for (const x of l) expect(Math.hypot(x.x, x.y)).toBeCloseTo(156, 1);
  });

  it('đèn vành khi có hoa: bỏ đèn nằm dưới hoa, đèn còn lại xen kẽ hai pha (11 đèn nên hai đèn quanh 12 giờ cùng pha, chỗ kim che)', () => {
    const all = wheelLights(22, 156);
    const l = wheelLights(22, 156, true);
    expect(l.map(({ x, y }) => ({ x, y }))).toEqual(all.filter((_, i) => i % 2 === 0).map(({ x, y }) => ({ x, y })));
    expect(l.map((x) => x.phase)).toEqual(l.map((_, i) => i % 2));
  });

  it('bảng màu theo mùa: mùa lạ dùng Giáng Sinh; mỗi mùa có 2 tông ô xen kẽ', () => {
    expect(wheelFacePalette('christmas')).toBe(WHEEL_FACE.noel);
    expect(wheelFacePalette('???')).toBe(WHEEL_FACE.noel);
    for (const p of Object.values(WHEEL_FACE)) {
      expect(p.sliceA).not.toBe(p.sliceB);
      expect(p.stage).toHaveLength(3);
    }
  });
});

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('tương phản chữ (từ 4,5:1)', () => {
  it.each(Object.entries(WHEEL_FACE))('mùa %s: chữ trên nền khối và chữ trên ô đọc được', (_k, p) => {
    expect(ratio(p.title, p.stage[0])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(p.sub, p.stage[0])).toBeGreaterThanOrEqual(4.5);
    for (const bg of [p.sliceA, p.sliceB, p.sliceC]) {
      expect(ratio(p.text1, bg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(p.text2, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('nút quay chính: chữ đỏ sẫm trên cả ba điểm của gradient vàng', () => {
    for (const bg of ['#FFE27A', '#F7B32B', '#E58E0C']) {
      expect(ratio(WHEEL_CTA.title, bg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(WHEEL_CTA.sub, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('chữ trên nút quay và dòng ngày', () => {
  it('còn lượt: QUAY NGAY + Còn N lượt', () => {
    expect(wheelSpinButton({ ended: false, open: true, tickets: 3, moreMissions: false })).toEqual({ title: 'QUAY NGAY', sub: 'Còn 3 lượt', action: 'spin' });
  });

  it('hết lượt, chưa mở, kết thúc: giữ đúng câu đang chạy', () => {
    expect(wheelSpinButton({ ended: false, open: true, tickets: 0, moreMissions: true })).toMatchObject({ title: 'Hết lượt, làm nhiệm vụ để quay tiếp', action: 'missions' });
    expect(wheelSpinButton({ ended: false, open: true, tickets: 0, moreMissions: false })).toMatchObject({ title: 'Đã hết lượt quay', action: null });
    expect(wheelSpinButton({ ended: false, open: false, tickets: 2, moreMissions: false })).toMatchObject({ title: 'Sự kiện chưa mở', action: null });
    expect(wheelSpinButton({ ended: true, open: false, tickets: 2, moreMissions: false })).toMatchObject({ title: 'Sự kiện đã kết thúc', action: null });
    expect(wheelSpinButton({ ended: false, open: true, tickets: 2, moreMissions: true, busy: true })).toEqual({ title: 'Đang quay…', sub: null, action: null });
  });

  it('dòng phụ: ngày theo giờ Việt Nam, kèm câu điểm danh khi sự kiện có điểm danh', () => {
    const ev = { startsAt: '2026-12-20T17:00:00.000Z', endsAt: '2026-12-31T17:00:00.000Z', dailyCheckin: true };
    expect(wheelSubline(ev)).toBe('21/12 – 31/12 · Điểm danh mỗi ngày thêm 1 lượt');
    expect(wheelSubline({ ...ev, dailyCheckin: false })).toBe('21/12 – 31/12');
    expect(wheelSubline({ endsAt: ev.endsAt })).toBeNull();
  });
});
