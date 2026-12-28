/**
 * Hiệu ứng trang quay quà dùng chung cho web và Mini App: nhịp quay (tăng tốc rồi chậm dần), kim gõ theo múi, pháo giấy theo theme và link mời.
 * Âm thanh dùng bộ phát chung `game-hub/sfx` (cue `tick`, `win`): một công tắc tắt tiếng cho cả app. Kiểu DOM viết dạng cấu trúc tối thiểu như `PosterCtx` để app-core không phụ thuộc thư viện DOM và spec chạy bằng bản giả.
 */
import { posterUrl, PUBLIC_WEB_ORIGIN } from './share-poster-link';
import { DAO_DAM, TET_BANH, TET_DAO,TET_LAT, TET_MAI, TET_PISTIL, wheelThemeKey, type WheelThemeKey } from './wheel-decor';

export type { WheelThemeKey } from './wheel-decor';

export interface WheelTheme {
  key: WheelThemeKey;
  /** Màu pháo giấy và chấm trang trí trên ảnh chia sẻ. */
  confetti: readonly string[];
  /** Dáng hạt: tuyết tròn (Noel), giấy chữ nhật (Tết Dương, "Khác"), hoa năm cánh (8/3, 20/10), hoa và bánh chưng theo màu hạt (Tết Âm). */
  shape: 'snow' | 'paper' | 'tet' | 'flower';
  /** Hai màu nền chuyển của ảnh chia sẻ, trên xuống dưới. */
  bg: readonly [string, string];
}

export const WHEEL_THEMES: Record<WheelThemeKey, WheelTheme> = {
  noel: {
    key: 'noel',
    confetti: ['#E53935', '#2E7D32', '#FBC02D', '#FFFFFF', '#81D4FA'],
    shape: 'snow',
    bg: ['#0B3D2E', '#B71C1C'],
  },
  'tet-duong': {
    key: 'tet-duong',
    confetti: ['#FFD166', '#EF476F', '#06D6A0', '#4CC9F0', '#FFFFFF'],
    shape: 'paper',
    bg: ['#1D1B4B', '#6A2C91'],
  },
  'tet-am': {
    key: 'tet-am',
    confetti: [TET_DAO, TET_BANH, TET_MAI],
    shape: 'tet',
    bg: ['#8D0801', '#D62828'],
  },
  'phu-nu': {
    key: 'phu-nu',
    confetti: [TET_DAO, '#FFFFFF', DAO_DAM],
    shape: 'flower',
    bg: ['#6B0F35', '#C2255C'],
  },
  khac: {
    key: 'khac',
    confetti: ['#86B293', '#D6E6DA', '#F4C430', '#FFFFFF'],
    shape: 'paper',
    bg: ['#0D291B', '#245E3E'],
  },
};

export function wheelTheme(themeKey: string | null | undefined): WheelTheme {
  return WHEEL_THEMES[wheelThemeKey(themeKey)];
}

/** Phần đầu (theo thời gian) vòng quay tăng tốc; phần còn lại chậm dần. */
export const SPIN_ACCEL = 0.12;
const DECEL_POW = 4;
// Quãng đã đi khi hết pha tăng tốc, chọn để vận tốc liền mạch lúc đổi pha (đạo hàm hai nhánh bằng nhau).
const ACCEL_SHARE = (DECEL_POW * SPIN_ACCEL) / (2 * (1 - SPIN_ACCEL) + DECEL_POW * SPIN_ACCEL);

/** Tỉ lệ quãng quay theo tỉ lệ thời gian `t` (0..1): bậc hai tăng tốc, rồi bậc bốn chậm dần về 1. */
export function spinEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < SPIN_ACCEL) return ACCEL_SHARE * (t / SPIN_ACCEL) ** 2;
  const u = (t - SPIN_ACCEL) / (1 - SPIN_ACCEL);
  return ACCEL_SHARE + (1 - ACCEL_SHARE) * (1 - (1 - u) ** DECEL_POW);
}

/** Máy bật giảm chuyển động: vòng nhảy thẳng tới múi trúng, chỉ chờ chừng này rồi hiện quà. */
export const WHEEL_STILL_MS = 600;

/** Số múi đã đi qua kim tại góc `deg`; đổi giá trị là kim gõ một cái. */
export const wheelSlot = (deg: number, n: number) => Math.floor(deg / (360 / n));

