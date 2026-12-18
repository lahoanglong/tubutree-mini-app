import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';

const SECRET = 'chodeli-secret-not-for-prod-0123456789';
const base = {
  NODE_ENV: 'production',
  PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/api/partner/orders/inbound',
  PARTNER_B2C_ORDER_WEBHOOK_SECRET: SECRET,
};

describe('readChodeliPartnerOrderEnv', () => {
  it('mặc định tắt dù đủ URL và khoá', () => {
    const env = readChodeliPartnerOrderEnv(base);
    expect(env.flagOn).toBe(false);
    expect(env.active).toBe(false);
  });

  it('chỉ đúng chuỗi "true" mới bật', () => {
    for (const v of ['1', 'TRUE', 'yes', ''])
      expect(
        readChodeliPartnerOrderEnv({ ...base, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: v }).active,
      ).toBe(false);
    expect(
      readChodeliPartnerOrderEnv({ ...base, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true' }).active,
    ).toBe(true);
  });

  it('cờ bật nhưng thiếu hoặc sai URL/khoá thì không active', () => {
    const on = { ...base, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true' };
    expect(
      readChodeliPartnerOrderEnv({ ...on, PARTNER_B2C_ORDER_WEBHOOK_URL: undefined }),
    ).toMatchObject({ active: false, status: { URL: 'missing', SECRET: 'ok' } });
    expect(
      readChodeliPartnerOrderEnv({
        ...on,
        PARTNER_B2C_ORDER_WEBHOOK_URL: 'http://erp.example.test/api/partner/orders/inbound',
      }),
    ).toMatchObject({ active: false, status: { URL: 'invalid' } });
    expect(
      readChodeliPartnerOrderEnv({
        ...on,
        PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://u:p@erp.example.test/',
      }).active,
    ).toBe(false);
    expect(
      readChodeliPartnerOrderEnv({ ...on, PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'short' }),
    ).toMatchObject({ active: false, status: { SECRET: 'invalid' } });
  });

  it('chỉ nhận đúng đường dẫn /api/partner/orders/inbound: đường cũ, dấu / cuối (ERP trả 308) hay query đều là sai', () => {
    const on = { ...base, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true' };
    for (const url of [
      'https://erp.example.test/api/integrations/partner-b2c/orders',
      'https://erp.example.test/api/partner/orders/inbound/',
      'https://erp.example.test/api/partner/orders/inbound?x=1',
      'https://erp.example.test/',
    ])
      expect(
        readChodeliPartnerOrderEnv({ ...on, PARTNER_B2C_ORDER_WEBHOOK_URL: url }),
      ).toMatchObject({ active: false, status: { URL: 'invalid' } });
    expect(readChodeliPartnerOrderEnv(on)).toMatchObject({
      active: true,
      url: 'https://erp.example.test/api/partner/orders/inbound',
    });
  });

  it('http://localhost chỉ được ngoài production', () => {
    const on = {
      ...base,
      PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true',
      PARTNER_B2C_ORDER_WEBHOOK_URL: 'http://localhost:4000/api/partner/orders/inbound',
    };
    expect(readChodeliPartnerOrderEnv({ ...on, NODE_ENV: 'development' }).active).toBe(true);
    expect(readChodeliPartnerOrderEnv({ ...on, NODE_ENV: 'production' }).active).toBe(false);
  });
});
