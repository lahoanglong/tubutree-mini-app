import { BadRequestException } from '@nestjs/common';
import { FLOWER_FIELDS_MISSING, FLOWER_NOT_APPLICABLE, FLOWER_ZONE_CLOSED, resolveFlowerShipment, type FlowerShipmentLike } from './flower-checkout';

const NOW = new Date('2026-12-07T14:00:00Z');
const TUBU: FlowerShipmentLike = { fulfiller: { kind: 'TUBU', storefrontId: null } };
const FLOWER: FlowerShipmentLike = { fulfiller: { kind: 'MERCHANT', storefrontId: 'sf_flower' } };
const OTHER: FlowerShipmentLike = { fulfiller: { kind: 'MERCHANT', storefrontId: 'sf_other' } };
const INPUT = { cardMessage: 'Chúc mừng', recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08', photoBeforeDelivery: true };

const MISSING = Symbol('missing');
const deps = (flag: unknown = true, id: string | null = 'sf_flower') => ({
  config: { get: jest.fn(async (_k: string, f?: unknown) => (flag === MISSING ? f : flag)) } as never,
  flowerStorefrontId: jest.fn(async () => id),
  now: NOW,
});
const msg = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as BadRequestException;

describe('resolveFlowerShipment', () => {
  it('đơn không có kiện đối tác: null, không tra gian hàng', async () => {
    const d = deps();
    expect(await resolveFlowerShipment(undefined, [TUBU], d)).toBeNull();
    expect(d.flowerStorefrontId).not.toHaveBeenCalled();
  });

  it('kiện đối tác khác (không phải hoa): null; client gửi thông tin hoa thì 400', async () => {
    expect(await resolveFlowerShipment(undefined, [TUBU, OTHER], deps())).toBeNull();
    expect((await msg(resolveFlowerShipment(INPUT, [TUBU, OTHER], deps()))).message).toBe(FLOWER_NOT_APPLICABLE);
    expect((await msg(resolveFlowerShipment(INPUT, [TUBU], deps()))).message).toBe(FLOWER_NOT_APPLICABLE);
  });

  it('gian hàng hoa chưa tạo: như không có kiện hoa', async () => {
    expect(await resolveFlowerShipment(undefined, [FLOWER], deps(true, null))).toBeNull();
  });

  it('có kiện hoa + đủ ô: trả đúng chỉ số kiện và giá trị chuẩn hoá', async () => {
    const r = await resolveFlowerShipment(INPUT, [TUBU, FLOWER], deps());
    expect(r).toMatchObject({ index: 1, value: { recipientPhone: '0912345678', deliverySlot: '10:00-12:00', cardMessage: 'Chúc mừng', photoBeforeDelivery: true } });
  });

  it('cờ tắt, thiếu hoặc không phải boolean true: 400 khu chưa mở', async () => {
    for (const flag of [false, MISSING, 'true', 1]) expect((await msg(resolveFlowerShipment(INPUT, [FLOWER], deps(flag)))).message).toBe(FLOWER_ZONE_CLOSED);
    expect((await msg(resolveFlowerShipment(INPUT, [FLOWER], { ...deps(), config: undefined }))).message).toBe(FLOWER_ZONE_CLOSED);
  });

  it('ngày khách chọn là ngày nghỉ của khu hoa: 400; ngày nghỉ của khu thực phẩm không ảnh hưởng', async () => {
    const withOff = (off: unknown) => ({
      ...deps(),
      config: { get: jest.fn(async (k: string, f?: unknown) => (k === 'zones.flower_enabled' ? true : k === 'shipping.zone_days_off' ? off : f)) } as never,
    });
    const day = { dates: ['2026-12-08'], weekdays: [] };
    expect((await msg(resolveFlowerShipment(INPUT, [FLOWER], withOff({ flower: day })))).message).toBe('Ngày 08/12 nghỉ giao hoa. Bạn chọn ngày khác nhé.');
    expect(await resolveFlowerShipment(INPUT, [FLOWER], withOff({ food: day }))).toMatchObject({ index: 0 });
    expect(await resolveFlowerShipment(INPUT, [FLOWER], withOff('hỏng'))).toMatchObject({ index: 0 });
  });

  it('thiếu thông tin hoặc sai ô: 400 với lời cụ thể', async () => {
    expect((await msg(resolveFlowerShipment(undefined, [FLOWER], deps()))).message).toBe(FLOWER_FIELDS_MISSING);
    expect((await msg(resolveFlowerShipment({ ...INPUT, deliverySlot: '03:00-04:00' }, [FLOWER], deps()))).message).toContain('khung giờ');
    expect((await msg(resolveFlowerShipment({ ...INPUT, recipientPhone: '123' }, [FLOWER], deps()))).message).toContain('điện thoại');
    expect((await msg(resolveFlowerShipment({ ...INPUT, deliveryDate: '2026-12-01' }, [FLOWER], deps()))).message).toContain('quá khứ');
  });
});
