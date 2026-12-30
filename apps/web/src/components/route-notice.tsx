'use client';

import { useEffect, useState } from 'react';
import { listenRouteNotice } from '@/lib/route-notice';

const SHOW_MS = 8_000;

export function RouteNotice() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => listenRouteNotice(setText), []);
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setText(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [text]);
  if (!text) return null;
  return (
    <button
      type="button"
      role="status"
      onClick={() => setText(null)}
      className="fixed inset-x-3 bottom-24 z-50 mx-auto min-h-11 max-w-md rounded-card bg-stone-900 px-4 py-3 text-sm text-white shadow-lg"
    >
      {text}
    </button>
  );
}
