import { useEffect, useRef, useState } from 'react';
import {
  prefersReducedMotion,
  runConfetti,
  type WheelTheme,
} from '@tubutree/app-core/commerce/wheel-fx';
import { sizedImage } from '../../utils/image-src';

type Animatable = { animate?: (frames: Keyframe[], o: KeyframeAnimationOptions) => unknown };
const play = (el: Element | null, frames: Keyframe[], o: KeyframeAnimationOptions) =>
  (el as Animatable | null)?.animate?.(frames, { fill: 'both', ...o });

const BOW = 'M60 28c-10-16-30-14-24-2 4 6 16 4 24 2Zm0 0c10-16 30-14 24-2-4 6-16 4-24 2Z';
const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;

/**
 * Đầu bảng trúng thưởng: hộp quà bật nắp, pháo giấy theo theme, rồi hiện ảnh sản phẩm thật (chưa có ảnh thì hình hộp quà). Chỉ trang trí
 * (`aria-hidden`): tên quà và lời nhắn nằm ở tiêu đề bảng. Giảm chuyển động hoặc WebView không có Web Animations: hiện thẳng ảnh, không pháo giấy.
 */
export function WinArt({ imageUrl, theme }: { imageUrl?: string | null; theme: WheelTheme }) {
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
    play(
      lid.current,
      [
        { transform: 'none', opacity: 1 },
        { transform: 'translate(-14px,-70px) rotate(-28deg)', opacity: 0 },
      ],
      { duration: 650, delay: 250, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    play(
      body.current,
      [
        { transform: 'none', opacity: 1 },
        { transform: 'translateY(24px) scale(.85)', opacity: 0 },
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

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'relative',
        height: '11rem',
        borderRadius: '1rem',
        overflow: 'hidden',
        background: `linear-gradient(${theme.bg[0]}, ${theme.bg[1]})`,
      }}
    >
      <canvas ref={canvas} style={{ ...fill, pointerEvents: 'none' }} />
      <div
        style={{
          position: 'absolute',
          left: 'calc(50% - 3.75rem)',
          top: 'calc(50% - 3.75rem)',
          width: '7.5rem',
          height: '7.5rem',
        }}
      >
        <div
          ref={photo}
          style={{
            ...fill,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '1rem',
            background: 'white',
            padding: '.5rem',
            boxSizing: 'border-box',
          }}
        >
          {imageUrl ? (
            <img
              src={sizedImage(imageUrl, 120).src}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : (
            <svg viewBox="0 0 120 120" style={{ width: '100%', height: '100%' }}>
              <rect x="18" y="48" width="84" height="62" rx="6" fill={theme.bg[1]} />
              <rect x="12" y="34" width="96" height="18" rx="5" fill={theme.bg[0]} />
              <rect x="52" y="34" width="16" height="76" fill={theme.confetti[2]} />
              <path d={BOW} transform="translate(0 6)" fill={theme.confetti[2]} />
            </svg>
          )}
        </div>
        {boxed && (
          <svg viewBox="0 0 120 120" data-testid="win-box" style={{ ...fill, overflow: 'visible' }}>
            <g ref={body} style={{ transformOrigin: '60px 90px' }}>
              <rect x="14" y="44" width="92" height="70" rx="6" fill={theme.bg[1]} />
              <rect x="52" y="44" width="16" height="70" fill={theme.confetti[2]} />
            </g>
            <g ref={lid} style={{ transformOrigin: '60px 40px' }}>
              <rect x="6" y="28" width="108" height="20" rx="5" fill={theme.bg[1]} />
              <rect x="52" y="28" width="16" height="20" fill={theme.confetti[2]} />
              <path d={BOW} fill={theme.confetti[2]} />
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}
