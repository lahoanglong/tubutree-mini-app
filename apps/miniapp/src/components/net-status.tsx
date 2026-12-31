import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useSnackbar } from 'zmp-ui';
import { vi } from '../i18n/vi';
import { getNetActivity, isOffline, markTap, subscribeNetActivity } from '../services/net-activity';

const TAP_EVENTS = ['click', 'submit', 'popstate'];

/**
 * Phản hồi mạng chung cho mọi màn: thanh mảnh ở đỉnh khi cú chạm của khách còn chờ mạng, câu "mạng chậm" khi chờ quá 5 giây, câu mất
 * mạng ngay khi máy báo rớt mạng. Dùng hộp thông báo sẵn có nên không thêm lớp nổi nào. Gắn một lần, trong SnackbarProvider.
 */
export function NetStatus() {
  const { busy, slow } = useSyncExternalStore(subscribeNetActivity, getNetActivity, getNetActivity);
  const { openSnackbar } = useSnackbar();
  // `useSnackbar` trả hàm mới mỗi lần vẽ: giữ qua ref để effect không gắn lại.
  const say = useRef(openSnackbar);
  say.current = openSnackbar;

  useEffect(() => {
    TAP_EVENTS.forEach((e) => window.addEventListener(e, markTap, true));
    // Không kèm "Thử lại": màn nào tải hỏng đã có nút đó, và có mạng lại thì react-query tự tải phần đang lỗi.
    const sayOffline = () => say.current({ text: vi.errors.offlineShort, type: 'warning', duration: 6000 });
    window.addEventListener('offline', sayOffline);
    if (isOffline()) sayOffline();
    return () => {
      TAP_EVENTS.forEach((e) => window.removeEventListener(e, markTap, true));
      window.removeEventListener('offline', sayOffline);
    };
  }, []);

  useEffect(() => {
    if (slow && !isOffline()) say.current({ text: vi.errors.slow, type: 'info', duration: 2500 });
  }, [slow]);

  return busy ? <div className="tubu-net-bar" data-testid="net-bar" aria-hidden /> : null;
}
