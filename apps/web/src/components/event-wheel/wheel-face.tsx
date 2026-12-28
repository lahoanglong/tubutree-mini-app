'use client';

import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { WheelPrizeType, WheelState } from '@tubutree/app-core/api/event-wheel';
import {
  WHEEL_ART as ART,
  WHEEL_BOX as BOX,
  WHEEL_ICON as ICON,
  WHEEL_IMG_Y,
  WHEEL_LABEL_Y,
  WHEEL_SLICE_R,
  wheelFacePalette,
  wheelItemLayout,
  wheelLights,
  wheelPrizeLabel,
  wheelShortLines,
  wheelSlicePath,
} from '@tubutree/app-core/commerce/wheel-face';
import { wheelDecor, type DecorShape } from '@tubutree/app-core/commerce/wheel-decor';
import { wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import { prefersReducedMotion } from '@tubutree/app-core/commerce/wheel-fx';
import { useSizedImage } from '@/lib/image-src';
import { useHydrated } from '@/lib/use-hydrated';

type Prize = WheelState['prizes'][number];

const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const VIEW = `${-BOX} ${-BOX} ${BOX * 2} ${BOX * 2}`;
const shapes = (list?: readonly DecorShape[]) => list?.map((s, i) => <path key={i} d={s.d} fill={s.fill} transform={s.t} />);

/** Hình của giải không phải quà hiện vật, vẽ quanh gốc (0,0) trong hình tròn bán kính `r`. Dùng cho ô trên vòng và thẻ trúng. */
export function PrizeGlyph({ type, r, id }: { type: WheelPrizeType; r: number; id: string }) {
  if (type === 'POINTS')
    return (
      <>
        <defs>
          <radialGradient id={id} cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor={ART.coin[0]} />
            <stop offset=".55" stopColor={ART.coin[1]} />
            <stop offset="1" stopColor={ART.coin[2]} />
          </radialGradient>
        </defs>
        <circle r={r} fill={`url(#${id})`} stroke={ART.coinEdge} strokeWidth="1.2" />
        <circle r={r * 0.74} fill="none" stroke={ART.coinRing} strokeWidth="1" opacity=".8" />
        <g transform={`scale(${r / 20})`}>
          <path d={ICON.leaf} fill={ART.leaf} />
          <path d={ICON.leafVein} stroke={ART.leafVein} strokeWidth="1.4" strokeLinecap="round" />
        </g>
      </>
    );
  if (type === 'VOUCHER')
    return (
      <>
        <circle r={r} fill={ART.ticketBg} stroke={ART.ticket} strokeWidth="1" />
        <g transform={`scale(${r / 14})`}>
          <path d={ICON.ticket} fill={ART.ticket} />
          <path d="M-3-3.5H3M-3 0H3M-3 3.5H1" stroke={ART.ticketLine} strokeWidth="1.2" strokeLinecap="round" />
        </g>
      </>
    );
  if (type === 'EXTRA_SPIN')
    return (
      <>
        <circle r={r} fill={ART.spinBg} stroke={ART.spin} strokeWidth="1" />
        <text y={r * 0.3} textAnchor="middle" fill={ART.spin} fontSize={r * 0.95} fontWeight="800">
          +1
        </text>
      </>
    );
  return (
    <>
      <circle r={r} fill={ART.cloverBg} stroke={ART.cloverRing} strokeWidth="1" />
      <g transform={`scale(${r / 17.4}) rotate(45)`}>
        {[0, 90, 180, 270].map((a) => (
          <path key={a} d={ICON.petal} transform={`rotate(${a})`} fill={ART.clover} />
        ))}
        <path d={ICON.stem} stroke={ART.leaf} strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <circle r="1.6" fill={ART.leaf} />
      </g>
    </>
  );
}

function GiftGlyph() {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" style={{ width: '70%', height: '70%' }}>
      <rect x="18" y="48" width="84" height="62" rx="6" fill={ART.giftBox} />
      <rect x="12" y="34" width="96" height="18" rx="5" fill={ART.giftLid} />
      <rect x="52" y="34" width="16" height="76" fill={ART.giftRibbon} />
      <path d={ICON.bow} transform="translate(0 6)" fill={ART.giftRibbon} />
    </svg>
  );
}

