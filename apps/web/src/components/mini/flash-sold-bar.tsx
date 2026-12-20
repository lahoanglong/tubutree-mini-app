'use client';

// Nguồn: apps/miniapp/src/components/ui/flash-sold-bar.tsx
import { flashSoldText } from '@tubutree/app-core/commerce/flash-sold';
import { useEffect, useState } from 'react';

export interface FlashSoldBarProps {
  /** Phần trăm suất đã bán, 0–100; số rác coi như chưa bán. */
  soldPct: number;
  soldOut?: boolean;
  /** Suất còn (`quota - soldCount` công khai, máy chủ đã kẹp theo tồn kho): còn 1–5 thì chữ in đúng số. */
  left?: number;
  /** Màu rãnh. 'flash' (mặc định) là cam nhạt cho thẻ trên nền trắng; 'neutral' cho thanh đặt trên nền cam nhạt (PDP), nơi rãnh cam sẽ chìm mất. */
  track?: 'flash' | 'neutral';
  /** Màu thanh. 'green' cho khối Giờ Xanh Ưu Đãi: rãnh xanh nhạt, phần đã bán xanh lá non, chữ xanh đậm (đạt tương phản trên cả hai). */
  tone?: 'flash' | 'green';
}

/**
 * Thanh % đã bán của Giờ vàng (polish PL-08). Cam trên rãnh chỉ đạt 1,85:1 nên thanh chỉ để trang trí (`aria-hidden`);
 * chữ luôn hiện và mang thông tin ("Vừa mở bán", "Đã bán 68%", "Sắp hết", "Đã bán hết"), a11y B3. Chữ đè lên thanh dùng stone-900
 * (đạt trên cả cam lẫn rãnh). Phần đã bán dựng bằng scaleX để chạy một lần lúc vào màn mà không đo lại bố cục; transition nằm ở CSS (.tubu-flash-fill) để prefers-reduced-motion tắt được.
 */
export function FlashSoldBar({ soldPct, soldOut = false, left, track = 'flash', tone = 'flash' }: FlashSoldBarProps) {
  const green = tone === 'green';
  const ratio = Number.isFinite(soldPct) ? Math.min(1, Math.max(0, soldPct / 100)) : 0;
  // Vẽ 0 ở lần đầu rồi mới lên đúng mức để transition chạy lúc khối hiện ra.
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(true), []);
  return (
    <div data-testid="flash-sold-bar" data-state={soldOut ? 'soldout' : undefined} style={{ position: 'relative', height: 16 }}>
      <div
        data-testid="flash-sold-track"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: 'var(--radius-pill)', background: soldOut || track === 'neutral' ? 'var(--color-track)' : green ? 'var(--color-action-secondary-bg)' : 'var(--color-flash-bg)' }}
      >
        {!soldOut && (
          <div
            data-testid="flash-sold-fill"
            className="tubu-flash-fill"
            style={{
              width: '100%',
              height: '100%',
              borderRadius: 'var(--radius-pill)',
              background: green ? 'var(--color-progress-fill-from)' : 'var(--color-flash-solid-bg)',
              transformOrigin: 'left',
              transform: `scaleX(${shown ? ratio : 0})`,
            }}
          />
        )}
      </div>
      <span
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 8px',
          fontSize: 'var(--type-label-size)',
          fontWeight: 600,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
          color: soldOut ? 'var(--color-text-secondary)' : green ? 'var(--color-action-secondary-fg)' : 'var(--color-flash-solid-fg)',
        }}
      >
        {flashSoldText(soldPct, soldOut, left)}
      </span>
    </div>
  );
}
