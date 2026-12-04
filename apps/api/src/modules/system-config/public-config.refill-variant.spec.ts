import type { SystemConfigService } from './system-config.service';
import { buildPublicConfig } from './public-config';

const cfg = (values: Record<string, unknown> = {}, failing: string[] = []) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (failing.includes(key)) throw new Error(`config ${key}`);
      return key in values ? values[key] : fallback;
    }),
  }) as unknown as SystemConfigService;

describe('public config: refillVariantUiEnabled (W301/R1, catalog.refill_variant_ui_enabled)', () => {
  it('mặc định TẮT, và luôn có khoá trong cấu hình công khai', async () => {
    const out = await buildPublicConfig(cfg());
    expect(out.refillVariantUiEnabled).toBe(false);
    expect(out.refillFirstEnabled).toBe(false);
  });

  it('chỉ đúng boolean true mới bật; chuỗi "true" hay số 1 thì tắt', async () => {
    expect((await buildPublicConfig(cfg({ 'catalog.refill_variant_ui_enabled': true }))).refillVariantUiEnabled).toBe(true);
    expect((await buildPublicConfig(cfg({ 'catalog.refill_variant_ui_enabled': 'true' }))).refillVariantUiEnabled).toBe(false);
    expect((await buildPublicConfig(cfg({ 'catalog.refill_variant_ui_enabled': 1 }))).refillVariantUiEnabled).toBe(false);
  });

  it('độc lập với cờ cặp Refill: bật một cờ không bật cờ kia (app kiểm cả hai)', async () => {
    const only = await buildPublicConfig(cfg({ 'catalog.refill_variant_ui_enabled': true }));
    expect(only.refillFirstEnabled).toBe(false);
    const first = await buildPublicConfig(cfg({ 'catalog.refill_first_enabled': true }));
    expect(first.refillVariantUiEnabled).toBe(false);
  });

  it('đọc cờ lỗi thì tắt, phần còn lại của cấu hình công khai vẫn trả', async () => {
    const out = await buildPublicConfig(cfg({ 'catalog.refill_first_enabled': true }, ['catalog.refill_variant_ui_enabled']));
    expect(out.refillVariantUiEnabled).toBe(false);
    expect(out.refillFirstEnabled).toBe(true);
  });
});

describe('public config: cờ Đổi rác dùng chung (TB-08)', () => {
  it('mặc định tắt cả hai; chỉ đúng boolean true mới bật; đọc lỗi thì tắt', async () => {
    const off = await buildPublicConfig(cfg());
    expect(off.wasteCollectGuideEnabled).toBe(false);
    expect(off.wasteSimplePickEnabled).toBe(false);
    const on = await buildPublicConfig(cfg({ 'waste.collect_guide_enabled': true, 'waste.simple_pick_enabled': 'true' }));
    expect(on.wasteCollectGuideEnabled).toBe(true);
    expect(on.wasteSimplePickEnabled).toBe(false);
    const broken = await buildPublicConfig(cfg({}, ['waste.collect_guide_enabled', 'waste.simple_pick_enabled']));
    expect(broken.wasteCollectGuideEnabled).toBe(false);
    expect(broken.wasteSimplePickEnabled).toBe(false);
  });

  it('không nằm trong seed.ts (waste.* chưa nạp: waste-config.keys.spec đứng nguyên)', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { join } = require('node:path') as typeof import('node:path');
    const seed = readFileSync(join(__dirname, '../../../prisma/seed.ts'), 'utf-8');
    expect(seed).not.toContain('waste.collect_guide_enabled');
    expect(seed).not.toContain('waste.simple_pick_enabled');
  });
});
