import type { SystemConfigService } from './system-config.service';
import { buildPublicConfig } from './public-config';

const cfg = (values: Record<string, unknown> = {}, failing: string[] = []) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (failing.includes(key)) throw new Error(`config ${key}`);
      return key in values ? values[key] : fallback;
    }),
  }) as unknown as SystemConfigService;

describe('public config: webClientErrorReportEnabled (W346, web.client_error_report_enabled)', () => {
  it('mặc định TẮT; chỉ đúng boolean true mới bật; đọc lỗi thì tắt, phần còn lại vẫn trả', async () => {
    expect((await buildPublicConfig(cfg())).webClientErrorReportEnabled).toBe(false);
    expect((await buildPublicConfig(cfg({ 'web.client_error_report_enabled': true }))).webClientErrorReportEnabled).toBe(true);
    for (const v of ['true', 1, null]) expect((await buildPublicConfig(cfg({ 'web.client_error_report_enabled': v }))).webClientErrorReportEnabled).toBe(false);
    const broken = await buildPublicConfig(cfg({}, ['web.client_error_report_enabled']));
    expect(broken.webClientErrorReportEnabled).toBe(false);
    expect(broken.freeshipThreshold).toBeDefined();
  });
});
