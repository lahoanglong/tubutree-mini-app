import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { ConciergeService } from './concierge.service';
import type { LlmClient } from './llm.client';

const product = (id: string, name: string, price: number, stockVars = [{ id: `v-${id}`, retailPrice: price, salePrice: null as number | null }]) => ({
  id,
  name,
  slug: id,
  thumbnail: null,
  tags: [],
  variations: stockVars,
});

function make(opts: { rows?: unknown[]; cfg?: Record<string, unknown>; llm?: Partial<LlmClient> | null; stores?: { id: string; freeShipFrom: number | null; shippingFee?: number | null }[] }) {
  const findMany = jest.fn().mockResolvedValue(opts.rows ?? []);
  const storeFind = jest.fn().mockResolvedValue(opts.stores ?? []);
  const cfg: Record<string, unknown> = { 'zones.ai_concierge_enabled': true, 'zones.enabled': true, 'zones.flower_enabled': true, 'zones.food_enabled': true, 'catalog.zone_storefronts': { flower: 'sf-f', food: 'sf-d' }, ...opts.cfg };
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) } as unknown as SystemConfigService;
  const svc = new ConciergeService({ product: { findMany }, storefront: { findMany: storeFind } } as unknown as PrismaService, config, opts.llm === null ? undefined : (opts.llm as LlmClient));
  return { svc, findMany, storeFind };
}

const shopItem = (id: string, name: string, price: number) => ({ ...product(id, name, price), fulfilment: 'MERCHANT', storefrontId: 'sf-d' });

