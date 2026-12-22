'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Link2, Share2 } from 'lucide-react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import type { WheelResult } from '@tubutree/app-core/api/event-wheel';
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

const BOW = 'M60 28c-10-16-30-14-24-2 4 6 16 4 24 2Zm0 0c10-16 30-14 24-2-4 6-16 4-24 2Z';

/**
 * Phần mở quà trong hộp trúng thưởng: hộp quà bật nắp, pháo giấy theo theme, rồi hiện ảnh sản phẩm thật (nếu có).
 * Giảm chuyển động hoặc trình duyệt không có Web Animations: không có hộp, hiện thẳng ảnh.
 */
export function WinArt({ win, theme, glyph }: { win: WheelResult; theme: WheelTheme; glyph?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lid = useRef<SVGGElement>(null);
  const body = useRef<SVGGElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const [boxed, setBoxed] = useState(true);

  useEffect(() => {
    if (
      prefersReducedMotion() ||
      typeof (photo.current as Animatable | null)?.animate !== 'function'
    ) {
      setBoxed(false);
      return;
    }
    const ease = 'cubic-bezier(.2,.8,.2,1)';
    play(
      lid.current,
      [
        { transform: 'none', opacity: 1 },
        { transform: 'translate(-11.667%,-58.333%) rotate(-28deg)', opacity: 0 },
      ],
      { duration: 650, delay: 250, easing: ease },
    );
    play(
      body.current,
      [
        { transform: 'none', opacity: 1 },
        { transform: 'translateY(20%) scale(.85)', opacity: 0 },
      ],
      { duration: 380, delay: 520 },
    );
    play(
      photo.current,
      [
        { transform: 'scale(.5)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 480, delay: 520, easing: 'cubic-bezier(.34,1.56,.64,1)' },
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
      className="relative -mx-5 -mt-5 mb-3 h-48 overflow-hidden rounded-t-2xl md:rounded-t-2xl"
      style={{ background: `linear-gradient(${theme.bg[0]}, ${theme.bg[1]})` }}
    >
      <canvas
        ref={canvas}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      <div className="absolute left-1/2 top-1/2 h-32 w-32 -translate-x-1/2 -translate-y-1/2">
        <div
          ref={photo}
          className="flex h-full w-full items-center justify-center rounded-2xl bg-white p-2 shadow-lg"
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
              <path d={BOW} transform="translate(0 6)" fill={theme.confetti[2]} />
            </svg>
          )}
        </div>
        {boxed && (
          <svg
            viewBox="0 0 120 120"
            aria-hidden="true"
            data-testid="win-box"
            className="absolute inset-0 h-full w-full overflow-visible"
          >
            <g ref={body} style={{ transformOrigin: '50% 75%' }}>
              <rect x="14" y="44" width="92" height="70" rx="6" fill={theme.bg[1]} />
              <rect x="52" y="44" width="16" height="70" fill={theme.confetti[2]} />
            </g>
            <g ref={lid} style={{ transformOrigin: '50% 33.333%' }}>
              <rect
                x="6"
                y="28"
                width="108"
                height="20"
                rx="5"
                fill={theme.bg[1]}
                stroke="white"
                strokeOpacity=".3"
              />
              <rect x="52" y="28" width="16" height="20" fill={theme.confetti[2]} />
              <path d={BOW} fill={theme.confetti[2]} />
            </g>
          </svg>
        )}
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
