import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CustomerRefundsService } from './customer-refunds.service';
import { COD_HAND_REFUND_NOTE } from './refund-queue';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { ATTENTION_COD_RETURN_UNVERIFIED } from '../integrations/pancake/pancake-attention';

jest.mock('../wallet/wallet-ledger.service', () => ({
  applyWalletDelta: jest.fn().mockResolvedValue({ applied: true, balanceAfter: 0, entryId: 'wtx' }),
}));

const pending = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  orderId: 'o1',
  orderCode: 'TB100',
  kind: 'CANCEL',
  userId: 'u1',
  amount: 114_000,
  method: 'MANUAL_TRANSFER',
  status: 'PENDING',
  bankName: 'Techcombank',
  bankAccountNo: '190312345678',
  bankAccountName: 'NGUYEN VAN A',
  bankRef: null,
  completedAt: null,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  ...over,
});

function setup(row: Record<string, unknown> | null = pending()) {
  const tx = {
    orderCustomerRefund: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    order: { findUnique: jest.fn().mockResolvedValue({ status: 'CANCELLED' }) },
    orderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    orderCustomerRefund: {
      findUnique: jest.fn().mockResolvedValue(row),
      findUniqueOrThrow: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(row ? [row] : []),
    },
    returnRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    payout: { findFirst: jest.fn().mockResolvedValue(null) },
    user: {
      findMany: jest.fn().mockResolvedValue([{ id: 'a1', fullName: 'Admin An', phone: null }]),
      findUnique: jest.fn().mockResolvedValue({ phone: '0900000999' }),
    },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const notifyMock = jest.fn().mockResolvedValue(true);
  // Service gửi tin qua notifySafe; hai tên dùng chung một mock để kiểm theo mã tin.
  const notifications = { notify: notifyMock, notifySafe: notifyMock };
  const service = new CustomerRefundsService(prisma as never, notifications as never);
  return { service, prisma, tx, notifications };
}

describe('CustomerRefundsService.markPaid (D2: admin chuyển khoản tay rồi xác nhận)', () => {
  beforeEach(() => (applyWalletDelta as jest.Mock).mockClear());

  it('bắt buộc mã giao dịch ngân hàng', async () => {
    const { service } = setup();
    await expect(service.markPaid('a1', 'r1', { bankRef: '  ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('khoản của khách chưa có tài khoản nhận → không cho xác nhận khi admin không nhập tài khoản', async () => {
    const { service, prisma } = setup(pending({ bankAccountNo: null, bankName: null, bankAccountName: null }));
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('chưa có tài khoản nhận');
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('xác nhận xong → báo khách kèm số tiền, tài khoản che số và mã giao dịch', async () => {
    const { service, tx, notifications } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1' }));
    await service.markPaid('a1', 'r1', { bankRef: 'FT123' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', method: 'MANUAL_TRANSFER', OR: [{ status: 'PROCESSING', claimedBy: 'a1' }] },
      data: expect.objectContaining({ status: 'COMPLETED', bankRef: 'FT123', completedBy: 'a1' }),
    });
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'REFUND_BANK_COMPLETED', {
      order_code: 'TB100',
      amount: '114.000đ',
      bank: 'Techcombank ••• 5678',
      bank_ref: 'FT123',
    }, undefined, 'order=TB100');
  });

  it('khoản LATE_PAYMENT đang chuyển: ghi chú gõ thêm được NỐI vào adminNote cũ (giữ mã GD tiền vào), không ghi đè', async () => {
    const { service, tx } = setup(pending({ kind: 'LATE_PAYMENT', status: 'PROCESSING', claimedBy: 'a1', adminNote: 'Admin ghi nhận tiền về muộn · Mã GD FT777' }));
    Object.assign(tx, { $queryRaw: jest.fn().mockResolvedValue([]) });
    Object.assign(tx.orderCustomerRefund, { findUnique: jest.fn().mockResolvedValue({ adminNote: 'Admin ghi nhận tiền về muộn · Mã GD FT777' }) });
    await service.markPaid('a1', 'r1', { bankRef: 'FT123', note: 'Đã chuyển lúc 10h' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ adminNote: 'Admin ghi nhận tiền về muộn · Mã GD FT777 · Đã chuyển lúc 10h' }) }),
    );
  });

  it('khoản không phải LATE_PAYMENT: ghi chú gõ vào vẫn là adminNote như trước', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1' }));
    await service.markPaid('a1', 'r1', { bankRef: 'FT123', note: 'Đã chuyển lúc 10h' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ adminNote: 'Đã chuyển lúc 10h' }) }));
  });

  it('khoản chưa khoá bằng "Bắt đầu chuyển khoản" → không cho xác nhận (khách còn đổi sang Ví được)', async () => {
    const { service, prisma, notifications } = setup();
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('Bắt đầu chuyển khoản');
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('RC-01: khoản khách cuối đơn CTV PENDING → phải "Bắt đầu chuyển khoản" trước, không xác nhận thẳng', async () => {
    const { service, prisma, tx } = setup(pending({ kind: 'END_CUSTOMER', userId: null, bankAccountNo: null }));
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('Bắt đầu chuyển khoản');
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('RC-01: khoản khách cuối đơn CTV đã claim bởi chính mình → xác nhận được', async () => {
    const { service, tx } = setup(pending({ kind: 'END_CUSTOMER', userId: null, bankAccountNo: null, status: 'PROCESSING', claimedBy: 'a1' }));
    await service.markPaid('a1', 'r1', { bankRef: 'FT123' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', method: 'MANUAL_TRANSFER', OR: [{ status: 'PROCESSING', claimedBy: 'a1' }] } }),
    );
  });

  it('khoản vừa được xử lý (guard thua) → báo tải lại, không báo khách', async () => {
    const { service, tx, notifications } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1' }));
    tx.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('tải lại');
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('R3-MONEY-4: admin khác người đang chuyển khoản → không xác nhận được, nói rõ ai đang chuyển', async () => {
    const { service, tx, notifications } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1', claimedAt: new Date('2026-10-14T03:05:00Z') }));
    await expect(service.markPaid('a2', 'r1', { bankRef: 'FT999' })).rejects.toThrow(
      'Khoản này đang do Admin An chuyển khoản từ 10:05 14/10/2026',
    );
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('R3-MONEY-4: admin khác chọn "Tiếp quản" kèm lý do → xác nhận được, ghi lịch sử đơn trong cùng tx', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1', claimedAt: new Date('2026-10-14T03:05:00Z') }));
    await service.markPaid('a2', 'r1', { bankRef: 'FT999', takeOver: true, takeOverReason: 'An nghỉ phép, đã kiểm tra sao kê' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', method: 'MANUAL_TRANSFER', OR: [{ status: 'PROCESSING', claimedBy: 'a1' }] } }),
    );
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        actorType: 'ADMIN',
        actorId: 'a2',
        note: expect.stringMatching(/tiếp quản khoản Admin An.*Lý do: An nghỉ phép, đã kiểm tra sao kê · Mã GD FT999/),
      }),
    });
  });
});

describe('CustomerRefundsService.claim (R2-LIFECYCLE-2: "Đang chuyển khoản" khoá nơi nhận)', () => {
  it('khoá khoản PENDING có tài khoản → PROCESSING, ghi ai nhận', async () => {
    const { service, prisma } = setup();
    await service.claim('a1', 'r1');
    expect(prisma.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', method: 'MANUAL_TRANSFER', status: 'PENDING' },
      data: expect.objectContaining({ status: 'PROCESSING', claimedBy: 'a1', claimedAt: expect.any(Date) }),
    });
  });

  it('khách đã chọn Ví trước → báo rõ thời điểm, dặn KHÔNG chuyển khoản', async () => {
    const { service, prisma } = setup();
    prisma.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    prisma.orderCustomerRefund.findUnique
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending({ method: 'WALLET', status: 'COMPLETED', completedAt: new Date('2026-10-14T03:05:00Z') }));
    await expect(service.claim('a1', 'r1')).rejects.toThrow('Khách đã chọn nhận khoản này về Ví Tubu lúc 10:05 14/10/2026');
  });

  it('chưa có tài khoản và admin không nhập → không cho nhận', async () => {
    const { service, prisma } = setup(pending({ bankAccountNo: null }));
    await expect(service.claim('a1', 'r1')).rejects.toThrow('chưa có tài khoản nhận');
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('trả về hàng chờ → PENDING, xoá người nhận', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1' }));
    await service.release('a1', 'r1');
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', method: 'MANUAL_TRANSFER', status: 'PROCESSING', claimedBy: 'a1' },
      data: { status: 'PENDING', claimedBy: null, claimedAt: null },
    });
    expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
  });

  it('R3-MONEY-4: admin khác không trả được khoản người khác đang chuyển về hàng chờ (khách sẽ rút được về Ví)', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1' }));
    await expect(service.release('a2', 'r1')).rejects.toThrow('Chỉ người đó được trả về hàng chờ');
    await expect(service.release('a2', 'r1', { takeOver: true, takeOverReason: ' ' })).rejects.toThrow('Tiếp quản');
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });
});