type Raf = {
  requestAnimationFrame?: (cb: (now: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
};
const raf = () => globalThis as unknown as Raf;

/**
 * Quay từ `from` tới `to` trong `ms` theo `spinEase`, gọi `frame` mỗi khung hình và `tick` mỗi lần qua một múi (kèm tỉ lệ thời gian).
 * Không có requestAnimationFrame thì nhảy thẳng tới góc cuối. Trả hàm dừng.
 */
export function animateSpin(o: {
  from: number;
  to: number;
  n: number;
  ms: number;
  frame: (deg: number) => void;
  tick: (t: number) => void;
  /**
   * Mốc bắt đầu theo đồng hồ của requestAnimationFrame (`performance.now()` lúc bấm). Truyền vào để tab bị ẩn trước khung đầu (rAF dừng) thì
   * lúc quay lại vòng đã ở đúng góc cuối, không quay lại từ đầu sau lưng hộp trúng. Bỏ trống thì tính từ khung đầu.
   */
  start?: number;
  /** Vòng đang quay sẵn: bỏ pha tăng tốc, chỉ chậm dần. */
  moving?: boolean;
}): () => void {
  const { requestAnimationFrame: rq, cancelAnimationFrame: cancel } = raf();
  if (!rq) {
    o.frame(o.to);
    return () => undefined;
  }
  let start = o.start ?? -1;
  let slot = wheelSlot(o.from, o.n);
  let id = 0;
  let live = true;
  const step = (now: number) => {
    if (!live) return;
    if (start < 0) start = now;
    const t = Math.min(1, Math.max(0, (now - start) / o.ms));
    const deg = o.from + (o.to - o.from) * (o.moving ? 1 - (1 - t) ** 3 : spinEase(t));
    o.frame(deg);
    const s = wheelSlot(deg, o.n);
    if (s !== slot) {
      slot = s;
      o.tick(t);
    }
    if (t < 1) id = rq(step);
  };
  id = rq(step);
  return () => {
    live = false;
    cancel?.(id);
  };
}

/** Gọi `fn` không dày hơn mỗi `gapMs` (kim gõ lúc quay nhanh đi qua vài múi mỗi khung hình). */
export function throttle(fn: () => void, gapMs: number, now: () => number = Date.now): () => void {
  let last = -Infinity;
  return () => {
    const t = now();
    if (t - last < gapMs) return;
    last = t;
    fn();
  };
}

/** Khách bật giảm chuyển động: không quay dài, không pháo giấy, không lật nắp hộp. */
export function prefersReducedMotion(): boolean {
  const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  return !!mm?.('(prefers-reduced-motion: reduce)').matches;
}

/** Phần canvas 2D mà pháo giấy cần. */
export interface ConfettiCtx {
  fillStyle: unknown;
  globalAlpha: number;
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(a: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number): void;
  fill(): void;
}

export interface ConfettiBit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  spin: number;
  size: number;
  color: string;
}

/** Hạt pháo giấy bắn từ giữa phía trên khung `w`×`h`; `rnd` thay được trong spec. */
export function confettiBits(
  theme: WheelTheme,
  w: number,
  h: number,
  count = 70,
  rnd: () => number = Math.random,
): ConfettiBit[] {
  const unit = w / 360;
  return Array.from({ length: count }, (_, i) => ({
    x: w / 2,
    y: h * 0.3,
    vx: (rnd() - 0.5) * 12 * unit,
    vy: -(4 + rnd() * 9) * unit,
    r: rnd() * Math.PI,
    spin: (rnd() - 0.5) * 0.3,
    size: (4 + rnd() * 5) * unit,
    color: theme.confetti[i % theme.confetti.length]!,
  }));
}

export function drawConfettiBit(
  ctx: ConfettiCtx,
  b: Pick<ConfettiBit, 'x' | 'y' | 'r' | 'size' | 'color'>,
  shape: WheelTheme['shape'],
): void {
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.r);
  ctx.fillStyle = b.color;
  const oval = (x: number, y: number, rx: number, ry: number, rot: number) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  };
  if (shape === 'paper') ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2);
  else if (shape === 'snow') oval(0, 0, b.size / 2, b.size / 2, 0);
  else {
    // Hoa và bánh cần to hơn hạt tròn mới nhận ra hình.
    const r = b.size;
    if (b.color === TET_BANH) {
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = TET_LAT;
      for (const at of [-0.42, 0.28]) {
        ctx.fillRect(r * at, -r, r * 0.14, r * 2);
        ctx.fillRect(-r, r * at, r * 2, r * 0.14);
      }
    } else {
      for (let i = 0; i < 5; i++) {
        const a = (i * 2 * Math.PI) / 5;
        oval(Math.sin(a) * r * 0.58, -Math.cos(a) * r * 0.58, r * 0.4, r * 0.46, a);
      }
      ctx.fillStyle = b.color === TET_MAI ? TET_PISTIL.mai : TET_PISTIL.dao;
      oval(0, 0, r * 0.22, r * 0.22, 0);
    }
  }
  ctx.restore();
}

