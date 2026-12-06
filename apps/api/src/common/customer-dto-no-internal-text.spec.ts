import { BUYER_RETURN_SELECT } from '../modules/orders/order-returns.service';
import { customerCancelReason } from '../modules/orders/customer-cancel-reason';
import { toRequestDetail, type WasteRequestFull } from '../modules/waste-exchange/customer/waste-request.mapper';
import { WalletService } from '../modules/wallet/wallet.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Hợp đồng chống lọt chữ nội bộ ra DTO khách (P-T-416, mẫu (3) của P-T-C06): mọi cột chữ tự do do admin/nhân viên gõ được đặt
 * thành INTERNAL trong dữ liệu giả, rồi khẳng định chuỗi đó (và SĐT trong nó) không có trong JSON trả cho khách.
 * Ca nào ĐANG lộ ghi `it.failing` kèm số P-T: khi sửa xong test báo "đáng lẽ fail", bỏ `.failing`.
 * Phạm vi: các mapper/dịch vụ khách ĐÃ BIẾT. Chưa phủ: customer-refunds toMyView (không export, cần dựng dịch vụ), loyalty
 * getPointsTransactions (reason là mã máy, client đổi nhãn), ExternalPointsClaim, GiftCard, AccountDeletionRequest (xem tubu-p-t-c06.done.md).
 */
const INTERNAL = 'NỘI BỘ 0900000000';
const leaked = (value: unknown) => JSON.stringify(value).includes('NỘI BỘ') || JSON.stringify(value).includes('0900000000');

describe('hợp đồng DTO khách: không lọt chữ nội bộ', () => {
  describe('đổi/trả (order-returns)', () => {
    it.failing('P-T-C06 F1: BUYER_RETURN_SELECT không chứa adminNote (ghi chú admin đang đi tới khách ở phiếu đã duyệt/từ chối)', () => {
      expect(Object.keys(BUYER_RETURN_SELECT)).not.toContain('adminNote');
    });
    it('BUYER_RETURN_SELECT vẫn ẩn các trường nội bộ đã biết', () => {
      for (const field of ['commissionReversed', 'reviewedBy', 'receivedBy']) expect(Object.keys(BUYER_RETURN_SELECT)).not.toContain(field);
    });
  });

  describe('huỷ đơn (customerCancelReason)', () => {
    const row = (actorType: string, note: string | null) => ({ actorType, note, fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', createdAt: new Date('2026-12-01T00:00:00Z') });
    it.each(['ADMIN', 'SYSTEM', 'PANCAKE'])('ghi chú nội bộ của %s không lọt vào lý do cho khách', (actor) => {
      expect(leaked(customerCancelReason([row(actor, INTERNAL) as never]))).toBe(false);
    });
  });

  describe('đổi rác (waste-request.mapper toRequestDetail)', () => {
    const base = (over: Record<string, unknown>) =>
      ({
        id: 'r1', code: 'TR-ABCDE', userId: 'u1', method: 'MAIL_IN', status: 'REVERSED', pointId: 'wh', orderId: null, carrier: null, trackingCode: null,
        trackingNorm: null, trackingConflict: false, estimatedPoints: 0, estimatedDrops: 0, capDayKey: '2026-12-01', capMonthKey: '2026-12', expiresAt: null,
        inTransitAt: null, receivedAt: null, completedAt: null, closedAt: null, closeReason: null, confirmedByUserId: null, pointsAwarded: 1000, dropsAwarded: null,
        receivedWeightGrams: null, carrierCostVnd: null, rejectionReason: null, rejectionNote: INTERNAL, reversedAt: null, reversedByUserId: null,
        reversalReason: INTERNAL, reversalShortfallPoints: 0, idempotencyKey: 'k', consentAt: new Date(), consentVersion: 'v', createdAt: new Date(), updatedAt: new Date(),
        point: { id: 'wh', kind: 'WAREHOUSE', name: 'Kho', addressLine: 'a', communeName: 'b', provinceName: 'c', phone: null, openingHours: {} },
        order: null, lines: [], ...over,
      }) as unknown as WasteRequestFull;
    it('rejectionNote và reversalReason do nhân viên/admin gõ không có trong DTO khách (REVERSED)', () => {
      expect(leaked(toRequestDetail(base({}), true))).toBe(false);
    });
    it('rejectionNote không có trong DTO khách (REJECTED)', () => {
      expect(leaked(toRequestDetail(base({ status: 'REJECTED', rejectionReason: 'OTHER', reversalReason: null }), true))).toBe(false);
    });
  });

  describe('sao kê Ví (wallet.getTransactions)', () => {
    const run = async (reason: string) => {
      const rows = [{ id: 'w1', delta: -1000, balanceAfter: 0, type: 'PAYOUT_REFUND', refType: 'PAYOUT', refId: 'p1', reason, createdAt: new Date('2026-12-01T00:00:00Z') }];
      const prisma = {
        walletTransaction: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(1) },
      } as unknown as PrismaService;
      return new WalletService(prisma).getTransactions('u1', 1, 20);
    };
    it.failing('P-T-C06 F3: `reason` admin gõ khi từ chối lệnh rút (ghi vào sổ Ví) không đi tới khách', async () => {
      expect(leaked(await run(`Hoàn lệnh rút bị từ chối: ${INTERNAL}`))).toBe(false);
    });
    it('lý do dựng sẵn của hệ thống vẫn đi qua bình thường', async () => {
      expect(JSON.stringify(await run('Thanh toán đơn TB1A2B'))).toContain('Thanh toán đơn TB1A2B');
    });
  });
});
