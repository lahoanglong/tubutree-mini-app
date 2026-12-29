import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../../analytics/analytics-events.service';
import { NotificationsService } from '../../notifications/notifications.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import type { ZnsClient } from '../zns/zns.client';
import { readMssEnv } from './mss-config';
import { MSS_EXTERNAL_POINTS_ZALO_KEY, MSS_JSON_RULES } from './mss-flag-keys';
import { isMssPointsTemplate, type MssPointsEventPort } from './mss-points-event-types';
import { buildPointsEventBody, MSS_POINTS_MAX_IN_FLIGHT, MssPointsEventSender, parsePointsText, pointsIdempotencyKey } from './mss-points-event.sender';
import { computeMssSignatureV2 } from './mss-signer';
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
  ({ get: jest.fn(async (key: string, fallback?: unknown) => (key === MSS_EXTERNAL_POINTS_ZALO_KEY ? flag : fallback)) }) as unknown as SystemConfigService;

const okFetch = () => jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => new Response('{"ok":true}', { status: 202, headers: { 'content-type': 'application/json' } }));
const flush = () => new Promise((r) => setImmediate(r));

const pending = {
  userId: 'u1',
  phone: '0901234567',
  phoneVerified: true,
  templateCode: 'EXTERNAL_POINTS_PENDING' as const,
  data: { points: '1.250', code: 'SPX******789' },
  dedupeKey: 'ext-pending:c1:1765000000000',
  expectedDate: new Date('2026-12-25T03:00:00Z'),
};

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('cờ mss.external_points_zalo_enabled', () => {
  it('chỉ nhận boolean (chuỗi "true" gõ nhầm bị chặn lúc lưu)', () => {
    expect(MSS_JSON_RULES[MSS_EXTERNAL_POINTS_ZALO_KEY]!(true)).toBeNull();
    expect(MSS_JSON_RULES[MSS_EXTERNAL_POINTS_ZALO_KEY]!('true')).not.toBeNull();
  });
  it('seed tạo dòng mặc định TẮT, createOnly (deploy không ghi đè giá trị admin)', () => {
    const seed = readFileSync(join(__dirname, '../../../../prisma/seed.ts'), 'utf8');
    expect(seed).toMatch(/\{ key: 'mss\.external_points_zalo_enabled', value: false, category: 'mss', [^\n]*createOnly: true \}/);
  });
  it('chỉ 4 mẫu tích điểm đơn sàn được chuyển tiếp', () => {
    for (const c of ['EXTERNAL_POINTS_PENDING', 'EXTERNAL_POINTS_CREDITED', 'EXTERNAL_POINTS_REVIEW', 'EXTERNAL_POINTS_VOIDED']) expect(isMssPointsTemplate(c)).toBe(true);
    for (const c of ['EXTERNAL_POINTS_CLAIM_NOT_FOUND', 'CHAT_ORDER_POINTS_CREDITED', 'ORDER_CONFIRMED', 'constructor', 'toString']) expect(isMssPointsTemplate(c)).toBe(false);
  });
});

