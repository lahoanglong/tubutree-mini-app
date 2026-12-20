import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SystemConfigService } from '../../system-config/system-config.service';
import { readMssEnv } from './mss-config';
import { MSS_JSON_RULES, MSS_REFILL_ZALO_KEY } from './mss-flag-keys';
import {
  buildRefillEventBody,
  MSS_REFILL_FAILURES_TO_PAUSE,
  MSS_REFILL_PAUSE_MS,
  MssRefillEventSender,
  refillIdempotencyKey,
} from './mss-refill-event.sender';
import { signMssRequestV2, verifyMssSignature } from './mss-signer';
import { MssClient, type MssFetch } from './mss.client';

const OUT_SECRET = 'outbound-secret-not-for-prod-0123456789';
const env = () =>
  readMssEnv({
    NODE_ENV: 'test',
    MSS_BASE_URL: 'https://mss.example.test/',
    MSS_KEY_ID: 'tubu-test',
    MSS_OUTBOUND_SECRET: OUT_SECRET,
    MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
  });
const noEnv = () => readMssEnv({ NODE_ENV: 'test' });

const configWith = (flag: unknown) =>
  ({
    get: jest.fn(async (key: string, fallback?: unknown) =>
      key === MSS_REFILL_ZALO_KEY ? flag : fallback,
    ),
  }) as unknown as SystemConfigService;
const okFetch = () =>
  jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(
    async () => new Response('{"accepted":true}', { status: 202 }),
  );
const failFetch = () =>
  jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => {
    throw new TypeError('fetch failed');
  });

