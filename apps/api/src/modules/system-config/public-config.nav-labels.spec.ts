import type { SystemConfigService } from './system-config.service';
import { buildPublicConfig } from './public-config';

const cfg = (values: Record<string, unknown> = {}, failing: string[] = []) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (failing.includes(key)) throw new Error(`config ${key}`);
      return key in values ? values[key] : fallback;
    }),
  }) as unknown as SystemConfigService;

describe('public config: webNavLabelsV2Enabled (W327, web.nav_labels_v2_enabled)', () => {
  it('mặc định TẮT; chỉ đúng boolean true mới bật; đọc lỗi thì tắt, phần còn lại vẫn trả', async () => {
    expect((await buildPublicConfig(cfg())).webNavLabelsV2Enabled).toBe(false);
    expect((await buildPublicConfig(cfg({ 'web.nav_labels_v2_enabled': true }))).webNavLabelsV2Enabled).toBe(true);
    for (const v of ['true', 1, null]) expect((await buildPublicConfig(cfg({ 'web.nav_labels_v2_enabled': v }))).webNavLabelsV2Enabled).toBe(false);
    const broken = await buildPublicConfig(cfg({}, ['web.nav_labels_v2_enabled']));
    expect(broken.webNavLabelsV2Enabled).toBe(false);
    expect(broken.freeshipThreshold).toBeDefined();
  });
});
