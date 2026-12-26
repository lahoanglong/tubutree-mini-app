import type { PrismaClient } from '@prisma/client';
import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';

/** Chuyển khoản trước vào tài khoản Tubu cho đơn chỉ gồm một gian hàng đối tác tự giao. */
export const PARTNER_TRANSFER_ENABLED_KEY = 'checkout.partner_transfer_enabled';
/** Slug gian hàng được nhận chuyển khoản trước. */
export const PARTNER_TRANSFER_SLUGS_KEY = 'checkout.partner_transfer_slugs';
export const DEFAULT_PARTNER_TRANSFER_SLUGS: readonly string[] = [FLOWER_STOREFRONT_SLUG];

/**
 * Gian hàng máy chủ tính được khung giờ giao, tức là đặt được hạn trả tiền sớm hơn giờ giao. Thêm gian hàng khác vào cấu hình khi chưa có cách tính
 * hạn thì khách có thể trả tiền sau giờ giao, nên chỉ nhận slug ở đây (admin-config-rules chặn lúc lưu, `transferPartnersOf` bỏ qua lúc đọc).
 */
export const PARTNER_TRANSFER_SUPPORTED_SLUGS: readonly string[] = [FLOWER_STOREFRONT_SLUG];

const NONE: ReadonlySet<string> = new Set();

interface ShipmentLike {
  fulfiller: { kind: string; storefrontId: string | null };
}

interface Deps {
  config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined;
  prisma: { storefront: Pick<PrismaClient['storefront'], 'findFirst'> };
}

/**
 * Mã các gian hàng của lần đặt được nhận chuyển khoản trước; rỗng khi cờ tắt, đơn có nhiều nơi giao, hoặc gian hàng ngoài danh sách. Đơn không phải
 * một kiện đối tác thì không đọc gì.
 */
export async function transferPartnersOf(shipments: readonly ShipmentLike[], deps: Deps): Promise<ReadonlySet<string>> {
  const only = shipments.length === 1 ? shipments[0]!.fulfiller : null;
  if (!deps.config || only?.kind !== 'MERCHANT' || !only.storefrontId) return NONE;
  if ((await deps.config.get<unknown>(PARTNER_TRANSFER_ENABLED_KEY, false)) !== true) return NONE;
  const raw = await deps.config.get<unknown>(PARTNER_TRANSFER_SLUGS_KEY, DEFAULT_PARTNER_TRANSFER_SLUGS);
  const slugs = Array.isArray(raw) ? PARTNER_TRANSFER_SUPPORTED_SLUGS.filter((s) => raw.includes(s)) : [];
  if (slugs.length === 0) return NONE;
  const found = await deps.prisma.storefront.findFirst({ where: { id: only.storefrontId, slug: { in: slugs } }, select: { id: true } });
  return found ? new Set([found.id]) : NONE;
}

/** Tiệm cần chừng này trước khung giao để làm hoa, tính từ hạn trả tiền khách thấy. */
const PREPARE_MS = 120 * 60_000;
/** Đặt sát khung giao vẫn phải đủ thời gian mở app ngân hàng. */
const MIN_PAY_MS = 30 * 60_000;

/**
 * Hạn trả tiền: hạn chuyển khoản thường, nhưng không muộn hơn 2 giờ trước khung giao (đặt sát khung thì 30 phút kể từ lúc đặt). Đơn hoa phải đặt trước
 * khung giao ít nhất 120 phút, nên kể cả ân hạn 30 phút của cron huỷ, đơn chưa trả bị huỷ trước khung giao ít nhất 60 phút. Trừ đơn có hạn rơi
 * ban đêm (khung giao sáng sớm): hệ thống giữ tới trưa để người trực buổi sáng xử lý khoản khách có thể đã chuyển (orders/night-transfer-hold.ts).
 */
export function partnerTransferDeadline(delivery: { deliveryDate: string; deliverySlot: string }, now: Date, ttlHours: number): Date {
  const slotStart = Date.parse(`${delivery.deliveryDate}T${delivery.deliverySlot.slice(0, 5)}:00+07:00`);
  const bySlot = Math.max(slotStart - PREPARE_MS, now.getTime() + MIN_PAY_MS);
  return new Date(Math.min(now.getTime() + ttlHours * 3_600_000, bySlot));
}
