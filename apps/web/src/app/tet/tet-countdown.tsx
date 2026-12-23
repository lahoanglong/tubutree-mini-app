'use client';

import { useEffect, useState } from 'react';
import { serverNow } from '@tubutree/app-core/server-clock';
import { TET_COPY } from '@/lib/tet-landing-copy';

export interface Remaining {
  d: number;
  h: number;
  m: number;
  s: number;
}

/** Thời gian còn lại tới `endsAtMs`; null khi đã qua mốc hoặc mốc hỏng. */
export function remainingUntil(endsAtMs: number, nowMs: number): Remaining | null {
  if (!Number.isFinite(endsAtMs) || !Number.isFinite(nowMs)) return null;
  const total = Math.floor((endsAtMs - nowMs) / 1000);
  if (total <= 0) return null;
  return { d: Math.floor(total / 86_400), h: Math.floor((total % 86_400) / 3600), m: Math.floor((total % 3600) / 60), s: total % 60 };
}

/**
 * Đếm ngược tới `endsAt`. Lượt vẽ đầu dùng `initialNowMs` (giờ máy chủ lúc dựng HTML) để khớp lượt hydrate; sau đó chạy theo giờ máy mỗi giây.
 * Qua mốc thì ẩn khối (không bao giờ ra số âm). `lead`: câu dẫn, mặc định là hạn ưu đãi.
 */
export function TetCountdown({ endsAt, initialNowMs, lead = TET_COPY.countdownLead }: { endsAt: string; initialNowMs: number; lead?: string }) {
  const endsAtMs = Date.parse(endsAt);
  const [now, setNow] = useState(initialNowMs);
  useEffect(() => {
    setNow(serverNow());
    const id = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = remainingUntil(endsAtMs, now);
  // Qua mốc thì ẩn cả khối (không để dòng "đã kết thúc" nằm mãi trên trang): mốc do admin đặt, trang vẫn còn combo và mã.
  if (!left) return null;
  const cells: [keyof Remaining, number][] = [['d', left.d], ['h', left.h], ['m', left.m], ['s', left.s]];
  return (
    <div data-testid="tet-countdown">
      <p className="text-sm font-medium text-stone-700">{lead}</p>
      <ol className="mt-2 flex gap-2 tabular-nums" aria-label={lead}>
        {cells.map(([k, v]) => (
          <li key={k} className="min-w-14 rounded-control bg-forest-50 px-2 py-2 text-center">
            <span className="block text-xl font-semibold text-forest-800">{String(v).padStart(2, '0')}</span>
            <span className="block text-xs text-stone-700">{TET_COPY.units[k]}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
