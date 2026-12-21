import { unsignedWebhookAllowed } from './unsigned-webhook';

describe('unsignedWebhookAllowed: webhook chưa cấu hình bí mật', () => {
  it('chỉ NODE_ENV=test mới tự cho qua', () => {
    expect(unsignedWebhookAllowed({ NODE_ENV: 'test' })).toBe(true);
    expect(unsignedWebhookAllowed({ NODE_ENV: 'development' })).toBe(false);
    expect(unsignedWebhookAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(unsignedWebhookAllowed({})).toBe(false);
  });

  it('máy dev mở bằng ALLOW_UNSIGNED_WEBHOOKS, production không bao giờ mở', () => {
    for (const on of ['1', 'true', 'TRUE', ' on ', 'yes']) expect(unsignedWebhookAllowed({ NODE_ENV: 'development', ALLOW_UNSIGNED_WEBHOOKS: on })).toBe(true);
    for (const off of ['', '0', 'false', 'off', 'no', 'bật']) expect(unsignedWebhookAllowed({ NODE_ENV: 'development', ALLOW_UNSIGNED_WEBHOOKS: off })).toBe(false);
    expect(unsignedWebhookAllowed({ NODE_ENV: 'production', ALLOW_UNSIGNED_WEBHOOKS: '1' })).toBe(false);
    expect(unsignedWebhookAllowed({ ALLOW_UNSIGNED_WEBHOOKS: '1' })).toBe(false);
  });
});
