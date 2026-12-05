import { envSchema } from './env.validation';

const PROD_BASE = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@db:5432/tubu',
  REDIS_URL: 'redis://redis:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  PANCAKE_WEBHOOK_SECRET: 'p'.repeat(40),
  PANCAKE_API_KEY: 'pancake-key',
  PANCAKE_SHOP_ID: '12345',
  ACCESSTRADE_WEBHOOK_SECRET: 'a'.repeat(40),
  CORS_ORIGINS: 'https://tubutree.com',
};

describe('envSchema — Gomdon', () => {
  it('Gomdon không cấu hình (tính năng tắt) → production vẫn boot, mặc định rỗng', () => {
    const r = envSchema.safeParse(PROD_BASE);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.GOMDON_BASE_URL).toBe('');
      expect(r.data.GOMDON_WEBHOOK_SECRET).toBe('');
      expect(r.data.GOMDON_WEBHOOK_HMAC_SECRET).toBe('');
    }
  });

  it('GOMDON_WEBHOOK_HMAC_SECRET là khoá tuỳ chọn: đặt riêng không làm hỏng boot production', () => {
    const r = envSchema.safeParse({
      ...PROD_BASE,
      GOMDON_PHONE: '0900',
      GOMDON_PASSWORD: 'pw',
      GOMDON_WEBHOOK_SECRET: 's'.repeat(32),
      GOMDON_WEBHOOK_HMAC_SECRET: 'h'.repeat(32),
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.GOMDON_WEBHOOK_HMAC_SECRET).toBe('h'.repeat(32));
  });

  it('production đã đặt tài khoản Gomdon mà thiếu GOMDON_WEBHOOK_SECRET → không boot (fail-closed)', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, GOMDON_PHONE: '0900', GOMDON_PASSWORD: 'pw' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path.includes('GOMDON_WEBHOOK_SECRET'))).toBe(true);
  });

  it('production đủ tài khoản + secret → boot', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, GOMDON_PHONE: '0900', GOMDON_PASSWORD: 'pw', GOMDON_WEBHOOK_SECRET: 's'.repeat(32) });
    expect(r.success).toBe(true);
  });

  it('dev có tài khoản mà thiếu secret → vẫn boot (controller cảnh báo, nhận request để thử)', () => {
    const r = envSchema.safeParse({
      NODE_ENV: 'development',
      DATABASE_URL: PROD_BASE.DATABASE_URL,
      JWT_ACCESS_SECRET: PROD_BASE.JWT_ACCESS_SECRET,
      JWT_REFRESH_SECRET: PROD_BASE.JWT_REFRESH_SECRET,
      GOMDON_PHONE: '0900',
      GOMDON_PASSWORD: 'pw',
    });
    expect(r.success).toBe(true);
  });
});

describe('envSchema — THROTTLE_BYPASS_TOKEN', () => {
  it('không đặt → rỗng (tắt đường miễn throttle)', () => {
    const r = envSchema.safeParse(PROD_BASE);
    expect(r.success && r.data.THROTTLE_BYPASS_TOKEN).toBe('');
  });

  it('token ngắn dễ đoán → không boot', () => {
    expect(envSchema.safeParse({ ...PROD_BASE, THROTTLE_BYPASS_TOKEN: 'short' }).success).toBe(false);
  });

  it('token đủ 32 ký tự → boot', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, THROTTLE_BYPASS_TOKEN: 't'.repeat(32) });
    expect(r.success && r.data.THROTTLE_BYPASS_TOKEN).toBe('t'.repeat(32));
  });
});

describe('envSchema — Pancake (PLATFORM-1)', () => {
  it.each(['PANCAKE_API_KEY', 'PANCAKE_SHOP_ID'])('production thiếu %s → không boot (đơn không bao giờ tới kho)', (key) => {
    const r = envSchema.safeParse({ ...PROD_BASE, [key]: '' });
    expect(r.success).toBe(false);
    expect(!r.success && r.error.issues.map((i) => i.path[0])).toContain(key);
  });

  it('development không có khoá Pancake → vẫn boot (dev dùng seed)', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, NODE_ENV: 'development', PANCAKE_API_KEY: '', PANCAKE_SHOP_ID: '' });
    expect(r.success).toBe(true);
  });
});

