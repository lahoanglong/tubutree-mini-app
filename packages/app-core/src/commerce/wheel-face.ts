/**
 * Mặt vòng quay "Đèn lễ hội" dùng chung cho web và Mini App: nhãn ngắn trên ô, hình học múi, đèn vành, bảng màu theo mùa, chữ nút quay.
 * Chỉ là phần vẽ: không chạm vào việc chọn ô trúng, tỉ lệ hay sổ điểm.
 */
import type { WheelPrizeType, WheelState } from '../api/event-wheel';
import { PHU_NU_STAGE_TILE, TET_STAGE_TILE, wheelThemeKey } from './wheel-decor';

const MAX_LINE = 12;
const size = (s: string) => [...s].length;
const clip = (s: string) => (size(s) > MAX_LINE ? `${[...s].slice(0, MAX_LINE - 1).join('')}…` : s);

type PrizeFacts = { label: string; type: WheelPrizeType; shortLabel?: string | null };

/** Tên dài: dòng đầu lấy từ đầu tên (loại hàng), dòng hai lấy phần cuối (nhãn hiệu, dung tích); mỗi dòng ≤12 ký tự. */
function fromName(name: string): string[] {
  const text = name.replace(/\s+/g, ' ').trim();
  if (size(text) <= MAX_LINE) return [text];
  const words = text.split(' ');
  let head = '';
  let h = 0;
  while (h < words.length && size(head ? `${head} ${words[h]}` : words[h]!) <= MAX_LINE) {
    head = head ? `${head} ${words[h]}` : words[h]!;
    h++;
  }
  if (!head) return [clip(words[0]!)];
  let tail = '';
  let k = words.length;
  while (k > h && size(tail ? `${words[k - 1]} ${tail}` : words[k - 1]!) <= MAX_LINE) {
    tail = tail ? `${words[k - 1]} ${tail}` : words[k - 1]!;
    k--;
  }
  return tail ? [head, tail] : [head];
}

/** Nhãn trên ô: tối đa 2 dòng, mỗi dòng ≤12 ký tự. Admin đặt `shortLabel` thì dùng (dấu "/" ngăn dòng); trống thì tự rút gọn theo loại giải. */
export function wheelShortLines(p: PrizeFacts): string[] {
  const own = p.shortLabel
    ?.split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2)
    .map(clip);
  if (own?.length) return own;
  if (p.type === 'POINTS') {
    const n = /^[\d.,]+/.exec(p.label.trim())?.[0];
    if (n) return [clip(n), 'điểm'];
  }
  if (p.type === 'NONE') return ['May mắn', 'lần sau'];
  if (p.type === 'EXTRA_SPIN') {
    const n = /\d+/.exec(p.label)?.[0] ?? '1';
    return [`+${n}`, 'lượt quay'];
  }
  return fromName(p.label);
}

