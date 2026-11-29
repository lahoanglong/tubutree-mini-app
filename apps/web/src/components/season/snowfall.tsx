'use client';

import '@tubutree/design-tokens/src/seasonal-christmas.css';
import { useEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ICON_VIEWBOX, SNOWFLAKES, type Flake } from '@tubutree/app-core/seasonal/christmas-art';
import { readSnowOff } from '@tubutree/app-core/seasonal/snow-pref';
import { browserStorage } from '@/lib/recently-viewed';

/**
 * Tuyết Noel toàn app cho các trang `showsSiteSnow`: chỉ lớp tuyết ở dải đỉnh màn hình, không nút nổi (nút ❄️ nổi từng đè thẻ Nhiệm vụ, Kho quà).
 * Bật/tắt bằng nút ❄️ trên thẻ Noel ở Trang chủ hoặc công tắc "Tuyết rơi mùa Noel" ở Cài đặt, nhớ chung một khoá (`snow-pref.ts`). Chunk riêng, chỉ tải khi `theme.seasonal` là Noel (site-snow-gate.tsx).
 * Máy bật giảm chuyển động thì không vẽ gì.
 */
export default function SiteSnow() {
  const reduced = useReducedMotion();
  const [on] = useState(() => !readSnowOff(browserStorage()));
  return on && !reduced ? <SnowfallLayer /> : null;
}

export function XmasIcon({ d }: { d: string }) {
  return (
    <svg className="tubu-xmas-icon" viewBox={ICON_VIEWBOX} aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

export const flakeVars = (f: Flake): CSSProperties => ({ '--x': f.x, '--s': f.size, '--d': f.dur, '--delay': f.delay, '--drift': f.drift, '--o': f.opacity }) as CSSProperties;

/** Lớp tuyết toàn màn (gắn vào body, không chặn chạm): tạm dừng khi tab ẩn; không gắn khi khách tắt ❄️ hay máy bật giảm chuyển động. */
export function SnowfallLayer() {
  const hidden = usePageHidden();
  return createPortal(
    <div className={hidden ? 'tubu-xmas-snow is-paused' : 'tubu-xmas-snow'} data-season="christmas" aria-hidden="true" data-testid="christmas-snow">
      {SNOWFLAKES.map((f, i) => (
        <span key={i} className={f.needle ? 'tubu-xmas-flake is-needle' : 'tubu-xmas-flake'} style={flakeVars(f)} />
      ))}
    </div>,
    document.body,
  );
}

function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return hidden;
}

const REDUCED = '(prefers-reduced-motion: reduce)';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(REDUCED).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(REDUCED);
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}