describe('buildPointsEventBody', () => {
  const now = new Date('2026-12-11T05:00:00Z');
  it('thân chờ cộng: đúng khoá, giờ VN, không tên hay id tài khoản', () => {
    const b = buildPointsEventBody(pending, now)!;
    const body = JSON.parse(b.json);
    expect(body).toEqual({
      event_id: b.eventId,
      type: 'points.pending',
      sender: 'tubutree',
      occurred_at: '2026-12-11T12:00:00+07:00',
      customer: { phone: '0901234567', phone_source: 'account_verified' },
      points: { amount: 1250, code: 'SPX******789', expected_at: '2026-12-25T10:00:00+07:00' },
    });
    expect(b.json).not.toContain('u1');
    expect(b.idempotencyKey).toBe(pointsIdempotencyKey(pending.dedupeKey));
    expect(b.idempotencyKey).toMatch(/^pts-[0-9a-f]{40}$/);
  });
  it('SĐT khách tự gõ chưa xác minh: checkout_contact; dạng 84/+84 được chuẩn hoá', () => {
    const b = JSON.parse(buildPointsEventBody({ ...pending, phone: '+84901234567', phoneVerified: false }, now)!.json);
    expect(b.customer).toEqual({ phone: '0901234567', phone_source: 'checkout_contact' });
    expect(JSON.parse(buildPointsEventBody({ ...pending, phone: '84901234567' }, now)!.json).customer.phone).toBe('0901234567');
  });
  it('huỷ kèm detail cố định; chờ duyệt không cần số điểm', () => {
    const v = JSON.parse(buildPointsEventBody({ ...pending, templateCode: 'EXTERNAL_POINTS_VOIDED', data: { code: 'SPX***', detail: 'Đơn đã huỷ' } }, now)!.json);
    expect(v).toMatchObject({ type: 'points.voided', points: { code: 'SPX***', detail: 'Đơn đã huỷ' } });
    const r = JSON.parse(buildPointsEventBody({ ...pending, templateCode: 'EXTERNAL_POINTS_REVIEW', data: { code: 'SPX***' } }, now)!.json);
    expect(r).toMatchObject({ type: 'points.review', points: { code: 'SPX***' } });
    expect(r.points).not.toHaveProperty('expected_at');
  });
  it('thiếu dữ liệu bắt buộc thì không dựng thân', () => {
    expect(buildPointsEventBody({ ...pending, phone: '0201234567' }, now)).toBeNull();
    expect(buildPointsEventBody({ ...pending, data: { code: 'x' } }, now)).toBeNull();
    expect(buildPointsEventBody({ ...pending, templateCode: 'EXTERNAL_POINTS_CREDITED', data: { points: 'abc' } }, now)).toBeNull();
    expect(buildPointsEventBody({ ...pending, dedupeKey: '' }, now)).toBeNull();
  });
  it('parsePointsText', () => {
    expect(parsePointsText('1.234.567')).toBe(1234567);
    expect(parsePointsText('0')).toBeNull();
    expect(parsePointsText('-5')).toBeNull();
    expect(parsePointsText(undefined)).toBeNull();
  });
});

