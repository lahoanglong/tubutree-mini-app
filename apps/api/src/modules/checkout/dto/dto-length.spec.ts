import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { PlaceOrderDto, QuoteDto } from './checkout.dto';
import { AddItemDto, AddItemsBatchDto, ApplyCouponDto, CartQueryDto } from '../../cart/dto/cart.dto';
import { CreatePaymentDto } from '../../integrations/payment/payment.controller';

// P-T2-515: chuỗi/id ở DTO giỏ và thanh toán phải có trần độ dài (thân tới 512 KB nếu không chặn thì mỗi chuỗi đi vào truy vấn DB).
async function keysFor<T extends object>(cls: new () => T, plain: Record<string, unknown>): Promise<string[]> {
  const walk = (errs: Awaited<ReturnType<typeof validate>>, prefix = ''): string[] =>
    errs.flatMap((e) => {
      const path = prefix ? `${prefix}.${e.property}` : e.property;
      return [...Object.keys(e.constraints ?? {}).map((c) => `${path}:${c}`), ...walk(e.children ?? [], path)];
    });
  return walk(await validate(plainToInstance(cls, plain)));
}
const LONG = 'A'.repeat(200_000);

describe('DTO giỏ/thanh toán: trần độ dài chuỗi', () => {
  it('ApplyCouponDto.code: mã bình thường qua, 200 KB bị chặn', async () => {
    expect(await keysFor(ApplyCouponDto, { code: 'GIAM10' })).toEqual([]);
    expect(await keysFor(ApplyCouponDto, { code: LONG })).toContain('code:maxLength');
  });

  it('CreatePaymentDto.orderCode (ZaloPay)', async () => {
    expect(await keysFor(CreatePaymentDto, { orderCode: 'TUBU-20261207-0001' })).toEqual([]);
    expect(await keysFor(CreatePaymentDto, { orderCode: LONG })).toContain('orderCode:maxLength');
  });

  it('AddItemDto và BatchItemDto: variationId', async () => {
    expect(await keysFor(AddItemDto, { variationId: 'clxyz123', quantity: 1 })).toEqual([]);
    expect(await keysFor(AddItemDto, { variationId: LONG, quantity: 1 })).toContain('variationId:maxLength');
    expect(await keysFor(AddItemsBatchDto, { items: [{ variationId: LONG, quantity: 1 }] })).toContain('items.0.variationId:maxLength');
  });

  it('CartQueryDto.itemIds: mỗi id có trần', async () => {
    expect(await keysFor(CartQueryDto, { itemIds: 'a1,b2' })).toEqual([]);
    expect(await keysFor(CartQueryDto, { itemIds: LONG })).toContain('itemIds:maxLength');
  });

  const place = { addressId: 'addr1', paymentMethod: 'COD' };
  it('PlaceOrderDto: addressId, referralCode, storefrontSlug, từng itemIds', async () => {
    expect(await keysFor(PlaceOrderDto, place)).toEqual([]);
    expect(await keysFor(PlaceOrderDto, { ...place, addressId: LONG })).toContain('addressId:maxLength');
    expect(await keysFor(PlaceOrderDto, { ...place, referralCode: LONG })).toContain('referralCode:maxLength');
    expect(await keysFor(PlaceOrderDto, { ...place, storefrontSlug: LONG })).toContain('storefrontSlug:maxLength');
    expect(await keysFor(PlaceOrderDto, { ...place, itemIds: [LONG] })).toContain('itemIds:maxLength');
  });

  it('QuoteDto: addressId, storefrontSlug', async () => {
    expect(await keysFor(QuoteDto, { addressId: LONG })).toContain('addressId:maxLength');
    expect(await keysFor(QuoteDto, { storefrontSlug: LONG })).toContain('storefrontSlug:maxLength');
  });
});
