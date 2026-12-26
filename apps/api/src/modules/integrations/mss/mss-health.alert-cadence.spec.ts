import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import type { MssSharedStore } from './mss-circuit';
import { readMssEnv } from './mss-config';
import { MSS_FLAG_CAPABILITY, MSS_FLAG_KEYS, MssFlagsService } from './mss-flags';
import { MssHealthService } from './mss-health.service';
import { MssClient, type MssFetch } from './mss.client';

const MIN = 60_000;
const HOUR = 60 * MIN;
const FLAG = 'catalogEnrichment' as const;
const KEY = MSS_FLAG_KEYS[FLAG];
const LACKING = JSON.stringify({ ok: true, capabilities: [] });
const READY = JSON.stringify({ ok: true, capabilities: [MSS_FLAG_CAPABILITY[FLAG]] });
const env = readMssEnv({
  NODE_ENV: 'test',
  MSS_BASE_URL: 'https://mss.example.test',
  MSS_KEY_ID: 'tubu-test',
  MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
  MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
});

let now: number;

/** Khoá có hạn như Redis (PX), theo giờ giả của test. `down`: Redis mất kết nối. */
class TtlStore implements MssSharedStore {
  private readonly data = new Map<string, { value: string; until: number }>();
  down = false;
  private live(key: string): string | null {
    if (this.down) throw new Error('redis down');
    const e = this.data.get(key);
    return e && e.until > now ? e.value : null;
  }
  async get(key: string) {
    return this.live(key);
  }
  async set(key: string, value: string, ttlMs: number) {
    this.live(key);
    this.data.set(key, { value, until: now + ttlMs });
  }
  async setIfAbsent(key: string, value: string, ttlMs: number) {
    if (this.live(key) !== null) return false;
    this.data.set(key, { value, until: now + ttlMs });
    return true;
  }
  async del(key: string) {
    this.live(key);
    this.data.delete(key);
  }
}

function setup(body: string, store: MssSharedStore) {
  const configs: Record<string, unknown> = { [KEY]: true };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k in configs ? configs[k] : d)) } as unknown as SystemConfigService;
  let reply = { body, status: 200 };
  const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>().mockImplementation(async () => new Response(reply.body, { status: reply.status }));
  const findMany = jest.fn(async () => [{ id: 'admin-1' }]);
  const notify = jest.fn(async (..._args: unknown[]) => undefined);
  const flags = new MssFlagsService(config, () => env);
  const svc = new MssHealthService(
    flags,
    new MssClient(() => env, fetchImpl, store),
    { user: { findMany } } as unknown as PrismaService,
    { notify } as unknown as NotificationsService,
    store,
  );
  return {
    svc,
    configs,
    findMany,
    notify,
    answer: (next: string, status = 200) => void (reply = { body: next, status }),
    sent: () => notify.mock.calls.map((c) => (c[2] as { summary: string }).summary),
    /** Như chạy thật: dò mỗi 5 phút; `calls` là có khách gọi sau mỗi lượt dò. */
    run: async (ms: number, calls = true) => {
      for (const end = now + ms; now < end; ) {
        now += 5 * MIN;
        await svc.poll();
        if (calls) await svc.assertCapability(FLAG);
      }
    },
  };
}

