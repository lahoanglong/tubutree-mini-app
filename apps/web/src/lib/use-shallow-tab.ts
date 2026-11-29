'use client';

import { useCallback, useEffect, useState } from 'react';
import { shallowReplace } from './shallow-url';

/**
 * Tab trong trang ghi vào query (`?tab=`, hoặc `param` khác khi trang mẹ đã dùng `tab`) bằng `replaceState`: mở một trang con rồi lùi về vẫn đúng
 * tab đang xem, không thêm mục lịch sử và không gọi lại máy chủ. Khác `useTabParam` (đọc `useSearchParams`, cần Suspense ở trang dựng tĩnh): hook này
 * đọc URL sau khi gắn, nên HTML máy chủ luôn là tab mặc định và dùng được ở mọi trang. Tab mặc định thì bỏ khỏi URL.
 */
export function useShallowTab<K extends string>(keys: readonly K[], fallback: K, param = 'tab'): [K, (key: K) => void] {
  const [value, setValue] = useState<K>(fallback);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get(param);
    const found = keys.find((k) => k === raw);
    if (found) setValue(found);
    // Chỉ đọc một lần lúc gắn: sau đó state là nguồn, URL đi theo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = useCallback(
    (key: K) => {
      setValue(key);
      const url = new URL(window.location.href);
      if (key === fallback) url.searchParams.delete(param);
      else url.searchParams.set(param, key);
      shallowReplace(`${url.pathname}${url.search}${url.hash}`);
    },
    [fallback, param],
  );
  return [value, set];
}
