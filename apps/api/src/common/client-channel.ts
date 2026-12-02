import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/**
 * Kênh của request đang chạy, đọc từ header `X-Client-Platform` mà Mini App gắn vào mọi lời gọi (`apps/miniapp/src/services/api.ts`).
 * Web không bao giờ gửi `miniapp`, nên mọi request web (kể cả Next dựng trang ở máy chủ không có header) rơi vào nhánh không lọc.
 *
 * Giữ trong AsyncLocalStorage để các truy vấn sản phẩm ở tầng service lọc theo kênh mà không phải truyền tham số qua hàng chục chữ ký hàm.
 * Ngoài request (cron, script, test dựng service trực tiếp) không có store, coi như web: không lọc gì.
 */
export type ClientChannel = {
  /** Request đến từ Zalo Mini App. */
  miniapp: boolean;
  /** Mini App và cờ `miniapp.hide_restricted_products` bật: ẩn Mỹ phẩm và thực phẩm bảo vệ sức khoẻ. */
  hideRestricted: boolean;
};

const als = new AsyncLocalStorage<ClientChannel>();

export const CLIENT_PLATFORM_HEADER = 'x-client-platform';

export function currentClientChannel(): ClientChannel | undefined {
  return als.getStore();
}

/** Request hiện tại là Mini App và đang ẩn nhóm hàng hạn chế. */
export function hidesRestrictedProducts(): boolean {
  return als.getStore()?.hideRestricted === true;
}

/** Khoá phụ cho cache dùng chung trong RAM: dữ liệu đã lọc cho Mini App không được trả cho web và ngược lại. */
export function channelCacheKey(): 'mini' | 'all' {
  return hidesRestrictedProducts() ? 'mini' : 'all';
}

export function runInClientChannel<T>(channel: ClientChannel, fn: () => T): T {
  return als.run(channel, fn);
}

/**
 * Middleware Express gắn kênh cho request. `readHideFlag` đọc cờ qua SystemConfigService (cache 60 giây); lỗi đọc thì vẫn ẩn,
 * vì để lọt hàng hạn chế lên Mini App đang chờ duyệt tệ hơn ẩn thừa trong lúc DB chập chờn.
 */
export function clientChannelMiddleware(readHideFlag: () => Promise<boolean>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const raw = req.headers[CLIENT_PLATFORM_HEADER];
    const platform = Array.isArray(raw) ? raw[0] : raw;
    if (platform?.trim().toLowerCase() !== 'miniapp') {
      next();
      return;
    }
    readHideFlag()
      .catch(() => true)
      .then((hide) => als.run({ miniapp: true, hideRestricted: hide !== false }, next), next);
  };
}
