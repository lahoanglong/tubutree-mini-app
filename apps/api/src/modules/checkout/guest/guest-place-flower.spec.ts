import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PlaceOrderDto } from '../dto/checkout.dto';
import { GuestPlaceOrderDto } from './dto/guest-checkout.dto';

const flowerErrors = (dto: new () => object, flower: unknown) =>
  validateSync(plainToInstance(dto, { flower }), { whitelist: true, forbidNonWhitelisted: true }).filter((e) => e.property === 'flower');

describe('GuestPlaceOrderDto.flower: cùng kiểm tra với PlaceOrderDto', () => {
  const FULL = { cardMessage: 'Chúc mẹ', recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: '2026-12-25', deliverySlot: '10:00-12:00', photoBeforeDelivery: false, hideSender: true };

  it.each([
    ['đủ ô', FULL, true],
    ['không gửi', undefined, true],
    ['không phải object', 'hoa', false],
    ['tên quá dài', { ...FULL, recipientName: 'a'.repeat(121) }, false],
    ['lời chúc quá dài', { ...FULL, cardMessage: 'a'.repeat(601) }, false],
    ['cờ sai kiểu', { ...FULL, hideSender: 'yes' }, false],
    ['trường lạ bên trong', { ...FULL, price: 1 }, false],
  ])('%s', (_name, flower, ok) => {
    expect(flowerErrors(GuestPlaceOrderDto, flower).length === 0).toBe(ok);
    expect(flowerErrors(PlaceOrderDto, flower).length === 0).toBe(ok);
  });
});