describe('MssHealthService: nhịp báo cờ bật mà chưa dùng được', () => {
  beforeEach(() => {
    now = Date.parse('2026-12-26T01:00:00Z');
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('cùng một tình trạng suốt 30 ngày: mỗi ngày tối đa một tin, cả kỳ không quá 30', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(30 * 24 * HOUR);
    expect(t.notify.mock.calls.length).toBeGreaterThanOrEqual(29);
    expect(t.notify.mock.calls.length).toBeLessThanOrEqual(30);
  });

  it('khởi động lại (tiến trình mới, cùng Redis): không báo lại', async () => {
    const store = new TtlStore();
    await setup(LACKING, store).svc.assertCapability(FLAG);
    now += 2 * HOUR;
    const restarted = setup(LACKING, store);
    await restarted.svc.assertCapability(FLAG);
    expect(restarted.notify).not.toHaveBeenCalled();
  });

  it('hai bản chạy gọi cùng lúc: chỉ một tin', async () => {
    const store = new TtlStore();
    const a = setup(LACKING, store);
    const b = setup(LACKING, store);
    await Promise.all([a.svc.assertCapability(FLAG), b.svc.assertCapability(FLAG)]);
    expect(a.notify.mock.calls.length + b.notify.mock.calls.length).toBe(1);
  });

  it('lý do đổi thì báo ngay; quay về lý do đã báo trong ngày thì không báo lại', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(10 * MIN);
    t.answer('{}', 503);
    await t.run(5 * MIN);
    expect(t.sent()).toEqual([expect.stringContaining('chưa có năng lực'), expect.stringContaining('MSS trả lời lỗi')]);
    t.answer(LACKING);
    await t.run(HOUR);
    expect(t.notify).toHaveBeenCalledTimes(2);
  });

  it('hết lỗi: báo đã ổn một lần sau 30 phút ổn định dù không có khách gọi; lỗi lại sau đó thì báo ngay', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(5 * MIN);
    t.answer(READY);
    await t.run(30 * MIN, false);
    expect(t.notify).toHaveBeenCalledTimes(1);
    await t.run(3 * HOUR, false);
    expect(t.notify).toHaveBeenCalledTimes(2);
    expect(t.sent()[1]).toMatch(/^\[Ổn\] .*mss\.catalog_enrichment_enabled.* · Admin › Sức khoẻ hệ thống › MSS$/);
    t.answer(LACKING);
    await t.run(5 * MIN);
    expect(t.notify).toHaveBeenCalledTimes(3);
    expect(t.sent()[2]).toContain('chưa có năng lực');
  });

  it('chập chờn (ổn 15 phút rồi lỗi lại): không báo ổn, không báo lỗi lại', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(5 * MIN);
    for (let i = 0; i < 6; i++) {
      t.answer(READY);
      await t.run(15 * MIN);
      t.answer(LACKING);
      await t.run(10 * MIN);
    }
    expect(t.notify).toHaveBeenCalledTimes(1);
  });

  it('chưa từng báo lỗi thì không báo ổn', async () => {
    const t = setup(READY, new TtlStore());
    await t.run(2 * HOUR);
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('admin tắt cờ khi đang lỗi thì im; bật lại mà vẫn lỗi thì báo ngay', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(5 * MIN);
    t.configs[KEY] = false;
    await t.run(HOUR);
    expect(t.notify).toHaveBeenCalledTimes(1);
    t.configs[KEY] = true;
    await t.run(5 * MIN);
    expect(t.notify).toHaveBeenCalledTimes(2);
  });

  it('Redis hỏng: vẫn báo, giữ nhịp mỗi ngày trong bộ nhớ; Redis sống lại và hết lỗi thì báo ổn một lần', async () => {
    const store = new TtlStore();
    store.down = true;
    const t = setup(LACKING, store);
    await t.run(23 * HOUR);
    expect(t.notify).toHaveBeenCalledTimes(1);
    await t.run(2 * HOUR);
    expect(t.notify).toHaveBeenCalledTimes(2);
    store.down = false;
    t.answer(READY);
    await t.run(2 * HOUR);
    expect(t.notify).toHaveBeenCalledTimes(3);
    expect(t.sent()[2]).toMatch(/^\[Ổn\]/);
  });

  it.each([
    ['không đọc được danh sách admin', (t: ReturnType<typeof setup>) => t.findMany.mockRejectedValueOnce(new Error('db down'))],
    ['không có admin nào', (t: ReturnType<typeof setup>) => t.findMany.mockResolvedValueOnce([])],
    ['ghi tin lỗi với mọi admin', (t: ReturnType<typeof setup>) => t.notify.mockRejectedValueOnce(new Error('db read-only'))],
  ])('tin lỗi chưa tới ai (%s): vài phút sau báo lại, không im cả ngày, không dồn theo từng lượt khách', async (_name, breakOnce) => {
    const t = setup(LACKING, new TtlStore());
    breakOnce(t);
    await t.svc.assertCapability(FLAG);
    const failed = t.notify.mock.calls.length;
    await t.svc.assertCapability(FLAG);
    expect(t.findMany).toHaveBeenCalledTimes(1);
    now += 5 * MIN;
    await t.svc.assertCapability(FLAG);
    expect(t.notify).toHaveBeenCalledTimes(failed + 1);
    await t.run(12 * HOUR);
    expect(t.notify).toHaveBeenCalledTimes(failed + 1);
  });

  it('tiến trình chết giữa lúc giành quyền báo và lúc ghi tin: bản khác báo sau vài phút', async () => {
    const store = new TtlStore();
    const dying = setup(LACKING, store);
    dying.findMany.mockReturnValueOnce(new Promise(() => undefined));
    void dying.svc.assertCapability(FLAG);
    await new Promise((r) => setImmediate(r));
    expect(dying.findMany).toHaveBeenCalledTimes(1);
    now += 5 * MIN;
    const other = setup(LACKING, store);
    await other.svc.assertCapability(FLAG);
    expect(other.notify).toHaveBeenCalledTimes(1);
  });

  it('tin đã ổn chưa tới ai: lượt dò sau báo lại', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(5 * MIN);
    t.answer(READY);
    await t.run(30 * MIN, false);
    t.notify.mockRejectedValueOnce(new Error('db read-only'));
    await t.run(HOUR, false);
    expect(t.sent().filter((s) => s.startsWith('[Ổn]'))).toHaveLength(2);
  });

  it.each([1, 2, 6])('MSS lỗi 5 phút rồi ổn, lặp mỗi %d giờ suốt 10 ngày: mỗi ngày không quá 3 tin', async (every) => {
    const t = setup(LACKING, new TtlStore());
    for (let h = 0; h < 240; h += every) {
      t.answer('{}', 503);
      await t.run(5 * MIN);
      t.answer(READY);
      await t.run(every * HOUR - 5 * MIN);
    }
    expect(t.notify.mock.calls.length).toBeLessThanOrEqual(30);
    expect(t.notify.mock.calls.length).toBeGreaterThanOrEqual(10);
  });

  it('chưa có kết quả dò, nhiều cờ hỏi cùng lúc: chờ chung một lượt dò, không báo nhầm khi MSS khoẻ', async () => {
    const all = JSON.stringify({ ok: true, capabilities: Object.values(MSS_FLAG_CAPABILITY) });
    const t = setup(all, new TtlStore());
    const flags = ['orderEvents', 'orderRecipient', 'orderBill'] as const;
    for (const f of flags) t.configs[MSS_FLAG_KEYS[f]] = true;
    await expect(Promise.all(flags.map((f) => t.svc.assertCapability(f)))).resolves.toEqual([true, true, true]);
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('không báo lại nữa nhưng thẻ Kết nối MSS vẫn hiện cờ bật mà chưa dùng được', async () => {
    const t = setup(LACKING, new TtlStore());
    await t.run(3 * HOUR);
    expect(t.notify).toHaveBeenCalledTimes(1);
    const card = await t.svc.opsCard();
    expect(card.flags.find((f) => f.flag === FLAG)).toMatchObject({ enabled: true, capabilityPublished: false, effective: false });
  });
});