describe('envSchema — SENTRY_DSN', () => {
  it('không đặt hoặc rỗng → tắt, production vẫn boot', () => {
    for (const extra of [{}, { SENTRY_DSN: '' }]) {
      const r = envSchema.safeParse({ ...PROD_BASE, ...extra });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.SENTRY_DSN).toBe('');
    }
  });

  it('DSN dạng URL qua; chuỗi không phải URL bị chặn lúc boot', () => {
    expect(envSchema.safeParse({ ...PROD_BASE, SENTRY_DSN: 'https://k@o.example.com/1' }).success).toBe(true);
    expect(envSchema.safeParse({ ...PROD_BASE, SENTRY_DSN: 'not-a-dsn' }).success).toBe(false);
  });
});

describe('envSchema — production: JWT secret đủ dài', () => {
  const issuesFor = (over: Record<string, unknown>) => {
    const r = envSchema.safeParse({ ...PROD_BASE, ...over });
    return r.success ? null : r.error.issues;
  };

  it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'])('%s ngắn hơn 32 ký tự → không boot, hướng dẫn sinh khoá và nói đổi sẽ đăng xuất mọi người', (key) => {
    const issues = issuesFor({ [key]: 'x'.repeat(31) });
    const hit = issues?.find((i) => i.path.includes(key));
    expect(hit?.message).toContain('openssl rand -base64 48');
    expect(hit?.message).toContain('đăng xuất');
  });

  it('đủ 32 ký tự → boot', () => {
    expect(issuesFor({})).toBeNull();
  });

  it('dev vẫn cho secret 16 ký tự', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, NODE_ENV: 'development', JWT_ACCESS_SECRET: 'y'.repeat(16), JWT_REFRESH_SECRET: 'z'.repeat(16) });
    expect(r.success).toBe(true);
  });
});

describe('envSchema — production: ZaloPay sandbox', () => {
  const SANDBOX = 'https://sb-openapi.zalopay.vn/v2';
  const issuesFor = (over: Record<string, unknown>) => {
    const r = envSchema.safeParse({ ...PROD_BASE, ...over });
    return r.success ? null : r.error.issues;
  };

  it('đã đặt ZALOPAY_APP_ID mà endpoint là sandbox (kể cả bỏ trống = mặc định sandbox) → không boot', () => {
    for (const over of [{ ZALOPAY_APP_ID: '2553', ZALOPAY_ENDPOINT: SANDBOX }, { ZALOPAY_APP_ID: '2553' }]) {
      const hit = issuesFor(over)?.find((i) => i.path.includes('ZALOPAY_ENDPOINT'));
      expect(hit?.message).toContain('ZALOPAY_ALLOW_SANDBOX=1');
    }
  });

  it('ZALOPAY_ALLOW_SANDBOX=1 → cho phép sandbox', () => {
    expect(issuesFor({ ZALOPAY_APP_ID: '2553', ZALOPAY_ALLOW_SANDBOX: '1' })).toBeNull();
  });

  it('endpoint thật → boot', () => {
    expect(issuesFor({ ZALOPAY_APP_ID: '2553', ZALOPAY_ENDPOINT: 'https://openapi.zalopay.vn/v2' })).toBeNull();
  });

  it('chưa cấu hình ZaloPay (APP_ID rỗng) → không đòi gì', () => {
    expect(issuesFor({})).toBeNull();
  });

  it('ngoài production không chặn sandbox', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, NODE_ENV: 'development', ZALOPAY_APP_ID: '2553' });
    expect(r.success).toBe(true);
  });
});

describe('envSchema — CLOUDINARY_CLOUD_NAME', () => {
  it.each(['', 'tubutree', 'tubu-tree_01'])('chấp nhận %p', (v) => {
    expect(envSchema.safeParse({ ...PROD_BASE, CLOUDINARY_CLOUD_NAME: v }).success).toBe(true);
  });

  it('không đặt thì mặc định rỗng', () => {
    const r = envSchema.safeParse(PROD_BASE);
    expect(r.success && r.data.CLOUDINARY_CLOUD_NAME).toBe('');
  });

  it.each(['a/b', 'a b', 'a%b', 'a.b', '../x'])('từ chối %p (không thành đường dẫn hay mẫu LIKE)', (v) => {
    expect(envSchema.safeParse({ ...PROD_BASE, CLOUDINARY_CLOUD_NAME: v }).success).toBe(false);
  });
});

