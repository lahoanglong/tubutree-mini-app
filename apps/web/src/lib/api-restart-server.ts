import { ServerResponse } from 'node:http';
import { apiJustWentDown } from './api-restart';

/** Slug trong địa chỉ chỉ gồm chữ, số, `-`, `_` (middleware chặn phần còn lại), nên so thẳng với slug mà trang đã gọi API. */
const PRODUCT_PAGE = /^\/san-pham\/([^/?]+)\/?(?:\?|$)/;
/** Chuyến có migration ngừng API khoảng 25 giây. */
const RETRY_AFTER_S = 30;

/**
 * Trang App Router ném lỗi thì Next luôn trả 500, không có cách khai mã khác từ trong trang. Google coi 500 là trang hỏng, còn 503 kèm
 * Retry-After là máy chủ tạm nghỉ và quay lại sau. Chỉ đổi mã khi chính trang món vừa hết trần chờ API: 500 do lỗi mã vẫn là 500.
 * Trả hàm gỡ.
 */
export function answerApiRestartWith503(): () => void {
  const original = ServerResponse.prototype.writeHead;
  ServerResponse.prototype.writeHead = function (this: ServerResponse, status: number, ...rest: unknown[]) {
    const slug = status === 500 && !this.headersSent ? PRODUCT_PAGE.exec(this.req?.url ?? '')?.[1] : undefined;
    if (slug && apiJustWentDown(slug)) {
      this.setHeader('retry-after', String(RETRY_AFTER_S));
      this.setHeader('cache-control', 'no-store');
      status = 503;
    }
    return (original as (...args: unknown[]) => ServerResponse).call(this, status, ...rest);
  } as typeof original;
  return () => {
    ServerResponse.prototype.writeHead = original;
  };
}
