'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Link2, Share2 } from 'lucide-react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import type { WheelResult } from '@tubutree/app-core/api/event-wheel';
import { WHEEL_ART as ART, WHEEL_ICON } from '@tubutree/app-core/commerce/wheel-face';
import {
  prefersReducedMotion,
  runConfetti,
  wheelFxCopy as C,
  wheelShareable,
  type WheelTheme,
} from '@tubutree/app-core/commerce/wheel-fx';
import { copyText } from '@/lib/copy-text';
import { sizedImage } from '@/lib/image-src';
import { ui } from '@/lib/guest-ui';
import type { RenderedWheelCard } from '@/lib/wheel-card-png';

type Animatable = { animate?: (frames: Keyframe[], o: KeyframeAnimationOptions) => unknown };
const play = (el: Element | null, frames: Keyframe[], o: KeyframeAnimationOptions) =>
  (el as Animatable | null)?.animate?.(frames, { fill: 'both', ...o });

/** Hai lớp của hộp (nắp sau món quà, thân trước món quà) chồng khít lên nhau. */
const BOX = 'absolute bottom-1 left-1/2 -ml-16 h-32 w-32 overflow-visible';

/** Nắp hộp sau khi mở: nằm nghiêng bên phải hộp. Phần trăm tính theo khung vẽ 120x120. */
const LID_OPEN = 'translate(51.7%, 45%) rotate(16deg)';
/** Ngôi sao bốn cánh quanh món quà: trái %, trên %, cỡ rem. */
const STARS = [
  [24, 20, 1.25],
  [74, 14, 1],
  [80, 44, 0.75],
  [17, 50, 0.875],
] as const;

/**
 * Phần mở quà trong hộp trúng thưởng: nắp hộp bật ra, ảnh món thật nảy lên khỏi hộp, vài ngôi sao và pháo giấy theo theme.
 * Hình vẽ sẵn ở trạng thái đã mở, hiệu ứng chỉ chạy từ "đang đóng" tới đó: khách bật giảm chuyển động (hay máy không có Web Animations)
 * thấy ngay hộp mở và món quà.
 */
