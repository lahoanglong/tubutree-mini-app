import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { wheelDecor } from '@tubutree/app-core/commerce/wheel-decor';
import { prefersReducedMotion, type WheelTheme } from '@tubutree/app-core/commerce/wheel-fx';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { sizedImage } from '../../utils/image-src';

type Anim = { animate?: (k: Keyframe[], o: KeyframeAnimationOptions) => unknown } | null;
const go = (el: unknown, k: Keyframe[], o: KeyframeAnimationOptions) =>
  (el as Anim)?.animate?.(k, { fill: 'both', ...o });
const BITS = [8, 20, 32, 44, 56, 68, 80, 92, 14, 38, 62, 86];
const FILL = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;

function Gift({ theme, lid }: { theme: WheelTheme; lid?: Ref<SVGGElement> }) {
  const [a, b] = theme.bg;
  const r = theme.confetti[2];
  return (
    <svg viewBox="0 0 120 120" style={{ ...FILL, overflow: 'visible' }}>
      <rect x="14" y="44" width="92" height="70" rx="6" fill={b} />
      <rect x="52" y="44" width="16" height="70" fill={r} />
      <g ref={lid} style={{ transformOrigin: '50% 33.333%' }}>
        <rect x="6" y="28" width="108" height="20" rx="5" fill={a} />
        <rect x="52" y="28" width="16" height="20" fill={r} />
        <path
          d="M60 28c-10-16-30-14-24-2 4 6 16 4 24 2Zm0 0c10-16 30-14 24-2-4 6-16 4-24 2Z"
          fill={r}
        />
      </g>
    </svg>
  );
}

/**
 * Đầu bảng trúng thưởng: hộp quà bật nắp rồi hiện ảnh sản phẩm thật, pháo giấy màu theo theme (CSS `.tubu-confetti` chung, tự tắt khi giảm
 * chuyển động). Chưa có ảnh thì chỉ vẽ hộp quà. Chỉ trang trí (`aria-hidden`): tên quà nằm ở tiêu đề bảng. Giảm chuyển động hoặc WebView
 * không có Web Animations: hiện thẳng ảnh.
 */
export function WinArt({ imageUrl, theme, glyph }: { imageUrl?: string | null; theme: WheelTheme; glyph?: ReactNode }) {
  const lid = useRef<SVGGElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLDivElement>(null);
  const bits = wheelDecor(theme.key)?.bits;
  const opens =
    !!imageUrl && !prefersReducedMotion() && typeof Element.prototype.animate === 'function';

  useEffect(() => {
    if (!opens) return;
    go(
      lid.current,
      [{ transform: 'none' }, { transform: 'translate(-11.667%,-58.333%) rotate(-28deg)', opacity: 0 }],
      {
        duration: 650,
        delay: 250,
        easing: 'cubic-bezier(.2,.8,.2,1)',
      },
    );
    go(cover.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 600 });
    go(
      pic.current,
      [
        { transform: 'scale(.5)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      {
        duration: 480,
        delay: 520,
        easing: 'cubic-bezier(.34,1.56,.64,1)',
      },
    );
  }, [opens]);

  return (
    <div
      aria-hidden="true"
      className="relative overflow-hidden"
      style={{
        height: '11rem',
        borderRadius: '1rem',
        background: `linear-gradient(${theme.bg[0]}, ${theme.bg[1]})`,
      }}
    >
      {BITS.map((left, i) => {
        const at = { left: `${left}%`, animationDelay: `${450 + (i % 4) * 120}ms` };
        return bits ? (
          <svg key={i} viewBox="-15 -15 30 30" className="tubu-confetti" style={{ ...at, width: '1.25rem', height: '1.25rem' }}>
            {bits[i % bits.length]!.map((s) => (
              <path key={s.d} d={s.d} fill={s.fill} />
            ))}
          </svg>
        ) : (
          <span key={i} className="tubu-confetti" style={{ ...at, background: theme.confetti[i % theme.confetti.length] }} />
        );
      })}
      <div
        className="absolute"
        style={{
          left: 'calc(50% - 3.75rem)',
          top: 'calc(50% - 3.75rem)',
          width: '7.5rem',
          height: '7.5rem',
        }}
      >
        {imageUrl ? (
          <>
            <div
              ref={pic}
              className="flex items-center justify-center"
              style={{
                ...FILL,
                borderRadius: '1rem',
                background: 'white',
                padding: '.5rem',
                boxSizing: 'border-box',
              }}
            >
              <img
                src={sizedImage(imageUrl, 120).src}
                alt=""
                loading="eager"
                onError={hideBrokenImage}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
            {opens && (
              <div ref={cover} data-testid="win-box" style={FILL}>
                <Gift theme={theme} lid={lid} />
              </div>
            )}
          </>
        ) : glyph ? (
          glyph
        ) : (
          <Gift theme={theme} />
        )}
      </div>
    </div>
  );
}