describe('MssPointsEventSender', () => {
  it('cờ TẮT: không gọi MSS', async () => {
    const fetch = okFetch();
    const s = new MssPointsEventSender(configWith(false), new MssClient(env, fetch));
    await expect(s.forward(pending)).resolves.toBe('flag_off');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cờ là chuỗi "true" vẫn coi là TẮT', async () => {
    const fetch = okFetch();
    await expect(new MssPointsEventSender(configWith('true'), new MssClient(env, fetch)).forward(pending)).resolves.toBe('flag_off');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cờ BẬT mà thiếu biến MSS: không gọi', async () => {
    const fetch = okFetch();
    await expect(new MssPointsEventSender(configWith(true), new MssClient(noEnv, fetch)).forward(pending)).resolves.toBe('not_configured');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cờ BẬT, khách không có SĐT: không gọi', async () => {
    const fetch = okFetch();
    await expect(new MssPointsEventSender(configWith(true), new MssClient(env, fetch)).forward({ ...pending, phone: null })).resolves.toBe('no_phone');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('cờ BẬT: POST /points-events, ký HMAC đúng từng byte thân, có Idempotency-Key', async () => {
    const fetch = okFetch();
    const s = new MssPointsEventSender(configWith(true), new MssClient(env, fetch));
    await expect(s.forward(pending)).resolves.toBe('sent');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://mss.example.test/api/ext/tubu/v1/points-events');
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h['X-Tubu-Key-Id']).toBe('tubu-test');
    expect(h['Idempotency-Key']).toBe(pointsIdempotencyKey(pending.dedupeKey));
    expect(h['Content-Type']).toBe('application/json; charset=utf-8');
    const raw = init.body as string;
    const target = { method: 'POST', path: '/api/ext/tubu/v1/points-events', idempotencyKey: pointsIdempotencyKey(pending.dedupeKey) };
    expect(h['X-Tubu-Signature']).toBe(computeMssSignatureV2(OUT_SECRET, h['X-Tubu-Timestamp']!, target, raw));
    expect(h['X-Tubu-Signature']).not.toBe(computeMssSignatureV2(OUT_SECRET, h['X-Tubu-Timestamp']!, target, raw.replace('1250', '9999')));
    expect(JSON.parse(raw)).toMatchObject({ type: 'points.pending', customer: { phone: '0901234567' }, points: { amount: 1250 } });
  });
  it('giờ yên tĩnh: không gọi MSS', async () => {
    const fetch = okFetch();
    await expect(new MssPointsEventSender(configWith(true), new MssClient(env, fetch)).forward({ ...pending, quiet: true })).resolves.toBe('quiet_hours');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('tin huỷ của claim đơn chat (mã là câu thay, không phải mã đã che): không gọi MSS', async () => {
    const fetch = okFetch();
    const s = new MssPointsEventSender(configWith(true), new MssClient(env, fetch));
    await expect(s.forward({ ...pending, templateCode: 'EXTERNAL_POINTS_VOIDED', data: { code: 'đặt qua tư vấn viên', detail: 'x' } })).resolves.toBe('not_marketplace');
    expect(fetch).not.toHaveBeenCalled();
    await expect(s.forward({ ...pending, templateCode: 'EXTERNAL_POINTS_VOIDED', data: { code: 'SPX***789', detail: 'x' } })).resolves.toBe('sent');
  });
  it(`tối đa ${MSS_POINTS_MAX_IN_FLIGHT} lời gọi cùng lúc; tin sau chờ rồi vẫn gửi đủ`, async () => {
    let live = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const fetch = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise<void>((r) => releases.push(r));
      live--;
      return new Response('{}', { status: 202 });
    });
    const s = new MssPointsEventSender(configWith(true), new MssClient(env, fetch));
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => s.forward({ ...pending, dedupeKey: `k${i}` })));
    for (let round = 0; round < 10; round++) {
      await flush();
      releases.splice(0).forEach((r) => r());
    }
    await expect(all).resolves.toEqual(Array(10).fill('sent'));
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(peak).toBe(MSS_POINTS_MAX_IN_FLIGHT);
  });
  it('lỗi mạng: trả failed, không ném, không ngắt cầu dao dùng chung', async () => {
    const fetch = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => {
      throw new TypeError('fetch failed');
    });
    const client = new MssClient(env, fetch);
    const s = new MssPointsEventSender(configWith(true), client);
    for (let i = 0; i < 10; i++) await expect(s.forward(pending)).resolves.toBe('failed');
    expect(client.circuit.isTripped()).toBe(false);
  });
  it('MSS trả 503/404 hay đọc cờ lỗi: trả failed, không ném', async () => {
    const f503 = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => new Response('{"error":"disabled"}', { status: 503 }));
    await expect(new MssPointsEventSender(configWith(true), new MssClient(env, f503)).forward(pending)).resolves.toBe('failed');
    const f404 = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => new Response('', { status: 404 }));
    await expect(new MssPointsEventSender(configWith(true), new MssClient(env, f404)).forward(pending)).resolves.toBe('failed');
    const broken = { get: jest.fn().mockRejectedValue(new Error('db down')) } as unknown as SystemConfigService;
    await expect(new MssPointsEventSender(broken, new MssClient(env, okFetch())).forward(pending)).resolves.toBe('failed');
  });
});

