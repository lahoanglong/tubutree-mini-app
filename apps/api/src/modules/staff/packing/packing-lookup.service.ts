import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { variationLabel } from '@tubutree/shared-types';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { normalizeTrackingCode } from '../../external-points/external-order.mapper';

import { PACKING_PHOTOS_ENABLED_KEY } from '../../system-config/packing-photos';
import { isDealerAwaitingStock } from '../../dealer/dealer-awaiting-stock';
import { GIFT_NAME_MAX, pancakePaymentState, sanitizeCustomerText } from '../../integrations/pancake/pancake-order-body';
import { isGiftLine, pickExclusionReason } from '../../orders/pick-list';

export interface PackingItem {
  name: string;
  /** null khi đơn chỉ có một loại (tên phân loại trùng tên món). */
  variant: string | null;
  quantity: number;
  gift: boolean;
}

export type PackingLookupResult =
  | { result: 'UNMATCHED' }
  | {
      result: 'MATCHED';
      kind: 'ORDER' | 'EXTERNAL_ORDER';
      code: string;
      channel: string | null;
      status: string;
      itemCount: number | null;
      pancakeOrderId: string | null;
      /** Món cần bỏ vào gói, gồm cả quà. null = đơn sàn, chỉ biết số dòng hàng. */
      items: PackingItem[] | null;
      /** Bấm "Đã đóng gói" được ngay; cùng luật với hàng đợi `to_pack` (ORDER_TO_PACK_WHERE). */
      canPack: boolean;
      /** Vì sao không đóng gói; null khi đóng gói được, đã đóng gói rồi, hoặc đơn sàn. */
      blockReason: string | null;
    };

const UNMATCHED: PackingLookupResult = { result: 'UNMATCHED' };
const MAX_CODE_LENGTH = 64;

/**
 * Tra mã vừa quét ở bàn đóng gói (TB-25). CHỈ ĐỌC, và chỉ trả loại/mã/kênh/trạng thái/món/số lượng: không SĐT, địa chỉ, người nhận.
 * Nút "Đã đóng gói" của màn này đổi trạng thái qua `PUT /admin/orders/:id/status`, không có đường ghi riêng ở đây.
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
    const raw = rawCode.trim();
    if (!raw || raw.length > MAX_CODE_LENGTH) return UNMATCHED;
    const normalized = normalizeTrackingCode(raw);
    const orderCodes = [...new Set([raw, raw.toUpperCase(), ...(normalized ? [normalized] : [])])];

    const byCode = await this.prisma.order.findFirst({
      where: { code: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byCode) return this.fromOrder(byCode);
    const byPancake = await this.prisma.order.findFirst({
      where: { pancakeOrderId: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byPancake) return this.fromOrder(byPancake);

    // Đơn web có mã vận đơn của hãng ghi ở shippingCode (không có dòng ExternalOrder): nhãn hãng dán trên đơn web cũng tra ra đơn web.
    const byShipping = await this.prisma.order.findFirst({
      where: { shippingCode: { in: orderCodes } },
      select: ORDER_SELECT,
    });
    if (byShipping) return this.fromOrder(byShipping);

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
      select: { pancakeOrderId: true, source: true, channel: true, status: true, trackingCode: true, marketplaceOrderSn: true, lastPayload: true },
    });
    if (!external) return UNMATCHED;
    return {
      result: 'MATCHED',
      kind: 'EXTERNAL_ORDER',
      code: external.trackingCode ?? external.marketplaceOrderSn ?? external.pancakeOrderId,
      channel: external.channel ?? external.source,
      status: external.status,
      itemCount: payloadItemCount(external.lastPayload),
      pancakeOrderId: external.pancakeOrderId,
      items: null,
      canPack: false,
      blockReason: null,
    };
  }

  private async fromOrder(o: PackingOrder): Promise<PackingLookupResult> {
    // Quà đổi điểm gắn vào đơn không phải dòng đơn, nhưng kho phải bỏ vào cùng gói.
    const redeemed = await this.prisma.wasteGiftRedemption.findMany({ where: { attachedOrderId: o.id }, orderBy: { id: 'asc' }, select: { giftName: true } });
    const blockReason = packBlockReason(o);
    return {
      result: 'MATCHED',
      kind: 'ORDER',
      code: o.code,
      channel: o.source,
      status: o.status,
      itemCount: o.items.length,
      pancakeOrderId: o.pancakeOrderId,
      items: [
        ...o.items.map((i) => ({ name: i.productName, variant: variationLabel(i.variationName, 1, i.productName), quantity: i.quantity, gift: isGiftLine(i) })),
        ...redeemed.map((g) => ({ name: sanitizeCustomerText(g.giftName, GIFT_NAME_MAX) ?? 'Quà đổi điểm', variant: null, quantity: 1, gift: true })),
      ],
      canPack: o.status === 'CONFIRMED' && blockReason === null,
      blockReason,
    };
  }
}

const ORDER_SELECT = {
  id: true,
  code: true,
  status: true,
  source: true,
  pancakeOrderId: true,
  type: true,
  fulfiller: true,
  isTest: true,
  paymentMethod: true,
  paymentStatus: true,
  items: {
    orderBy: { id: 'asc' },
    select: { productName: true, variationName: true, unitPrice: true, quantity: true, isGift: true, backorderedQty: true },
  },
} as const satisfies Prisma.OrderSelect;

type PackingOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

/** Luật của phiếu soạn hàng (đơn huỷ, đã rời kho, chờ tiền, gian hàng tự giao) cộng hai ca phiếu không tách: đã hoàn tiền và đại lý thiếu hàng. */
function packBlockReason(o: PackingOrder): string | null {
  const payment = pancakePaymentState(o, o.type === 'DEALER');
  const open = o.status === 'CONFIRMED' && o.fulfiller !== 'MERCHANT';
  if (open && o.paymentStatus === 'REFUNDED' && (payment === 'AWAITING_TRANSFER' || payment === 'AWAITING_GATEWAY')) return `Đơn ${o.code} đã hoàn tiền cho khách: không đóng gói.`;
  if (open && isDealerAwaitingStock(o)) return `Đơn ${o.code} chưa đủ hàng: chờ nhập thêm rồi mới đóng gói.`;
  return pickExclusionReason(o, payment);
}

/** Số dòng hàng của đơn Pancake; không có thì null. Không bao giờ trả cả payload (có SĐT/địa chỉ). */
function payloadItemCount(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const items = (payload as Record<string, unknown>)['items'];
  return Array.isArray(items) ? items.length : null;
}
