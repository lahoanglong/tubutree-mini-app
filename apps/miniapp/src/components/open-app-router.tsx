import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { events, EventName } from 'zmp-sdk/apis';
import { trackAppOpened } from '../services/analytics';
import { applyLaunchParams } from '../store/web-handoff';
import { restartSessionFrom } from '../utils/entry-source';

/** Zalo trả đường dẫn đầy đủ gồm tiền tố `/zapps/<appId>`; router của app đã có basename đó nên phải bỏ đi. */
export function routerPathFromOpenApp(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/')) return null;
  const stripped = trimmed.replace(/^\/zapps\/[^/?#]+/, '');
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

/**
 * App đang chạy nền mà khách quét thẻ hay bấm link lần nữa: Zalo không nạp lại trang mà chỉ phát OpenApp kèm đường dẫn mới,
 * nên phải tự chuyển màn. Phải nằm trong `<ZMPRouter>`.
 */
export function OpenAppRouter() {
  const navigate = useNavigate();
  useEffect(() => {
    const onOpen = (data?: { path?: unknown }) => {
      const to = routerPathFromOpenApp(data?.path);
      if (!to) return;
      const q = to.indexOf('?');
      const params = new URLSearchParams(q >= 0 ? to.slice(q + 1).split('#')[0] : '');
      // Từ web sang (`via`) là một lượt mở mới: nguồn, mã giới thiệu và giỏ của link phải theo khách như khi app mở từ đầu.
      if (params.has('via')) {
        restartSessionFrom(params);
        applyLaunchParams();
        trackAppOpened();
      }
      navigate(to);
    };
    try {
      events.on(EventName.OpenApp, onOpen);
    } catch {
      return undefined;
    }
    return () => {
      try {
        events.off(EventName.OpenApp, onOpen);
      } catch {
        /* ngoài Zalo: không có gì để gỡ */
      }
    };
  }, [navigate]);
  return null;
}
