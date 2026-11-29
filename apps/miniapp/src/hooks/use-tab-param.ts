import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'zmp-ui';

/**
 * Tab trong trang nằm ở query (`?tab=`, hoặc `param` khác khi trang mẹ đã dùng `tab`): mở một trang con rồi lùi về vẫn đúng tab đang xem, vì trang
 * được dựng lại từ URL chứ không từ state cục bộ. Đổi tab là `replace` (không thêm mục lịch sử), giữ `location.state`; tab mặc định thì bỏ khỏi URL.
 * State cục bộ đổi ngay lúc bấm (không chờ router), và theo lại URL mỗi khi query đổi từ bên ngoài (liên kết sâu, lùi/tiến).
 */
export function useTabParam<K extends string>(keys: readonly K[], fallback: K, param = 'tab'): [K, (key: K) => void] {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const raw = new URLSearchParams(search).get(param);
  const fromUrl = keys.find((k) => k === raw) ?? fallback;
  const [value, setValue] = useState<K>(fromUrl);
  const [seenRaw, setSeenRaw] = useState(raw);
  if (raw !== seenRaw) {
    setSeenRaw(raw);
    setValue(fromUrl);
  }
  const set = useCallback(
    (key: K) => {
      setValue(key);
      const next = new URLSearchParams(search);
      if (key === fallback) next.delete(param);
      else next.set(param, key);
      const qs = next.toString();
      navigate(qs ? `${pathname}?${qs}` : pathname, { replace: true, state });
    },
    [navigate, pathname, search, state, fallback, param],
  );
  return [value, set];
}
