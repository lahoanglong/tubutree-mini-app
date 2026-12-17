import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { foodFilterLabel, isFiltered, parseFoodFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { FoodZoneView } from '@/components/food-zone/food-zone-view';
import { getFoodZonePage, getStorefront, type StorefrontItem } from '@/lib/api';

export const revalidate = 300;

/** Trang chỉ có khi cờ zones.food_enabled bật: cờ tắt thì không title, không index (trang 404). */
type Props = { searchParams?: Promise<SearchParamsLike> };

/** Trang đã lọc (`?nhom=…`) là một lát của danh sách gốc: noindex, giữ follow, canonical về /thuc-pham. */
export async function generateMetadata({ searchParams }: Props = {}): Promise<Metadata> {
  if (!(await getFoodZonePage())) return { robots: { index: false, follow: false } };
  const filter = parseFoodFilter(await searchParams);
  const base = { title: fillWebCopy('foodZone.metaTitle'), description: fillWebCopy('foodZone.metaDescription'), alternates: { canonical: '/thuc-pham' } };
  return isFiltered(filter) ? { ...base, title: `${base.title}: ${foodFilterLabel(filter)}`, robots: { index: false, follow: true } } : base;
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

export default async function FoodZonePage({ searchParams }: Props = {}) {
  const filter = parseFoodFilter(await searchParams);
  const zone = await getFoodZonePage();
  if (!zone) notFound();
  const sf = await getStorefront(zone.slug);
  if (!sf) notFound();
  return (
    <main>
      <FoodZoneView zone={zone} products={uniqueProducts(sf.collections ?? [])} now={new Date()} filter={filter} />
    </main>
  );
}
