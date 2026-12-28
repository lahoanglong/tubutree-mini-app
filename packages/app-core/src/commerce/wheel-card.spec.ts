import { describe, expect, it } from 'vitest';
import {
  WHEEL_CARD_PRELOAD_FONTS,
  WHEEL_CARD_W,
  containRect,
  drawWheelCard,
  wheelCardLinkLabel,
  type WheelCardCtx,
} from './wheel-card';
import { WHEEL_THEMES, wheelInviteUrl, wheelTheme } from './wheel-fx';

function fakeCtx() {
  const texts: string[] = [];
  const images: { img: unknown; x: number; y: number; w: number; h: number }[] = [];
  const stops: string[] = [];
  const noop = () => undefined;
  const ctx: WheelCardCtx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    globalAlpha: 1,
    fillRect: noop,
    fillText: (t) => void texts.push(t),
    measureText: (s) => ({ width: s.length * 18 }),
    beginPath: noop,
    moveTo: noop,
    arcTo: noop,
    closePath: noop,
    fill: noop,
    clearRect: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    ellipse: noop,
    createLinearGradient: () => ({ addColorStop: (_o, c) => void stops.push(c) }),
    drawImage: (img, x, y, w, h) => void images.push({ img, x, y, w, h }),
  };
  return { ctx, texts, images, stops };
}

const base = {
  theme: WHEEL_THEMES.noel,
  eventTitle: 'Vòng quay Giáng sinh',
  prize: 'Ly tre Tubu Tree',
  link: wheelInviteUrl('xmas-2026', 'KHACH01'),
};

describe('drawWheelCard', () => {
  it('có tên sự kiện, lời trúng, tên quà, link mời có mã; nền theo theme', () => {
    const f = fakeCtx();
    drawWheelCard(f.ctx, { ...base, photo: null });
    expect(f.texts).toEqual([
      'Vòng quay Giáng sinh',
      'Mình vừa trúng',
      'Ly tre Tubu Tree',
      'Quay cùng mình tại',
      'tubutree.com/su-kien/xmas-2026?ref=KHACH01',
    ]);
    expect(f.stops).toEqual([...WHEEL_THEMES.noel.bg]);
    expect(f.images).toHaveLength(0);
  });

  it('có ảnh sản phẩm thì vẽ ảnh vừa khung, căn giữa ảnh', () => {
    const f = fakeCtx();
    const img = { tag: 'photo' };
    drawWheelCard(f.ctx, {
      ...base,
      theme: WHEEL_THEMES['tet-am'],
      photo: { img, w: 800, h: 400 },
    });
    expect(f.images).toHaveLength(1);
    const d = f.images[0]!;
    expect(d.img).toBe(img);
    expect(d.w).toBeCloseTo(576);
    expect(d.h).toBeCloseTo(288);
    expect(d.x + d.w / 2).toBeCloseTo(WHEEL_CARD_W / 2);
    expect(f.stops).toEqual([...WHEEL_THEMES['tet-am'].bg]);
  });

  it.each(['tet-am', 'womens_day'])('mùa "%s": hoa và bánh không đè chữ hay khung ảnh, kể cả tên quà hai dòng', (key) => {
    const f = fakeCtx();
    const bits: { x: number; y: number; r: number }[] = [];
    let bit: { x: number; y: number; r: number } | null = null;
    // Tầm với tính từ nét vẽ thật (góc xa nhất, xoay hướng nào cũng nằm trong): đổi cỡ hình thì ca này tự siết theo.
    const reach = (r: number) => void (bit && (bit.r = Math.max(bit.r, r)));
    f.ctx.translate = (x, y) => void bits.push((bit = { x, y, r: 0 }));
    f.ctx.restore = () => void (bit = null);
    f.ctx.fillRect = (x, y, w, h) => reach(Math.hypot(Math.max(Math.abs(x), Math.abs(x + w)), Math.max(Math.abs(y), Math.abs(y + h))));
    f.ctx.ellipse = (x, y, rx, ry) => reach(Math.hypot(x, y) + Math.max(rx, ry));
    drawWheelCard(f.ctx, { ...base, prize: 'Sữa rửa mặt tạo bọt thảo dược PƠ LANG cho da dầu mụn 150ml', theme: wheelTheme(key), photo: null });
    expect(f.texts.slice(2, -2)).toHaveLength(2);
    expect(bits.length).toBeGreaterThanOrEqual(20);
    for (const { x, y, r } of bits) {
      expect(r).toBeGreaterThan(10);
      const aboveTitle = y - r >= 0 && y + r <= 116;
      const besidePhoto = y - r >= 265 && y + r <= 1010 && (x + r <= 220 || x - r >= 860);
      expect(aboveTitle || besidePhoto, `${x},${y} tầm ${r}`).toBe(true);
    }
  });

  it('tên quà dài xuống tối đa 2 dòng, dòng cuối cắt "…"', () => {
    const f = fakeCtx();
    drawWheelCard(f.ctx, { ...base, prize: `Bộ quà ${'rất '.repeat(40)}dài`, photo: null });
    const prize = f.texts.slice(2, -2);
    expect(prize).toHaveLength(2);
    expect(prize[1]).toMatch(/…$/);
  });
});

describe('wheelCardLinkLabel', () => {
  it('in link gõ lại được: bỏ giao thức, www và nguồn chia sẻ, giữ mã giới thiệu', () => {
    expect(
      wheelCardLinkLabel('https://www.tubutree.com/su-kien/xmas-2026?src=share&ref=KHACH01'),
    ).toBe('tubutree.com/su-kien/xmas-2026?ref=KHACH01');
    expect(wheelCardLinkLabel('https://tubutree.com/su-kien/xmas-2026?src=share')).toBe(
      'tubutree.com/su-kien/xmas-2026',
    );
  });
});

describe('WHEEL_CARD_PRELOAD_FONTS', () => {
  it('nạp đúng các cỡ chữ canvas hay dùng, theo họ chữ Inter', () => {
    expect(WHEEL_CARD_PRELOAD_FONTS).toEqual(['500 30px Inter', '600 36px Inter', '700 56px Inter']);
  });
});

describe('containRect', () => {
  it('ảnh dọc vừa chiều cao, ảnh vuông vừa khung', () => {
    expect(containRect(300, 600, 600)).toEqual({ x: 150, y: 0, w: 300, h: 600 });
    expect(containRect(100, 100, 500)).toEqual({ x: 0, y: 0, w: 500, h: 500 });
  });
});
