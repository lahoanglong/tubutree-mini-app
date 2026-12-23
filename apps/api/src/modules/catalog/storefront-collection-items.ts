import type { PrismaService } from '../../prisma/prisma.service';
import { isPartnerOwnedProduct } from '../cart/partner-goods';
import { COLLECTION_ITEM_ORDER, COLLECTION_ORDER } from '../storefront/collection-order';
import { loadPublicVisibility } from '../storefront/public-visibility';
import { publicStorefrontWhere } from '../storefront/storefront-visibility';

/** Giá trị `collection` nghĩa là mọi bộ sưu tập của gian hàng. */
export const ALL_COLLECTIONS = 'all';

type Config = Parameters<typeof loadPublicVisibility>[0];
const NO_CONFIG = { get: async (_key: string, fallback?: unknown) => fallback } as unknown as Config;

/**
 * Món đang bày ở một bộ sưu tập (hoặc mọi bộ) của gian hàng KHÁCH THẤY ĐƯỢC: mã sản phẩm → phân loại chủ ghim, theo thứ tự bày, sản phẩm có ở nhiều chỗ
 * thì lần đầu thắng. Gian hàng ẩn, chưa đăng hoặc bộ của gian hàng khác thì rỗng. Chưa xét sản phẩm còn bán hay không: nơi gọi lọc bằng điều kiện công
 * khai của catalog.
 */
export async function loadCollectionItems(
  prisma: Pick<PrismaService, 'storefront' | 'storefrontCollection'>,
  config: Config | undefined,
  storefrontRef: string,
  collection: string,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const visible = publicStorefrontWhere(await loadPublicVisibility(config ?? NO_CONFIG));
  const sf = await prisma.storefront.findFirst({ where: { AND: [visible, { OR: [{ id: storefrontRef }, { slug: storefrontRef }] }] }, select: { id: true } });
  if (!sf) return out;
  const cols = await prisma.storefrontCollection.findMany({
    where: { storefrontId: sf.id, ...(collection === ALL_COLLECTIONS ? {} : { id: collection }) },
    orderBy: COLLECTION_ORDER,
    select: {
      kind: true,
      items: { where: { isHidden: false }, orderBy: COLLECTION_ITEM_ORDER, select: { productId: true, variationId: true, product: { select: { storefrontId: true } } } },
    },
  });
  for (const c of cols) {
    for (const it of c.items) {
      // Hàng của gian hàng đối tác không được giảm combo nên không hiện trong combo (cùng luật với `getPublicBySlug`).
      if (out.has(it.productId) || (c.kind === 'COMBO' && isPartnerOwnedProduct(it.product))) continue;
      out.set(it.productId, it.variationId);
    }
  }
  return out;
}