describe('ConciergeService.pickFlowers', () => {
  it('chỉ đọc hàng công khai của gian hàng hoa, lọc theo thẻ dịp, chỉ phân loại còn tồn', async () => {
    const { svc, findMany } = make({ rows: [product('a', 'Bó hồng', 450_000)] });
    const r = await svc.pickFlowers('sinh-nhat', 500_000);
    const arg = findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ ...PUBLIC_PRODUCT_WHERE, storefrontId: { in: ['sf-f'] }, tags: { hasSome: ['dip-sinh-nhat', 'bo-hoa', 'hoa-hong-ecuador', 'set-hoa-qua'] } });
    expect(arg.select.variations.where.stock).toEqual({ gt: 0 });
    expect(r.products).toEqual([{ id: 'a', name: 'Bó hồng', slug: 'a', thumbnail: null, price: 450_000, variationId: 'v-a' }]);
  });

  it('lấy giá khuyến mãi thấp nhất của phân loại còn tồn; sản phẩm hết phân loại bị bỏ', async () => {
    const { svc } = make({
      rows: [
        product('a', 'Bó hồng', 0, [{ id: 'v1', retailPrice: 500_000, salePrice: 400_000 }, { id: 'v2', retailPrice: 450_000, salePrice: null }]),
        product('b', 'Bó cúc', 0, []),
      ],
    });
    const r = await svc.pickFlowers('sinh-nhat', 450_000);
    expect(r.products.map((p) => [p.id, p.price, p.variationId])).toEqual([['a', 400_000, 'v1']]);
  });

  it.each([
    ['cờ trợ lý tắt (mặc định)', { 'zones.ai_concierge_enabled': false }],
    ['cờ khu hoa tắt', { 'zones.flower_enabled': false }],
    ['khu chưa bật', { 'zones.enabled': false }],
    ['chưa gắn gian hàng', { 'catalog.zone_storefronts': {} }],
  ])('%s → 404, không chạm DB', async (_n, cfg) => {
    const { svc, findMany } = make({ cfg });
    await expect(svc.pickFlowers('tet', 500_000)).rejects.toBeInstanceOf(NotFoundException);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('ConciergeService.mealKit', () => {
  it('dựng giỏ từ món còn hàng của gian hàng thực phẩm và trả variationId để thêm giỏ', async () => {
    const { svc, findMany } = make({
      rows: [product('p', 'Thịt ba chỉ heo', 90_000), product('v1', 'Rau muống', 30_000), product('v2', 'Cà chua', 40_000), product('x', 'Chuối', 40_000)],
    });
    const r = await svc.mealKit(200_000);
    expect(findMany.mock.calls[0][0].where.storefrontId).toEqual({ in: ['sf-d'] });
    expect(r.baskets).toHaveLength(1);
    expect(r.baskets[0]!.freeship).toBe(true);
    expect(r.baskets[0]!.items.map((i) => i.variationId)).toEqual(['v-p', 'v-v1', 'v-v2', 'v-x']);
  });

  it('hàng kho Tubu: mốc miễn phí giao theo cấu hình chung shipping.free_threshold, không hỏi bảng gian hàng', async () => {
    const { svc, storeFind } = make({ rows: [product('p', 'Thịt ba chỉ heo', 90_000), product('v1', 'Rau muống', 30_000)], cfg: { 'shipping.free_threshold': 150_000 } });
    const r = await svc.mealKit(200_000);
    expect(r.baskets[0]).toMatchObject({ total: 120_000, freeshipFrom: 150_000, freeship: false, freeshipGap: 30_000 });
    expect(storeFind).not.toHaveBeenCalled();
  });

  it('hàng gian hàng đối tác: theo freeShipFrom của gian hàng; gian hàng không đặt mốc thì không hứa miễn phí giao', async () => {
    const rows = [shopItem('p', 'Thịt ba chỉ heo', 90_000), shopItem('v1', 'Rau muống', 30_000), shopItem('v2', 'Cà chua', 40_000)];
    const withFrom = make({ rows, stores: [{ id: 'sf-d', freeShipFrom: 300_000 }] });
    const a = await withFrom.svc.mealKit(200_000);
    expect(withFrom.storeFind).toHaveBeenCalledWith({ where: { id: { in: ['sf-d'] } }, select: { id: true, freeShipFrom: true, shippingFee: true } });
    expect(a.baskets[0]).toMatchObject({ freeshipFrom: 300_000, freeship: false, freeshipGap: 300_000 - a.baskets[0]!.total });
    const noFrom = await make({ rows, stores: [{ id: 'sf-d', freeShipFrom: null }] }).svc.mealKit(200_000);
    expect(noFrom.baskets[0]).toMatchObject({ freeshipFrom: null, freeship: false, freeshipGap: 0 });
  });

  it('gian hàng đặt phí giao 0 → giỏ luôn miễn phí giao, không báo "còn thiếu" theo freeShipFrom', async () => {
    const rows = [shopItem('p', 'Thịt ba chỉ heo', 90_000), shopItem('v1', 'Rau muống', 30_000), shopItem('v2', 'Cà chua', 40_000)];
    const r = await make({ rows, stores: [{ id: 'sf-d', freeShipFrom: 300_000, shippingFee: 0 }] }).svc.mealKit(200_000);
    expect(r.baskets[0]).toMatchObject({ freeshipFrom: 0, freeship: true, freeshipGap: 0 });
  });

  it('khu thực phẩm tắt → 404', async () => {
    const { svc } = make({ cfg: { 'zones.food_enabled': false } });
    await expect(svc.mealKit(200_000)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ConciergeService.writeCard', () => {
  const input = { occasion: 'sinh-nhat' as const, recipient: 'Mai', tone: 'am-ap' as const };

  it('chưa cấu hình LLM → câu mẫu có tên người nhận', async () => {
    const { svc } = make({ llm: { isConfigured: () => false } });
    const r = await svc.writeCard('u1', input);
    expect(r.source).toBe('template');
    expect(r.cards).toHaveLength(3);
    expect(new Set(r.cards).size).toBe(3);
    expect(r.cards.every((c) => c.includes('Mai'))).toBe(true);
  });

  it('LLM trả lời → làm sạch, giữ trong 200 ký tự, source=ai; prompt không rò hướng dẫn vào lời chúc', async () => {
    const complete = jest.fn().mockResolvedValue('1. "Chúc Mai sinh nhật thật vui."\n- Tuổi mới thật nhiều niềm vui nhé Mai.\n\n3) Mai luôn khoẻ và hạnh phúc.');
    const { svc } = make({ llm: { isConfigured: () => true, complete } });
    const r = await svc.writeCard('u1', { ...input, note: 'mẹ thích hoa hồng' });
    expect(r).toEqual({ cards: ['Chúc Mai sinh nhật thật vui.', 'Tuổi mới thật nhiều niềm vui nhé Mai.', 'Mai luôn khoẻ và hạnh phúc.'], source: 'ai' });
    const sent = complete.mock.calls[0][0] as Array<{ role: string; content: string }>;
    expect(sent[1]!.content).toContain('mẹ thích hoa hồng');
  });

  it('AI chỉ trả 1 dòng → bù câu mẫu cho đủ 3, không trùng', async () => {
    const { svc } = make({ llm: { isConfigured: () => true, complete: jest.fn().mockResolvedValue('Chúc Mai vui.') } });
    const r = await svc.writeCard('u1', input);
    expect(r.source).toBe('ai');
    expect(r.cards).toHaveLength(3);
    expect(new Set(r.cards).size).toBe(3);
    expect(r.cards[0]).toBe('Chúc Mai vui.');
  });

  it('LLM lỗi hoặc trả rỗng → câu mẫu, không ném lỗi', async () => {
    const bad = make({ llm: { isConfigured: () => true, complete: jest.fn().mockRejectedValue(new Error('x')) } });
    expect((await bad.svc.writeCard('u1', input)).source).toBe('template');
    const empty = make({ llm: { isConfigured: () => true, complete: jest.fn().mockResolvedValue('  ') } });
    expect((await empty.svc.writeCard('u1', input)).source).toBe('template');
  });

  it('quá 15 lượt AI mỗi giờ → câu mẫu, không gọi LLM thêm', async () => {
    const complete = jest.fn().mockResolvedValue('Chúc vui.');
    const { svc } = make({ llm: { isConfigured: () => true, complete } });
    for (let i = 0; i < 15; i++) await svc.writeCard('u1', input);
    expect(complete).toHaveBeenCalledTimes(15);
    expect((await svc.writeCard('u1', input)).source).toBe('template');
    expect(complete).toHaveBeenCalledTimes(15);
    expect((await svc.writeCard('u2', input)).source).toBe('ai');
  });
});
