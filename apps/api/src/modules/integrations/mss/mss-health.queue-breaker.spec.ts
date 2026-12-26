import type { Queue } from 'bullmq';
import { resetQueueBreaker, withQueueTimeout } from '../../../jobs/queue-timeout';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { BullRedisSharedStore } from './mss-circuit';
import { readMssEnv } from './mss-config';
import { MSS_FLAG_KEYS, MssFlagsService } from './mss-flags';
import { MssHealthService } from './mss-health.service';
import { MssClient, type MssFetch } from './mss.client';

const env = readMssEnv({
  NODE_ENV: 'test',
  MSS_BASE_URL: 'https://mss.example.test',
  MSS_KEY_ID: 'tubu-test',
  MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
  MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
});

// Cầu dao này dùng chung với mã đăng nhập OTP và đẩy đơn: một lượt dò nền gặp Redis khựng không được mở nó.
describe('MssHealthService.poll khi Redis khựng quá hạn chờ', () => {
  beforeEach(() => resetQueueBreaker());
  afterEach(() => resetQueueBreaker());

  it.each<[string, Record<string, unknown>]>([
    ['mọi cờ tắt', {}],
    ['một cờ bật', { [MSS_FLAG_KEYS.catalogEnrichment]: true }],
  ])('%s: lệnh hàng đợi kế tiếp vẫn chạy', async (_name, configs) => {
    const hang = jest.fn(() => new Promise<never>(() => undefined));
    const store = new BullRedisSharedStore({ client: Promise.resolve({ get: hang, set: hang, del: hang }) } as unknown as Pick<Queue, 'client'>);
    const config = { get: async (k: string, d: unknown) => (k in configs ? configs[k] : d) } as unknown as SystemConfigService;
    const fetchImpl: MssFetch = async () => new Response(JSON.stringify({ ok: true, capabilities: [] }), { status: 200 });
    const svc = new MssHealthService(new MssFlagsService(config, () => env), new MssClient(() => env, fetchImpl), {} as PrismaService, undefined, store);

    await svc.poll();

    expect(hang).toHaveBeenCalled();
    await expect(withQueueTimeout(Promise.resolve('ok'), 'test')).resolves.toBe('ok');
  });
});
