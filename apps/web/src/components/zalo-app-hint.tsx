'use client';

import { useEffect, useState } from 'react';
import type { ZaloOpenVia } from '@tubutree/shared-types';
import { SHOP_COPY } from '@tubutree/app-core/shop-copy';
import { copyText } from '@/lib/copy-text';
import { ui } from '@/lib/guest-ui';
import { currentZaloOpenVia, isEmbeddedBrowser } from '@/lib/zalo-app-button';

/** null ở lần dựng đầu (máy chủ không biết trình duyệt của khách nên HTML đầu phải giống nhau). */
export function useZaloOpenVia(): ZaloOpenVia | null {
  const [via, setVia] = useState<ZaloOpenVia | null>(null);
  useEffect(() => setVia(currentZaloOpenVia()), []);
  return via;
}

const browserOfPhone = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) ? 'Safari' : 'Chrome');

/** Lời chỉ dẫn dưới nút Zalo: trang của Zalo không tự mở app, khách phải bấm thêm một nút ở đó. `retry`: khách vừa thử mà chưa xong. */
export function ZaloAppHint({ via, retry = false, privateNote = false }: { via: ZaloOpenVia | null; retry?: boolean; privateNote?: boolean }) {
  if (via === 'zalo') return <p className="text-xs text-stone-600">Ở trang Zalo, bạn bấm “Cho phép” một lần rồi chờ vài giây.</p>;
  if (via !== 'app') return null;
  return (
    <p className="text-xs text-stone-600">
      Ở trang Zalo, bấm “Đăng nhập qua ứng dụng Zalo” để mở app.
      {retry && ` Không thấy nút đó? Bạn tắt chế độ ẩn danh hoặc mở bằng ${browserOfPhone()}.`}
      {privateNote && !retry && ` ${SHOP_COPY['login.zaloPrivate']}`}
    </p>
  );
}

/** Trình duyệt mà trang của Zalo không có nút mở app: nói trước và đưa lối ra. `path`: trang cần mở lại; `others`: bên dưới còn cách đăng nhập khác. */
export function ZaloNoAppNotice({ via, path, others = false }: { via: ZaloOpenVia | null; path: string; others?: boolean }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  if (via !== 'no_app') return null;
  const browser = browserOfPhone();
  return (
    <div data-testid="zalo-no-app" className="flex w-full flex-col gap-2 rounded-card bg-info-bg p-3 text-left text-sm text-info-fg">
      <p className="font-medium">
        Trình duyệt này không mở được app Zalo. Bạn mở trang này bằng {browser} để đăng nhập Zalo{others && ', hoặc dùng cách khác bên dưới'}.
      </p>
      {isEmbeddedBrowser(navigator.userAgent) && <p>Bấm dấu ⋯ ở góc màn hình rồi chọn mở bằng trình duyệt.</p>}
      <button type="button" onClick={() => void copyText(`${window.location.origin}${path}`).then(setCopied)} className={`${ui.btnSecondary} self-start`}>
        Chép liên kết
      </button>
      <p role="status" className="empty:hidden">
        {copied === true && `Đã chép. Bạn dán vào ${browser} nhé.`}
        {copied === false && `Chưa chép được. Bạn mở ${browser} rồi vào ${window.location.host}.`}
      </p>
    </div>
  );
}
