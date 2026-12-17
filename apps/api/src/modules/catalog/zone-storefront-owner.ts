import { FLOWER_STOREFRONT_SLUG, type ZoneOwnerState } from '@tubutree/shared-types';
import { merchantStoreUnavailableReason } from '../checkout/checkout-split';
import { ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY } from './zone-storefronts';

export interface ZoneOwnerFacts {
  ordersPausedAt: Date | null;
  owner: { role: string; isBlocked: boolean } | null;
}

export interface ZoneStorefrontRef {
  slug: string;
  zoneName: string;
}

export const ZONE_STOREFRONT_REFS = {
  food: { slug: 'cho-deli', zoneName: 'Thực phẩm' },
  flower: { slug: FLOWER_STOREFRONT_SLUG, zoneName: 'Hoa' },
} as const satisfies Record<'food' | 'flower', ZoneStorefrontRef>;

/** Cờ bật khu → gian hàng của khu đó. */
export const ZONE_FLAG_STOREFRONT: Record<string, ZoneStorefrontRef> = {
  [ZONE_FOOD_ENABLED_KEY]: ZONE_STOREFRONT_REFS.food,
  [ZONE_FLOWER_ENABLED_KEY]: ZONE_STOREFRONT_REFS.flower,
};

/** Chủ có vào được Cổng người bán không: hỏi đúng hàm mà giỏ và checkout dùng; chỉ phân loại lý do để nói rõ việc cần làm. */
export function zoneOwnerState(store: ZoneOwnerFacts): ZoneOwnerState {
  const reason = merchantStoreUnavailableReason(store);
  if (reason === null) return 'ok';
  if (reason === 'STORE_PAUSED') return 'paused';
  if (!store.owner) return 'no_owner';
  return store.owner.isBlocked ? 'owner_blocked' : 'owner_role';
}

export function zoneOwnerProblem(ref: ZoneStorefrontRef, state: ZoneOwnerState): string | null {
  const who = `Gian hàng "${ref.slug}" (khu ${ref.zoneName})`;
  switch (state) {
    case 'ok':
      return null;
    case 'no_owner':
      return `${who} chưa có chủ nên khách không thêm được món nào vào giỏ. Gán một tài khoản Đại lý, Cộng tác viên hoặc Quản trị làm chủ gian hàng trước khi bật khu.`;
    case 'owner_blocked':
      return `${who} có chủ đang bị khoá nên khách không thêm được món nào vào giỏ. Mở khoá chủ gian hàng hoặc gán chủ khác trước khi bật khu.`;
    case 'owner_role':
      return `${who} có chủ không còn là Đại lý, Cộng tác viên hoặc Quản trị nên khách không thêm được món nào vào giỏ. Cấp lại vai cho chủ hoặc gán chủ khác trước khi bật khu.`;
    case 'paused':
      return `${who} đang ở chế độ Tạm nghỉ nhận đơn nên khách không thêm được món nào vào giỏ. Cho chủ gian hàng nhận đơn lại trước khi bật khu.`;
  }
}

export const zoneMissingStorefrontProblem = (ref: ZoneStorefrontRef): string =>
  `Khu ${ref.zoneName} chưa có gian hàng "${ref.slug}" nên khách không mua được. Tạo gian hàng bằng scripts/storefront-pilot-seed.ts trước khi bật khu.`;
