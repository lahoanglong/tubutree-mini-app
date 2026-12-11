import type { JwtPayload } from '@tubutree/shared-types';
import { ZONE_STOREFRONTS_KEY, zoneIdsOfZone } from './zone-storefronts';

/**
 * Thử nghiệm nội bộ khu Thực phẩm và Hoa: khi khu chưa mở công khai, chỉ ADMIN hoặc tài khoản test có tên trong danh sách
 * xem và đặt thử được hàng của khu. Khách thường không có đường nào tới: không có thẻ, không có sản phẩm, đường API trả 404.
 *
 * Cờ tắt (mặc định) hoặc không phải boolean true thì không ai được xem. Danh sách hỏng đọc như rỗng (chỉ ADMIN còn xem được).
 */
export const ZONE_INTERNAL_PREVIEW_KEY = 'zones.internal_preview_enabled';
export const ZONE_INTERNAL_PREVIEW_USERS_KEY = 'zones.internal_preview_user_ids';
const MAX_TEST_USERS = 50;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const INTERNAL_PREVIEW_ZONES = ['food', 'flower'] as const;
export type InternalPreviewZone = (typeof INTERNAL_PREVIEW_ZONES)[number];

export const isInternalPreviewZone = (v: unknown): v is InternalPreviewZone => typeof v === 'string' && (INTERNAL_PREVIEW_ZONES as readonly string[]).includes(v);

export const ZONE_INTERNAL_PREVIEW_RULES: Record<string, (value: unknown) => string | null> = {
  [ZONE_INTERNAL_PREVIEW_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [ZONE_INTERNAL_PREVIEW_USERS_KEY]: (value) => {
    if (!Array.isArray(value) || value.length > MAX_TEST_USERS) return `phải là danh sách tối đa ${MAX_TEST_USERS} mã tài khoản test`;
    return value.every((v) => typeof v === 'string' && USER_ID.test(v)) ? null : 'mỗi mã tài khoản là chữ, số, gạch, tối đa 64 ký tự';
  },
};

type Config = { get<T>(key: string, fallback?: T): Promise<T> };
type Viewer = Pick<JwtPayload, 'sub' | 'role'> | null | undefined;

/** Người xem này có được thấy khu thử nghiệm nội bộ không. Không có người xem (khách vãng lai) luôn là false. */
export async function canSeeInternalPreview(config: Config | undefined, viewer: Viewer): Promise<boolean> {
  if (!config || !viewer?.sub) return false;
  if ((await config.get<unknown>(ZONE_INTERNAL_PREVIEW_KEY, false)) !== true) return false;
  if (viewer.role === 'ADMIN') return true;
  const list = await config.get<unknown>(ZONE_INTERNAL_PREVIEW_USERS_KEY, []);
  return Array.isArray(list) && list.length <= MAX_TEST_USERS && list.includes(viewer.sub);
}

/** Mã gian hàng của một khu, đọc từ `catalog.zone_storefronts` (chỉ food và flower). Cấu hình hỏng là rỗng. */
export async function internalPreviewStorefrontIds(config: Config, zone: InternalPreviewZone): Promise<string[]> {
  return zoneIdsOfZone(await config.get<unknown>(ZONE_STOREFRONTS_KEY, {}), zone);
}

export type InternalPreviewStatus = { eligible: boolean; zones: InternalPreviewZone[] };
