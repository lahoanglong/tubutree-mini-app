import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { BankTransferService } from '../integrations/payment/bank-transfer.service';
import { SubscriptionBoxesService } from '../subscriptions/subscription-boxes.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { paymentMethodBlockReason, type LineFulfiller } from './checkout-split';

const KEY = 'checkout.bank_transfer_paused';
const PAUSED = 'tạm dừng nhận chuyển khoản';
const configOf = (values: Record<string, unknown>) =>
  ({ get: async (k: string, fb?: unknown) => (k in values ? values[k] : fb) }) as unknown as SystemConfigService;

describe('paymentMethodBlockReason khi tạm dừng chuyển khoản', () => {
  const TUBU: LineFulfiller = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree', ownerUserId: null };
  const SHOP: LineFulfiller = { kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A', ownerUserId: 'u-a' };
  const reason = (total: number, method: string) => paymentMethodBlockReason([{ fulfiller: TUBU, total }], method, new Set(), true);

  it('khoá chuyển khoản; COD trong trần và Ví vẫn dùng được', () => {
    expect(reason(100_000, 'BANK_TRANSFER')).toContain(PAUSED);
    expect(reason(100_000, 'COD')).toBeNull();
    expect(reason(100_000, 'WALLET')).toBeNull();
  });

  it('đơn vượt trần COD: câu khoá COD không còn mời chuyển khoản', () => {
    const r = reason(5_400_000, 'COD')!;
    expect(r).toContain('5.000.000đ');
    expect(r).toContain('bớt số lượng');
    expect(r).not.toMatch(/chuyển khoản/i);
  });

  it('đơn nhiều nơi giao và gian hàng được chuyển khoản trước cũng bị khoá, không mời đặt riêng để chuyển khoản', () => {
    const split = [{ fulfiller: TUBU, total: 6_000_000 }, { fulfiller: SHOP, total: 1 }];
    expect(paymentMethodBlockReason(split, 'BANK_TRANSFER', new Set(), true)).toContain(PAUSED);
    expect(paymentMethodBlockReason(split, 'COD', new Set(), true)).not.toMatch(/chuyển khoản/i);
    expect(paymentMethodBlockReason([{ fulfiller: SHOP, total: 1 }], 'BANK_TRANSFER', new Set(['sf-a']), true)).toContain(PAUSED);
  });
});

describe('BankTransferService khi tạm dừng chuyển khoản', () => {
  const ORDER = { id: 'o1', code: 'TUBU1', userId: 'u1', type: 'RETAIL', status: 'PENDING_PAYMENT', total: 250_000, paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', createdAt: new Date() };
  const ACCOUNT = '123456789';
  const service = (order: unknown, paused: unknown) =>
    new BankTransferService(
      { order: { findUnique: jest.fn().mockResolvedValue(order) }, dealerCreditLedger: { findFirst: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService,
      configOf({
        [KEY]: paused,
        'checkout.transfer_preview_enabled': true,
        'payment.bank_bin': '970407',
        'payment.bank_account_no': ACCOUNT,
        'payment.bank_account_name': 'TUBU',
        'payment.bank_name': 'NH',
      }),
    );

  it('đơn đang chờ tiền: 409 kèm lời dặn đừng chuyển (web và Mini App gỡ mã QR đang mở khi gặp 409, còn 503 thì giữ lại)', async () => {
    const e = await service(ORDER, true).getBankQr('TUBU1', 'u1').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect((e as Error).message).toContain(PAUSED);
  });

  it('đơn đã nhận tiền: vẫn trả trạng thái PAID nhưng không kèm số tài khoản', async () => {
    const r = await service({ ...ORDER, paymentStatus: 'PAID' }, true).getBankQr('TUBU1', 'u1');
    expect(r).toMatchObject({ paymentStatus: 'PAID', qrString: '', qrImageUrl: '' });
    expect(JSON.stringify(r)).not.toContain(ACCOUNT);
  });

  it('thẻ xem trước ẩn', async () => {
    expect(await service(null, true).getTransferPreview()).toEqual({ enabled: false, bank: null });
  });

  it.each([undefined, false, 'true', 1])('cờ = %p: mã QR và thẻ xem trước như cũ', async (v) => {
    expect((await service(ORDER, v).getBankQr('TUBU1', 'u1')).bank.accountNo).toBe(ACCOUNT);
    expect((await service(null, v).getTransferPreview()).bank).not.toBeNull();
  });
});

describe('gói và hộp định kỳ khi tạm dừng chuyển khoản', () => {
  const REACHED_DB = 'đã đọc DB';
  const prisma = new Proxy({}, { get: () => { throw new Error(REACHED_DB); } }) as PrismaService;
  const config = (paused: unknown) => configOf({ [KEY]: paused, 'subscriptions.box_enabled': true });
  const none = {} as never;
  const subsOf = (paused: unknown) => new SubscriptionsService(prisma, config(paused), none, none, none, none, none, none);
  const boxesOf = (paused: unknown) => new SubscriptionBoxesService(prisma, config(paused), none, none, none, none, none, subsOf(paused));
  const calls: [string, (paused: unknown, paymentMethod: string) => Promise<unknown>][] = [
    ['tạo gói', (p, paymentMethod) => subsOf(p).create('u1', { variationId: 'v1', quantity: 1, intervalWeeks: 4, addressId: 'a1', paymentMethod } as never)],
    ['sửa gói', (p, paymentMethod) => subsOf(p).update('u1', 's1', { paymentMethod } as never)],
    ['tạo hộp', (p, paymentMethod) => boxesOf(p).create('u1', { items: [{ variationId: 'v1', quantity: 1 }, { variationId: 'v2', quantity: 1 }], intervalWeeks: 4, addressId: 'a1', paymentMethod } as never)],
    ['sửa hộp', (p, paymentMethod) => boxesOf(p).update('u1', 'b1', { paymentMethod } as never)],
  ];

  const runNowPrisma = {
    order: { findUnique: async () => null },
    $transaction: (fn: (tx: unknown) => unknown) => fn({ order: { findFirst: async () => { throw new Error(REACHED_DB); } } }),
  } as unknown as PrismaService;
  const row = (paymentMethod: string) => ({ id: 's1', userId: 'u1', boxId: null, status: 'ACTIVE', paymentMethod });
  const runNow = {
    gói: (paused: unknown, method: string) => {
      const subs = new SubscriptionsService(runNowPrisma, config(paused), none, none, none, none, none, none);
      Object.assign(subs, { lockSubscription: async () => row(method) });
      return subs.runNow('u1', 's1');
    },
    hộp: (paused: unknown, method: string) => {
      const boxes = new SubscriptionBoxesService(runNowPrisma, config(paused), none, none, none, none, none, subsOf(paused));
      Object.assign(boxes, { lockOwned: async () => [row(method)] });
      return boxes.runNow('u1', 'b1');
    },
  };

  it.each(['gói', 'hộp'] as const)('"Đặt kỳ này ngay" của %s đang trả bằng chuyển khoản bị từ chối, không ra đơn; COD hoặc cờ tắt thì đi tiếp', async (kind) => {
    await expect(runNow[kind](true, 'BANK_TRANSFER')).rejects.toThrow(PAUSED);
    await expect(runNow[kind](true, 'COD')).rejects.toThrow(REACHED_DB);
    await expect(runNow[kind](false, 'BANK_TRANSFER')).rejects.toThrow(REACHED_DB);
  });

  it.each(calls)('%s bằng chuyển khoản bị từ chối trước khi đọc DB; COD hoặc cờ tắt thì qua bước này', async (_l, call) => {
    await expect(call(true, 'BANK_TRANSFER')).rejects.toThrow(PAUSED);
    await expect(call(true, 'COD')).rejects.toThrow(REACHED_DB);
    await expect(call(false, 'BANK_TRANSFER')).rejects.toThrow(REACHED_DB);
  });
});
