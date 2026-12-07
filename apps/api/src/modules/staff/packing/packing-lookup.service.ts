import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { normalizeTrackingCode } from '../../external-points/external-order.mapper';

import { PACKING_PHOTOS_ENABLED_KEY } from '../../system-config/packing-photos';

export type MatchedPackingLookup = {
      result: 'MATCHED';
      kind: 'ORDER' | 'EXTERNAL_ORDER';
      code: string;
      channel: string | null;
      status: string;
      itemCount: number | null;
      pancakeOrderId: string | null;
    };
export type PackingLookupResult = { result: 'UNMATCHED' } | MatchedPackingLookup;

const MAX_CODE_LENGTH = 64;

/**
 * Tra mã vừa quét ở bàn đóng gói (TB-25). CHỈ ĐỌC, và chỉ trả loại/mã/kênh/trạng thái/số dòng: không SĐT, địa chỉ, người nhận.
 * Cờ `packing.photos_enabled` tắt (mặc định) thì route như chưa có (404).
 */
@Injectable()
export class PackingLookupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async enabled(): Promise<boolean> {
    return (await this.config.get<unknown>(PACKING_PHOTOS_ENABLED_KEY, false)) === true;
  }

  async lookup(rawCode: string): Promise<PackingLookupResult> {
    if (!(await this.enabled())) throw new NotFoundException();
    return (await this.resolve(rawCode))?.match ?? { result: 'UNMATCHED' };
  }

  /**
   * Tìm đơn theo mã quét, KHÔNG kiểm cờ (nơi gọi tự kiểm). Trả thêm `id` nội bộ (Order.id hoặc ExternalOrder.id) cho ảnh đóng gói; `id` không bao giờ ra khỏi API.
   */
  async resolve(rawCode: string): Promise<{ id: string; match: MatchedPackingLookup } | null> {
    const raw = rawCode.trim();
    if (!raw || raw.length > MAX_CODE_LENGTH) return null;
    const normalized = normalizeTrackingCode(raw);
    const orderCodes = [...new Set([raw, raw.toUpperCase(), ...(normalized ? [normalized] : [])])];

    const byCode = await this.prisma.order.findFirst({
      where: { code: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byCode) return { id: byCode.id, match: fromOrder(byCode) };
    const byPancake = await this.prisma.order.findFirst({
      where: { pancakeOrderId: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byPancake) return { id: byPancake.id, match: fromOrder(byPancake) };

    // Đơn web có mã vận đơn của hãng ghi ở shippingCode (không có dòng ExternalOrder): nhãn hãng dán trên đơn web cũng tra ra đơn web.
    const byShipping = await this.prisma.order.findFirst({
      where: { shippingCode: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byShipping) return { id: byShipping.id, match: fromOrder(byShipping) };

    const externalKeys = normalized ? [...new Set([normalized, raw])] : [raw];
    const external = await this.prisma.externalOrder.findFirst({
      where: {
        OR: [
          { trackingCodes: { hasSome: externalKeys } },
          { trackingCode: { in: externalKeys } },
          { marketplaceOrderSn: { in: externalKeys } },
          { pancakeOrderId: { in: externalKeys } },
        ],
      },
      // Cùng thứ tự với external-claim.service (đơn sàn thắng khi một mã khớp nhiều dòng).
      orderBy: [{ source: 'asc' }, { firstSeenAt: 'desc' }],
      select: { id: true, pancakeOrderId: true, source: true, channel: true, status: true, trackingCode: true, marketplaceOrderSn: true, lastPayload: true },
    });
    if (!external) return null;
    return {
      id: external.id,
      match: {
        result: 'MATCHED',
        kind: 'EXTERNAL_ORDER',
        code: external.trackingCode ?? external.marketplaceOrderSn ?? external.pancakeOrderId,
        channel: external.channel ?? external.source,
        status: external.status,
        itemCount: payloadItemCount(external.lastPayload),
        pancakeOrderId: external.pancakeOrderId,
      },
    };
  }
}

const ORDER_SELECT = {
  id: true,
  code: true,
  status: true,
  source: true,
  pancakeOrderId: true,
  _count: { select: { items: true } },
} as const;

function fromOrder(o: { id?: string; code: string; status: string; source: string | null; pancakeOrderId: string | null; _count: { items: number } }): MatchedPackingLookup {
  return {
    result: 'MATCHED',
    kind: 'ORDER',
    code: o.code,
    channel: o.source,
    status: o.status,
    itemCount: o._count.items,
    pancakeOrderId: o.pancakeOrderId,
  };
}

/** Số dòng hàng của đơn Pancake; không có thì null. Không bao giờ trả cả payload (có SĐT/địa chỉ). */
function payloadItemCount(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const items = (payload as Record<string, unknown>)['items'];
  return Array.isArray(items) ? items.length : null;
}