/** Bắn pháo giấy lên canvas `w`×`h` (đã nhân mật độ điểm ảnh) trong `ms`, mờ dần ở 30% cuối. Trả hàm dừng. */
export function runConfetti(
  ctx: ConfettiCtx,
  w: number,
  h: number,
  theme: WheelTheme,
  ms = 2400,
): () => void {
  const { requestAnimationFrame: rq, cancelAnimationFrame: cancel } = raf();
  if (!rq) return () => undefined;
  const bits = confettiBits(theme, w, h);
  const gravity = (0.22 * w) / 360;
  let start = -1;
  let id = 0;
  let live = true;
  const step = (now: number) => {
    if (!live) return;
    if (start < 0) start = now;
    const t = (now - start) / ms;
    ctx.clearRect(0, 0, w, h);
    if (t >= 1) return;
    ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
    for (const b of bits) {
      b.vy += gravity;
      b.vx *= 0.99;
      b.x += b.vx;
      b.y += b.vy;
      b.r += b.spin;
      drawConfettiBit(ctx, b, theme.shape);
    }
    id = rq(step);
  };
  id = rq(step);
  return () => {
    live = false;
    cancel?.(id);
    ctx.clearRect(0, 0, w, h);
  };
}

/** Mã lượt quay (cuid), cùng khuôn máy chủ nhận ở thẻ chia sẻ (`apps/api/.../event-wheel-share.ts`). */
export const WHEEL_SPIN_ID = /^[a-z0-9]{20,40}$/;

/**
 * Link mời trên ảnh và khi chia sẻ: trang sự kiện kèm mã giới thiệu của khách (không có SĐT hay tên). Có `spinId` (lượt trúng đang khoe)
 * thì thêm `w=` để thẻ chia sẻ của trang hiện tên và ảnh quà. Mã sai khuôn thì bỏ.
 */
export function wheelInviteUrl(
  slug: string,
  referralCode: string | null | undefined,
  origin: string = PUBLIC_WEB_ORIGIN,
  spinId?: string | null,
): string {
  const url = posterUrl(`/su-kien/${encodeURIComponent(slug)}?src=share`, referralCode, origin);
  return spinId && WHEEL_SPIN_ID.test(spinId) ? `${url}&w=${spinId}` : url;
}

/** Mùa không có ở đây (8/3, 20/10, "Khác") thì câu lấy tên sự kiện. */
const SHARE_CARD_EVENT: Partial<Record<WheelThemeKey, string>> = {
  noel: 'Vòng quay Giáng sinh Tubu Tree',
  'tet-duong': 'Vòng quay Tết Dương lịch Tubu Tree',
  'tet-am': 'Vòng quay Tết Nguyên đán Tubu Tree',
};

/** Tiêu đề thẻ chia sẻ (Open Graph) của một lượt trúng; chỉ tên quà và sự kiện, không có gì của khách. */
export const wheelShareCardTitle = (prize: string, themeKey: string | null | undefined, eventTitle = ''): string =>
  `Mình vừa trúng ${prize} ở ${SHARE_CARD_EVENT[wheelTheme(themeKey).key] ?? (eventTitle.trim() || 'Vòng quay Tubu Tree')}`;

/** Quà nào mời chia sẻ: lượt quay thêm không phải quà để khoe. */
export const wheelShareable = (type: string) => type !== 'EXTRA_SPIN' && type !== 'NONE';

/** Hộp quà bật nắp và pháo giấy: không bày ra khi lượt rơi vào ô "Chúc may mắn". */
export const wheelCelebrates = (type: string) => type !== 'NONE';

export const wheelFxCopy = {
  share: 'Chia sẻ',
  saveImage: 'Tải ảnh',
  copyLink: 'Sao chép link',
  copied: 'Đã sao chép link',
  copyFailed: 'Chưa sao chép được, bạn nhấn giữ link để chép nhé.',
  sound: 'Âm thanh',
  headline: 'Mình vừa trúng',
  invite: 'Quay cùng mình tại',
  shareTitle: (prize: string, event: string) => `Mình vừa trúng ${prize} ở ${event}`,
  shareText: 'Vào quay thử vận may cùng mình nhé!',
};
