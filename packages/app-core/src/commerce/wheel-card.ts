/**
 * Ảnh thẻ trúng thưởng 1080×1350 (khổ bài đăng Zalo/Facebook) để khách lưu hay gửi: nền theo theme sự kiện, tên sự kiện, tên quà, ảnh sản phẩm
 * thật (nếu tải được) và link mời có mã giới thiệu. Không vẽ SĐT hay tên khách. Web vẽ bằng canvas tại máy (`apps/web/src/lib/wheel-card-png.ts`).
 */
import { wrapLines, type PosterCtx } from './share-poster';
import { drawConfettiBit, wheelFxCopy, type ConfettiCtx, type WheelTheme } from './wheel-fx';

export const WHEEL_CARD_W = 1080;
export const WHEEL_CARD_H = 1350;
const PAD = 96;
const PHOTO = 640;
const PHOTO_Y = 330;
const FONT = 'Inter, system-ui, sans-serif';
/** Chữ canvas bắt buộc ghi bằng px; trình duyệt nạp trước các kiểu này để vẽ thẻ lần đầu không rơi về chữ hệ thống. */
export const WHEEL_CARD_PRELOAD_FONTS = ['500 30px Inter', '600 36px Inter', '700 56px Inter'] as const;

export interface WheelCardCtx extends PosterCtx, ConfettiCtx {
  fillStyle: unknown;
  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): { addColorStop(o: number, c: string): void };
  drawImage(img: unknown, dx: number, dy: number, dw: number, dh: number): void;
}

export interface WheelCardContent {
  theme: WheelTheme;
  eventTitle: string;
  prize: string;
  /** Link mời đầy đủ (`wheelInviteUrl`); ảnh in dạng gọn không có https://. */
  link: string;
  /** Ảnh sản phẩm đã tải xong cùng kích thước gốc; null thì vẽ hộp quà. */
  photo: { img: unknown; w: number; h: number } | null;
}

function round(ctx: WheelCardCtx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}

/** Hạt trang trí cố định (không ngẫu nhiên) để hai lần vẽ cùng quà ra cùng một ảnh. */
function sprinkle(ctx: WheelCardCtx, theme: WheelTheme): void {
  // Hoa và bánh to gấp đôi chấm tuyết, rơi vào chữ là khó đọc: chỉ đặt ở dải trên tên sự kiện và hai bên khung ảnh.
  const spots =
    theme.shape === 'tet' || theme.shape === 'flower'
      ? [
          ...Array.from({ length: 9 }, (_, i) => [60 + i * 120, 42 + ((i * 17) % 30)] as const),
          ...Array.from({ length: 16 }, (_, i) => {
            const inset = 40 + ((i * 67) % 130);
            return [i % 2 ? WHEEL_CARD_W - inset : inset, 340 + (i >> 1) * 82] as const;
          }),
        ]
      : Array.from({ length: 36 }, (_, i) => [(i * 337) % WHEEL_CARD_W, ((i * 211) % 300) + (i % 2 ? 1010 : 0)] as const);
  for (const [i, [x, y]] of spots.entries()) {
    drawConfettiBit(
      ctx,
      { x, y, r: i, size: 14 + (i % 4) * 5, color: theme.confetti[i % theme.confetti.length]! },
      theme.shape,
    );
  }
}

/** Ảnh vừa khung vuông `box`, giữ tỉ lệ, căn giữa. */
export function containRect(
  w: number,
  h: number,
  box: number,
): { x: number; y: number; w: number; h: number } {
  const s = Math.min(box / w, box / h);
  return { x: (box - w * s) / 2, y: (box - h * s) / 2, w: w * s, h: h * s };
}

export function drawWheelCard(ctx: WheelCardCtx, c: WheelCardContent): void {
  const measure = (s: string) => ctx.measureText(s).width;
  const font = (weight: number, px: number) => {
    ctx.font = `${weight} ${px}px ${FONT}`;
  };
  const g = ctx.createLinearGradient(0, 0, 0, WHEEL_CARD_H);
  g.addColorStop(0, c.theme.bg[0]);
  g.addColorStop(1, c.theme.bg[1]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, WHEEL_CARD_W, WHEEL_CARD_H);
  sprinkle(ctx, c.theme);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const mid = WHEEL_CARD_W / 2;
  const width = WHEEL_CARD_W - PAD * 2;
  font(600, 36);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(wrapLines(measure, c.eventTitle, width, 1)[0] ?? '', mid, 150);
  font(800, 64);
  ctx.fillText(wheelFxCopy.headline, mid, 250);

  const x = (WHEEL_CARD_W - PHOTO) / 2;
  round(ctx, x, PHOTO_Y, PHOTO, PHOTO, 48);
  if (c.photo) {
    const inner = PHOTO - 64;
    const r = containRect(c.photo.w, c.photo.h, inner);
    ctx.drawImage(c.photo.img, x + 32 + r.x, PHOTO_Y + 32 + r.y, r.w, r.h);
  } else {
    const box = 300;
    const bx = mid - box / 2;
    const by = PHOTO_Y + (PHOTO - box) / 2 + 40;
    ctx.fillStyle = c.theme.bg[1];
    ctx.fillRect(bx, by, box, box - 60);
    ctx.fillRect(bx - 20, by - 70, box + 40, 80);
    ctx.fillStyle = c.theme.confetti[2] ?? '#FBC02D';
    ctx.fillRect(mid - 24, by - 70, 48, box + 10);
  }

  font(800, 56);
  ctx.fillStyle = '#FFFFFF';
  let y = PHOTO_Y + PHOTO + 90;
  for (const line of wrapLines(measure, c.prize, width, 2)) {
    ctx.fillText(line, mid, y);
    y += 66;
  }
  font(500, 30);
  ctx.fillText(wheelFxCopy.invite, mid, WHEEL_CARD_H - 104);
  font(700, 30);
  ctx.fillText(
    wrapLines(measure, wheelCardLinkLabel(c.link), width, 1)[0] ?? '',
    mid,
    WHEEL_CARD_H - 56,
  );
}

/** Link in trên ảnh để gõ lại: bỏ https:// và nguồn `src=share` (chỉ để đếm lượt bấm link), giữ mã giới thiệu. */
export function wheelCardLinkLabel(url: string): string {
  const u = new URL(url);
  u.searchParams.delete('src');
  return `${u.host.replace(/^www\./, '')}${u.pathname}${u.search}`;
}
