import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { readMssEnv, type MssEnv } from './mss-config';
import type { MssSharedStore } from './mss-circuit';
import { MSS_FLAG_KEYS, MSS_FLAGS, MssFlagsService } from './mss-flags';
import { MSS_CAPABILITY_WARN_MS } from './mss-fault-ledger';
import { MSS_HEALTH_STALE_MS, MssHealthService } from './mss-health.service';
import { MssClient, type MssFetch } from './mss.client';

const FIXTURES = join(__dirname, '../../../../test/fixtures/mss');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const SECRETS = {
  MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
  MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
};
const fullEnv = (): MssEnv => readMssEnv({ NODE_ENV: 'test', MSS_BASE_URL: 'https://mss.example.test', MSS_KEY_ID: 'tubu-test', ...SECRETS });

class MemoryStore implements MssSharedStore {
  readonly data = new Map<string, string>();
  async get(k: string) {
    return this.data.get(k) ?? null;
  }
  async set(k: string, v: string) {
    this.data.set(k, v);
  }
  async setIfAbsent(k: string, v: string) {
    if (this.data.has(k)) return false;
    this.data.set(k, v);
    return true;
  }
  async del(k: string) {
    this.data.delete(k);
  }
}

function setup(opts: { configs?: Record<string, unknown>; env?: MssEnv; health?: string; healthStatus?: number; store?: MssSharedStore } = {}) {
  const configs: Record<string, unknown> = { ...opts.configs };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k in configs ? configs[k] : d)) } as unknown as SystemConfigService;
  let env = opts.env ?? fullEnv();
  const readEnv = () => env;
  const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>().mockImplementation(async () => new Response(opts.health ?? fixture('health.full.json'), { status: opts.healthStatus ?? 200 }));
  const flags = new MssFlagsService(config, readEnv);
  const client = new MssClient(readEnv, fetchImpl, opts.store);
  const prisma = { user: { findMany: jest.fn(async () => [{ id: 'admin-1' }]) } } as unknown as PrismaService;
  const notify = jest.fn(async () => undefined);
  const notifications = { notify } as unknown as NotificationsService;
  const svc = new MssHealthService(flags, client, prisma, notifications, opts.store);
  return { svc, fetchImpl, notify, configs, setEnv: (e: MssEnv) => (env = e) };
}