describe('CustomerRefundsService.chooseDestination (khách chọn nơi nhận khoản chờ)', () => {
  it('admin đang chuyển khoản (PROCESSING) → khách không đổi được sang Ví, nói rõ lý do', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING' }));
    await expect(service.chooseDestination('u1', 'r1', { refundMethod: 'WALLET' })).rejects.toThrow('Tubu đang chuyển khoản');
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });

  beforeEach(() => (applyWalletDelta as jest.Mock).mockClear());

  it('chọn Ví Tubu → đóng khoản và cộng Ví đúng số tiền, khoá theo id khoản', async () => {
    const { service, tx, notifications } = setup(pending({ kind: 'LATE_PAYMENT', bankAccountNo: null }));
    await service.chooseDestination('u1', 'r1', { refundMethod: 'WALLET' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', userId: 'u1', method: 'MANUAL_TRANSFER', status: 'PENDING' },
      data: expect.objectContaining({ method: 'WALLET', status: 'COMPLETED' }),
    });
    expect(applyWalletDelta).toHaveBeenCalledWith(tx, expect.objectContaining({ userId: 'u1', delta: 114_000, refType: 'CUSTOMER_REFUND', refId: 'r1' }));
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'REFUND_WALLET_CREDITED', { order_code: 'TB100', amount: '114.000đ' }, undefined, 'order=TB100');
  });

  it('admin vừa xác nhận đã chuyển (guard thua) → KHÔNG cộng Ví', async () => {
    const { service, tx } = setup();
    tx.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.chooseDestination('u1', 'r1', { refundMethod: 'WALLET' })).rejects.toBeInstanceOf(BadRequestException);
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });

  it('khoản của người khác → 404', async () => {
    const { service } = setup(pending({ userId: 'u2' }));
    await expect(service.chooseDestination('u1', 'r1', { refundMethod: 'WALLET' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('khoản đã hoàn tất → không đổi nơi nhận', async () => {
    const { service } = setup(pending({ status: 'COMPLETED' }));
    await expect(service.chooseDestination('u1', 'r1', { refundMethod: 'BANK' })).rejects.toThrow('đã được xử lý');
  });

  it('chọn ngân hàng → chuẩn hoá và lưu tài khoản, không cộng Ví', async () => {
    const { service, prisma } = setup(pending({ bankAccountNo: null }));
    await service.chooseDestination('u1', 'r1', {
      refundMethod: 'BANK',
      bankName: 'Vietcombank',
      accountNumber: '0071 000.123-456',
      accountName: 'tran thi b',
    });
    expect(prisma.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', userId: 'u1', method: 'MANUAL_TRANSFER', status: 'PENDING' },
      data: { bankName: 'Vietcombank', bankAccountNo: '0071000123456', bankAccountName: 'TRAN THI B' },
    });
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });
});

const unverified = (over: Record<string, unknown> = {}) =>
  pending({
    kind: 'OVERPAYMENT',
    refKey: 'PANCAKE:paid:228000',
    status: 'UNVERIFIED',
    reason: 'CONFIRMED',
    bankName: null,
    bankAccountNo: null,
    bankAccountName: null,
    ...over,
  });

describe('CustomerRefundsService — khoản tiền dư Pancake chờ đối soát (UNVERIFIED)', () => {
  beforeEach(() => (applyWalletDelta as jest.Mock).mockClear());

  it('khách không thấy khoản chờ đối soát / đã bỏ qua ở chi tiết đơn', async () => {
    const { service, prisma } = setup();
    await service.listMine('u1', 'o1');
    expect(prisma.orderCustomerRefund.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', orderId: 'o1', status: { in: ['PENDING', 'PROCESSING', 'COMPLETED'] } } }),
    );
  });

  it.each(['UNVERIFIED', 'DISMISSED'])('khách KHÔNG chọn Ví được cho khoản %s (không cộng Ví, không ghi)', async (status) => {
    const { service, prisma, tx } = setup(unverified({ status }));
    await expect(service.chooseDestination('u1', 'r1', { refundMethod: 'WALLET' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.chooseDestination('u1', 'r1', { refundMethod: 'BANK', bankName: 'ACB', accountNumber: '123456', accountName: 'A' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });

  it('admin không "Bắt đầu chuyển khoản" được khoản chưa đối soát — nói rõ phải xác nhận trước', async () => {
    const { service, prisma } = setup(unverified({ bankAccountNo: '190312345678' }));
    prisma.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.claim('a1', 'r1')).rejects.toThrow('chưa được xác nhận là tiền khách trả dư');
  });

  it('xác nhận đã đối chiếu sao kê → PENDING (khách chọn nơi nhận), ghi lịch sử đơn, báo khách số tiền', async () => {
    const { service, tx, notifications } = setup(unverified());
    await service.verifyOverpayment('a1', 'r1', { note: 'Sao kê VCB 14/10 có 2 lần chuyển' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', kind: 'OVERPAYMENT', status: 'UNVERIFIED' },
      data: { status: 'PENDING', amount: 114_000, adminNote: 'Sao kê VCB 14/10 có 2 lần chuyển' },
    });
    expect(tx.orderCustomerRefund.createMany).not.toHaveBeenCalled();
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        actorType: 'ADMIN',
        actorId: 'a1',
        note: expect.stringContaining('Xác nhận tiền trả dư 114.000đ'),
      }),
    });
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'REFUND_OVERPAYMENT', { order_code: 'TB100', amount: '114.000đ' }, undefined, 'order=TB100');
  });

  it('sao kê chỉ có một phần → khoản còn đúng số thực nhận, phần còn lại ghi "đã bỏ qua" (Pancake báo lại không đẻ thêm)', async () => {
    const { service, tx, notifications } = setup(unverified());
    await service.verifyOverpayment('a1', 'r1', { amount: 50_000 });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', kind: 'OVERPAYMENT', status: 'UNVERIFIED' },
      data: expect.objectContaining({ status: 'PENDING', amount: 50_000 }),
    });
    expect(tx.orderCustomerRefund.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          orderId: 'o1',
          kind: 'OVERPAYMENT',
          refKey: 'PANCAKE:paid:228000:rest',
          amount: 64_000,
          status: 'DISMISSED',
          completedBy: 'a1',
        }),
      ],
      skipDuplicates: true,
    });
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'REFUND_OVERPAYMENT', { order_code: 'TB100', amount: '50.000đ' }, undefined, 'order=TB100');
  });

  it.each([0, -1, 114_001, 1.5])('số tiền xác nhận %p ngoài 1đ..số Pancake báo dư → từ chối', async (amount) => {
    const { service, tx } = setup(unverified());
    await expect(service.verifyOverpayment('a1', 'r1', { amount })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('khoản không còn chờ đối soát (admin khác vừa xử lý) → báo tải lại, không báo khách', async () => {
    const { service, tx, notifications } = setup(unverified());
    tx.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.verifyOverpayment('a1', 'r1', {})).rejects.toThrow('không còn chờ đối soát');
    expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('khoản thường (đã PENDING) → không phải việc đối soát', async () => {
    const { service, tx } = setup(pending({ kind: 'OVERPAYMENT' }));
    await expect(service.verifyOverpayment('a1', 'r1', {})).rejects.toThrow('không còn chờ đối soát');
    await expect(service.dismissOverpayment('a1', 'r1', { reason: 'Không có trên sao kê' })).rejects.toThrow('không còn chờ đối soát');
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('"Không phải tiền dư" bắt buộc lý do ≥ 5 ký tự', async () => {
    const { service, tx } = setup(unverified());
    await expect(service.dismissOverpayment('a1', 'r1', { reason: ' ab ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('"Không phải tiền dư" → DISMISSED, ghi ai/lý do vào khoản và lịch sử đơn, KHÔNG báo khách', async () => {
    const { service, tx, notifications } = setup(unverified());
    await service.dismissOverpayment('a1', 'r1', { reason: 'Nhân viên thêm phí ship trên Pancake, khách trả đúng' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', kind: 'OVERPAYMENT', status: 'UNVERIFIED' },
      data: {
        status: 'DISMISSED',
        adminNote: 'Nhân viên thêm phí ship trên Pancake, khách trả đúng',
        completedBy: 'a1',
        completedAt: expect.any(Date),
      },
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: 'a1', note: expect.stringContaining('Không phải tiền trả dư') }),
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

const codReturn = (over: Record<string, unknown> = {}) =>
  unverified({ kind: 'RETURN', refKey: 'cod-return-unverified', reason: 'RETURNED', amount: 300_000, ...over });

describe('CustomerRefundsService — khoản hoàn COD trả hàng chờ kế toán đối soát (D12-01)', () => {
  beforeEach(() => (applyWalletDelta as jest.Mock).mockClear());

  const withAttention = (tx: ReturnType<typeof setup>['tx'], pancakeAttention: string | null) => {
    const t = tx as unknown as { order: { findUnique: jest.Mock; updateMany: jest.Mock } };
    t.order.findUnique = jest.fn().mockResolvedValue({ status: 'RETURNED', pancakeAttention });
    t.order.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    return t.order;
  };

  it('xác nhận hãng đã thu COD → PENDING (khách/kế toán chọn nơi nhận), ghi lịch sử đơn, gỡ dòng "Cần xử lý Pancake" cùng tx', async () => {
    const { service, tx, notifications } = setup(codReturn());
    const order = withAttention(tx, ATTENTION_COD_RETURN_UNVERIFIED);
    await service.verifyOverpayment('a1', 'r1', { note: 'GHN xác nhận đã thu 300.000đ ngày 15/10' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', kind: 'RETURN', status: 'UNVERIFIED' },
      data: { status: 'PENDING', amount: 300_000, adminNote: 'GHN xác nhận đã thu 300.000đ ngày 15/10' },
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: 'a1', note: expect.stringContaining('COD') }),
    });
    // Ghi có điều kiện theo giá trị đã đọc: lý do webhook vừa nối chen giữa không bị xoá theo.
    expect(order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', pancakeAttention: ATTENTION_COD_RETURN_UNVERIFIED },
      data: { pancakeAttention: null, pancakeAttentionAt: null },
    });
    expect((notifications.notify as jest.Mock).mock.calls.filter((c) => c[0] === 'u1' && c[1] === 'REFUND_OVERPAYMENT')).toHaveLength(0);
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });

  it('dòng "Cần xử lý" còn lý do khác → chỉ gỡ lý do COD, giữ lý do còn lại', async () => {
    const { service, tx } = setup(codReturn());
    const order = withAttention(tx, `Tổng tiền Pancake lệch với Tubu | ${ATTENTION_COD_RETURN_UNVERIFIED}`);
    await service.verifyOverpayment('a1', 'r1', {});
    const data = order.updateMany.mock.calls[0][0].data;
    expect(data.pancakeAttention).toBe('Tổng tiền Pancake lệch với Tubu');
  });

  it('chỉ xác nhận một phần → phần còn lại ghi DISMISSED cùng loại RETURN (không đẻ khoản mới)', async () => {
    const { service, tx } = setup(codReturn());
    withAttention(tx, null);
    await service.verifyOverpayment('a1', 'r1', { amount: 100_000 });
    expect(tx.orderCustomerRefund.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ kind: 'RETURN', refKey: 'cod-return-unverified:rest', amount: 200_000, status: 'DISMISSED' })],
      skipDuplicates: true,
    });
  });

  it('hãng chưa thu → "Bỏ qua" bắt buộc lý do, DISMISSED, ghi lịch sử đơn, gỡ hàng cần xử lý, không báo khách', async () => {
    const { service, tx, notifications } = setup(codReturn());
    const order = withAttention(tx, ATTENTION_COD_RETURN_UNVERIFIED);
    await expect(service.dismissOverpayment('a1', 'r1', { reason: ' ab ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();

    await service.dismissOverpayment('a1', 'r1', { reason: 'GHN báo chưa thu, hàng về kho nguyên tem' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', kind: 'RETURN', status: 'UNVERIFIED' },
      data: expect.objectContaining({ status: 'DISMISSED', adminNote: 'GHN báo chưa thu, hàng về kho nguyên tem', completedBy: 'a1' }),
    });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: 'a1', note: expect.stringContaining('GHN báo chưa thu') }),
    });
    expect(order.updateMany).toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('khoản RETURN thường (yêu cầu trả hàng, refKey khác) không đi đường đối soát này', async () => {
    const { service, tx } = setup(codReturn({ refKey: 'rr-123', status: 'PENDING' }));
    await expect(service.verifyOverpayment('a1', 'r1', {})).rejects.toThrow('không còn chờ đối soát');
    const other = setup(unverified({ kind: 'RETURN', refKey: 'rr-123' }));
    await expect(other.service.verifyOverpayment('a1', 'r1', {})).rejects.toThrow('không còn chờ đối soát');
    await expect(other.service.dismissOverpayment('a1', 'r1', { reason: 'Không phải khoản này' })).rejects.toThrow('không còn chờ đối soát');
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(other.tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('khách không "Bắt đầu chuyển khoản" được khoản COD chưa đối soát — nói đúng việc phải làm (không nhắc "tiền dư")', async () => {
    const { service, prisma } = setup(codReturn({ bankAccountNo: '190312345678' }));
    prisma.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.claim('a1', 'r1')).rejects.toThrow('chưa được xác nhận');
    await expect(service.claim('a1', 'r1')).rejects.not.toThrow('trả dư');
  });
});

describe('CustomerRefundsService.lastBankDetails', () => {
  it('lấy tài khoản mới nhất giữa khoản hoàn, yêu cầu trả và lệnh rút Ví', async () => {
    const { service, prisma } = setup();
    prisma.orderCustomerRefund.findFirst.mockResolvedValue({
      bankName: 'ACB',
      bankAccountNo: '111111',
      bankAccountName: 'A',
      createdAt: new Date('2026-09-01'),
    });
    prisma.payout.findFirst.mockResolvedValue({
      bankInfo: { bankName: 'MB', accountNumber: '222222', accountName: 'B' },
      requestedAt: new Date('2026-10-01'),
    });
    await expect(service.lastBankDetails('u1')).resolves.toEqual({ bankName: 'MB', accountNumber: '222222', accountName: 'B' });
  });

  it('chưa từng nhập → null', async () => {
    const { service } = setup();
    await expect(service.lastBankDetails('u1')).resolves.toBeNull();
  });
});

// R4-ADMIN-3: thẻ "Hoàn tiền khách" ở trang chủ đếm UNVERIFIED + PENDING + PROCESSING; bấm vào phải ra đúng ngần ấy dòng.
describe('CustomerRefundsService.list — bộ lọc "Đang mở"', () => {
  function listSetup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      orderCustomerRefund: { findMany, count },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    return { service: new CustomerRefundsService(prisma as never), findMany, count };
  }

  it('OPEN = chờ đối soát + chờ chuyển khoản + đang chuyển khoản, cũ nhất trước; số đếm cùng điều kiện', async () => {
    const { service, findMany, count } = listSetup();
    await service.list('OPEN', 1, 20);
    const where = { status: { in: ['UNVERIFIED', 'PENDING', 'PROCESSING'] } };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where, orderBy: { createdAt: 'asc' } }));
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('OPEN kèm loại khoản; trạng thái cụ thể giữ như cũ', async () => {
    const { service, findMany } = listSetup();
    await service.list('OPEN', 1, 20, 'LATE_PAYMENT');
    expect(findMany.mock.calls[0][0].where).toEqual({ status: { in: ['UNVERIFIED', 'PENDING', 'PROCESSING'] }, kind: 'LATE_PAYMENT' });
    await service.list('COMPLETED', 1, 20);
    expect(findMany.mock.calls[1][0]).toMatchObject({ where: { status: 'COMPLETED' }, orderBy: { createdAt: 'desc' } });
  });
});

describe('CustomerRefundsService.list — khoản COD có cả "hoàn tay" và phương thức thanh toán', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'r1', orderId: 'o1', orderCode: 'T1', kind: 'RETURN', refKey: 'cod-return-unverified', status: 'UNVERIFIED', adminNote: null, claimedBy: null, completedBy: null, ...over,
  });
  function setup(items: unknown[]) {
    const prisma = {
      orderCustomerRefund: { findMany: jest.fn().mockResolvedValue(items), count: jest.fn().mockResolvedValue(items.length) },
      order: { findMany: jest.fn().mockResolvedValue([{ id: 'o1', paymentMethod: 'COD' }]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    return new CustomerRefundsService(prisma as never);
  }

  it('khoản COD mang ghi chú "hoàn tay" thì handRefundPossible=true; COD thường, khoản đã quyết hay loại khác thì false; trả kèm paymentMethod', async () => {
    const service = setup([
      row({ adminNote: COD_HAND_REFUND_NOTE }),
      row({ id: 'r2' }),
      row({ id: 'r3', adminNote: COD_HAND_REFUND_NOTE, status: 'PENDING' }),
      row({ id: 'r4', adminNote: COD_HAND_REFUND_NOTE, refKey: 'pancake-partial-return-held' }),
    ]);
    const page = await service.list('OPEN', 1, 20);
    const rows = page.data as unknown as { id: string; handRefundPossible: boolean; paymentMethod: string | null }[];
    expect(rows.map((r) => r.handRefundPossible)).toEqual([true, false, false, false]);
    expect(rows[0]!.paymentMethod).toBe('COD');
  });
});

// Ô tìm của tab Hoàn tiền: mã đơn chính xác hoặc SĐT/tên khách, không có ô tìm thì danh sách như cũ.
describe('CustomerRefundsService.list — ô tìm theo mã đơn hoặc SĐT', () => {
  function searchSetup(users: { id: string }[] = []) {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const userFindMany = jest.fn().mockResolvedValue(users);
    const prisma = {
      orderCustomerRefund: { findMany, count },
      user: { findMany: userFindMany },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    return { service: new CustomerRefundsService(prisma as never), findMany, count, userFindMany };
  }

  it('không có q, q rỗng hoặc chỉ "#": điều kiện như cũ và không tra khách', async () => {
    const { service, findMany, userFindMany } = searchSetup();
    await service.list('OPEN', 1, 20);
    await service.list('OPEN', 1, 20, undefined, { q: '   ' });
    await service.list('OPEN', 1, 20, undefined, { q: '#' });
    for (const call of findMany.mock.calls) expect(call[0].where).toEqual({ status: { in: ['UNVERIFIED', 'PENDING', 'PROCESSING'] } });
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('mã đơn (kèm #, gõ thường) khớp đúng orderCode; số đếm cùng điều kiện', async () => {
    const { service, findMany, count } = searchSetup();
    await service.list('PENDING', 1, 20, undefined, { q: ' #tb100 ' });
    const where = findMany.mock.calls[0][0].where as { status: string; OR: unknown[] };
    expect(where.status).toBe('PENDING');
    expect(where.OR).toContainEqual({ orderCode: { in: ['tb100', 'TB100'] } });
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('SĐT: khớp khách qua bảng users (chủ đơn, nơi nhận Ví) và cột phone của khách cuối', async () => {
    const { service, findMany, userFindMany } = searchSetup([{ id: 'u9' }]);
    await service.list('OPEN', 1, 20, undefined, { q: '0901234567' });
    expect(userFindMany.mock.calls[0][0].where.OR).toContainEqual({ phone: { contains: '0901234567' } });
    const or = (findMany.mock.calls[0][0].where as { OR: unknown[] }).OR;
    expect(or).toContainEqual({ userId: { in: ['u9'] } });
    expect(or).toContainEqual({ customerUserId: { in: ['u9'] } });
    expect(or).toContainEqual({ phone: { contains: '0901234567' } });
  });

  it('người xem bị che SĐT chỉ tìm được bằng đủ số: chuỗi số ngắn không khớp SĐT nào', async () => {
    const { service, findMany, userFindMany } = searchSetup([]);
    await service.list('OPEN', 1, 20, undefined, { q: '0901', exactPhoneOnly: true });
    expect(userFindMany.mock.calls[0]?.[0].where.OR.some((c: { phone?: unknown }) => 'phone' in c)).toBe(false);
    const or = (findMany.mock.calls[0][0].where as { OR: { phone?: unknown }[] }).OR;
    expect(or.some((c) => 'phone' in c)).toBe(false);
    await service.list('OPEN', 1, 20, undefined, { q: '0901234567', exactPhoneOnly: true });
    expect((findMany.mock.calls[1][0].where as { OR: unknown[] }).OR).toContainEqual({ phone: '0901234567' });
  });

  it('không khớp gì thì danh sách rỗng chứ không phải mọi khoản', async () => {
    const { service, findMany } = searchSetup([]);
    await service.list('OPEN', 1, 20, undefined, { q: 'khongco' });
    const where = findMany.mock.calls[0][0].where as { OR: unknown[] };
    expect(where.OR.length).toBeGreaterThan(0);
  });
});

// MONEY-1: khoản tiền về muộn / trả dư của đơn CTV lên hộ là của khách cuối (userId null) — cùng đường xử lý với END_CUSTOMER.
describe('CustomerRefundsService — khoản của khách cuối đơn CTV lên hộ không phải END_CUSTOMER (userId null)', () => {
  beforeEach(() => (applyWalletDelta as jest.Mock).mockClear());

  const endCustomerLate = (over: Record<string, unknown> = {}) =>
    pending({
      kind: 'LATE_PAYMENT',
      refKey: 'PANCAKE:paid:228000',
      userId: null,
      phone: '0912345678',
      recipientName: 'Khach That',
      bankName: null,
      bankAccountNo: null,
      bankAccountName: null,
      reason: 'CANCELLED',
      ...over,
    });

  it.each(['LATE_PAYMENT', 'OVERPAYMENT', 'RETURN'])('%s không chủ tài khoản: từ hàng chờ bị chặn, phải "Bắt đầu chuyển khoản" trước', async (kind) => {
    const { service, tx } = setup(endCustomerLate({ kind }));
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow(BadRequestException);
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('Bắt đầu chuyển khoản');
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it.each(['LATE_PAYMENT', 'OVERPAYMENT', 'RETURN'])('%s không chủ tài khoản: đã bắt đầu chuyển khoản (đúng người giữ) thì xác nhận được, không bắt gõ tài khoản', async (kind) => {
    const { service, tx } = setup(endCustomerLate({ kind, status: 'PROCESSING', claimedBy: 'a1' }));
    await service.markPaid('a1', 'r1', { bankRef: 'FT123' });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', method: 'MANUAL_TRANSFER', OR: [{ status: 'PROCESSING', claimedBy: 'a1' }] } }),
    );
  });

  it('không chủ tài khoản: "Bắt đầu chuyển khoản" không đòi tài khoản nhận', async () => {
    const { service, prisma } = setup(endCustomerLate());
    await service.claim('a1', 'r1');
    expect(prisma.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', method: 'MANUAL_TRANSFER', status: 'PENDING' } }),
    );
  });

  it('khoản của khách có tài khoản (userId có giá trị) vẫn bắt buộc tài khoản nhận', async () => {
    const { service, prisma } = setup(endCustomerLate({ userId: 'u1' }));
    await expect(service.claim('a1', 'r1')).rejects.toThrow('chưa có tài khoản nhận');
    await expect(service.markPaid('a1', 'r1', { bankRef: 'FT123' })).rejects.toThrow('chưa có tài khoản nhận');
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('CTV (chủ đơn) không chọn được nơi nhận khoản của khách cuối: 404, không cộng Ví, không ghi', async () => {
    const { service, prisma, tx } = setup(endCustomerLate());
    await expect(service.chooseDestination('ctv1', 'r1', { refundMethod: 'WALLET' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.chooseDestination('ctv1', 'r1', { refundMethod: 'BANK', bankName: 'ACB', accountNumber: '123456', accountName: 'CTV' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(applyWalletDelta).not.toHaveBeenCalled();
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('xác nhận tiền dư một phần: khoản còn lại mang SĐT + tên khách cuối, không báo ai', async () => {
    const { service, tx, notifications } = setup(unverified({ userId: null, phone: '0912345678', recipientName: 'Khach That' }));
    await service.verifyOverpayment('a1', 'r1', { amount: 50_000 });
    expect(tx.orderCustomerRefund.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ refKey: 'PANCAKE:paid:228000:rest', userId: null, phone: '0912345678', recipientName: 'Khach That', status: 'DISMISSED' })],
      skipDuplicates: true,
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('xác nhận xong khoản không chủ tài khoản → không có ai để báo REFUND_BANK_COMPLETED', async () => {
    const { service, notifications } = setup(endCustomerLate({ status: 'PROCESSING', claimedBy: 'a1' }));
    await service.markPaid('a1', 'r1', { bankRef: 'FT123' });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('CustomerRefundsService — nhân viên Kế toán xử lý hoàn tiền (D1-05)', () => {
  const typed = { bankName: 'ACB', accountNumber: '999988887777', accountName: 'Tran Van B' };
  const noBank = { bankAccountNo: null, bankName: null, bankAccountName: null };
  const endCustomer = (over: Record<string, unknown> = {}) =>
    pending({ kind: 'END_CUSTOMER', userId: null, phone: '0912345678', recipientName: 'Khách cuối', ...noBank, ...over });

  it.each([
    ['khoản đã có tài khoản khách', pending()],
    ['khoản khách chưa chọn tài khoản', pending(noBank)],
    ['khoản khách cuối đơn CTV', endCustomer()],
  ])('nhân viên gõ tài khoản nhận lúc "Bắt đầu chuyển khoản" → 403 (%s)', async (_label, row) => {
    const { service, prisma } = setup(row);
    await expect(service.claim('s1', 'r1', { ...typed, byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('nhân viên gõ dù chỉ một trường tài khoản → 403', async () => {
    const { service, prisma } = setup(pending(noBank));
    await expect(service.claim('s1', 'r1', { bankName: 'ACB', byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('nhân viên gõ tài khoản lúc xác nhận đã chuyển → 403, không ghi, không báo khách', async () => {
    const { service, tx, notifications } = setup(pending({ status: 'PROCESSING', claimedBy: 's1' }));
    await expect(service.markPaid('s1', 'r1', { bankRef: 'FT1', ...typed, byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['khoản khách chưa chọn tài khoản', pending(noBank)],
    ['khoản khách cuối đơn CTV chưa có tài khoản', endCustomer()],
  ])('khoản chưa có tài khoản → nhân viên không xử lý, nhờ quản trị viên nhập (%s)', async (_label, row) => {
    const { service, prisma, tx } = setup(row);
    await expect(service.claim('s1', 'r1', { byStaff: true })).rejects.toThrow('Khách chưa chọn tài khoản nhận — nhờ quản trị viên nhập');
    await expect(service.markPaid('s1', 'r1', { bankRef: 'FT1', byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('khoản đã có tài khoản khách → nhân viên "Bắt đầu chuyển khoản" được, không đổi tài khoản', async () => {
    const { service, prisma } = setup();
    await service.claim('s1', 'r1', { byStaff: true });
    const call = prisma.orderCustomerRefund.updateMany.mock.calls[0][0];
    expect(call.data).toMatchObject({ status: 'PROCESSING', claimedBy: 's1' });
    expect(call.data).not.toHaveProperty('bankAccountNo');
  });

  it('khoản đã có tài khoản khách → nhân viên xác nhận đã chuyển được', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 's1' }));
    await service.markPaid('s1', 'r1', { bankRef: 'FT1', byStaff: true });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalled();
  });

  it('quản trị viên vẫn nhập / sửa tài khoản được', async () => {
    const { service, prisma } = setup();
    await service.claim('a1', 'r1', typed);
    expect(prisma.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountNo: '999988887777' }) }),
    );
  });

  it('quản trị viên gõ tài khoản: câu ghi khớp đúng tài khoản đã đọc (khách lưu chen giữa thì trượt)', async () => {
    const { service, prisma } = setup(pending(noBank));
    await service.claim('a1', 'r1', typed);
    expect(prisma.orderCustomerRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', method: 'MANUAL_TRANSFER', status: 'PENDING', bankAccountNo: null } }),
    );
  });

  it('quản trị viên gõ tài khoản đúng lúc khách vừa lưu tài khoản trong app → 409, không ghi đè', async () => {
    const { service, prisma } = setup();
    prisma.orderCustomerRefund.updateMany.mockResolvedValue({ count: 0 });
    prisma.orderCustomerRefund.findUnique
      .mockResolvedValueOnce(pending(noBank))
      .mockResolvedValueOnce(pending({ bankAccountNo: '0123456789' }));
    await expect(service.claim('a1', 'r1', typed)).rejects.toThrow(ConflictException);
  });

  it('nhân viên không "Bắt đầu chuyển khoản" khoản hoàn của chính mình', async () => {
    const { service, prisma } = setup(pending({ userId: 's1' }));
    await expect(service.claim('s1', 'r1', { byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('nhân viên không xử lý khoản khách cuối có SĐT trùng SĐT của mình (userId null)', async () => {
    const { service, prisma, tx } = setup(endCustomer({ phone: '0912345678', bankAccountNo: '190312345678', bankName: 'TCB' }));
    prisma.user.findUnique.mockResolvedValue({ phone: '+84912345678' });
    await expect(service.claim('s1', 'r1', { byStaff: true })).rejects.toThrow(ForbiddenException);
    await expect(service.markPaid('s1', 'r1', { bankRef: 'FT1', byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(prisma.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('nhân viên không xác nhận đã chuyển khoản hoàn của chính mình', async () => {
    const { service, tx } = setup(pending({ userId: 's1', status: 'PROCESSING', claimedBy: 's1' }));
    await expect(service.markPaid('s1', 'r1', { bankRef: 'FT1', byStaff: true })).rejects.toThrow(ForbiddenException);
    expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
  });

  it('nhân viên không xác nhận / bỏ qua tiền dư của chính mình (theo tài khoản hoặc SĐT)', async () => {
    for (const row of [unverified({ userId: 's1' }), unverified({ userId: null, phone: '0900000999' })]) {
      const { service, tx } = setup(row);
      await expect(service.verifyOverpayment('s1', 'r1', { byStaff: true })).rejects.toThrow(ForbiddenException);
      await expect(service.dismissOverpayment('s1', 'r1', { reason: 'Cùng một lần chuyển', byStaff: true })).rejects.toThrow(
        ForbiddenException,
      );
      expect(tx.orderCustomerRefund.updateMany).not.toHaveBeenCalled();
    }
  });

  it('nhân viên xác nhận tiền dư của khách khác như thường', async () => {
    const { service, tx } = setup(unverified());
    await service.verifyOverpayment('s1', 'r1', { byStaff: true });
    expect(tx.orderCustomerRefund.updateMany).toHaveBeenCalled();
  });
});

describe('CustomerRefundsService — dòng lịch sử đơn ghi đúng người làm (w556g)', () => {
  const actorOf = (tx: { orderStatusHistory: { create: jest.Mock } }) => tx.orderStatusHistory.create.mock.calls[0][0].data.actorType;

  it('xác nhận đã đối chiếu: nhân viên (byStaff) ghi STAFF, quản trị viên ghi ADMIN', async () => {
    const staff = setup(unverified());
    await staff.service.verifyOverpayment('s1', 'r1', { byStaff: true });
    expect(actorOf(staff.tx)).toBe('STAFF');
    const admin = setup(unverified());
    await admin.service.verifyOverpayment('a1', 'r1', {});
    expect(actorOf(admin.tx)).toBe('ADMIN');
  });

  it('"Không phải tiền dư": nhân viên ghi STAFF, quản trị viên ghi ADMIN', async () => {
    const staff = setup(unverified());
    await staff.service.dismissOverpayment('s1', 'r1', { reason: 'Nhân viên thêm phí ship, khách trả đúng', byStaff: true });
    expect(actorOf(staff.tx)).toBe('STAFF');
    const admin = setup(unverified());
    await admin.service.dismissOverpayment('a1', 'r1', { reason: 'Nhân viên thêm phí ship, khách trả đúng' });
    expect(actorOf(admin.tx)).toBe('ADMIN');
  });

  it('nhân viên tiếp quản rồi trả về hàng chờ: dòng lịch sử ghi STAFF; quản trị viên tiếp quản ghi ADMIN', async () => {
    const claimed = () => pending({ status: 'PROCESSING', claimedBy: 'a1', claimedAt: new Date('2026-10-14T03:05:00Z') });
    const takeOver = { takeOver: true, takeOverReason: 'An nghỉ phép, đã kiểm tra sao kê' };
    const staff = setup(claimed());
    await staff.service.release('s2', 'r1', { ...takeOver, byStaff: true });
    expect(staff.tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorType: 'STAFF', actorId: 's2', note: expect.stringContaining('trả về hàng chờ') }),
    });
    const admin = setup(claimed());
    await admin.service.release('a2', 'r1', takeOver);
    expect(actorOf(admin.tx)).toBe('ADMIN');
  });

  it('nhân viên tiếp quản rồi xác nhận đã chuyển: dòng lịch sử ghi STAFF, vẫn giữ nguyên mã GD trong ghi chú', async () => {
    const { service, tx } = setup(pending({ status: 'PROCESSING', claimedBy: 'a1', claimedAt: new Date('2026-10-14T03:05:00Z') }));
    await service.markPaid('s2', 'r1', { bankRef: 'FT999', takeOver: true, takeOverReason: 'An nghỉ phép, đã kiểm tra sao kê', byStaff: true });
    expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorType: 'STAFF', actorId: 's2', note: expect.stringContaining('Mã GD FT999') }),
    });
  });
});
