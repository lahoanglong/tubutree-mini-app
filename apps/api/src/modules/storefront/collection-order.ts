import type { Prisma } from '@prisma/client';

/**
 * Thứ tự bày hàng của gian hàng công khai, dùng chung cho `/storefront/public/:slug` và `/products?storefront=&collection=`: hai nơi lệch nhau thì trang 2
 * của tab Sản phẩm lặp hoặc sót món so với phần đầu dựng sẵn. `id` phá hoà để thứ tự không đổi giữa hai lượt đọc.
 */
export const COLLECTION_ORDER: Prisma.StorefrontCollectionOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }];
export const COLLECTION_ITEM_ORDER: Prisma.StorefrontItemOrderByWithRelationInput[] = [{ isPinned: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }];