const due = {
  phone: '0901234567',
  phoneVerified: true,
  dedupeKey: 'refill21d:order-1',
  refillName: 'Refill nước rửa chén Fuwa3e 10L',
  bottleName: 'Nước rửa chén Fuwa3e 500ml',
  refillSlug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244',
  cycleDays: 21,
  promoConsentAt: new Date('2026-10-01T01:00:00Z'),
};

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('cờ mss.refill_zalo_enabled', () => {
  it('tên khoá đúng quy ước module.snake_case', () => {
    expect(MSS_REFILL_ZALO_KEY).toBe('mss.refill_zalo_enabled');
  });
  it('chỉ nhận boolean (chuỗi "true" gõ nhầm bị chặn lúc lưu)', () => {
    expect(MSS_JSON_RULES[MSS_REFILL_ZALO_KEY]!(false)).toBeNull();
    expect(MSS_JSON_RULES[MSS_REFILL_ZALO_KEY]!('true')).not.toBeNull();
  });
  it('seed tạo dòng mặc định TẮT, createOnly (deploy không ghi đè giá trị admin)', () => {
    const seed = readFileSync(join(__dirname, '../../../../prisma/seed.ts'), 'utf8');
    expect(seed).toMatch(
      /\{ key: 'mss\.refill_zalo_enabled', value: false, category: 'mss', [^\n]*createOnly: true \}/,
    );
  });
  it('thẻ Bật/tắt tính năng của admin có nhãn cho cờ, mặc định tắt', () => {
    const flags = readFileSync(
      join(__dirname, '../../../../../web/src/lib/admin-feature-flags.ts'),
      'utf8',
    );
    expect(flags).toMatch(
      /key: 'mss\.refill_zalo_enabled',\s*\n(?:\s*group: '[^']+',\s*\n)?\s*label: '[^']+',[\s\S]{0,800}?fallback: false/,
    );
  });
});

describe('buildRefillEventBody', () => {
  const now = new Date('2026-12-21T02:30:00Z');
  it('thân refill.due: SĐT, tên chai, tên gói Refill, số ngày, link sản phẩm; không tên khách, id tài khoản hay id đơn', () => {
    const b = buildRefillEventBody(due, now)!;
    const body = JSON.parse(b.json);
    expect(body).toEqual({
      event_id: b.eventId,
      type: 'refill.due',
      sender: 'tubutree',
      occurred_at: '2026-12-21T09:30:00+07:00',
      customer: { phone: '0901234567', phone_source: 'account_verified' },
      consent: { promo: true, at: '2026-10-01T08:00:00+07:00' },
      refill: {
        product_name: 'Refill nước rửa chén Fuwa3e 10L',
        bottle_name: 'Nước rửa chén Fuwa3e 500ml',
        cycle_days: 21,
        url: 'https://tubutree.com/san-pham/refill-nuoc-rua-chen-fuwa3e-10l-69f244',
      },
    });
    expect(b.json).not.toContain('order-1');
    expect(b.idempotencyKey).toBe(refillIdempotencyKey('refill21d:order-1'));
  });
  it('khách chưa có mốc đồng ý ghi nhận (cổng đồng ý tắt): không gửi khối consent, không khẳng định thay khách', () => {
    expect(JSON.parse(buildRefillEventBody({ ...due, promoConsentAt: null }, now)!.json)).not.toHaveProperty('consent');
  });
  it('Idempotency-Key ổn định theo khoá chống trùng và không lộ id đơn', () => {
    expect(refillIdempotencyKey('refill21d:order-1')).toBe(
      refillIdempotencyKey('refill21d:order-1'),
    );
    expect(refillIdempotencyKey('refill21d:order-1')).not.toBe(
      refillIdempotencyKey('refill21d:order-2'),
    );
    expect(refillIdempotencyKey('refill21d:order-1')).toMatch(/^rfl-[0-9a-f]{40}$/);
  });
  it('+84 đổi về dạng nội địa; số không phải di động VN thì không dựng thân', () => {
    expect(
      JSON.parse(buildRefillEventBody({ ...due, phone: '+84901234567' }, now)!.json).customer.phone,
    ).toBe('0901234567');
    expect(buildRefillEventBody({ ...due, phone: '0281234567' }, now)).toBeNull();
  });
  it('tên dài bị cắt, khoảng trắng gộp; slug lạ hoặc link quá dài thì không dựng thân', () => {
    const long = buildRefillEventBody(
      { ...due, refillName: `  Refill   ${'x'.repeat(300)}` },
      now,
    )!;
    expect([...JSON.parse(long.json).refill.product_name].length).toBeLessThanOrEqual(120);
    expect(JSON.parse(long.json).refill.product_name.startsWith('Refill x')).toBe(true);
    expect(buildRefillEventBody({ ...due, refillSlug: 'a b' }, now)).toBeNull();
    expect(buildRefillEventBody({ ...due, refillSlug: 'a'.repeat(200) }, now)).toBeNull();
    expect(buildRefillEventBody({ ...due, refillName: '   ' }, now)).toBeNull();
  });
  it('số ngày ngoài 1–365 thì không dựng thân', () => {
    expect(buildRefillEventBody({ ...due, cycleDays: 0 }, now)).toBeNull();
    expect(buildRefillEventBody({ ...due, cycleDays: 45 }, now)).not.toBeNull();
  });
});

describe('MssRefillEventSender qua Nest DI', () => {
  it('dựng được không cần đăng ký đồng hồ (dùng Date.now) và gửi được', async () => {
    const fetch = okFetch();
    const mod = await Test.createTestingModule({
      providers: [
        MssRefillEventSender,
        { provide: SystemConfigService, useValue: configWith(true) },
        { provide: MssClient, useValue: new MssClient(env, fetch) },
      ],
    }).compile();
    await expect(mod.get(MssRefillEventSender).forward(due)).resolves.toBe('sent');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('MssRefillEventSender.forward', () => {
  it('cờ tắt hoặc chưa có (mặc định): không gọi MSS', async () => {
    for (const flag of [false, undefined, 'true', 1]) {
      const fetch = okFetch();
      await expect(
        new MssRefillEventSender(configWith(flag), new MssClient(env, fetch)).forward(due),
      ).resolves.toBe('flag_off');
      expect(fetch).not.toHaveBeenCalled();
    }
  });
  it('thiếu biến MSS: not_configured, không gọi', async () => {
    const fetch = okFetch();
    await expect(
      new MssRefillEventSender(configWith(true), new MssClient(noEnv, fetch)).forward(due),
    ).resolves.toBe('not_configured');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('không có SĐT, hay SĐT khách tự gõ chưa xác minh: không gọi (tin khuyến mãi không gửi tới số chưa chắc của khách)', async () => {
    const fetch = okFetch();
    const s = new MssRefillEventSender(configWith(true), new MssClient(env, fetch));
    await expect(s.forward({ ...due, phone: null })).resolves.toBe('no_phone');
    await expect(s.forward({ ...due, phoneVerified: false })).resolves.toBe('unverified_phone');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('dữ liệu hỏng: invalid, không gọi', async () => {
    const fetch = okFetch();
    await expect(
      new MssRefillEventSender(configWith(true), new MssClient(env, fetch)).forward({
        ...due,
        refillSlug: '',
      }),
    ).resolves.toBe('invalid');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cờ bật: POST /refill-events có ký HMAC đúng thân, Idempotency-Key theo khoá chống trùng', async () => {
    const fetch = okFetch();
    await expect(
      new MssRefillEventSender(configWith(true), new MssClient(env, fetch)).forward(due),
    ).resolves.toBe('sent');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://mss.example.test/api/ext/tubu/v1/refill-events');
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h['Idempotency-Key']).toBe(refillIdempotencyKey(due.dedupeKey));
    const raw = init.body as string;
    expect(h['X-Tubu-Signature']).toMatch(/\S/);
    expect(JSON.parse(raw)).toMatchObject({
      type: 'refill.due',
      customer: { phone: '0901234567' },
    });
  });
  it('ký v2 (bound: method + path + Idempotency-Key) như mọi route ghi của MSS; chữ ký v1 không khớp', async () => {
    const fetch = okFetch();
    await new MssRefillEventSender(configWith(true), new MssClient(env, fetch)).forward(due);
    const [, init] = fetch.mock.calls[0]!;
    const h = init.headers as Record<string, string>;
    const raw = init.body as string;
    const v2 = signMssRequestV2({
      keyId: 'tubu-test',
      secret: OUT_SECRET,
      rawBody: raw,
      method: 'POST',
      path: '/api/ext/tubu/v1/refill-events',
      idempotencyKey: refillIdempotencyKey(due.dedupeKey),
      timestamp: Number(h['X-Tubu-Timestamp']),
    });
    expect(h['X-Tubu-Signature']).toBe(v2['X-Tubu-Signature']);
    expect(
      verifyMssSignature({
        timestamp: h['X-Tubu-Timestamp'],
        signature: h['X-Tubu-Signature'],
        rawBody: raw,
        secrets: [OUT_SECRET],
      }).ok,
    ).toBe(false);
  });
  it('lỗi riêng từng khách (4xx) không tính vào lần ngưng: khách sau vẫn được gửi', async () => {
    let status = 422;
    const fetch = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(
      async () => new Response('{}', { status }),
    );
    const s = new MssRefillEventSender(configWith(true), new MssClient(env, fetch));
    for (let i = 0; i < MSS_REFILL_FAILURES_TO_PAUSE + 2; i++)
      await expect(s.forward(due)).resolves.toBe('failed');
    status = 202;
    await expect(s.forward(due)).resolves.toBe('sent');
  });
  it('MSS 503 hay lỗi mạng nhiều lần: không ngắt cầu dao dùng chung của tin đơn', async () => {
    const f503 = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(
      async () => new Response('{}', { status: 503 }),
    );
    const client = new MssClient(env, f503);
    let t = 0;
    const s = new MssRefillEventSender(configWith(true), client, () => t);
    for (let i = 0; i < 15; i++) {
      await s.forward(due);
      t += MSS_REFILL_PAUSE_MS;
    }
    expect(f503.mock.calls.length).toBeGreaterThanOrEqual(12);
    expect(client.circuit.isTripped()).toBe(false);
  });
  it('MSS chưa mở route (404), 503 hay đọc cờ lỗi: failed, không ném, không ngắt cầu dao dùng chung của tin đơn', async () => {
    const f404 = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(
      async () => new Response('', { status: 404 }),
    );
    const client = new MssClient(env, f404);
    await expect(new MssRefillEventSender(configWith(true), client).forward(due)).resolves.toBe(
      'failed',
    );
    expect(client.circuit.isTripped()).toBe(false);
    const broken = {
      get: jest.fn().mockRejectedValue(new Error('db down')),
    } as unknown as SystemConfigService;
    await expect(
      new MssRefillEventSender(broken, new MssClient(env, okFetch())).forward(due),
    ).resolves.toBe('failed');
  });
  it(`${MSS_REFILL_FAILURES_TO_PAUSE} lần lỗi liền: tạm ngưng gọi MSS ${MSS_REFILL_PAUSE_MS / 60000} phút (lượt cron 3.000 đơn không chờ 3 giây mỗi đơn), hết hạn thì thử lại`, async () => {
    let t = 1_000_000;
    const fetch = failFetch();
    const s = new MssRefillEventSender(configWith(true), new MssClient(env, fetch), () => t);
    for (let i = 0; i < MSS_REFILL_FAILURES_TO_PAUSE; i++)
      await expect(s.forward(due)).resolves.toBe('failed');
    await expect(s.forward(due)).resolves.toBe('paused');
    expect(fetch).toHaveBeenCalledTimes(MSS_REFILL_FAILURES_TO_PAUSE);
    t += MSS_REFILL_PAUSE_MS;
    fetch.mockImplementation(async () => new Response('{}', { status: 202 }));
    await expect(s.forward(due)).resolves.toBe('sent');
  });
  it('một lần gửi được thì đếm lỗi về 0', async () => {
    let fail = true;
    const fetch = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => {
      if (fail) throw new TypeError('fetch failed');
      return new Response('{}', { status: 202 });
    });
    const s = new MssRefillEventSender(configWith(true), new MssClient(env, fetch));
    for (let i = 0; i < MSS_REFILL_FAILURES_TO_PAUSE - 1; i++) await s.forward(due);
    fail = false;
    await expect(s.forward(due)).resolves.toBe('sent');
    fail = true;
    for (let i = 0; i < MSS_REFILL_FAILURES_TO_PAUSE - 1; i++)
      await expect(s.forward(due)).resolves.toBe('failed');
  });
});
