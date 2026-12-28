/**
 * Hình trang trí theo mùa của vòng quay (mai, đào, bánh chưng cho Tết Nguyên đán; đào hồng cho 8/3, 20/10), dùng chung cho web, Mini App và thẻ chia sẻ.
 * Chỉ là số liệu: app vẽ mỗi hình bằng một `<path>`. Mùa không có bộ hình thì `wheelDecor` trả null và mặt vòng giữ nguyên như cũ.
 */
export type WheelThemeKey = 'noel' | 'tet-duong' | 'tet-am' | 'phu-nu' | 'khac';

/** `themeKey` của sự kiện (máy chủ lưu `christmas`, `tet`, `tet-am`, `womens_day`, `custom`; sự kiện cũ có thể là chuỗi khác) ra bộ vẽ; chuỗi lạ dùng "Khác" để không gọi nhầm mùa. */
export function wheelThemeKey(themeKey: string | null | undefined): WheelThemeKey {
  const k = (themeKey ?? '').toLowerCase();
  if (/^tet$|tet-?am|lunar|nguyen-?dan/.test(k)) return 'tet-am';
  if (/tet-?duong|new-?year/.test(k)) return 'tet-duong';
  if (/women|phu-?nu|8-3|20-10/.test(k)) return 'phu-nu';
  if (/christmas|noel|xmas/.test(k)) return 'noel';
  return 'khac';
}

export interface DecorShape {
  d: string;
  fill: string;
  /** Thuộc tính `transform` của SVG. */
  t: string;
}

export interface WheelDecor {
  /** Bốn góc quanh vòng, toạ độ của khung vẽ vòng (`WHEEL_BOX`); vẽ dưới vành. */
  corners: readonly DecorShape[];
  /** Hoa gắn trên vành, vẽ trên đèn. */
  rim: readonly DecorShape[];
  /** Hình rơi khi trúng, mỗi hình vẽ quanh gốc (0,0) trong bán kính 14. */
  bits: readonly (readonly DecorShape[])[];
}

export const TET_MAI = '#FFD54A';
export const TET_DAO = '#F9B4C2';
export const TET_BANH = '#3C8C4C';
/** Dây lạt buộc bánh. */
export const TET_LAT = '#F6E7BC';
/** Đào hồng đậm, đi cùng `TET_DAO` ở mùa 8/3, 20/10. */
export const DAO_DAM = '#F06595';
/** Nhuỵ của mai và đào. */
export const TET_PISTIL = { mai: '#D9480F', dao: '#C2255C' } as const;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Năm cánh quanh gốc; `pts` là các điểm của cánh hướng lên, đi từ nhuỵ ra đầu cánh rồi về nhuỵ. */
function petals(pts: readonly (readonly [number, number])[]): string {
  return [0, 72, 144, 216, 288]
    .map((deg) => {
      const a = (deg * Math.PI) / 180;
      const p = pts.map(([x, y]) => `${r2(x * Math.cos(a) - y * Math.sin(a))} ${r2(x * Math.sin(a) + y * Math.cos(a))}`);
      return `M0 0C${p.join(' ')}Z`;
    })
    .join('');
}

const MAI = petals([[-9, -4], [-7.5, -14], [0, -14], [7.5, -14], [9, -4], [0, 0]]);
// Đầu cánh đào xẻ nhẹ để phân biệt với mai cả khi vẽ nhỏ.
const DAO = petals([[-9, -4], [-8, -13], [-2.8, -14], [-1.5, -13], [-0.8, -12.2], [0, -11.4], [0.8, -12.2], [1.5, -13], [2.8, -14], [8, -13], [9, -4], [0, 0]]);
const PISTIL = 'M-2.8 0a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0-5.6 0Z';
const BANH_BODY = 'M-11.5-14H11.5a2.5 2.5 0 0 1 2.5 2.5V11.5a2.5 2.5 0 0 1-2.5 2.5H-11.5a2.5 2.5 0 0 1-2.5-2.5V-11.5a2.5 2.5 0 0 1 2.5-2.5Z';
const BANH_LEAF = 'M-14-3L-3-14H5L-14 5ZM14 3L3 14H-5L14-5Z';
const BANH_LAT = 'M-6-14h2V14h-2ZM4-14h2V14h-2ZM-14-6H14v2H-14ZM-14 4H14v2H-14Z';

type Kind = 'mai' | 'dao' | 'banh';

