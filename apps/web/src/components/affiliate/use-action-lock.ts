import { useCallback, useRef, useState } from 'react';

/**
 * Một việc chia sẻ/sao chép chạy tại một thời điểm: bấm thêm lúc đang chạy bị bỏ qua, khỏi gọi lặp hộp chia sẻ
 * hay clipboard. Ref chặn hai cú bấm sát nhau trước khi state kịp vẽ lại; `active` là loại việc đang chạy để nút
 * đúng loại báo bận. Nút báo khoá bằng `aria-disabled`, không dùng `disabled` thật: nút đang giữ focus mà
 * `disabled` thì Chromium thả focus về body.
 */
export function useActionLock() {
  const lockRef = useRef(false);
  const [active, setActive] = useState<string | null>(null);
  const run = useCallback(async (kind: string, task: () => Promise<unknown>) => {
    if (lockRef.current) return;
    lockRef.current = true;
    setActive(kind);
    try {
      await task();
    } finally {
      lockRef.current = false;
      setActive(null);
    }
  }, []);
  return { busy: active !== null, active, run };
}
