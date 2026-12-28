import type { SystemConfigService } from './system-config.service';
import { buildPublicConfig } from './public-config';

const cfg = (values: Record<string, unknown> = {}, failing: string[] = []) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (failing.includes(key)) throw new Error(`config ${key}`);
      return key in values ? values[key] : fallback;
    }),
  }) as unknown as SystemConfigService;

const LANDING = 'campaign.tet_landing_enabled';
const SETS = 'campaign.tet_gift_sets_enabled';

describe('public config: tetPageEnabled (trang /tet đang mở)', () => {
  it('cả hai cờ tắt: không có khoá', async () => {
    expect(await buildPublicConfig(cfg())).not.toHaveProperty('tetPageEnabled');
  });

  it.each([LANDING, SETS])('bật riêng %s là trang mở', async (key) => {
    expect((await buildPublicConfig(cfg({ [key]: true }))).tetPageEnabled).toBe(true);
  });

  it('chỉ đúng boolean true; đọc lỗi thì coi như tắt, cấu hình công khai vẫn trả', async () => {
    expect(await buildPublicConfig(cfg({ [LANDING]: 'true', [SETS]: 1 }))).not.toHaveProperty('tetPageEnabled');
    expect(await buildPublicConfig(cfg({ [LANDING]: true }, [LANDING, SETS]))).not.toHaveProperty('tetPageEnabled');
  });
});
