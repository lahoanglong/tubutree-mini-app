import { httpsUrlOrNull } from './admin-orders-banner';
import { buildPublicConfig } from './public-config';
import { SystemConfigService } from './system-config.service';

const cfg = (values: Record<string, unknown> = {}, failing: string[] = []) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (failing.includes(key)) throw new Error(`config ${key}`);
      return key in values ? values[key] : fallback;
    }),
  }) as unknown as SystemConfigService;

const FLAG = 'admin.orders_moved_banner_enabled';
const URL_KEY = 'admin.mss_orders_url';

describe('httpsUrlOrNull', () => {
  it('chỉ nhận https hợp lệ', () => {
    expect(httpsUrlOrNull('https://mss.example.com/orders')).toBe('https://mss.example.com/orders');
    expect(httpsUrlOrNull('  https://mss.example.com/a?b=1  ')).toBe('https://mss.example.com/a?b=1');
    for (const bad of ['', '   ', 'http://mss.example.com', 'ftp://x.com', 'javascript:alert(1)', 'mss.example.com', 'https://', 'https://u:p@mss.example.com', 'https://mss .com', 'https://a.com/' + 'x'.repeat(300), null, undefined, 5, {}]) {
      expect(httpsUrlOrNull(bad)).toBeNull();
    }
  });
});

describe('public config: adminOrdersMssUrl (W323)', () => {
  it('mặc định null; cờ tắt thì null dù có đường dẫn', async () => {
    expect((await buildPublicConfig(cfg())).adminOrdersMssUrl).toBeNull();
    expect((await buildPublicConfig(cfg({ [URL_KEY]: 'https://mss.example.com/orders' }))).adminOrdersMssUrl).toBeNull();
    expect((await buildPublicConfig(cfg({ [FLAG]: false, [URL_KEY]: 'https://mss.example.com/orders' }))).adminOrdersMssUrl).toBeNull();
  });

  it('cờ bật + https hợp lệ thì trả đường dẫn; http, rỗng hay chuỗi lạ thì null', async () => {
    expect((await buildPublicConfig(cfg({ [FLAG]: true, [URL_KEY]: 'https://mss.example.com/orders' }))).adminOrdersMssUrl).toBe('https://mss.example.com/orders');
    for (const bad of ['http://mss.example.com', '', 'không phải link']) {
      expect((await buildPublicConfig(cfg({ [FLAG]: true, [URL_KEY]: bad }))).adminOrdersMssUrl).toBeNull();
    }
  });

  it('cờ chỉ đúng boolean true mới bật ("true"/1 thì tắt); đọc lỗi thì null, phần còn lại vẫn trả', async () => {
    expect((await buildPublicConfig(cfg({ [FLAG]: 'true', [URL_KEY]: 'https://mss.example.com/o' }))).adminOrdersMssUrl).toBeNull();
    expect((await buildPublicConfig(cfg({ [FLAG]: 1, [URL_KEY]: 'https://mss.example.com/o' }))).adminOrdersMssUrl).toBeNull();
    const broken = await buildPublicConfig(cfg({ [FLAG]: true }, [URL_KEY]));
    expect(broken.adminOrdersMssUrl).toBeNull();
    expect(broken.freeshipThreshold).toBeDefined();
    expect((await buildPublicConfig(cfg({ [URL_KEY]: 'https://mss.example.com/o' }, [FLAG]))).adminOrdersMssUrl).toBeNull();
  });
});

describe('luật ghi của hai khoá biển báo (W323)', () => {
  const prisma = (): ConstructorParameters<typeof SystemConfigService>[0] =>
    ({
      systemConfig: { findUnique: jest.fn(async () => ({ key: 'x', value: false })), upsert: jest.fn(async () => ({})), update: jest.fn(async () => ({})), create: jest.fn(async () => ({})) },
      systemConfigHistory: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (fn: unknown) => (typeof fn === 'function' ? fn({}) : fn)),
    }) as never;

  it('cả hai khoá có luật ghi (nên không vô hình ở tab Cấu hình)', () => {
    expect(SystemConfigService.hasWriteRule(FLAG)).toBe(true);
    expect(SystemConfigService.hasWriteRule(URL_KEY)).toBe(true);
  });

  it('cờ: chỉ boolean; đường dẫn: rỗng hoặc https hợp lệ, còn lại bị chặn', async () => {
    const service = new SystemConfigService(prisma());
    await expect(service.set(FLAG, 'true' as never, 'admin-it')).rejects.toThrow();
    await expect(service.set(URL_KEY, 'http://mss.example.com' as never, 'admin-it')).rejects.toThrow();
    await expect(service.set(URL_KEY, 'abc' as never, 'admin-it')).rejects.toThrow();
    await expect(service.set(URL_KEY, 'https://u:p@x.com' as never, 'admin-it')).rejects.toThrow();
    await expect(service.set(URL_KEY, 5 as never, 'admin-it')).rejects.toThrow();
  });
});
