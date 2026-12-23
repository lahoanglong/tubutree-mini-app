import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCTION_MINIAPP_ID, evaluateEnv } from './env-checks';
import { GOOD_ENV, SECRET_ENV_KEYS, byId, envWith } from './go-live.fixtures';

const status = (patch: Record<string, string | undefined>, id: string) => byId(evaluateEnv(envWith(patch)), id).status;

describe('evaluateEnv', () => {
  it('môi trường tốt: mọi dòng PASS', () => {
    const bad = evaluateEnv(GOOD_ENV).filter((r) => r.status !== 'PASS');
    expect(bad).toEqual([]);
  });

  it('mọi WARN/FAIL đều có cách sửa, PASS thì không', () => {
    const results = evaluateEnv(envWith({ JWT_ACCESS_SECRET: '', PANCAKE_API_KEY: '', GOMDON_PHONE: '', OPS_ALERT_WEBHOOK_URL: '' }));
    for (const r of results) {
      if (r.status === 'PASS') expect(r.hint).toBe('');
      else expect(r.hint.length).toBeGreaterThan(10);
    }
  });

  it('không bao giờ in giá trị bí mật, kể cả khi sai', () => {
    const broken = envWith({ JWT_ACCESS_SECRET: 'short', SMTP_PORT: 'abc', GOMDON_PHONE: '' });
    for (const env of [GOOD_ENV, broken]) {
      const dump = JSON.stringify(evaluateEnv(env));
      for (const key of SECRET_ENV_KEYS) {
        const v = env[key];
        if (v && v.length >= 5) expect(dump).not.toContain(v);
      }
      expect(dump).not.toContain('db-pass-zz91');
      expect(dump).not.toContain('xoxb-secret-path');
    }
  });

  describe('ZALO_BRIDGE_SECRET (cầu nối chat Zalo)', () => {
    const present = (patch: Record<string, string | undefined>) => evaluateEnv(envWith(patch)).some((r) => r.id === 'env.zalo.bridge_secret');
    it('không đặt thì không có dòng (cầu nối là tuỳ chọn)', () => expect(present({ ZALO_BRIDGE_SECRET: '' })).toBe(false));
    it('đã đặt: dưới 32 ký tự FAIL, đủ PASS', () => {
      expect(status({ ZALO_BRIDGE_SECRET: 'abc' }, 'env.zalo.bridge_secret')).toBe('FAIL');
      expect(status({ ZALO_BRIDGE_SECRET: 'a'.repeat(31) }, 'env.zalo.bridge_secret')).toBe('FAIL');
      expect(status({ ZALO_BRIDGE_SECRET: 'b1'.repeat(16) }, 'env.zalo.bridge_secret')).toBe('PASS');
    });
  });

  describe('NODE_ENV', () => {
    it.each([
      ['production', 'PASS'],
      ['development', 'FAIL'],
      [undefined, 'FAIL'],
    ])('%s thì %s', (v, expected) => {
      expect(status({ NODE_ENV: v }, 'env.node_env')).toBe(expected);
    });
  });

  describe('bộ kiểm schema', () => {
    it('PASS với env tốt', () => expect(status({}, 'env.schema')).toBe('PASS'));
    it('FAIL và chỉ nêu tên khoá, không nêu giá trị', () => {
      const r = byId(evaluateEnv(envWith({ JWT_ACCESS_SECRET: 'tooshort', PANCAKE_WEBHOOK_SECRET: '' })), 'env.schema');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('JWT_ACCESS_SECRET');
      expect(r.detail).toContain('PANCAKE_WEBHOOK_SECRET');
      expect(r.detail).not.toContain('tooshort');
    });
  });

  describe('DATABASE_URL', () => {
    it('thiếu thì FAIL', () => expect(status({ DATABASE_URL: undefined }, 'env.database_url')).toBe('FAIL'));
    it('không đọc được thì FAIL và không in chuỗi', () => {
      const r = byId(evaluateEnv(envWith({ DATABASE_URL: 'not a url' })), 'env.database_url');
      expect(r.status).toBe('FAIL');
      expect(r.detail).not.toContain('not a url');
    });
    it('không phải postgres thì FAIL', () => expect(status({ DATABASE_URL: 'mysql://u:p@h/db' }, 'env.database_url')).toBe('FAIL'));
    it('trỏ localhost thì WARN', () => expect(status({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db?connection_limit=20' }, 'env.database_url')).toBe('WARN'));
    it('thiếu connection_limit thì WARN', () => expect(status({ DATABASE_URL: 'postgresql://u:p@postgres:5432/db' }, 'env.database_url')).toBe('WARN'));
    it('không ghi cổng thì hiện 5432', () => {
      const r = byId(evaluateEnv(envWith({ DATABASE_URL: 'postgresql://u:p@postgres/tubutree?connection_limit=20' })), 'env.database_url');
      expect(r.detail).toBe('trỏ postgres:5432/tubutree');
    });
    it('đủ thì PASS và chỉ in host, cổng, tên DB', () => {
      const r = byId(evaluateEnv(GOOD_ENV), 'env.database_url');
      expect(r.status).toBe('PASS');
      expect(r.detail).toBe('trỏ postgres:5432/tubutree');
    });
  });

  describe('khoá JWT', () => {
    const long = 'Zq8Lm3Vx7Tn1Bw5Rk9Yd2Hc6Jf4Pg0SaUe';
    it.each([
      ['thiếu', undefined, 'FAIL'],
      ['là giá trị mẫu', 'dev-access-secret-change-me-please', 'FAIL'],
      ['dưới 16 ký tự', 'abc123', 'FAIL'],
      ['16 đến 31 ký tự', 'Zq8Lm3Vx7Tn1Bw5Rk9Yd', 'FAIL'],
      ['từ 32 ký tự', long, 'PASS'],
    ])('access %s thì %s', (_label, value, expected) => {
      expect(status({ JWT_ACCESS_SECRET: value }, 'env.jwt_access')).toBe(expected);
    });

    it('ngoài production 16 đến 31 ký tự chỉ cảnh báo (schema chỉ đòi 16)', () => {
      expect(status({ NODE_ENV: 'development', JWT_ACCESS_SECRET: 'Zq8Lm3Vx7Tn1Bw5Rk9Yd' }, 'env.jwt_access')).toBe('WARN');
    });

    it('refresh cũng được kiểm riêng', () => {
      expect(status({ JWT_REFRESH_SECRET: 'abc123' }, 'env.jwt_refresh')).toBe('FAIL');
      expect(status({}, 'env.jwt_refresh')).toBe('PASS');
    });

    it('hai khoá giống nhau thì FAIL', () => {
      expect(status({ JWT_ACCESS_SECRET: long, JWT_REFRESH_SECRET: long }, 'env.jwt_distinct')).toBe('FAIL');
      expect(status({}, 'env.jwt_distinct')).toBe('PASS');
    });

    it('không có dòng distinct khi thiếu một khoá', () => {
      expect(evaluateEnv(envWith({ JWT_REFRESH_SECRET: undefined })).some((r) => r.id === 'env.jwt_distinct')).toBe(false);
    });
  });

  describe('CORS_ORIGINS', () => {
    it.each([
      ['rỗng', '', 'FAIL'],
      ['chỉ dấu phẩy', ' , ', 'FAIL'],
      ['có dấu *', 'https://*.tubutree.com', 'WARN'],
      ['không https', 'http://app.tubutree.com', 'WARN'],
      ['dấu / ở cuối', 'https://app.tubutree.com/', 'WARN'],
      ['localhost', 'https://localhost', 'WARN'],
      ['đúng', 'https://app.tubutree.com,https://tubutree.com', 'PASS'],
    ])('%s thì %s', (_label, value, expected) => {
      expect(status({ CORS_ORIGINS: value }, 'env.cors')).toBe(expected);
    });
  });

  describe('cookie', () => {
    it.each([
      ['lax', 'PASS'],
      ['strict', 'PASS'],
      ['none', 'WARN'],
      ['bậy', 'FAIL'],
    ])('SAMESITE %s thì %s', (v, expected) => {
      expect(status({ AUTH_COOKIE_SAMESITE: v }, 'env.cookie_samesite')).toBe(expected);
    });

    it('SAMESITE trống tính là lax', () => expect(status({ AUTH_COOKIE_SAMESITE: '' }, 'env.cookie_samesite')).toBe('PASS'));

    it.each([
      ['', 'PASS'],
      ['.tubutree.com', 'PASS'],
      ['tubutree.com', 'PASS'],
      ['https://tubutree.com', 'FAIL'],
      ['tubutree.com:443', 'FAIL'],
      ['.khac-domain.vn', 'WARN'],
    ])('DOMAIN "%s" thì %s', (v, expected) => {
      expect(status({ AUTH_COOKIE_DOMAIN: v }, 'env.cookie_domain')).toBe(expected);
    });
  });

  describe('THROTTLE_BYPASS_TOKEN', () => {
    const token = 'tb-Mn4Bv7Cx1Zl9Kj2Hg5Fd8Sa3Pq6Wr0Ey';
    it('không đặt thì WARN kèm cách sinh token', () => {
      const r = byId(evaluateEnv(envWith({ THROTTLE_BYPASS_TOKEN: '' })), 'env.throttle_bypass');
      expect(r.status).toBe('WARN');
      expect(r.hint).toContain('openssl rand -hex 32');
    });
    it('đặt đủ 32 ký tự thì PASS và không in token', () => {
      const r = byId(evaluateEnv(envWith({ THROTTLE_BYPASS_TOKEN: token })), 'env.throttle_bypass');
      expect(r.status).toBe('PASS');
      expect(JSON.stringify(r)).not.toContain(token);
    });
    it('ngắn hơn 32 ký tự thì FAIL vì API không khởi động', () => {
      expect(status({ THROTTLE_BYPASS_TOKEN: 'ngan-qua-khong-du-32-ky-tu' }, 'env.throttle_bypass')).toBe('FAIL');
    });
  });

  describe('PHONE_HMAC_SECRET (mã băm SĐT, tubu-w11-01)', () => {
    const secret = 'ph-Rk2Tw8Yq5Ue1Io7Pa4Sd0Fg3Hj6Kl9Zx';
    it('không đặt thì WARN, không bao giờ FAIL: API vẫn chạy với khoá suy ra từ JWT_ACCESS_SECRET', () => {
      const r = byId(evaluateEnv(envWith({ PHONE_HMAC_SECRET: undefined })), 'env.phone_hmac');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('JWT_ACCESS_SECRET');
      expect(r.hint).toContain('openssl rand -hex 32');
      expect(r.hint).toContain('Giờ vàng');
      expect(r.hint).toContain('PHONE_OTP_ENABLED');
      expect(r.hint).toContain('10 phút');
      expect(status({ PHONE_HMAC_SECRET: '   ' }, 'env.phone_hmac')).toBe('WARN');
    });
    it('đặt đủ 32 ký tự thì PASS và không in giá trị', () => {
      const r = byId(evaluateEnv(envWith({ PHONE_HMAC_SECRET: secret })), 'env.phone_hmac');
      expect(r.status).toBe('PASS');
      expect(JSON.stringify(r)).not.toContain(secret);
    });
    it('ngắn, còn giá trị mẫu, hay trùng khoá JWT thì chỉ WARN (không chặn deploy) và không in giá trị', () => {
      for (const v of ['ngan-qua', 'changeme', 'k9Zq-access-Vb3nT7xW2mLpR8sYd4HfGc6JaQe1UoNi']) {
        const r = byId(evaluateEnv(envWith({ PHONE_HMAC_SECRET: v })), 'env.phone_hmac');
        expect(r.status).toBe('WARN');
        expect(JSON.stringify(r)).not.toContain(v);
      }
    });
    it('schema lúc khởi động nhận mọi giá trị, kể cả rỗng (bí mật này không bao giờ làm API dừng)', () => {
      for (const v of [undefined, '', 'x']) expect(status({ PHONE_HMAC_SECRET: v }, 'env.schema')).toBe('PASS');
    });
  });

  describe('Pancake', () => {
    it('thiếu khoá API hoặc mã shop thì FAIL', () => {
      expect(status({ PANCAKE_API_KEY: '' }, 'env.pancake.credentials')).toBe('FAIL');
      expect(status({ PANCAKE_SHOP_ID: undefined }, 'env.pancake.credentials')).toBe('FAIL');
      expect(status({}, 'env.pancake.credentials')).toBe('PASS');
    });
    it('token webhook: thiếu FAIL, ngắn dưới 32 ký tự FAIL, đủ PASS', () => {
      expect(status({ PANCAKE_WEBHOOK_SECRET: '' }, 'env.pancake.webhook_secret')).toBe('FAIL');
      expect(status({ PANCAKE_WEBHOOK_SECRET: 'abc' }, 'env.pancake.webhook_secret')).toBe('FAIL');
      expect(status({ PANCAKE_WEBHOOK_SECRET: 'a'.repeat(31) }, 'env.pancake.webhook_secret')).toBe('FAIL');
      expect(status({ PANCAKE_WEBHOOK_SECRET: 'a1'.repeat(16) }, 'env.pancake.webhook_secret')).toBe('PASS');
      expect(status({}, 'env.pancake.webhook_secret')).toBe('PASS');
    });
    it('base url: http hoặc rác thì FAIL, trống thì dùng mặc định', () => {
      expect(status({ PANCAKE_BASE_URL: 'http://pos.pages.fm/api/v1' }, 'env.pancake.base_url')).toBe('FAIL');
      expect(status({ PANCAKE_BASE_URL: 'abc' }, 'env.pancake.base_url')).toBe('FAIL');
      expect(status({ PANCAKE_BASE_URL: '' }, 'env.pancake.base_url')).toBe('PASS');
    });
  });

  describe('Gomdon', () => {
    it('chưa đặt tài khoản thì WARN (tính năng tuỳ chọn)', () => {
      expect(status({ GOMDON_PHONE: '', GOMDON_PASSWORD: '' }, 'env.gomdon.credentials')).toBe('WARN');
    });
    it('chỉ đặt một nửa thì FAIL', () => {
      expect(status({ GOMDON_PASSWORD: '' }, 'env.gomdon.credentials')).toBe('FAIL');
      expect(status({ GOMDON_PHONE: '' }, 'env.gomdon.credentials')).toBe('FAIL');
    });
    it('đặt đủ thì PASS', () => expect(status({}, 'env.gomdon.credentials')).toBe('PASS'));
    it('tiêu đề và cách sửa nói đúng đường Thu kèm đơn', () => {
      const r = byId(evaluateEnv(envWith({ GOMDON_PHONE: '', GOMDON_PASSWORD: '' })), 'env.gomdon.credentials');
      expect(r.title).toBe('Tài khoản Gomdon (Thu kèm đơn)');
      expect(r.hint).toContain('Chưa đặt thì cách Thu kèm đơn không mở được cho khách.');
      expect(r.hint).not.toContain('tái chế');
    });
    it('đã có tài khoản mà thiếu token webhook thì FAIL', () => {
      expect(status({ GOMDON_WEBHOOK_SECRET: '' }, 'env.gomdon.webhook_secret')).toBe('FAIL');
    });
    it('chưa có tài khoản và thiếu token webhook thì chỉ WARN', () => {
      expect(status({ GOMDON_PHONE: '', GOMDON_PASSWORD: '', GOMDON_WEBHOOK_SECRET: '' }, 'env.gomdon.webhook_secret')).toBe('WARN');
    });
    it('token webhook ngắn dưới 32 ký tự thì FAIL, đủ thì PASS', () => {
      expect(status({ GOMDON_WEBHOOK_SECRET: 'abc' }, 'env.gomdon.webhook_secret')).toBe('FAIL');
      expect(status({ GOMDON_WEBHOOK_SECRET: 'a'.repeat(31) }, 'env.gomdon.webhook_secret')).toBe('FAIL');
      expect(status({}, 'env.gomdon.webhook_secret')).toBe('PASS');
    });
    it('khoá ký GOMDON_WEBHOOK_HMAC_SECRET: không có dòng khi trống, dưới 32 ký tự thì FAIL không in khoá, đủ thì PASS', () => {
      expect(evaluateEnv(envWith({ GOMDON_WEBHOOK_HMAC_SECRET: '' })).some((r) => r.id === 'env.gomdon.webhook_hmac_secret')).toBe(false);
      const short = 'hmac-ngan-' + 'x'.repeat(20);
      const row = byId(evaluateEnv(envWith({ GOMDON_WEBHOOK_HMAC_SECRET: short })), 'env.gomdon.webhook_hmac_secret');
      expect(row.status).toBe('FAIL');
      expect(JSON.stringify(row)).not.toContain(short);
      expect(row.detail).toContain('32');
      expect(status({ GOMDON_WEBHOOK_HMAC_SECRET: 'h'.repeat(32) }, 'env.gomdon.webhook_hmac_secret')).toBe('PASS');
    });
    it('GOMDON_BASE_URL: không có dòng khi trống, http thì FAIL, https thì PASS', () => {
      expect(evaluateEnv(envWith({ GOMDON_BASE_URL: '' })).some((r) => r.id === 'env.gomdon.base_url')).toBe(false);
      expect(status({ GOMDON_BASE_URL: 'http://admin.gomdon.com.vn' }, 'env.gomdon.base_url')).toBe('FAIL');
      expect(status({ GOMDON_BASE_URL: 'https://admin.gomdon.com.vn' }, 'env.gomdon.base_url')).toBe('PASS');
    });
  });

  describe('Checkout SDK Zalo', () => {
    it('thiếu Private Key thì WARN, nói rõ cổng tắt và chỉ Callback URL', () => {
      const r = evaluateEnv(envWith({ ZALO_CHECKOUT_PRIVATE_KEY: '' })).find((x) => x.id === 'env.zalo.checkout')!;
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('ZALO_CHECKOUT_PRIVATE_KEY chưa đặt');
      expect(JSON.stringify(r)).toContain('/api/webhooks/zalo-checkout');
    });
    it('có khoá mà thiếu ZALO_MINIAPP_ID thì FAIL (cổng vẫn tắt)', () => {
      expect(status({ ZALO_MINIAPP_ID: '' }, 'env.zalo.checkout')).toBe('FAIL');
    });
    it('khoá quá ngắn thì FAIL; đủ thì PASS và không in giá trị khoá', () => {
      expect(status({ ZALO_CHECKOUT_PRIVATE_KEY: 'abc' }, 'env.zalo.checkout')).toBe('FAIL');
      const r = evaluateEnv(envWith({})).find((x) => x.id === 'env.zalo.checkout')!;
      expect(r.status).toBe('PASS');
      expect(JSON.stringify(r)).not.toContain('Bn7Cv4Xz1Lk9Jh6Gf3Ds0Aq5');
    });
  });

  describe('ZaloPay', () => {
    it('chưa đặt thì WARN, không chặn', () => {
      expect(status({ ZALOPAY_APP_ID: '', ZALOPAY_KEY1: '', ZALOPAY_KEY2: '' }, 'env.zalopay')).toBe('WARN');
    });
    it('đặt dở thì FAIL', () => expect(status({ ZALOPAY_KEY2: '' }, 'env.zalopay')).toBe('FAIL'));
    it('khoá đủ nhưng endpoint sandbox hoặc để trống thì WARN', () => {
      expect(status({ ZALOPAY_ENDPOINT: 'https://sb-openapi.zalopay.vn/v2' }, 'env.zalopay')).toBe('WARN');
      expect(status({ ZALOPAY_ENDPOINT: '' }, 'env.zalopay')).toBe('WARN');
    });
    it('khoá đủ, endpoint production thì PASS', () => expect(status({}, 'env.zalopay')).toBe('PASS'));
  });

  describe('Zalo', () => {
    it('đăng nhập: thiếu app id hoặc secret thì FAIL', () => {
      expect(status({ ZALO_APP_SECRET: '' }, 'env.zalo.login')).toBe('FAIL');
      expect(status({ ZALO_APP_ID: undefined }, 'env.zalo.login')).toBe('FAIL');
      expect(status({}, 'env.zalo.login')).toBe('PASS');
    });
    it('ZALO_APP_ID trùng ID Mini App thì FAIL, thiếu ID Mini App thì WARN, hai ID khác nhau thì PASS', () => {
      expect(status({ ZALO_APP_ID: '2070857098114207963', ZALO_MINIAPP_ID: '2070857098114207963' }, 'env.zalo.ids')).toBe('FAIL');
      expect(status({ ZALO_MINIAPP_ID: '' }, 'env.zalo.ids')).toBe('WARN');
      expect(status({ ZALO_MINIAPP_ID: undefined }, 'env.zalo.ids')).toBe('WARN');
      expect(status({}, 'env.zalo.ids')).toBe('PASS');
    });
    it('PRODUCTION_MINIAPP_ID bằng appId trong apps/miniapp/app-config.json', () => {
      const cfg = JSON.parse(readFileSync(join(__dirname, '../../../../miniapp/app-config.json'), 'utf8')) as { app: { appId: string } };
      expect(PRODUCTION_MINIAPP_ID).toBe(cfg.app.appId);
    });
    it('ZALO_APP_ID là Mini App ID production (dù ZALO_MINIAPP_ID để trống hoặc khác) thì FAIL, nêu developers.zalo.me', () => {
      for (const miniapp of ['', '999', '2070857098114207963']) {
        const r = byId(evaluateEnv(envWith({ ZALO_APP_ID: PRODUCTION_MINIAPP_ID, ZALO_MINIAPP_ID: miniapp })), 'env.zalo.ids');
        expect(r.status).toBe('FAIL');
        expect(r.hint).toContain('developers.zalo.me');
      }
    });
    it('ZALO_MINIAPP_ID khác Mini App production: WARN (môi trường thử có thể dùng Mini App riêng)', () => {
      expect(status({ ZALO_MINIAPP_ID: '999' }, 'env.zalo.ids')).toBe('WARN');
    });
    it('ID không phải chuỗi số: FAIL', () => {
      expect(status({ ZALO_APP_ID: '5657790x' }, 'env.zalo.ids')).toBe('FAIL');
      expect(status({ ZALO_MINIAPP_ID: '"2070857098114207963"' }, 'env.zalo.ids')).toBe('FAIL');
      expect(status({ ZALO_APP_ID: '565 779' }, 'env.zalo.ids')).toBe('FAIL');
      expect(status({ ZALO_APP_ID: '565779011239360460 ' }, 'env.zalo.ids')).toBe('FAIL');
    });
    it('đăng nhập: gợi ý nói rõ Mini App vẫn đăng nhập được khi thiếu secret', () => {
      const r = byId(evaluateEnv(envWith({ ZALO_APP_SECRET: '' })), 'env.zalo.login');
      expect(r.hint).toContain('Mini App');
      expect(r.hint).not.toContain('khách không đăng nhập được bằng Zalo');
    });
    it('OA: không có thì WARN, thiếu một phần thì WARN, đủ thì PASS', () => {
      expect(status({ ZALO_OA_ID: '', ZALO_OA_ACCESS_TOKEN: '', ZALO_OA_REFRESH_TOKEN: '' }, 'env.zalo.oa')).toBe('WARN');
      expect(status({ ZALO_OA_REFRESH_TOKEN: '' }, 'env.zalo.oa')).toBe('WARN');
      expect(status({}, 'env.zalo.oa')).toBe('PASS');
    });
    it('token webhook OA: trống WARN, ngắn dưới 32 ký tự FAIL, đủ PASS', () => {
      expect(status({ ZALO_OA_WEBHOOK_SECRET: '' }, 'env.zalo.oa_webhook_secret')).toBe('WARN');
      expect(status({ ZALO_OA_WEBHOOK_SECRET: 'abc' }, 'env.zalo.oa_webhook_secret')).toBe('FAIL');
      expect(status({ ZALO_OA_WEBHOOK_SECRET: 'a'.repeat(31) }, 'env.zalo.oa_webhook_secret')).toBe('FAIL');
      expect(status({}, 'env.zalo.oa_webhook_secret')).toBe('PASS');
    });
    it('webhook OA có khoá ký + ZALO_APP_ID: PASS (không cần token tĩnh), nói rõ chế độ chữ ký; thiếu ZALO_APP_ID hoặc khoá ngắn thì WARN', () => {
      const signed = { ZALO_OA_SECRET_KEY: 'oa-secret-Hd6Fk3Jw9Sz2Bn5Vc8Xm1Lq4' };
      expect(status({ ...signed, ZALO_OA_WEBHOOK_SECRET: '' }, 'env.zalo.oa_webhook_secret')).toBe('PASS');
      expect(byId(evaluateEnv(envWith(signed)), 'env.zalo.oa_webhook_secret').detail).toContain('chữ ký');
      expect(status({ ...signed, ZALO_APP_ID: '' }, 'env.zalo.oa_webhook_secret')).toBe('WARN');
      expect(status({ ZALO_OA_SECRET_KEY: 'abc' }, 'env.zalo.oa_webhook_secret')).toBe('WARN');
    });
    it('chỉ có token tĩnh: PASS và nói rõ đang dùng token (chưa có chữ ký)', () => {
      expect(byId(evaluateEnv(envWith({})), 'env.zalo.oa_webhook_secret').detail).toContain('token');
    });
    it('API Key webhook Mini App: trống WARN (gợi ý riêng, không phải sinh ngẫu nhiên), có giá trị PASS', () => {
      expect(status({ ZALO_OPEN_API_KEY: '' }, 'env.zalo.open_api_key')).toBe('WARN');
      expect(byId(evaluateEnv(envWith({ ZALO_OPEN_API_KEY: '' })), 'env.zalo.open_api_key').hint).not.toContain('openssl');
      expect(status({ ZALO_OPEN_API_KEY: 'abc' }, 'env.zalo.open_api_key')).toBe('PASS');
      expect(status({}, 'env.zalo.open_api_key')).toBe('PASS');
    });
  });

  describe('Accesstrade', () => {
    it('token webhook: thiếu FAIL, đủ PASS', () => {
      expect(status({ ACCESSTRADE_WEBHOOK_SECRET: '' }, 'env.accesstrade.webhook_secret')).toBe('FAIL');
      expect(status({}, 'env.accesstrade.webhook_secret')).toBe('PASS');
    });
    it('khoá API: thiếu WARN, đủ PASS', () => {
      expect(status({ ACCESSTRADE_TOKEN: '' }, 'env.accesstrade.api')).toBe('WARN');
      expect(status({}, 'env.accesstrade.api')).toBe('PASS');
    });
  });

  describe('Cloudinary', () => {
    it('không thấy biến nào: WARN vì không kiểm được từ server', () => {
      const r = byId(evaluateEnv(envWith({ VITE_CLOUDINARY_CLOUD_NAME: undefined, VITE_CLOUDINARY_UPLOAD_PRESET: undefined })), 'env.cloudinary');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('không kiểm được');
    });
    it('chỉ một biến thì FAIL', () => expect(status({ VITE_CLOUDINARY_UPLOAD_PRESET: undefined }, 'env.cloudinary')).toBe('FAIL'));
    it('đủ hai biến thì PASS', () => expect(status({}, 'env.cloudinary')).toBe('PASS'));
  });

  describe('báo động vận hành', () => {
    it('webhook: trống WARN, rác FAIL, http WARN, https PASS và chỉ in host', () => {
      expect(status({ OPS_ALERT_WEBHOOK_URL: '' }, 'env.ops.webhook')).toBe('WARN');
      expect(status({ OPS_ALERT_WEBHOOK_URL: 'khong-phai-url' }, 'env.ops.webhook')).toBe('FAIL');
      expect(status({ OPS_ALERT_WEBHOOK_URL: 'http://n8n.tubutree.com/hook/abc' }, 'env.ops.webhook')).toBe('WARN');
      const ok = byId(evaluateEnv(GOOD_ENV), 'env.ops.webhook');
      expect(ok.status).toBe('PASS');
      expect(ok.detail).toBe('host hooks.slack.com');
    });

    it('email: tắt WARN, dở dang FAIL, đủ PASS', () => {
      const off = { OPS_ALERT_EMAIL_TO: '', SMTP_HOST: '', SMTP_PORT: '', SMTP_SECURE: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' };
      expect(status(off, 'env.ops.email')).toBe('WARN');
      expect(status({ SMTP_HOST: '' }, 'env.ops.email')).toBe('FAIL');
      expect(status({ SMTP_PORT: '99999' }, 'env.ops.email')).toBe('FAIL');
      const ok = byId(evaluateEnv(GOOD_ENV), 'env.ops.email');
      expect(ok.status).toBe('PASS');
      expect(ok.detail).toContain('2 người nhận');
      expect(ok.detail).toContain('smtp.example-mail.com:587');
    });

    it('email qua TLS không cần tài khoản SMTP', () => {
      const r = byId(evaluateEnv(envWith({ SMTP_USER: '', SMTP_PASS: '', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_FROM: 'alerts@tubutree.com' })), 'env.ops.email');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('(TLS)');
      expect(r.detail).toContain('không đăng nhập SMTP');
    });

    it('kênh ra ngoài: không có WARN, có một PASS', () => {
      const none = { OPS_ALERT_WEBHOOK_URL: '', OPS_ALERT_EMAIL_TO: '', SMTP_HOST: '', SMTP_PORT: '', SMTP_SECURE: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' };
      expect(status(none, 'env.ops.channels')).toBe('WARN');
      expect(status({ OPS_ALERT_WEBHOOK_URL: '' }, 'env.ops.channels')).toBe('PASS');
      expect(byId(evaluateEnv(envWith({ OPS_ALERT_WEBHOOK_URL: '' })), 'env.ops.channels').detail).toBe('email');
    });

    it('nhãn môi trường: chỉ xét khi có kênh, trống thì WARN', () => {
      expect(status({ OPS_ALERT_ENV_LABEL: '' }, 'env.ops.label')).toBe('WARN');
      expect(status({}, 'env.ops.label')).toBe('PASS');
      const none = { OPS_ALERT_WEBHOOK_URL: '', OPS_ALERT_EMAIL_TO: '', SMTP_HOST: '', SMTP_PORT: '', SMTP_SECURE: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' };
      expect(evaluateEnv(envWith(none)).some((r) => r.id === 'env.ops.label')).toBe(false);
    });
  });

  describe('token webhook khác nhau', () => {
    it('trùng nhau thì WARN và nêu tên khoá, không nêu giá trị', () => {
      const same = 'same-hook-Aq1Sw2De3Fr4Gt5Hy6Ju7Ki8';
      const r = byId(evaluateEnv(envWith({ PANCAKE_WEBHOOK_SECRET: same, GOMDON_WEBHOOK_SECRET: same })), 'env.webhook_secrets_distinct');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('PANCAKE_WEBHOOK_SECRET và GOMDON_WEBHOOK_SECRET');
      expect(r.detail).not.toContain(same);
    });
    it('khác nhau thì PASS', () => expect(status({}, 'env.webhook_secrets_distinct')).toBe('PASS'));
  });

  describe('AI tư vấn', () => {
    const noKeys = { ANTIGRAVITY_GATEWAY_URL: '', ANTIGRAVITY_GATEWAY_KEY: '', ANTHROPIC_API_KEY: '' };
    it('khoá Anthropic + khoá gateway còn trong .env → PASS, dùng claude, ghi rõ gateway không dùng', () => {
      const r = byId(evaluateEnv(envWith({})), 'env.ai_advisor');
      expect(r.status).toBe('PASS');
      expect(r.detail).toMatch(/^provider dùng: claude;/);
      expect(r.detail).toContain('khoá gateway Antigravity có nhưng không dùng');
    });
    it('chỉ có khoá gateway, không chọn antigravity → WARN (gateway không tự chạy)', () => {
      expect(status({ ANTHROPIC_API_KEY: '' }, 'env.ai_advisor')).toBe('WARN');
    });
    it('AI_ADVISOR_PROVIDER=antigravity + đủ URL và KEY → PASS, chỉ antigravity', () => {
      const r = byId(evaluateEnv(envWith({ AI_ADVISOR_PROVIDER: 'antigravity' })), 'env.ai_advisor');
      expect(r.status).toBe('PASS');
      expect(r.detail).toBe('provider dùng: antigravity');
    });
    it('chọn antigravity mà thiếu một trong URL/KEY → WARN; không chọn thì thiếu một cũng không cảnh báo', () => {
      expect(status({ AI_ADVISOR_PROVIDER: 'antigravity', ANTIGRAVITY_GATEWAY_KEY: '' }, 'env.ai_advisor')).toBe('WARN');
      expect(status({ AI_ADVISOR_PROVIDER: 'antigravity', ANTIGRAVITY_GATEWAY_URL: '' }, 'env.ai_advisor')).toBe('WARN');
      expect(status({ ANTIGRAVITY_GATEWAY_KEY: '' }, 'env.ai_advisor')).toBe('PASS');
    });
    it('chưa provider nào → WARN (Mini App ẩn lối vào), gợi ý ANTHROPIC_API_KEY', () => {
      const r = byId(evaluateEnv(envWith(noKeys)), 'env.ai_advisor');
      expect(r.status).toBe('WARN');
      expect(JSON.stringify(r)).toContain('ANTHROPIC_API_KEY');
    });
    it('tắt chủ ý bằng AI_ADVISOR_ENABLED=false → PASS dù chưa cấu hình', () => {
      expect(status({ AI_ADVISOR_ENABLED: 'false', ...noKeys }, 'env.ai_advisor')).toBe('PASS');
    });
    it('AI_ADVISOR_PROVIDER chọn provider chưa đủ khoá → WARN', () => {
      expect(status({ AI_ADVISOR_PROVIDER: 'deepseek' }, 'env.ai_advisor')).toBe('WARN');
    });
    it('chỉ có ANTHROPIC_API_KEY (không gateway) → PASS và nêu claude', () => {
      const r = byId(evaluateEnv(envWith({ ...noKeys, ANTHROPIC_API_KEY: 'a-key-test' })), 'env.ai_advisor');
      expect(r.status).toBe('PASS');
      expect(JSON.stringify(r)).toContain('claude');
      expect(JSON.stringify(r)).not.toContain('a-key-test');
    });
    it('AI_ADVISOR_PROVIDER=claude khi chưa có khoá Anthropic → WARN nêu rõ provider thiếu khoá', () => {
      const r = byId(evaluateEnv(envWith({ AI_ADVISOR_PROVIDER: 'claude', ANTHROPIC_API_KEY: '' })), 'env.ai_advisor');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('AI_ADVISOR_PROVIDER=claude');
    });
    it('AI_ADVISOR_PROVIDER=claude + có khoá → PASS, chỉ claude', () => {
      const r = byId(evaluateEnv(envWith({ ...noKeys, AI_ADVISOR_PROVIDER: 'claude', ANTHROPIC_API_KEY: 'a-key-test' })), 'env.ai_advisor');
      expect(r.status).toBe('PASS');
      expect(r.detail).toBe('provider dùng: claude');
    });
  });
describe('đăng nhập web (R53)', () => {
  it('đủ Turnstile và OTP SĐT thì PASS cả hai, khoá bí mật không lộ ra báo cáo', () => {
    expect(status({}, 'env.turnstile')).toBe('PASS');
    expect(status({}, 'env.phone_otp')).toBe('PASS');
    expect(JSON.stringify(evaluateEnv(GOOD_ENV))).not.toContain('0x4AAAAAAA-secret');
  });
  it('Turnstile tắt hoặc thiếu khoá: WARN (không FAIL)', () => {
    expect(status({ TURNSTILE_ENABLED: undefined }, 'env.turnstile')).toBe('WARN');
    expect(status({ TURNSTILE_SECRET_KEY: undefined }, 'env.turnstile')).toBe('WARN');
  });
  it('OTP SĐT chưa bật hoặc kênh thiếu biến: WARN (không FAIL)', () => {
    expect(status({ PHONE_OTP_ENABLED: undefined }, 'env.phone_otp')).toBe('WARN');
    expect(status({ PHONE_OTP_ZNS_TEMPLATE_ID: undefined }, 'env.phone_otp')).toBe('WARN');
  });
  it('gắn SĐT (R63): đủ mẫu zns riêng thì PASS; thiếu mẫu mã gắn số hay mẫu tin báo thì WARN; kênh mss WARN vì chưa gửi được tin báo', () => {
    expect(status({}, 'env.phone_link')).toBe('PASS');
    expect(status({ PHONE_OTP_ZNS_LINK_TEMPLATE_ID: undefined }, 'env.phone_link')).toBe('WARN');
    expect(byId(evaluateEnv(envWith({ PHONE_OTP_ZNS_LINK_TEMPLATE_ID: undefined })), 'env.phone_link').hint).toContain('PHONE_OTP_ZNS_LINK_TEMPLATE_ID');
    expect(status({ PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: undefined }, 'env.phone_link')).toBe('WARN');
    expect(status({ PHONE_OTP_CHANNEL: 'mss', MSS_BASE_URL: undefined }, 'env.phone_link')).toBe('WARN');
  });
});
});
