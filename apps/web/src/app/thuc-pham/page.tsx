import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { FoodZoneView } from '@/components/food-zone/food-zone-view';
import { getFoodZonePage, getStorefront, type StorefrontItem } from '@/lib/api';

export const revalidate = 300;

/** Khu có hàng trăm món: mỗi trang chỉ dựng 48 thẻ (HTML, DOM và ảnh tải đầu nhỏ lại, LCP nhanh hơn); các món còn lại ở `?trang=N`. */
export const FOOD_PAGE_SIZE = 48;

type Props = { searchParams?: Promise<{ trang?: string | string[] }> };

/** `?trang=` lạ (chữ, âm, 0, mảng) về trang 1; trang vượt số trang có thật được kẹp ở nơi gọi. */
export function parsePage(raw: string | string[] | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

const pageHref = (n: number) => (n <= 1 ? '/thuc-pham' : `/thuc-pham?trang=${n}`);

/** Trang chỉ có khi cờ zones.food_enabled bật: cờ tắt thì không title, không index (trang 404). */
export async function generateMetadata({ searchParams }: Props = {}): Promise<Metadata> {
  if (!(await getFoodZonePage())) return { robots: { index: false, follow: false } };
  const page = parsePage((await searchParams)?.trang);
  return { title: fillWebCopy('foodZone.metaTitle'), description: fillWebCopy('foodZone.metaDescription'), alternates: { canonical: pageHref(page) } };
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
  const zone = await getFoodZonePage();
  if (!zone) notFound();
  const sf = await getStorefront(zone.slug);
  if (!sf) notFound();
  const all = uniqueProducts(sf.collections ?? []);
  const pages = Math.max(1, Math.ceil(all.length / FOOD_PAGE_SIZE));
  const page = Math.min(parsePage((await searchParams)?.trang), pages);
  const products = all.slice((page - 1) * FOOD_PAGE_SIZE, page * FOOD_PAGE_SIZE);
  return (
    <main>
      <FoodZoneView zone={zone} products={products} now={new Date()} />
      {pages > 1 && (
        <nav aria-label="Phân trang" data-zone-pager="" className="flex items-center justify-center gap-4 bg-[var(--fm-cream)] pb-8 text-sm font-semibold text-[var(--fm-leaf)]">
          {page > 1 ? <Link href={pageHref(page - 1)} rel="prev">← Trang trước</Link> : <span aria-hidden className="opacity-40">← Trang trước</span>}
          <span>Trang {page}/{pages}</span>
          {page < pages ? <Link href={pageHref(page + 1)} rel="next">Trang sau →</Link> : <span aria-hidden className="opacity-40">Trang sau →</span>}
        </nav>
      )}
    </main>
  );
}
