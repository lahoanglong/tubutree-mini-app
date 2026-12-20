import { NotFoundException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { PUBLIC_CACHE_POLICY_KEY } from '../../../common/decorators/public-cache.decorator';
import { createValidationPipe } from '../../../common/validation-pipe';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { MealKitController, MealKitQuery } from './meal-kit.controller';
import { MEAL_KIT_ENABLED_KEY } from './meal-kit';
import { MEAL_KIT_POOL_TTL_MS, MealKitService } from './meal-kit.service';

const product = (slug: string, name: string, price: number, over: Record<string, unknown> = {}) => ({
  slug, name, thumbnail: null, soldApp: 0, soldExternal: 0, variations: [{ id: `v-${slug}`, retailPrice: price, salePrice: null, stock: 50 }], ...over,
});
const PRODUCTS = [
  product('ba-chi', 'Thịt ba chỉ heo', 75_000),
  product('trung', 'Trứng gà ta', 38_000),
  product('rau-muong', 'Rau muống', 12_000),
  product('ca-chua', 'Cà chua', 18_000),
  product('het', 'Cá basa', 50_000, { variations: [] }),
];

function setup(flags: Record<string, unknown> = { [MEAL_KIT_ENABLED_KEY]: true, 'zones.food_enabled': true }) {
  const findMany = jest.fn().mockResolvedValue(PRODUCTS);
  const prisma = { product: { findMany } } as unknown as PrismaService;
  const config = { get: jest.fn((k: string, d: unknown) => Promise.resolve(k in flags ? flags[k] : d)) } as unknown as SystemConfigService;
  return { service: new MealKitService(prisma, config), findMany };
}

describe('MealKitService', () => {
  it('cờ thực đơn tắt (mặc định): 404, không đọc catalog', async () => {
    const { service, findMany } = setup({});
    await expect(service.kits(2)).rejects.toBeInstanceOf(NotFoundException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('khu Thực phẩm tắt: 404 dù cờ thực đơn bật', async () => {
    const { service } = setup({ [MEAL_KIT_ENABLED_KEY]: true });
    await expect(service.kits(2)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('không có SystemConfigService: 404 (như cờ tắt)', async () => {
    const service = new MealKitService({} as PrismaService);
    await expect(service.kits(2)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cờ bật: dựng thực đơn từ món còn hàng, bỏ món không có phân loại còn tồn', async () => {
    const { service } = setup();
    const kits = await service.kits(2);
    expect(kits).toHaveLength(1);
    expect(kits[0]!.freeship).toBe(true);
    expect(kits[0]!.lines.map((l) => l.variationId)).toEqual(['v-ba-chi', 'v-trung', 'v-rau-muong', 'v-ca-chua']);
  });

  it('kho món dùng chung trong TTL: hai lần gọi, một lần đọc DB', async () => {
    const { service, findMany } = setup();
    await Promise.all([service.kits(2), service.kits(3)]);
    await service.kits(2);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(MEAL_KIT_POOL_TTL_MS).toBe(30_000);
  });
});

describe('MealKitController', () => {
  it('công khai và cache catalog', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, MealKitController.prototype.list)).toBe(true);
    expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, MealKitController.prototype.list)).toBeDefined();
  });

  const pipe = createValidationPipe();
  const run = (query: unknown) => pipe.transform(query, { type: 'query', metatype: MealKitQuery });

  it('people nhận 2, 3, 4 (chuỗi từ query) và cho phép bỏ trống', async () => {
    await expect(run({ people: '3' })).resolves.toMatchObject({ people: 3 });
    await expect(run({})).resolves.toBeDefined();
  });

  it('people ngoài 2–4 bị từ chối', async () => {
    await expect(run({ people: '1' })).rejects.toBeDefined();
    await expect(run({ people: '9' })).rejects.toBeDefined();
    await expect(run({ people: 'abc' })).rejects.toBeDefined();
  });

  it('mặc định 2 người', async () => {
    const kits = { kits: jest.fn().mockResolvedValue([]) } as unknown as MealKitService;
    await new MealKitController(kits).list({});
    expect(kits.kits).toHaveBeenCalledWith(2);
  });
});