/** Một hình đặt ở `t`, cỡ `r` (nửa bề ngang). */
function put(kind: Kind, t: string, r = 14, fill?: string): DecorShape[] {
  const at = r === 14 ? t : `${t} scale(${r2(r / 14)})`;
  if (kind === 'banh')
    return [
      { d: BANH_BODY, fill: TET_BANH, t: at },
      { d: BANH_LEAF, fill: '#5BAA63', t: at },
      { d: BANH_LAT, fill: TET_LAT, t: at },
    ];
  return [
    { d: kind === 'mai' ? MAI : DAO, fill: fill ?? (kind === 'mai' ? TET_MAI : TET_DAO), t: at },
    { d: PISTIL, fill: TET_PISTIL[kind], t: at },
  ];
}

const TET: WheelDecor = {
  corners: [
    ...put('mai', 'translate(-142 -142) rotate(12)', 24),
    ...put('dao', 'translate(-156 -104) rotate(-20)', 13),
    ...put('dao', 'translate(142 -142) rotate(-12)', 24),
    ...put('mai', 'translate(156 -104) rotate(20)', 13),
    ...put('banh', 'translate(-140 142) rotate(-12)', 23),
    ...put('dao', 'translate(-156 108) rotate(8)', 13),
    ...put('banh', 'translate(140 142) rotate(12)', 23),
    ...put('mai', 'translate(156 108) rotate(-8)', 13),
  ],
  // Vành có 22 đèn, đèn đầu ở 12 giờ (dưới kim): hoa nằm trên các đèn lẻ, mai và đào xen kẽ.
  rim: Array.from({ length: 11 }, (_, i) => put(i % 2 ? 'dao' : 'mai', `rotate(${r2(((2 * i + 1) * 360) / 22)}) translate(0 -156)`, 8.5)).flat(),
  bits: [put('mai', ''), put('dao', ''), put('banh', '')],
};

/** 8/3, 20/10: cùng chỗ đặt như Tết, chỉ dùng hoa đào hai sắc hồng. */
const PHU_NU: WheelDecor = {
  corners: [
    ...put('dao', 'translate(-142 -142) rotate(12)', 24),
    ...put('dao', 'translate(-156 -104) rotate(-20)', 13, DAO_DAM),
    ...put('dao', 'translate(142 -142) rotate(-12)', 24),
    ...put('dao', 'translate(156 -104) rotate(20)', 13, DAO_DAM),
    ...put('dao', 'translate(-140 142) rotate(-12)', 23, DAO_DAM),
    ...put('dao', 'translate(-156 108) rotate(8)', 13),
    ...put('dao', 'translate(140 142) rotate(12)', 23, DAO_DAM),
    ...put('dao', 'translate(156 108) rotate(-8)', 13),
  ],
  rim: Array.from({ length: 11 }, (_, i) => put('dao', `rotate(${r2(((2 * i + 1) * 360) / 22)}) translate(0 -156)`, 8.5, i % 2 ? DAO_DAM : TET_DAO)).flat(),
  bits: [put('dao', ''), put('dao', '', 14, DAO_DAM)],
};

const DECOR: Partial<Record<WheelThemeKey, WheelDecor>> = { 'tet-am': TET, 'phu-nu': PHU_NU };

export function wheelDecor(themeKey: string | null | undefined): WheelDecor | null {
  return DECOR[wheelThemeKey(themeKey)] ?? null;
}

/** Nền rắc hoa mờ của khối vòng quay: một ô lặp, để khối rộng bao nhiêu cũng đủ hoa. Căn giữa, và phần giữa trên của ô để trống cho tên sự kiện. */
function stageTile(shapes: readonly DecorShape[]): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="216"><g opacity=".2">${shapes.map((s) => `<path d="${s.d}" fill="${s.fill}" transform="${s.t}"/>`).join('')}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") center top`;
}

export const TET_STAGE_TILE = stageTile([
  ...put('mai', 'translate(34 40) rotate(15)', 13),
  ...put('dao', 'translate(196 26) rotate(-10)', 9),
  ...put('dao', 'translate(96 118) rotate(30)', 12),
  ...put('mai', 'translate(204 142) rotate(-25)', 10),
  ...put('mai', 'translate(22 186) rotate(5)', 8),
]);

export const PHU_NU_STAGE_TILE = stageTile([
  ...put('dao', 'translate(34 40) rotate(15)', 13),
  ...put('dao', 'translate(196 26) rotate(-10)', 9, DAO_DAM),
  ...put('dao', 'translate(96 118) rotate(30)', 12),
  ...put('dao', 'translate(204 142) rotate(-25)', 10, DAO_DAM),
  ...put('dao', 'translate(22 186) rotate(5)', 8),
]);