describe('MssHealthService', () => {
  let now: number;
  beforeEach(() => {
    now = Date.parse('2026-11-17T01:00:00Z');
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('mọi cờ tắt (mặc định PROD): không gọi MSS, không báo ai', () => {
    it('poll không gọi /health', async () => {
      const { svc, fetchImpl } = setup();
      await svc.poll();
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it.each(MSS_FLAGS)('assertCapability(%s) = false, không gọi mạng, không thông báo', async (flag) => {
      const { svc, fetchImpl, notify } = setup();
      await expect(svc.assertCapability(flag)).resolves.toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it('chuỗi "true" trong system_configs không phải là bật', async () => {
      const { svc, fetchImpl } = setup({ configs: { [MSS_FLAG_KEYS.orderPush]: 'true' } });
      await expect(svc.assertCapability('orderPush')).resolves.toBe(false);
      await svc.poll();
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('cờ bật nhưng thiếu hoặc sai biến MSS_*', () => {
    const summaryOf = (notify: jest.Mock, i = 0) => (notify.mock.calls[i] as unknown as [string, string, { title: string; summary: string }])[2];

    it('coi như tắt, không gọi MSS; báo Ops một lần mỗi ngày, nêu tên biến thiếu, không lộ giá trị', async () => {
      const env = readMssEnv({ NODE_ENV: 'test', MSS_BASE_URL: 'https://mss.example.test', MSS_OUTBOUND_SECRET: SECRETS.MSS_OUTBOUND_SECRET });
      const { svc, fetchImpl, notify } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, env });
      await svc.poll();
      await expect(svc.assertCapability('orderEvents')).resolves.toBe(false);
      await expect(svc.assertCapability('orderEvents')).resolves.toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_HEALTH_ALERT', expect.objectContaining({ title: 'Kết nối MSS' }));
      const { title, summary } = summaryOf(notify);
      expect(summary).toContain('mss.order_events_enabled: thiếu biến MSS_KEY_ID, MSS_INBOUND_SECRET');
      expect(summary).not.toContain('MSS_BASE_URL');
      expect(summary).not.toContain('MSS_OUTBOUND_SECRET');
      expect(summary).toMatch(/^\[Cảnh báo\] .* · Admin › Sức khoẻ hệ thống › MSS$/);
      expect(`${title}: ${summary}`.length).toBeLessThanOrEqual(200);
      for (const v of [SECRETS.MSS_OUTBOUND_SECRET, 'mss.example.test']) expect(summary).not.toContain(v);
      now += MSS_CAPABILITY_WARN_MS - 1;
      await svc.assertCapability('orderEvents');
      expect(notify).toHaveBeenCalledTimes(1);
      now += 2;
      await svc.assertCapability('orderEvents');
      expect(notify).toHaveBeenCalledTimes(2);
    });

    it('thiếu cả bốn biến: tin vẫn nêu đủ bốn tên trong 200 ký tự', async () => {
      const { svc, notify } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, env: readMssEnv({}) });
      await svc.assertCapability('orderEvents');
      const { title, summary } = summaryOf(notify);
      for (const k of ['MSS_BASE_URL', 'MSS_KEY_ID', 'MSS_OUTBOUND_SECRET', 'MSS_INBOUND_SECRET']) expect(summary).toContain(k);
      expect(`${title}: ${summary}`.length).toBeLessThanOrEqual(200);
    });

    it('biến có mà sai định dạng: nêu riêng là sai định dạng', async () => {
      const env = readMssEnv({
        NODE_ENV: 'production',
        MSS_BASE_URL: 'http://mss.example.test',
        MSS_KEY_ID: 'tubu-test',
        MSS_OUTBOUND_SECRET: 'short',
        MSS_INBOUND_SECRET: SECRETS.MSS_INBOUND_SECRET,
      });
      const { svc, notify } = setup({ configs: { [MSS_FLAG_KEYS.orderPush]: true }, env });
      await expect(svc.assertCapability('orderPush')).resolves.toBe(false);
      const { summary } = summaryOf(notify);
      expect(summary).toContain('biến sai định dạng MSS_BASE_URL, MSS_OUTBOUND_SECRET');
      expect(summary).not.toContain('thiếu biến');
      expect(summary).not.toContain('short');
    });

    it('cờ tắt mà thiếu biến (mặc định PROD): không báo ai', async () => {
      const { svc, notify } = setup({ env: readMssEnv({}) });
      for (const flag of MSS_FLAGS) await expect(svc.assertCapability(flag)).resolves.toBe(false);
      expect(notify).not.toHaveBeenCalled();
    });

    it('sửa biến xong mà MSS chưa có năng lực: lý do đổi nên báo ngay, không chờ hết ngày', async () => {
      const store = new MemoryStore();
      const { svc, notify, setEnv } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, env: readMssEnv({}), health: fixture('health.ok.json'), store });
      await svc.assertCapability('orderEvents');
      setEnv(fullEnv());
      await svc.assertCapability('orderEvents');
      expect(notify).toHaveBeenCalledTimes(2);
      expect(summaryOf(notify, 0).summary).toContain('thiếu biến');
      expect(summaryOf(notify, 1).summary).toMatch(/MSS chưa có năng lực .*order_events/);
    });

    it('báo thiếu biến một lần mỗi ngày dùng chung qua kho Redis giữa các replica', async () => {
      const store = new MemoryStore();
      const a = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, env: readMssEnv({}), store });
      const b = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, env: readMssEnv({}), store });
      await a.svc.assertCapability('orderEvents');
      await b.svc.assertCapability('orderEvents');
      expect(a.notify.mock.calls.length + b.notify.mock.calls.length).toBe(1);
    });
  });

  it('cờ bật, đủ biến, MSS công bố năng lực: true; poll dò /health', async () => {
    const { svc, fetchImpl } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true } });
    await svc.poll();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://mss.example.test/api/ext/tubu/v1/health');
    await expect(svc.assertCapability('orderEvents')).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('cờ bật mà MSS chưa công bố năng lực (capabilities []): coi như tắt, báo Ops một lần mỗi ngày', async () => {
    const { svc, notify } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true }, health: fixture('health.ok.json') });
    await svc.poll();
    await expect(svc.assertCapability('orderEvents')).resolves.toBe(false);
    await expect(svc.assertCapability('orderEvents')).resolves.toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_HEALTH_ALERT', expect.objectContaining({ title: 'Kết nối MSS', summary: expect.stringContaining('order_events') }));
    // Tin ngắn cho admin: "{{title}}: {{summary}}" ≤ 200 ký tự, chỉ tới thẻ MSS ở Sức khoẻ hệ thống, không có đường dẫn API.
    const { title, summary } = (notify.mock.calls[0] as unknown as [string, string, { title: string; summary: string }])[2];
    expect(`${title}: ${summary}`.length).toBeLessThanOrEqual(200);
    expect(summary).toMatch(/^\[Cảnh báo\] .* · Admin › Sức khoẻ hệ thống › MSS$/);
    expect(summary).not.toContain('/health');
    now += MSS_CAPABILITY_WARN_MS - 1;
    await svc.poll();
    await svc.assertCapability('orderEvents');
    expect(notify).toHaveBeenCalledTimes(1);
    now += 2;
    await svc.assertCapability('orderEvents');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('báo một lần mỗi ngày dùng chung qua kho Redis giữa các replica', async () => {
    const store = new MemoryStore();
    const a = setup({ configs: { [MSS_FLAG_KEYS.invoice]: true }, health: fixture('health.ok.json'), store });
    const b = setup({ configs: { [MSS_FLAG_KEYS.invoice]: true }, health: fixture('health.ok.json'), store });
    await a.svc.assertCapability('invoice');
    await b.svc.assertCapability('invoice');
    expect(a.notify.mock.calls.length + b.notify.mock.calls.length).toBe(1);
  });

  it('MSS không trả lời (503 disabled): mọi cờ coi như tắt, lần dò ghi lỗi không kèm nội dung', async () => {
    const { svc, notify } = setup({ configs: { [MSS_FLAG_KEYS.customerSync]: true }, health: fixture('health.disabled.json'), healthStatus: 503 });
    await svc.poll();
    await expect(svc.assertCapability('customerSync')).resolves.toBe(false);
    const card = await svc.opsCard();
    expect(card.health).toMatchObject({ ok: false, error: 'unavailable', capabilities: [] });
    expect(JSON.stringify(card)).not.toContain('Kết nối Tubu đang tắt');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('kết quả dò quá 15 phút coi như chưa biết; hỏi lại theo nhu cầu tối đa mỗi phút', async () => {
    const { svc, fetchImpl } = setup({ configs: { [MSS_FLAG_KEYS.orderStatus]: true } });
    await svc.poll();
    now += MSS_HEALTH_STALE_MS + 1;
    await expect(svc.current()).resolves.toBeNull();
    await expect(svc.assertCapability('orderStatus')).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('kho Redis đọc/ghi lỗi: dò vẫn chạy bằng bộ nhớ, để lại dấu tối đa 1 dòng mỗi phút (không im lặng, không tràn log)', async () => {
    const store = new MemoryStore();
    store.get = async () => {
      throw new Error('redis down');
    };
    store.set = async () => {
      throw new Error('redis down');
    };
    const warn = Logger.prototype.warn as unknown as jest.Mock;
    const { svc } = setup({ configs: { [MSS_FLAG_KEYS.orderStatus]: true }, store });
    await svc.poll();
    await svc.current();
    await svc.current();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('Kho trạng thái dò MSS'))).toHaveLength(1);
    now += 61_000;
    await svc.current();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('Kho trạng thái dò MSS'))).toHaveLength(2);
  });

  it('các lần dò đồng thời dùng chung một lời gọi', async () => {
    const { svc, fetchImpl } = setup({ configs: { [MSS_FLAG_KEYS.orderStatus]: true } });
    await Promise.all([svc.refresh(), svc.refresh(), svc.refresh()]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('opsCard', () => {
    it('cờ tắt, thiếu biến: chỉ trạng thái có/thiếu, không giá trị, không gọi mạng', async () => {
      const { svc, fetchImpl } = setup({ env: readMssEnv({ MSS_BASE_URL: 'http://mss.example.test', MSS_OUTBOUND_SECRET: 'short' }) });
      const card = await svc.opsCard();
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(card.configured).toBe(false);
      expect(card.polling).toBe(false);
      expect(card.env).toEqual({ MSS_BASE_URL: 'invalid', MSS_KEY_ID: 'missing', MSS_OUTBOUND_SECRET: 'invalid', MSS_INBOUND_SECRET: 'missing', MSS_INBOUND_SECRET_PREV: 'missing' });
      expect(card.flags).toHaveLength(MSS_FLAGS.length);
      expect(card.flags.every((f) => !f.enabled && !f.effective && f.capabilityPublished === null)).toBe(true);
      expect(card).toMatchObject({ orderEventsRolloutPct: 0, orderConsentPrechecked: false, catalogSource: 'pancake', health: null });
      expect(card.circuit.state).toBe('closed');
      expect(JSON.stringify(card)).not.toContain('mss.example.test');
    });

    it('đủ biến: không lộ giá trị bí mật hay URL', async () => {
      const { svc } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true } });
      await svc.poll();
      const text = JSON.stringify(await svc.opsCard());
      for (const v of [...Object.values(SECRETS), 'https://mss.example.test', 'tubu-test']) expect(text).not.toContain(v);
    });

    it('cờ bật + năng lực có: effective; cờ bật + năng lực thiếu: không effective', async () => {
      const { svc } = setup({ configs: { [MSS_FLAG_KEYS.orderEvents]: true, [MSS_FLAG_KEYS.catalogEnrichment]: true }, health: JSON.stringify({ ok: true, capabilities: ['order_events'] }) });
      await svc.poll();
      const card = await svc.opsCard();
      const byFlag = Object.fromEntries(card.flags.map((f) => [f.flag, f]));
      expect(byFlag.orderEvents).toMatchObject({ enabled: true, capabilityPublished: true, effective: true });
      expect(byFlag.catalogEnrichment).toMatchObject({ enabled: true, capabilityPublished: false, effective: false });
      expect(byFlag.invoice).toMatchObject({ enabled: false, capabilityPublished: false, effective: false });
      expect(card.polling).toBe(true);
    });

    it('rollout và nguồn danh mục đọc an toàn (giá trị lạ về mặc định)', async () => {
      const { svc } = setup({ configs: { 'mss.order_events_rollout_pct': 250, 'mss.catalog_source': 'shopify', 'mss.order_consent_prechecked': 'true' } });
      expect(await svc.opsCard()).toMatchObject({ orderEventsRolloutPct: 100, catalogSource: 'pancake', orderConsentPrechecked: false });
    });
  });
});
