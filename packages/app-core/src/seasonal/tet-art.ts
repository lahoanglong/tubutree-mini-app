/**
 * Hình vẽ Tết Xanh dùng chung cho Mini App và web (tubu-w75-03): cây mai trong chậu (viewBox 96 × 120, cùng khung cây thông Noel), bao lì xì
 * (40 × 40) và cánh mai rơi khi rung. Chỉ là số liệu: app vẽ bằng `<svg>` với lớp `.tubu-tet-*` (màu trong seasonal-tet.css của design-tokens).
 */

const r1 = (n: number) => Math.round(n * 10) / 10;

export const MAI_VIEWBOX = '0 0 96 120';

/** Một bông mai năm cánh: năm hình tròn quanh nhuỵ (một path, tô một màu). */
function blossomPath(cx: number, cy: number, r: number): string {
  const pr = r1(r * 0.62);
  let d = '';
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const x = r1(cx + r * 0.55 * Math.cos(a));
    const y = r1(cy + r * 0.55 * Math.sin(a));
    d += `M${r1(x - pr)} ${y} a${pr} ${pr} 0 1 0 ${r1(pr * 2)} 0 a${pr} ${pr} 0 1 0 ${r1(-pr * 2)} 0 `;
  }
  return d.trim();
}

/** Bông nở dọc các cành: [x, y, bán kính]. */
const BLOSSOMS: readonly (readonly [number, number, number])[] = [
  [50, 30, 6],
  [62, 20, 5],
  [72, 38, 6],
  [34, 26, 5],
  [22, 46, 6],
  [14, 56, 4.5],
  [60, 52, 5.5],
  [38, 46, 5],
  [80, 30, 4.5],
  [28, 64, 5],
  [66, 64, 4.5],
  [44, 14, 4.5],
];

export const MAI_ART = {
  /** Thân và cành: nét nâu (stroke), thân dày hơn cành. */
  trunk: 'M48 100 C47 90 50 80 46 68 C43 58 46 46 50 34',
  branches: [
    'M47 78 C38 72 30 64 22 48',
    'M30 62 C24 60 18 58 13 55',
    'M47 66 C56 62 64 52 72 38',
    'M64 52 C70 46 76 38 80 30',
    'M46 56 C40 48 36 38 34 26',
    'M49 42 C55 34 59 28 62 20',
    'M48 36 C46 28 45 22 44 14',
    'M47 72 C56 70 62 68 66 64',
  ],
  blossoms: BLOSSOMS.map(([x, y, r]) => blossomPath(x, y, r)),
  /** Nhuỵ đỏ cam giữa mỗi bông. */
  centers: BLOSSOMS.map(([x, y, r]) => [x, y, r1(r * 0.28)] as const),
  /** Nụ xanh nhỏ dọc cành. */
  buds: [
    [26, 56],
    [56, 46],
    [40, 34],
    [70, 46],
    [18, 52],
    [58, 26],
  ] as const,
  /** Bao lì xì nhỏ treo trên cành ([x, y]): hình chữ nhật đỏ 7 × 10, đầu treo ở y. */
  hanging: [
    [30, 34],
    [68, 46],
    [54, 70],
  ] as const,
  potRim: 'M34 100 H62 V105 H34 Z',
  pot: 'M37 105 H59 L56 118 H40 Z',
  /** Lá trên chậu: dấu Tubu Tree. */
  leaf: 'M48 116 C44 112 44 108 48 107 C52 108 52 112 48 116 Z',
} as const;

export const LIXI_VIEWBOX = '0 0 40 40';
export const LIXI_ART = {
  body: 'M10 8 Q10 6 12 6 H28 Q30 6 30 8 V36 Q30 38 28 38 H12 Q10 38 10 36 Z',
  /** Nắp tam giác trên miệng bao: mở thì lật lên. */
  flap: 'M10 8 Q10 6 12 6 H28 Q30 6 30 8 V12 L20 19 L10 12 Z',
  /** Dấu tròn vàng giữa nắp. */
  seal: { cx: 20, cy: 18, r: 3.6 },
  /** Đường hoa văn vàng ở thân. */
  trim: 'M14 30 H26 M14 33.5 H26',
  /** Đồng xu vàng nhô lên khi bao đã mở. */
  coin: { cx: 20, cy: 9, r: 5 },
} as const;

/** Biểu tượng nét 16 × 16 (`.tubu-tet-icon`): lối đi của hàng dưới. */
export const TET_ICON_VIEWBOX = '0 0 16 16';
export const TET_ICONS = {
  chevron: 'M6 3.5 L10.5 8 L6 12.5',
} as const;

export interface Petal {
  /** % chiều ngang khung. */
  x: number;
  /** Cỡ, px. */
  size: number;
  /** Giây một lượt rơi. */
  dur: number;
  /** Giây chờ trước khi rơi. */
  delay: number;
  /** Độ dạt ngang, px. */
  drift: number;
  /** Cánh mai vàng hay cánh hồng đào. */
  tone: 'mai' | 'dao';
}

/** Đợt cánh mai rơi quanh cây khi rung: 10 cánh trong khung thẻ, một lượt rồi tắt. Bảng cố định để hai app và ảnh chụp ra cùng hình. */
export const PETALS: readonly Petal[] = [
  { x: 6, size: 7, dur: 1.4, delay: 0, drift: 10, tone: 'mai' },
  { x: 10, size: 5, dur: 1.8, delay: 0.2, drift: -8, tone: 'dao' },
  { x: 14, size: 8, dur: 1.5, delay: 0.1, drift: 14, tone: 'mai' },
  { x: 18, size: 6, dur: 1.9, delay: 0.35, drift: -12, tone: 'mai' },
  { x: 22, size: 5, dur: 1.3, delay: 0.05, drift: 6, tone: 'dao' },
  { x: 26, size: 7, dur: 1.7, delay: 0.25, drift: -16, tone: 'mai' },
  { x: 30, size: 6, dur: 1.6, delay: 0.15, drift: 12, tone: 'mai' },
  { x: 34, size: 5, dur: 2, delay: 0.4, drift: -6, tone: 'dao' },
  { x: 38, size: 7, dur: 1.4, delay: 0.3, drift: 8, tone: 'mai' },
  { x: 42, size: 6, dur: 1.8, delay: 0.1, drift: -10, tone: 'mai' },
];
