'use client';

import { useEffect, useRef, useState } from 'react';

/** Bấm lúc đang khôi phục phiên: chờ tối đa chừng này, bằng nút mua của trang sản phẩm. */
export const SESSION_WAIT_MS = 9_000;

/**
 * Cú chạm lúc chưa biết khách là ai (`ready` = false) không bị nuốt: giữ lại đúng một việc, chạy khi đã biết; quá hạn thì bỏ và gọi `giveUp` để nói với khách.
 * `queued` để nút báo bận trong lúc chờ. Chạm thêm trong lúc chờ không thêm việc.
 */
export function useAfterSession<T>(ready: boolean, run: (arg: T) => void, giveUp: () => void): { queued: T | null; wait: (arg: T) => void } {
  const held = useRef<{ arg: T } | null>(null);
  const [queued, setQueued] = useState<{ arg: T } | null>(null);
  const latest = useRef({ run, giveUp });
  useEffect(() => {
    latest.current = { run, giveUp };
  });
  useEffect(() => {
    if (!queued) return;
    const release = () => {
      const job = held.current;
      held.current = null;
      setQueued(null);
      return job;
    };
    if (ready) {
      const job = release();
      if (job) latest.current.run(job.arg);
      return;
    }
    const timer = setTimeout(() => {
      if (release()) latest.current.giveUp();
    }, SESSION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [queued, ready]);
  return {
    queued: queued ? queued.arg : null,
    wait: (arg) => {
      if (held.current) return;
      held.current = { arg };
      setQueued(held.current);
    },
  };
}
