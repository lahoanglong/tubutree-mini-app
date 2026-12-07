import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FoodZoneView } from '@/components/food-zone/food-zone-view';
import { getFoodZonePage, getStorefront, type StorefrontItem } from '@/lib/api';

export const revalidate = 300;

const TITLE = 'Thực phẩm tươi, giao bởi Chợ Deli';
const DESCRIPTION = 'Rau củ, thịt cá chọn lọc, đóng gói gọn cho bữa cơm gia đình. Đặt và thanh toán trên Tubu Tree, Chợ Deli giao hàng.';

/** Trang chỉ có khi cờ zones.food_enabled bật: cờ tắt thì không title, không index (trang 404). */
export async function generateMetadata(): Promise<Metadata> {
  if (!(await getFoodZonePage())) return { robots: { index: false, follow: false } };
  return { title: TITLE, description: DESCRIPTION, alternates: { canonical: '/thuc-pham' } };
}

type Product = StorefrontItem['product'];

/** Mọi món của các bộ sưu tập, mỗi sản phẩm một lần (món nằm ở hai bộ sưu tập vẫn một thẻ). */
function uniqueProducts(collections: { items: StorefrontItem[] }[]): Product[] {
  const seen = new Set<string>();
  const out: Product[] = [];
  for (const c of collections) {
    for (const it of c.items) {
      if (it.product.inStock === false || seen.has(it.product.id)) continue;
      seen.add(it.product.id);
      out.push(it.product);
    }
  }
  return out;
}

export default async function FoodZonePage() {
  const zone = await getFoodZonePage();
  if (!zone) notFound();
  const sf = await getStorefront(zone.slug);
  if (!sf) notFound();
  return (
    <main>
      <FoodZoneView zone={zone} products={uniqueProducts(sf.collections ?? [])} now={new Date()} />
    </main>
  );
}
