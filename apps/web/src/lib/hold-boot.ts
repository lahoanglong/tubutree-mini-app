/** Có trên <html> trong lúc JS của trang còn đang tải: CSS (`globals.css`) giữ ảnh tải lười ngoài tầm nhìn nên trình duyệt chưa tải chúng. */
export const HOLD_ATTR = 'data-hold';
/** JS treo (mạng rớt giữa chừng) thì khách vẫn phải thấy ảnh. */
export const HOLD_MAX_MS = 6_000;

/**
 * Script ở <head>. Trình duyệt tải ảnh `loading="lazy"` từ cách khung nhìn hàng nghìn px và cho chúng cùng mức ưu tiên với script `async` của Next, nên trên 4G
 * ảnh của ô thứ ba trở đi và của các slide chưa vuốt tới lấy băng thông của chính đoạn mã làm nút sống. Giữ chúng tới khi React gắn xong (`releaseHeldImages`).
 * Chỉ ở các trang mua hàng, nơi ảnh lớn đầu màn hình là ảnh `eager` (ô danh mục nhỏ thì vẫn chờ): trang như Hoa tươi, Bộ quà có cả hàng ảnh đầu là ảnh tải lười, giữ lại thì khách nhìn ô trống.
 * Không JS thì không có dấu, ảnh tải như thường. `load` là lối nhả khi JS của trang hỏng: ảnh tải lười không chặn sự kiện đó.
 */
export function holdBootScript(): string {
  const attr = JSON.stringify(HOLD_ATTR);
  return (
    `(function(){if(!/^\\/(?:$|(?:san-pham|gio-hang|thanh-toan)(?:\\/|$))/.test(location.pathname))return;var h=document.documentElement;function go(){h.removeAttribute(${attr})}` +
    `h.setAttribute(${attr},'');addEventListener('load',go,{once:true});setTimeout(go,${HOLD_MAX_MS})})()`
  );
}

export function releaseHeldImages(): void {
  document.documentElement.removeAttribute(HOLD_ATTR);
}