/** Ảnh sản phẩm của quà hiện vật: tải lười, ảnh lỗi thì thử ảnh gốc rồi rơi về hộp quà vẽ sẵn. Có `ring` là ô tròn trên vòng, không thì ô bo góc trong thẻ. `px`: bề rộng hiện trên màn. */
export function PrizeThumb({ url, ring, px = 48, loading = 'lazy' }: { url?: string | null; ring?: string; px?: number; loading?: 'lazy' | 'eager' }) {
  const [broken, setBroken] = useState(false);
  const { img, fallBack } = useSizedImage(url, px * 2);
  const ref = useRef<HTMLImageElement>(null);
  // Ảnh nằm trong HTML máy chủ có thể hỏng trước khi hydrate, lúc `onError` chưa gắn.
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0 && !fallBack()) setBroken(true);
  }, [url, img?.src, fallBack]);
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        borderRadius: ring ? '50%' : '.75rem',
        overflow: 'hidden',
        background: ART.white,
        border: ring && `.1rem solid ${ring}`,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {img && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- ảnh qua bộ đổi cỡ /img của API, next/image tắt optimizer
        <img
          ref={ref}
          src={img.src}
          srcSet={img.srcSet}
          sizes={`${px / 16}rem`}
          alt=""
          loading={loading}
          decoding="async"
          draggable={false}
          onError={() => {
            if (!fallBack()) setBroken(true);
          }}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        <GiftGlyph />
      )}
    </div>
  );
}

/**
 * Mặt vòng quay "Đèn lễ hội": vành vàng kim có đèn chớp xen kẽ, ô hai tông theo mùa, mỗi ô một hình (ảnh sản phẩm, đồng tiền, cỏ bốn lá...) và nhãn ngắn 2 dòng,
 * tâm tròn "QUAY" và kim ở trên. Chỉ phần ô (`wheelRef`) và kim (`pointerRef`) chuyển động theo lượt quay; vành, đèn và tâm đứng yên. Cả mặt vòng (kể cả chữ QUAY) là một vùng chạm.
 */