describe('NotificationsService.notify → cầu MSS tích điểm sàn', () => {
  function setup(bridge?: MssPointsEventPort, phone: string | null = '0901234567', verifiedAt: Date | null = new Date('2026-12-01T00:00:00Z')) {
    const create = jest.fn().mockImplementation(async () => ({ id: 'log-1' }));
    const prisma = {
      notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ code: 'X', channel: 'INAPP', bodyTemplate: 'Điểm {{points}} đơn {{code}}', zaloTemplateId: null }) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone, phoneVerifiedAt: verifiedAt, notifyPromo: true, notifyGarden: true, notifySocial: true }), findMany: jest.fn().mockResolvedValue([]) },
      accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      notificationLog: { create, count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: jest.fn(), notificationLog: { findFirst: jest.fn().mockResolvedValue(null), create } })),
    } as unknown as PrismaService;
    const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
    const config = configWith(false);
    const svc = new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, analytics, undefined, config, undefined, undefined, bridge);
    const quiet = jest.spyOn(svc, 'quietDelayMs').mockResolvedValue(0);
    return { svc, create, quiet };
  }

  it('tin điểm sàn có dedupeKey: chuyển tiếp đúng biến, SĐT và ngày dự kiến', async () => {
    const forward = jest.fn().mockResolvedValue('sent');
    const { svc, create } = setup({ forward });
    await svc.notify('u1', 'EXTERNAL_POINTS_PENDING', pending.data, { dedupeKey: pending.dedupeKey, card: { expectedDate: pending.expectedDate } });
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledWith({
      userId: 'u1',
      phone: '0901234567',
      phoneVerified: true,
      templateCode: 'EXTERNAL_POINTS_PENDING',
      data: pending.data,
      dedupeKey: pending.dedupeKey,
      expectedDate: pending.expectedDate,
      quiet: false,
    });
  });

  it('SĐT chưa xác minh và giờ yên tĩnh được báo cho cầu', async () => {
    const forward = jest.fn().mockResolvedValue('quiet_hours');
    const { svc, quiet } = setup({ forward }, '0901234567', null);
    quiet.mockResolvedValue(3_600_000);
    await svc.notify('u1', 'EXTERNAL_POINTS_CREDITED', { points: '5', code: 'SPX***9' }, { dedupeKey: 'k' });
    await flush();
    expect(forward).toHaveBeenCalledWith(expect.objectContaining({ phoneVerified: false, quiet: true }));
  });

  it('mẫu khác hoặc inAppOnly: không chuyển tiếp', async () => {
    const forward = jest.fn().mockResolvedValue('sent');
    const { svc } = setup({ forward });
    await svc.notify('u1', 'EXTERNAL_POINTS_CLAIM_NOT_FOUND', { code: 'x', detail: 'y' }, { dedupeKey: 'k' });
    await svc.notify('u1', 'EXTERNAL_POINTS_CREDITED', { points: '5', code: 'x' }, { dedupeKey: 'k2', inAppOnly: true });
    await flush();
    expect(forward).not.toHaveBeenCalled();
  });

  it('cầu ném lỗi hay reject: notify vẫn xong, tin trong app vẫn lưu', async () => {
    const { svc, create } = setup({ forward: jest.fn().mockRejectedValue(new Error('boom')) });
    await expect(svc.notify('u1', 'EXTERNAL_POINTS_CREDITED', { points: '5', code: 'x' }, { dedupeKey: 'k' })).resolves.toBeUndefined();
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('cầu thật, cờ BẬT, MSS mất mạng: notify xong 100%, không chờ MSS', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetch = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => {
      await gate;
      throw new TypeError('fetch failed');
    });
    const sender = new MssPointsEventSender(configWith(true), new MssClient(env, fetch));
    const { svc, create } = setup(sender);
    await expect(svc.notify('u1', 'EXTERNAL_POINTS_PENDING', pending.data, { dedupeKey: pending.dedupeKey })).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    await flush();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    release();
    await flush();
    await flush();
  });

  it('cầu thật, cờ TẮT: không có lời gọi MSS nào', async () => {
    const fetch = okFetch();
    const { svc } = setup(new MssPointsEventSender(configWith(false), new MssClient(env, fetch)));
    for (const code of ['EXTERNAL_POINTS_PENDING', 'EXTERNAL_POINTS_CREDITED', 'EXTERNAL_POINTS_REVIEW', 'EXTERNAL_POINTS_VOIDED']) {
      await svc.notify('u1', code, { points: '5', code: 'SPX***9', detail: 'd' }, { dedupeKey: `k-${code}` });
    }
    await flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});