describe('envSchema — kho video R2', () => {
  const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'VIDEO_PUBLIC_BASE', 'R2_ENDPOINT'] as const;

  it('không đặt biến nào → production vẫn boot, cả sáu khoá mặc định rỗng (kho tắt)', () => {
    const r = envSchema.safeParse(PROD_BASE);
    expect(r.success).toBe(true);
    if (r.success) for (const k of R2_KEYS) expect({ k, v: r.data[k] }).toEqual({ k, v: '' });
  });

  it('đặt rỗng (compose đưa chuỗi rỗng vào) vẫn boot', () => {
    const empty = Object.fromEntries(R2_KEYS.map((k) => [k, '']));
    expect(envSchema.safeParse({ ...PROD_BASE, ...empty }).success).toBe(true);
  });

  it('đặt đủ giá trị hợp lệ thì giữ nguyên', () => {
    const r = envSchema.safeParse({
      ...PROD_BASE,
      R2_ACCOUNT_ID: 'abc123DEF456',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'secret',
      R2_BUCKET: 'tubu-video',
      VIDEO_PUBLIC_BASE: 'https://video.tubutree.com',
      R2_ENDPOINT: 'http://localhost:59000',
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.R2_BUCKET).toBe('tubu-video');
      expect(r.data.VIDEO_PUBLIC_BASE).toBe('https://video.tubutree.com');
    }
  });

  it.each([
    ['VIDEO_PUBLIC_BASE', 'video.tubutree.com'],
    ['R2_ENDPOINT', 'not a url'],
    ['R2_BUCKET', 'Tubu Video'],
    ['R2_ACCOUNT_ID', 'a/b'],
  ])('từ chối %s = %p', (key, value) => {
    expect(envSchema.safeParse({ ...PROD_BASE, [key]: value }).success).toBe(false);
  });
});

describe('envSchema — DB_SESSION_OPTIONS', () => {
  const OK = '-c statement_timeout=30s -c lock_timeout=10s -c idle_in_transaction_session_timeout=30s';

  it('không đặt hoặc rỗng → boot, giá trị undefined', () => {
    for (const v of [undefined, '']) {
      const r = envSchema.safeParse({ ...PROD_BASE, DB_SESSION_OPTIONS: v });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.DB_SESSION_OPTIONS).toBeUndefined();
    }
  });

  it('đúng định dạng → boot', () => {
    expect(envSchema.safeParse({ ...PROD_BASE, DB_SESSION_OPTIONS: OK }).success).toBe(true);
  });

  it('tên lạ hoặc giá trị sai → không boot, báo đúng khoá', () => {
    for (const bad of ['-c work_mem=64MB', '-c statement_timeout=abc']) {
      const r = envSchema.safeParse({ ...PROD_BASE, DB_SESSION_OPTIONS: bad });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.some((i) => i.path.includes('DB_SESSION_OPTIONS'))).toBe(true);
    }
  });

  it('DATABASE_URL đã có options= mà DB_SESSION_OPTIONS cũng đặt → không boot', () => {
    const r = envSchema.safeParse({ ...PROD_BASE, DATABASE_URL: 'postgresql://u:p@db:5432/tubu?options=-c%20lock_timeout%3D1s', DB_SESSION_OPTIONS: OK });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path.includes('DB_SESSION_OPTIONS') && /options=/.test(i.message))).toBe(true);
  });
});

describe('envSchema — REVIEW_UPLOAD_SECRET (W217)', () => {
  it('trống (tắt chữ ký tải) hoặc đủ 32 ký tự thì nhận; ngắn hơn thì từ chối khởi động', () => {
    expect(envSchema.safeParse({ ...PROD_BASE }).success).toBe(true);
    expect(envSchema.safeParse({ ...PROD_BASE, REVIEW_UPLOAD_SECRET: 's'.repeat(32) }).success).toBe(true);
    expect(envSchema.safeParse({ ...PROD_BASE, REVIEW_UPLOAD_SECRET: 'short' }).success).toBe(false);
    expect(envSchema.safeParse({ ...PROD_BASE, REVIEW_UPLOAD_SECRET: 's'.repeat(31) }).success).toBe(false);
  });

  it('PROD đang để secret RỖNG (0 ký tự) hoặc chỉ khoảng trắng: API vẫn khởi động, chữ ký tải tắt êm', () => {
    for (const REVIEW_UPLOAD_SECRET of ['', '   ']) {
      const r = envSchema.safeParse({ ...PROD_BASE, REVIEW_UPLOAD_SECRET, CLOUDINARY_CLOUD_NAME: 'tubutree', CLOUDINARY_API_KEY: '123', CLOUDINARY_API_SECRET: 'abc' });
      expect(r.success).toBe(true);
    }
  });
});