/** Đọc cho người dùng đọc màn hình: tên đầy đủ của giải, không phải nhãn rút gọn. */
export const wheelPrizeLabel = (p: Pick<PrizeFacts, 'label'>): string => p.label;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Đường múi thứ `i` trong `n` múi, bán kính `r`, tâm (0,0); múi 0 bắt đầu ở 12 giờ và đi theo chiều kim đồng hồ. */
export function wheelSlicePath(i: number, n: number, r: number): string {
  if (n <= 1) return `M0 ${-r}A${r} ${r} 0 1 1 0 ${r}A${r} ${r} 0 1 1 0 ${-r}Z`;
  const step = 360 / n;
  const pt = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${r2(Math.cos(rad) * r)} ${r2(Math.sin(rad) * r)}`;
  };
  return `M0 0L${pt(i * step)}A${r} ${r} 0 ${step > 180 ? 1 : 0} 1 ${pt((i + 1) * step)}Z`;
}

/** Khung vẽ của vòng: viewBox -170..170, hình tròn ô ở bán kính 110, nhãn ở 74 và 63. */
export const WHEEL_BOX = 170;
export const WHEEL_SLICE_R = 142;
export const WHEEL_IMG_Y = 110;
export const WHEEL_LABEL_Y = [-74, -63] as const;

/** Bề rộng múi (dây cung) ở bán kính `radius`. */
export const wheelChord = (n: number, radius: number): number => (n <= 1 ? 2 * radius : 2 * radius * Math.sin(Math.PI / n));

/** Bề rộng ước của một dòng chữ đậm cỡ `font` (chữ Việt có dấu, mỗi ký tự ~0,6 cỡ chữ). */
export const wheelTextWidth = (chars: number, font: number): number => chars * 0.6 * font;

/**
 * Cỡ hình tròn và chữ của ô theo số múi và dòng chữ dài nhất đang có trên vòng (`len1`, `len2` ký tự), để nhãn nằm gọn trong múi thay vì đè múi bên cạnh.
 * Dòng 2 nằm sát tâm hơn nên múi hẹp hơn dòng 1.
 */
export function wheelItemLayout(n: number, len1 = 8, len2 = 8): { imgR: number; font: number; font2: number } {
  const fit = (radius: number, len: number, max: number) => r2(Math.max(5, Math.min(max, (wheelChord(n, radius) * 0.94) / (0.6 * Math.max(1, len)))));
  return {
    imgR: r2(Math.min(22, wheelChord(n, WHEEL_IMG_Y) * 0.36)),
    font: fit(-WHEEL_LABEL_Y[0], len1, 9),
    font2: fit(-WHEEL_LABEL_Y[1], len2, 8),
  };
}

/** Đèn trên vành: xen kẽ hai pha sáng tắt. `flowers`: vành có hoa ở các chỗ lẻ (`WheelDecor.rim`) nên chỉ còn đèn ở chỗ chẵn. */
export function wheelLights(count: number, r: number, flowers = false): { x: number; y: number; phase: 0 | 1 }[] {
  const step = flowers ? 2 : 1;
  return Array.from({ length: Math.ceil(count / step) }, (_, i) => {
    const a = (i * step * 2 * Math.PI) / count;
    return { x: r2(Math.sin(a) * r), y: r2(-Math.cos(a) * r), phase: (i % 2) as 0 | 1 };
  });
}

export interface WheelFacePalette {
  /** Nền khối vòng quay: ba màu của gradient tròn từ trên xuống. */
  stage: readonly [string, string, string];
  /** Hai tông ô xen kẽ. */
  sliceA: string;
  sliceB: string;
  /** Tông thứ ba cho múi cuối khi số múi lẻ, để múi cuối không cùng màu múi đầu. */
  sliceC: string;
  /** Viền múi và viền hình tròn. */
  line: string;
  /** Chữ dòng 1 (đậm) và dòng 2 trên ô: đạt tương phản 4,5:1 trên cả hai tông ô. */
  text1: string;
  text2: string;
  /** Vành ngoài: gradient vàng kim và màu nền đèn. */
  rim: readonly [string, string, string, string];
  ring: string;
  lightOn: string;
  lightOff: string;
  hubA: string;
  hubB: string;
  /** Chữ trên nền khối: tên sự kiện và dòng phụ. */
  title: string;
  sub: string;
  /** Lớp nền lặp của khối (cú pháp CSS `background`); thiếu thì rắc chấm tuyết. */
  tile?: string;
  /** Nền trơn: mùa không có tuyết. */
  plain?: boolean;
}

const GOLD = ['#FFE9A3', '#E0A93A', '#B8761A', '#FFE29A'] as const;

export const WHEEL_FACE = {
  noel: {
    stage: ['#C3282A', '#8E1414', '#5E0B0E'],
    sliceA: '#FFF8EC',
    sliceB: '#FDE3DC',
    sliceC: '#FFEFC9',
    line: '#E9BF86',
    text1: '#7A1A12',
    text2: '#7A3A2C',
    rim: GOLD,
    ring: '#8E1414',
    lightOn: '#FFF6C8',
    lightOff: '#C9852A',
    hubA: '#F0554A',
    hubB: '#A3161A',
    title: '#FFF3D1',
    sub: '#FFE3DC',
  },
  'tet-am': {
    stage: ['#C41F1F', '#8D0801', '#5C0500'],
    sliceA: '#FFF8E1',
    sliceB: '#FFE9B8',
    sliceC: '#FFF1D6',
    line: '#E9BF86',
    text1: '#7A1A12',
    text2: '#7A3A12',
    rim: GOLD,
    ring: '#8D0801',
    lightOn: '#FFF6C8',
    lightOff: '#C9852A',
    hubA: '#F0554A',
    hubB: '#A3161A',
    title: '#FFF3D1',
    sub: '#FFEBCF',
    tile: TET_STAGE_TILE,
  },
  'tet-duong': {
    stage: ['#6A2C91', '#3B1A66', '#1D1B4B'],
    sliceA: '#F6F0FF',
    sliceB: '#FFE9F0',
    sliceC: '#EAF4FF',
    line: '#D9C2EE',
    text1: '#3B1A66',
    text2: '#5A3A7A',
    rim: GOLD,
    ring: '#3B1A66',
    lightOn: '#FFF6C8',
    lightOff: '#C9852A',
    hubA: '#9B59D0',
    hubB: '#4B1F7A',
    title: '#FFF3D1',
    sub: '#E3CFF5',
  },
  'phu-nu': {
    stage: ['#C2255C', '#9D174D', '#6B0F35'],
    sliceA: '#FFF5F8',
    sliceB: '#FFE0EB',
    sliceC: '#FFEEF3',
    line: '#F3B6CB',
    text1: '#831843',
    text2: '#7A2E4A',
    rim: GOLD,
    ring: '#9D174D',
    lightOn: '#FFF6C8',
    lightOff: '#C9852A',
    hubA: '#E64980',
    hubB: '#A61E4D',
    title: '#FFF3F7',
    sub: '#FFE0EB',
    tile: PHU_NU_STAGE_TILE,
  },
  // Xanh rừng của Tubu Tree (`--forest-*`).
  khac: {
    stage: ['#245E3E', '#1B4B31', '#0D291B'],
    sliceA: '#F7FAF8',
    sliceB: '#D6E6DA',
    sliceC: '#EEF4EF',
    line: '#B1CFB9',
    text1: '#143A26',
    text2: '#1B4B31',
    rim: GOLD,
    ring: '#143A26',
    lightOn: '#FFF6C8',
    lightOff: '#C9852A',
    hubA: '#3B7552',
    hubB: '#1B4B31',
    title: '#FFF3D1',
    sub: '#D6E6DA',
    plain: true,
  },
} as const satisfies Record<string, WheelFacePalette>;

/** Mùa của sự kiện ra bảng màu mặt vòng; chuỗi lạ dùng bộ "Khác". */
export function wheelFacePalette(themeKey: string | null | undefined): WheelFacePalette {
  return WHEEL_FACE[wheelThemeKey(themeKey)];
}

/** Nền khối vòng quay: gradient theo mùa, rắc hoa mờ (mùa có `tile`), để trơn (`plain`) hoặc vài chấm tuyết mờ. */
export function wheelStageBackground(p: Pick<WheelFacePalette, 'stage' | 'tile' | 'plain'>): string {
  const glow = `radial-gradient(120% 80% at 50% 0%,${p.stage[0]} 0%,${p.stage[1]} 55%,${p.stage[2]} 100%)`;
  if (p.tile) return `${p.tile},${glow}`;
  if (p.plain) return glow;
  const dot = (x: number, y: number, a: number) => `radial-gradient(circle at ${x}% ${y}%,rgba(255,255,255,${a}) 0,rgba(255,255,255,${a}) 1.5px,transparent 2px)`;
  return [
    dot(12, 14, 0.5),
    dot(86, 9, 0.35),
    dot(94, 38, 0.5),
    dot(5, 52, 0.35),
    dot(90, 70, 0.35),
    dot(10, 84, 0.5),
    glow,
  ].join(',');
}

/** Nút quay chính: gradient vàng, chữ đỏ sẫm (≥4,5:1 trên mọi điểm của gradient). */
export const WHEEL_CTA = {
  bg: 'linear-gradient(180deg,#FFE27A 0%,#F7B32B 55%,#E58E0C 100%)',
  shadow: '0 5px 0 #A85F05,0 10px 18px rgba(0,0,0,.3),inset 0 2px 0 rgba(255,255,255,.6)',
  off: 'linear-gradient(180deg,#E9E3D6 0%,#D6CFBF 100%)',
  offShadow: '0 3px 0 #A39C8C',
  title: '#5C120C',
  sub: '#5E2408',
  offText: '#4A4438',
} as const;

/** Màu hình vẽ của icon giải (đồng xu Điểm Xanh, cỏ bốn lá, vé, +1): cùng một bộ cho ô trên vòng và thẻ trúng. */
export const WHEEL_ART = {
  coin: ['#FFF3B0', '#F4C430', '#C8901E'],
  coinEdge: '#B07A12',
  coinRing: '#FFF6CC',
  leaf: '#2E7D4F',
  leafVein: '#E8F5EC',
  cloverBg: '#EAF6EE',
  cloverRing: '#BFE0CB',
  clover: '#3FA266',
  ticketBg: '#FFF1D6',
  ticket: '#D9822B',
  ticketLine: '#FFF6E5',
  spinBg: '#E6F2FF',
  spin: '#1F5FA8',
  white: '#FFFFFF',
  giftBox: '#B71C1C',
  giftLid: '#8E1414',
  giftRibbon: '#FBC02D',
} as const;

/** Nét vẽ icon dùng chung (hệ toạ độ quanh gốc 0,0, cao ~20): lá Điểm Xanh, cỏ bốn lá, vé. */
export const WHEEL_ICON = {
  leaf: 'M-1 9C-9 6-9-4-1-10C3-5 9 1 1 9Z',
  leafVein: 'M-1 9L1-6',
  petal: 'M0 0C-2-6-10-9-10-3C-10 1-5 2 0 0Z',
  stem: 'M0 0C3 6 5 9 9 11',
  ticket: 'M-10-6H10V-2A2 2 0 0 0 10 2V6H-10V2A2 2 0 0 0-10-2Z',
  bow: 'M60 28c-10-16-30-14-24-2 4 6 16 4 24 2Zm0 0c10-16 30-14 24-2-4 6-16 4-24 2Z',
} as const;

/**
 * Chữ và việc của nút quay chính (chạm vào vòng cũng làm đúng việc đó). Còn lượt thì quay; hết lượt mà còn nhiệm vụ thì đưa khách tới nhiệm vụ;
 * `action` null là không có việc để làm, nút khoá.
 */
export function wheelSpinButton(s: { ended: boolean; open: boolean; tickets: number; moreMissions: boolean; busy?: boolean }): {
  title: string;
  sub: string | null;
  action: 'spin' | 'missions' | null;
} {
  if (s.busy) return { title: 'Đang quay…', sub: null, action: null };
  if (s.ended) return { title: 'Sự kiện đã kết thúc', sub: null, action: null };
  if (!s.open) return { title: 'Sự kiện chưa mở', sub: null, action: null };
  if (s.tickets > 0) return { title: 'QUAY NGAY', sub: `Còn ${s.tickets} lượt`, action: 'spin' };
  return s.moreMissions
    ? { title: 'Hết lượt, làm nhiệm vụ để quay tiếp', sub: null, action: 'missions' }
    : { title: 'Đã hết lượt quay', sub: null, action: null };
}

const VN_MS = 7 * 3_600_000;
const day = (ms: number) => {
  const d = new Date(ms + VN_MS);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** Dòng phụ dưới tên sự kiện: "21/12 – 31/12" (giờ Việt Nam; `endsAt` là 00:00 ngày sau), kèm câu điểm danh khi sự kiện có. Thiếu ngày bắt đầu → không vẽ. */
export function wheelSubline(ev: Partial<Pick<WheelState['event'], 'startsAt' | 'dailyCheckin'>> & Pick<WheelState['event'], 'endsAt'>): string | null {
  if (!ev.startsAt) return null;
  const range = `${day(Date.parse(ev.startsAt))} – ${day(Date.parse(ev.endsAt) - 1)}`;
  return ev.dailyCheckin ? `${range} · Điểm danh mỗi ngày thêm 1 lượt` : range;
}