export function WinArt({ win, theme, glyph }: { win: WheelResult; theme: WheelTheme; glyph?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lid = useRef<SVGGElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const stars = useRef<HTMLDivElement>(null);

  // Trước khi vẽ khung hình đầu: chạy sau thì khách thấy hộp mở sẵn chớp lên rồi mới đóng lại.
  useLayoutEffect(() => {
    if (prefersReducedMotion() || typeof (photo.current as Animatable | null)?.animate !== 'function') return;
    play(
      body.current,
      [{ transform: 'none' }, { transform: 'rotate(-3deg)' }, { transform: 'rotate(3deg)' }, { transform: 'scale(1.06, .92)' }, { transform: 'none' }],
      { duration: 460 },
    );
    play(
      lid.current,
      [{ transform: 'none' }, { transform: 'translate(20%, -38%) rotate(26deg)', offset: 0.45 }, { transform: LID_OPEN }],
      { duration: 620, delay: 380, easing: 'ease-out' },
    );
    play(
      photo.current,
      [
        { transform: 'translateY(80%) scale(.3)', opacity: 0 },
        { transform: 'translateY(50%) scale(.5)', opacity: 1, offset: 0.2 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 620, delay: 460, easing: 'cubic-bezier(.34,1.56,.64,1)' },
    );
    [...(stars.current?.children ?? [])].forEach((s, i) =>
      play(
        s,
        [
          { transform: 'scale(0) rotate(-40deg)', opacity: 0 },
          { transform: 'scale(1.25)', opacity: 1, offset: 0.6 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 520, delay: 900 + i * 110 },
      ),
    );
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.clientWidth * dpr;
    c.height = c.clientHeight * dpr;
    let stop: () => void = () => undefined;
    const t = setTimeout(() => (stop = runConfetti(ctx, c.width, c.height, theme)), 450);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [theme]);

  const img = win.imageUrl ? sizedImage(win.imageUrl, 128) : null;
  return (
    <div
      className="relative -mx-5 -mt-5 mb-3 h-60 overflow-hidden rounded-t-2xl"
      style={{ background: `linear-gradient(${theme.bg[0]}, ${theme.bg[1]})` }}
    >
      <canvas
        ref={canvas}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      <div ref={stars} aria-hidden="true">
        {STARS.map(([left, top, size]) => (
          <svg key={left} viewBox="-10 -10 20 20" className="absolute" style={{ left: `${left}%`, top: `${top}%`, width: `${size}rem`, height: `${size}rem` }}>
            <path d="M0-10Q1.6-1.6 10 0Q1.6 1.6 0 10Q-1.6 1.6-10 0Q-1.6-1.6 0-10Z" fill={ART.ticketLine} />
          </svg>
        ))}
      </div>
      <div>
        <svg viewBox="0 0 120 120" aria-hidden="true" className={BOX}>
          <g ref={lid} data-testid="win-lid" style={{ transform: LID_OPEN, transformOrigin: '50% 31.7%' }}>
            <rect x="8" y="28" width="104" height="20" rx="5" fill={ART.giftRibbon} />
            <rect x="52" y="28" width="16" height="20" fill={ART.giftBox} />
            <path d={WHEEL_ICON.bow} fill={ART.giftBox} />
          </g>
        </svg>
        <div
          ref={photo}
          className="absolute left-1/2 top-9 -ml-16 flex h-32 w-32 items-center justify-center rounded-2xl bg-white p-2 shadow-lg"
        >
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh qua bộ đổi cỡ /img của API, next/image tắt optimizer
            <img
              src={img.src}
              srcSet={img.srcSet}
              sizes={img.sizes}
              alt=""
              loading="eager"
              onError={hideBrokenImage}
              className="h-full w-full object-contain"
            />
          ) : glyph ? (
            glyph
          ) : (
            <svg viewBox="0 0 120 120" aria-hidden="true" className="h-full w-full">
              <rect x="18" y="48" width="84" height="62" rx="6" fill={theme.bg[1]} />
              <rect x="12" y="34" width="96" height="18" rx="5" fill={theme.bg[0]} />
              <rect x="52" y="34" width="16" height="76" fill={theme.confetti[2]} />
              <path d={WHEEL_ICON.bow} transform="translate(0 6)" fill={theme.confetti[2]} />
            </svg>
          )}
        </div>
        <svg ref={body} viewBox="0 0 120 120" aria-hidden="true" data-testid="win-box" className={BOX} style={{ transformOrigin: '50% 95%' }}>
          <rect x="14" y="46" width="92" height="68" rx="6" fill={ART.ticketBg} />
          <rect x="14" y="46" width="92" height="7" rx="3.5" fill={ART.giftRibbon} />
          <rect x="52" y="46" width="16" height="68" fill={ART.giftBox} />
        </svg>
      </div>
    </div>
  );
}

/**
 * Chia sẻ thẻ trúng: máy chia sẻ được tệp ảnh thì mở hộp chia sẻ của máy (ảnh + lời mời + link có mã giới thiệu); không được thì hiện
 * "Tải ảnh" và "Sao chép link". Ảnh vẽ tại máy ngay khi hộp trúng mở (bộ vẽ nạp lười).
 */
export function WinShare({
  win,
  theme,
  eventTitle,
  link,
}: {
  win: WheelResult;
  theme: WheelTheme;
  eventTitle: string;
  link: string;
}) {
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<RenderedWheelCard | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const ready = useRef<Promise<RenderedWheelCard | null> | null>(null);
  const shareable = wheelShareable(win.type);
  // Vẽ sẵn ảnh ngay khi hộp trúng mở: trình duyệt (nhất là Safari iOS) chỉ cho mở hộp chia sẻ sát ngay cú chạm, không kịp chờ tải ảnh và vẽ.
  useEffect(() => {
    if (!shareable) return;
    ready.current = import('@/lib/wheel-card-png')
      .then((m) =>
        m.renderWheelCard({ theme, eventTitle, prize: win.label, link, imageUrl: win.imageUrl }),
      )
      .catch(() => null);
  }, [shareable, theme, eventTitle, win.label, link, win.imageUrl]);
  if (!shareable) return null;
  const title = C.shareTitle(win.label, eventTitle);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      const r = await (ready.current ?? Promise.resolve(null));
      if (
        r &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [r.file] })
      ) {
        try {
          await navigator.share({
            files: [r.file],
            title,
            text: `${title}. ${C.shareText} ${link}`,
          });
          return;
        } catch (e) {
          // Khách đóng hộp chia sẻ: không phải lỗi, không đổi sang nút tải. Hết quyền cú chạm (ảnh chưa vẽ xong lúc bấm): giữ nút, bấm lại là mở được.
          if (
            e instanceof DOMException &&
            (e.name === 'AbortError' || e.name === 'NotAllowedError')
          )
            return;
        }
      }
      setCard(r);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => setNote((await copyText(link)) ? C.copied : C.copyFailed);

  return (
    <div className="mt-2">
      {card === undefined ? (
        <button
          type="button"
          className={`${ui.btnSecondary} w-full gap-2`}
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={() => void share()}
        >
          <Share2 className="h-4 w-4" aria-hidden="true" />
          {C.share}
        </button>
      ) : (
        <div className="flex gap-2">
          {card && (
            <a
              href={card.png}
              download={card.fileName}
              className={`${ui.btnSecondary} flex-1 gap-2`}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {C.saveImage}
            </a>
          )}
          <button
            type="button"
            className={`${ui.btnSecondary} flex-1 gap-2`}
            onClick={() => void copy()}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            {C.copyLink}
          </button>
        </div>
      )}
      {note && (
        <p role="status" className="mt-2 text-caption text-[color:var(--color-text-secondary)]">
          {note}
        </p>
      )}
    </div>
  );
}
