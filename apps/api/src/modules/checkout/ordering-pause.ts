import { ConflictException } from '@nestjs/common';

/**
 * Tạm ngưng nhận đơn do khách tự đặt, chỉ mời nhận tư vấn. Mặc định tắt. Không chặn đơn đã có, đơn nhân viên tạo,
 * đồng bộ Pancake.
 */
export const ORDERING_PAUSED_KEY = 'checkout.ordering_paused';

export const ORDERING_PAUSED_MESSAGE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng. Bạn nhắn Zalo hoặc gọi hotline để được hỗ trợ nhé.';

export async function orderingPaused(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<boolean> {
  return config !== undefined && (await config.get<unknown>(ORDERING_PAUSED_KEY, false)) === true;
}

/** `testerRole` đọc vai trong DB, chỉ gọi khi khoá bật: ADMIN, STAFF đặt thử được. Không truyền thì không ai được qua. */
export async function assertOrderingOpen(
  config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined,
  testerRole?: () => Promise<string | null | undefined>,
): Promise<void> {
  if (await orderingPaused(config)) {
    const role = await testerRole?.();
    if (role === 'ADMIN' || role === 'STAFF') return;
    throw new ConflictException({ statusCode: 409, error: 'Conflict', code: 'ORDERING_PAUSED', message: ORDERING_PAUSED_MESSAGE });
  }
}
