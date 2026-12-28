import type { ProductCard } from '../api/catalog';
import { errorStatus } from '../api/error-status';
import { vnd } from '../commerce/money';
import { parseNetAmount, roundUnitPrice } from '../commerce/unit-price';
import type { HttpClient } from '../http';
import { fillBootCopy } from '../shop-copy-boot';
import { shelf } from './shelves';

/** Từ khoá của trang danh sách mà "Xem tất cả" mở: cùng tập món với kệ. */
export const REFILL_SHELF_SEARCH = 'refill';

/** Nằm dưới tiền tố `products` để "kéo làm mới" Trang chủ làm mới luôn kệ này. */
export const refillShelfQuery = (http: HttpClient) => ({
  queryKey: ['products', 'refill-shelf'] as const,
  queryFn: async (): Promise<ProductCard[]> => {
    try {
      return (await http.get<{ items: ProductCard[] }>('/products/refill-shelf')).items ?? [];
    } catch (e) {
      // API chưa lên đường này thì coi như không có kệ.
      if (errorStatus(e) === 404) return [];
      throw e;
    }
  },
});

/** Món kệ vẽ (máy chủ đã xếp): đủ sàn món CÒN HÀNG mới hiện, rồi cắt trần. */
export function refillShelfItems(items: readonly ProductCard[] | undefined): ProductCard[] {
  const spec = shelf('home.refill');
  const all = items ?? [];
  return all.filter((p) => p.inStock !== false).length < spec.minItems ? [] : all.slice(0, spec.maxItems);
}

/** "≈ 99.000đ / lít" theo lượng ghi trong tên; `undefined` khi không đọc chắc được thể tích. */
export function perLitreNote(name: string, price: number): string | undefined {
  const amount = parseNetAmount('', name);
  if (amount?.unit !== 'ml' || !(price > 0)) return undefined;
  return fillBootCopy('shelf.perLitre', { price: vnd(roundUnitPrice((price / amount.qty) * 1000)) });
}
