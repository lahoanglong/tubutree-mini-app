import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { wheelDecor } from '@tubutree/app-core/commerce/wheel-decor';
import { WHEEL_ART as ART, WHEEL_ICON } from '@tubutree/app-core/commerce/wheel-face';
import { prefersReducedMotion, type WheelTheme } from '@tubutree/app-core/commerce/wheel-fx';
import { PrizeThumb } from './wheel-face';

type Animatable = { animate?: (frames: Keyframe[], o: KeyframeAnimationOptions) => unknown };
const play = (el: Element | null, frames: Keyframe[], o: KeyframeAnimationOptions) => (el as Animatable | null)?.animate?.(frames, { fill: 'both', ...o });

const BITS = [8, 20, 32, 44, 56, 68, 80, 92, 14, 38, 62, 86];
/** Hai lớp của hộp (nắp sau món quà, thân trước món quà) chồng khít lên nhau. */
const LAYER = { position: 'absolute', left: 'calc(50% - 4rem)', width: '8rem', height: '8rem' } as const;
const BOX = { ...LAYER, bottom: '.25rem', overflow: 'visible' } as const;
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
 * Phần mở quà trong bảng trúng thưởng, cùng hình với web: nắp hộp bật ra, ảnh món thật nảy lên khỏi hộp, vài ngôi sao và pháo giấy theo theme
 * (CSS `.tubu-confetti` chung, tự tắt khi giảm chuyển động). Hình vẽ sẵn ở trạng thái đã mở, hiệu ứng chỉ chạy từ "đang đóng" tới đó: khách
 * bật giảm chuyển động hay WebView không có Web Animations thấy ngay hộp mở và món quà. Chỉ trang trí: tên quà nằm ở tiêu đề bảng.
 */
export function WinArt({ imageUrl, theme, glyph }: { imageUrl?: string | null; theme: WheelTheme; glyph?: ReactNode }) {
  const lid = useRef<SVGGElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const stars = useRef<HTMLDivElement>(null);
  const bits = wheelDecor(theme.key)?.bits;

  // Trước khi vẽ khung hình đầu: chạy sau thì khách thấy hộp mở sẵn chớp lên rồi mới đóng lại.
  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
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
  }, []);

  return (
    <div aria-hidden="true" className="relative overflow-hidden" style={{ height: '15rem', borderRadius: '1rem', background: `linear-gradient(${theme.bg[0]}, ${theme.bg[1]})` }}>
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
      <div ref={stars}>
        {STARS.map(([left, top, size]) => (
          <svg key={left} viewBox="-10 -10 20 20" style={{ position: 'absolute', left: `${left}%`, top: `${top}%`, width: `${size}rem`, height: `${size}rem` }}>
            <path d="M0-10Q1.6-1.6 10 0Q1.6 1.6 0 10Q-1.6 1.6-10 0Q-1.6-1.6 0-10Z" fill={ART.ticketLine} />
          </svg>
        ))}
      </div>
      <svg viewBox="0 0 120 120" style={BOX}>
        <g ref={lid} data-testid="win-lid" style={{ transform: LID_OPEN, transformOrigin: '50% 31.7%' }}>
          <rect x="8" y="28" width="104" height="20" rx="5" fill={ART.giftRibbon} />
          <rect x="52" y="28" width="16" height="20" fill={ART.giftBox} />
          <path d={WHEEL_ICON.bow} fill={ART.giftBox} />
        </g>
      </svg>
      <div
        ref={photo}
        data-testid="win-photo"
        className="flex items-center justify-center"
        style={{ ...LAYER, top: '2.25rem', boxSizing: 'border-box', borderRadius: '1rem', background: ART.white, padding: '.5rem' }}
      >
        {!imageUrl && glyph ? glyph : <PrizeThumb url={imageUrl} px={112} loading="eager" />}
      </div>
      <svg ref={body} viewBox="0 0 120 120" data-testid="win-box" style={{ ...BOX, transformOrigin: '50% 95%' }}>
        <rect x="14" y="46" width="92" height="68" rx="6" fill={ART.ticketBg} />
        <rect x="14" y="46" width="92" height="7" rx="3.5" fill={ART.giftRibbon} />
        <rect x="52" y="46" width="16" height="68" fill={ART.giftBox} />
      </svg>
    </div>
  );
}
