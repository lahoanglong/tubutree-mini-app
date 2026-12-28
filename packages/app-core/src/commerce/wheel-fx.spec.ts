import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SFX_CUES } from '../game-hub/sfx';
import { wheelStopAngle } from './event-wheel';
import { WHEEL_FACE, wheelFacePalette } from './wheel-face';
import {
  SPIN_ACCEL,
  animateSpin,
  confettiBits,
  spinEase,
  throttle,
  wheelInviteUrl,
  wheelShareCardTitle,
  wheelShareable,
  wheelCelebrates,
  wheelSlot,
  wheelTheme,
  WHEEL_THEMES,
} from './wheel-fx';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('spinEase', () => {
  it('đi từ 0 tới 1, không bao giờ lùi', () => {
    expect(spinEase(0)).toBe(0);
    expect(spinEase(1)).toBe(1);
    let prev = 0;
    for (let i = 1; i <= 1000; i++) {
      const v = spinEase(i / 1000);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('tăng tốc ở pha đầu rồi chậm dần: vận tốc lớn nhất ở chỗ đổi pha, liền mạch, gần 0 lúc dừng', () => {
    const dt = 1e-5;
    const speed = (t: number) => (spinEase(t + dt) - spinEase(t - dt)) / (2 * dt);
    expect(speed(SPIN_ACCEL / 4)).toBeLessThan(speed(SPIN_ACCEL / 2));
    expect(speed(SPIN_ACCEL / 2)).toBeLessThan(speed(SPIN_ACCEL - 2 * dt));
    expect(speed(SPIN_ACCEL - 2 * dt)).toBeCloseTo(speed(SPIN_ACCEL + 2 * dt), 1);
    expect(speed(0.5)).toBeLessThan(speed(SPIN_ACCEL + 2 * dt));
    expect(speed(0.999)).toBeLessThan(0.01);
  });
});

describe('wheelSlot', () => {
  it('góc dừng của wheelStopAngle đúng múi trúng dưới kim và đi qua nhiều múi', () => {
    for (const n of [6, 8, 10]) {
      for (let i = 0; i < n; i++) {
        const deg = wheelStopAngle(37, i, n);
        // Kim ở 12 giờ: múi dưới kim là múi chứa góc 360 - góc quay.
        const under = Math.floor(((((360 - (deg % 360)) % 360) + 360) % 360) / (360 / n));
        expect(under).toBe(i);
        expect(wheelSlot(deg, n) - wheelSlot(37, n)).toBeGreaterThanOrEqual(5 * n);
      }
    }
  });
});

describe('animateSpin', () => {
  it('không có requestAnimationFrame: nhảy thẳng tới góc cuối, không gõ kim', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const frame = vi.fn();
    const tick = vi.fn();
    animateSpin({ from: 0, to: 1800, n: 8, ms: 4200, frame, tick });
    expect(frame).toHaveBeenCalledWith(1800);
    expect(tick).not.toHaveBeenCalled();
  });

  it('gõ kim đúng một lần mỗi múi đi qua và kết thúc đúng góc cuối', () => {
    const queue: ((t: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => queue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const frames: number[] = [];
    const tick = vi.fn();
    const to = 10 + 5 * 360 + 90;
    animateSpin({ from: 10, to, n: 8, ms: 1000, frame: (d) => frames.push(d), tick });
    for (let now = 0; queue.length > 0 && now <= 2000; now += 1) queue.shift()!(now);
    expect(frames.at(-1)).toBe(to);
    expect(tick).toHaveBeenCalledTimes(wheelSlot(to, 8) - wheelSlot(10, 8));
  });

  it('có mốc bắt đầu: khung hình đầu tới muộn (tab bị ẩn) thì vẽ thẳng góc cuối, không quay lại từ đầu', () => {
    const queue: ((t: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => queue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const frames: number[] = [];
    animateSpin({
      from: 0,
      to: 1890,
      n: 8,
      ms: 4200,
      start: 1000,
      frame: (d) => frames.push(d),
      tick: () => undefined,
    });
    queue.shift()!(9000);
    expect(frames).toEqual([1890]);
    expect(queue).toHaveLength(0);
  });

  it('hàm dừng chặn khung hình sau đó', () => {
    const queue: ((t: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => queue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const frame = vi.fn();
    const stop = animateSpin({ from: 0, to: 720, n: 8, ms: 1000, frame, tick: () => undefined });
    queue.shift()!(0);
    stop();
    queue.shift()?.(500);
    expect(frame).toHaveBeenCalledTimes(1);
  });
});

describe('throttle', () => {
  it('bỏ lần gọi dày hơn khoảng chờ', () => {
    let now = 0;
    const fn = vi.fn();
    const t = throttle(fn, 40, () => now);
    t();
    now = 20;
    t();
    now = 41;
    t();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('tiếng kim gõ', () => {
  it('là một nốt ngắn, nhỏ hơn mọi cue khác (gõ vài chục lần mỗi lượt quay)', () => {
    expect(SFX_CUES.tick).toHaveLength(1);
    expect(SFX_CUES.tick[0]!.dur).toBeLessThanOrEqual(0.04);
    for (const n of Object.values(SFX_CUES).flat())
      expect(SFX_CUES.tick[0]!.gain).toBeLessThanOrEqual(n.gain);
  });
});

describe('wheelTheme', () => {
  it('đọc themeKey của sự kiện, chuỗi lạ dùng bộ "Khác"', () => {
    expect(wheelTheme('christmas')).toBe(WHEEL_THEMES.noel);
    expect(wheelTheme('noel')).toBe(WHEEL_THEMES.noel);
    expect(wheelTheme('tet-duong')).toBe(WHEEL_THEMES['tet-duong']);
    expect(wheelTheme('new-year-2027')).toBe(WHEEL_THEMES['tet-duong']);
    expect(wheelTheme('tet-am')).toBe(WHEEL_THEMES['tet-am']);
    expect(wheelTheme('TET-AM-2027')).toBe(WHEEL_THEMES['tet-am']);
    expect(wheelTheme(null)).toBe(WHEEL_THEMES.khac);
    expect(wheelTheme('')).toBe(WHEEL_THEMES.khac);
  });

  // Khoá mùa mà trang quản trị lưu được, đọc thẳng từ mã máy chủ: thêm khoá mới mà quên khai bộ vẽ thì ca dưới đỏ.
  const rules = readFileSync(resolve(__dirname, '../../../../apps/api/src/modules/event-wheel/event-wheel.rules.ts'), 'utf8');
  const serverKeys = [...(/THEME_KEYS = \[([^\]]+)\]/.exec(rules)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]!);
  const DRAWN: Record<string, keyof typeof WHEEL_THEMES> = { christmas: 'noel', tet: 'tet-am', 'tet-am': 'tet-am', womens_day: 'phu-nu', custom: 'khac' };

  it('mọi khoá mùa của máy chủ đều đã khai bộ vẽ', () => {
    expect([...serverKeys].sort()).toEqual(Object.keys(DRAWN).sort());
  });

  it.each(Object.entries(DRAWN))('khoá "%s" của máy chủ vẽ bộ "%s", mặt vòng và hiệu ứng cùng một mùa', (key, drawn) => {
    expect(wheelTheme(key)).toBe(WHEEL_THEMES[drawn]);
    expect(wheelFacePalette(key)).toBe(WHEEL_FACE[drawn]);
  });

  it('pháo giấy dùng đúng màu theme, bay lên từ giữa', () => {
    const bits = confettiBits(WHEEL_THEMES['tet-am'], 360, 600, 20, () => 0.75);
    expect(bits).toHaveLength(20);
    expect(new Set(bits.map((b) => b.color))).toEqual(new Set(WHEEL_THEMES['tet-am'].confetti));
    for (const b of bits) {
      expect(b.x).toBe(180);
      expect(b.vy).toBeLessThan(0);
    }
  });
});

describe('wheelInviteUrl', () => {
  it('link trang sự kiện kèm nguồn chia sẻ và mã giới thiệu, không có gì khác của khách', () => {
    expect(wheelInviteUrl('xmas-2026', 'KHACH01')).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share&ref=KHACH01',
    );
  });

  it('mã sai khuôn hay thiếu thì bỏ', () => {
    expect(wheelInviteUrl('xmas-2026', '0912 345 678')).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share',
    );
    expect(wheelInviteUrl('xmas-2026', null)).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share',
    );
  });

  it('slug lạ được mã hoá', () => {
    expect(wheelInviteUrl('a b', 'R1', 'https://x.vn/')).toBe(
      'https://x.vn/su-kien/a%20b?src=share&ref=R1',
    );
  });

  it('kèm mã lượt trúng (w=) để thẻ chia sẻ hiện quà; mã sai khuôn thì bỏ', () => {
    expect(wheelInviteUrl('xmas-2026', 'KHACH01', undefined, 'ckspin0000000000000001')).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share&ref=KHACH01&w=ckspin0000000000000001',
    );
    expect(wheelInviteUrl('xmas-2026', null, undefined, 'ckspin0000000000000001')).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share&w=ckspin0000000000000001',
    );
    expect(wheelInviteUrl('xmas-2026', 'KHACH01', undefined, '0912345678')).toBe(
      'https://tubutree.com/su-kien/xmas-2026?src=share&ref=KHACH01',
    );
  });
});

describe('wheelShareCardTitle — tiêu đề thẻ chia sẻ lượt trúng', () => {
  it('theo theme của sự kiện, tên quà nguyên văn', () => {
    for (const k of ['womens_day', 'custom']) {
      expect(wheelShareCardTitle('Ly tre', k, 'Quà tặng nàng')).toBe('Mình vừa trúng Ly tre ở Quà tặng nàng');
      expect(wheelShareCardTitle('Ly tre', k, ' ')).toBe('Mình vừa trúng Ly tre ở Vòng quay Tubu Tree');
    }
    expect(wheelShareCardTitle('Ly tre', 'christmas')).toBe('Mình vừa trúng Ly tre ở Vòng quay Giáng sinh Tubu Tree');
    expect(wheelShareCardTitle('Voucher 20k', 'tet-duong')).toBe('Mình vừa trúng Voucher 20k ở Vòng quay Tết Dương lịch Tubu Tree');
    expect(wheelShareCardTitle('Voucher 20k', 'tet')).toBe('Mình vừa trúng Voucher 20k ở Vòng quay Tết Nguyên đán Tubu Tree');
    expect(wheelShareCardTitle('Voucher 20k', 'tet-am')).toBe('Mình vừa trúng Voucher 20k ở Vòng quay Tết Nguyên đán Tubu Tree');
  });
});

describe('wheelShareable', () => {
  it('lượt quay thêm không mời chia sẻ, các quà khác có', () => {
    expect(wheelShareable('EXTRA_SPIN')).toBe(false);
    expect(wheelShareable('NONE')).toBe(false);
    expect(wheelCelebrates('NONE')).toBe(false);
    for (const t of ['PHYSICAL_GIFT', 'VOUCHER', 'POINTS', 'EXTRA_SPIN']) expect(wheelCelebrates(t)).toBe(true);
    for (const t of ['PHYSICAL_GIFT', 'VOUCHER', 'POINTS']) expect(wheelShareable(t)).toBe(true);
  });
});
