import { VIEWED_PICKS_TAKE, type ShopZone } from '@tubutree/shared-types';

/** Cờ của "Gợi ý theo món vừa xem" (API `GET /products/viewed-picks` và dải Đã xem gần đây cho khách mới ở Trang chủ). Tắt: API trả mảng rỗng. */
export const HOME_PERSONAL_FEED_ENABLED_KEY = 'home.personal_feed_enabled';

/** Tổng số ứng viên tối đa nạp từ DB (chỉ cột xếp hạng), chia đều cho từng nhóm danh mục của món đã xem; đủ dư để chia 10 chỗ cho ba khu. */
export const VIEWED_PICKS_POOL = 120;

/** Một món khách đã xem, theo thứ tự mới nhất trước. */
export interface ViewedPickSeen {
  zone: ShopZone;
  categoryIds: readonly string[];
}

export interface ViewedPickCandidate {
  id: string;
  zone: ShopZone;
  categoryIds: readonly string[];
  sold: number;
  inStock: boolean;
}

/** Chuỗi `slugs` của query → slug sạch, không lặp, giữ thứ tự (mới nhất trước), tối đa `max`. */
export function normalizeViewedSlugs(raw: string | undefined, max: number): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const s of raw.split(',')) {
    const slug = s.trim();
    if (slug === '' || out.includes(slug)) continue;
    out.push(slug);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Xếp gợi ý từ các món vừa xem. Món xem thứ i (0 = mới nhất) nặng 1/(i+1) cho danh mục và khu của nó. Món hết hàng bị bỏ. Trong mỗi khu: tổng độ nặng
 * các danh mục trùng với món đã xem, rồi bán chạy, hoà thì id (kết quả không phụ thuộc thứ tự đầu vào). Chỗ được chia giữa các khu theo phương pháp
 * Sainte-Laguë (chia 1, 3, 5…) trên độ nặng khu: xem 2 hoa + 1 thực phẩm thì hoa được nhiều chỗ hơn nhưng thực phẩm có mặt ngay hàng đầu (D'Hondt dồn
 * gần hết chỗ cho khu lớn: 5 hoa : 1 thực phẩm trên 6 ô). Khu khách chưa xem có độ nặng 0,
 * chỉ lấp chỗ khi các khu kia đã hết ứng viên. Trả id, không lặp, tối đa `take`.
 */
export function rankViewedPicks(viewed: readonly ViewedPickSeen[], candidates: readonly ViewedPickCandidate[], take: number = VIEWED_PICKS_TAKE): string[] {
  if (viewed.length === 0 || candidates.length === 0 || take <= 0) return [];
  const catWeight = new Map<string, number>();
  const zoneWeight = new Map<ShopZone, number>();
  const zoneOrder: ShopZone[] = [];
  viewed.forEach((v, i) => {
    const w = 1 / (i + 1);
    for (const c of new Set(v.categoryIds)) catWeight.set(c, (catWeight.get(c) ?? 0) + w);
    if (!zoneWeight.has(v.zone)) zoneOrder.push(v.zone);
    zoneWeight.set(v.zone, (zoneWeight.get(v.zone) ?? 0) + w);
  });

  const affinity = (c: ViewedPickCandidate) => [...new Set(c.categoryIds)].reduce((sum, id) => sum + (catWeight.get(id) ?? 0), 0);
  const queues = new Map<ShopZone, { id: string; aff: number; sold: number }[]>();
  const seenIds = new Set<string>();
  for (const c of candidates) {
    // Hết hàng không vào: lưới Gợi ý chỉ 6 ô, một ô hết hàng ở đầu đẩy món mua được ra ngoài.
    if (!c.inStock || seenIds.has(c.id)) continue;
    seenIds.add(c.id);
    if (!queues.has(c.zone)) {
      queues.set(c.zone, []);
      if (!zoneWeight.has(c.zone)) zoneOrder.push(c.zone);
    }
    queues.get(c.zone)!.push({ id: c.id, aff: affinity(c), sold: c.sold });
  }
  for (const q of queues.values()) q.sort((a, b) => b.aff - a.aff || b.sold - a.sold || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Khu chưa xem xếp sau mọi khu đã xem, theo tên để kết quả xác định.
  const unseen = zoneOrder.filter((z) => !zoneWeight.has(z)).sort();
  const order = [...zoneOrder.filter((z) => zoneWeight.has(z)), ...unseen];

  const out: string[] = [];
  const taken = new Map<ShopZone, number>();
  while (out.length < take) {
    let best: ShopZone | null = null;
    let bestScore = -1;
    for (const z of order) {
      const q = queues.get(z);
      if (!q || (taken.get(z) ?? 0) >= q.length) continue;
      const score = (zoneWeight.get(z) ?? 0) / (2 * (taken.get(z) ?? 0) + 1);
      if (score > bestScore) {
        best = z;
        bestScore = score;
      }
    }
    if (best === null) break;
    const n = taken.get(best) ?? 0;
    out.push(queues.get(best)![n]!.id);
    taken.set(best, n + 1);
  }
  return out;
}