export function WheelFace({
  prizes,
  angle,
  themeKey,
  wheelRef,
  pointerRef,
  onPress,
}: {
  prizes: Prize[];
  angle: number;
  themeKey: string;
  wheelRef: Ref<HTMLDivElement>;
  pointerRef: Ref<SVGSVGElement>;
  onPress: () => void;
}) {
  const pal = wheelFacePalette(themeKey);
  const decor = wheelDecor(themeKey);
  const n = prizes.length;
  const step = 360 / Math.max(1, n);
  const labels = prizes.map(wheelShortLines);
  const longest = (k: number) => Math.max(1, ...labels.map((l) => [...(l[k] ?? '')].length));
  const { imgR, font, font2 } = wheelItemLayout(n, longest(0), longest(1));
  // Máy chủ không biết máy khách có giảm chuyển động hay không: lượt hydrate đầu phải vẽ như máy chủ rồi mới tắt đèn chớp.
  const hydrated = useHydrated();
  const still = hydrated && prefersReducedMotion();
  const [rimA, rimB, rimC, rimD] = pal.rim;
  const d = (imgR * 2 * 100) / (BOX * 2);
  const top = ((BOX - WHEEL_IMG_Y) / (BOX * 2)) * 100 - d / 2;
  return (
    <div className="relative mx-auto w-full" style={{ maxWidth: '21.25rem', aspectRatio: 1 }}>
      <svg viewBox={VIEW} aria-hidden="true" style={FILL}>
        <defs>
          <linearGradient id="wf-rim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={rimA} />
            <stop offset=".35" stopColor={rimB} />
            <stop offset=".7" stopColor={rimC} />
            <stop offset="1" stopColor={rimD} />
          </linearGradient>
          <radialGradient id="wf-hub" cx="40%" cy="35%" r="70%">
            <stop offset="0" stopColor={pal.hubA} />
            <stop offset="1" stopColor={pal.hubB} />
          </radialGradient>
          <filter id="wf-soft" x="-.2" y="-.2" width="1.4" height="1.4">
            <feDropShadow dx="0" dy="6" stdDeviation="7" floodColor={pal.stage[2]} floodOpacity=".45" />
          </filter>
        </defs>
        {shapes(decor?.corners)}
        <circle r="166" fill="url(#wf-rim)" filter="url(#wf-soft)" />
        <circle r="156" fill={pal.ring} />
        {wheelLights(22, 156, !!decor).map((l, i) => (
          <circle key={i} cx={l.x} cy={l.y} r="3.4" fill={l.phase ? pal.lightOff : pal.lightOn}>
            {!still && <animate attributeName="fill" values={`${pal.lightOn};${pal.lightOff};${pal.lightOn}`} dur="1.4s" begin={l.phase ? '.7s' : '0s'} repeatCount="indefinite" />}
          </circle>
        ))}
        {shapes(decor?.rim)}
        <circle r="144" fill={pal.line} />
      </svg>
      <div ref={wheelRef} data-testid="wheel" style={{ ...FILL, willChange: 'transform', transform: `rotate(${angle}deg)` }}>
        <svg viewBox={VIEW} style={FILL}>
          {prizes.map((p, i) => {
            const lines = labels[i]!;
            const fill = n % 2 === 1 && i === n - 1 && n > 1 ? pal.sliceC : i % 2 ? pal.sliceB : pal.sliceA;
            return (
              <g key={p.id} role="img" aria-label={wheelPrizeLabel(p)}>
                <path d={wheelSlicePath(i, n, WHEEL_SLICE_R)} fill={fill} stroke={pal.line} strokeWidth="1" />
                <g transform={`rotate(${(i + 0.5) * step})`}>
                  {p.type !== 'PHYSICAL_GIFT' && (
                    <g transform={`translate(0 ${-WHEEL_IMG_Y})`}>
                      <PrizeGlyph type={p.type} r={imgR} id={`wf-g${i}`} />
                    </g>
                  )}
                  {lines.map((t, k) => (
                    <text
                      key={k}
                      x="0"
                      y={WHEEL_LABEL_Y[k] === undefined ? 0 : WHEEL_LABEL_Y[k] + (lines.length === 1 ? 5 : 0)}
                      textAnchor="middle"
                      fill={k === 0 ? pal.text1 : pal.text2}
                      fontSize={k === 0 ? font : font2}
                      fontWeight={k === 0 ? 700 : 500}
                    >
                      {t}
                    </text>
                  ))}
                </g>
              </g>
            );
          })}
        </svg>
        {prizes.map(
          (p, i) =>
            p.type === 'PHYSICAL_GIFT' && (
              <div key={p.id} aria-hidden="true" style={{ ...FILL, transform: `rotate(${(i + 0.5) * step}deg)`, pointerEvents: 'none' }}>
                <div style={{ position: 'absolute', left: `${50 - d / 2}%`, top: `${top}%`, width: `${d}%`, height: `${d}%` }}>
                  <PrizeThumb url={p.imageUrl} ring={pal.line} />
                </div>
              </div>
            ),
        )}
      </div>
      <svg viewBox={VIEW} aria-hidden="true" style={{ ...FILL, pointerEvents: 'none' }}>
        <circle r="36" fill="url(#wf-rim)" />
        <circle r="31" fill="url(#wf-hub)" />
        <text y="5" textAnchor="middle" fill={ART.white} fontSize="13" fontWeight="800" letterSpacing=".8">
          QUAY
        </text>
      </svg>
      <svg
        ref={pointerRef}
        viewBox="-13 -14 26 34"
        aria-hidden="true"
        style={{ position: 'absolute', top: '-3.5%', left: '50%', width: '8%', transform: 'translateX(-50%)', transformOrigin: '50% 0' }}
      >
        <path d="M-13 -10H13L0 18Z" fill="url(#wf-rim)" stroke={rimC} strokeWidth="1" />
        <circle cy="-4" r="5" fill={pal.hubB} stroke={rimA} strokeWidth="1.5" />
      </svg>
      <button
        type="button"
        aria-label={wheelCopy.tapWheel}
        onClick={onPress}
        style={{ ...FILL, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', cursor: 'pointer' }}
      />
    </div>
  );
}

/** Hình lớn trên thẻ trúng cho giải không phải quà hiện vật: đồng tiền, cỏ bốn lá, vé hoặc +1 trong vòng tròn viền màu. */
export function PrizeMedallion({ type }: { type: WheelPrizeType }) {
  return (
    <svg viewBox="-26 -26 52 52" aria-hidden="true" className="mx-auto mb-3 block h-24 w-24">
      <PrizeGlyph type={type} r={24} id="wf-medal" />
    </svg>
  );
}
