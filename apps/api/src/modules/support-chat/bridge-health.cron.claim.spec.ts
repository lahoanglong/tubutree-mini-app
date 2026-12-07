import { BridgeHealthCron } from './bridge-health.cron';
import { buildForwardText, sendAndSettle } from './forward-delivery';

jest.mock('./forward-delivery', () => ({
  buildForwardText: jest.fn().mockResolvedValue('nội dung'),
  sendAndSettle: jest.fn().mockResolvedValue(null),
}));

const NOW = new Date('2026-12-08T05:00:00Z');
const health = { state: 'CONNECTED', zaloUid: 'z', displayName: 'CSKH', avatar: null, since: new Date(NOW.getTime() - 30 * 60_000).toISOString(), lastError: null, queueSize: 0, outboxSize: 0, groupId: 'G1' };

function setup(o: { claimCount?: number; messages?: unknown[]; conv?: unknown | null } = {}) {
  const prisma: any = {
    supportBridgeStatus: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}), update: jest.fn().mockResolvedValue({}) },
    supportConversation: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockResolvedValue('conv' in o ? o.conv : { id: 'c1', userId: 'u1', code: 'K7Q2' }),
    },
    supportForward: {
      findMany: jest.fn().mockResolvedValue([{ id: 'f1', conversationId: 'c1' }]),
      updateMany: jest.fn().mockResolvedValue({ count: o.claimCount ?? 1 }),
    },
    supportMessage: { findMany: jest.fn().mockResolvedValue(o.messages ?? [{ id: 'm1' }]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const bridge: any = { isConfigured: () => true, health: jest.fn().mockResolvedValue(health), setGroup: jest.fn() };
  const config: any = { get: jest.fn((k: string) => Promise.resolve(k === 'chat.enabled' ? true : 'G1')) };
  const cron = new BridgeHealthCron(prisma, bridge, config, { scheduleForward: jest.fn() } as any, { notify: jest.fn() } as any);
  return { cron, prisma };
}

describe('BridgeHealthCron: gửi lại forward lỗi tạm không bao giờ đăng đôi', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    (sendAndSettle as jest.Mock).mockReset().mockResolvedValue(null);
    (buildForwardText as jest.Mock).mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('lượt quét khác (hoặc admin bấm Gửi lại) đã chốt forward trước: không dựng nội dung, không gửi, không đánh dấu FAILED', async () => {
    const { cron, prisma } = setup({ claimCount: 0 });
    await cron.everyMinute();
    expect(prisma.supportForward.updateMany).toHaveBeenCalledTimes(1);
    expect(buildForwardText).not.toHaveBeenCalled();
    expect(sendAndSettle).not.toHaveBeenCalled();
  });

  it('chốt được thì gửi đúng một lần', async () => {
    const { cron } = setup({ claimCount: 1 });
    await cron.everyMinute();
    expect(sendAndSettle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['tin của lần chuyển đã bị xoá theo chính sách lưu trữ', { messages: [] }],
    ['hội thoại không còn (khách xoá tài khoản)', { conv: null }],
  ])('%s: không chốt, không gửi', async (_n, o) => {
    const { cron, prisma } = setup(o);
    await cron.everyMinute();
    expect(prisma.supportForward.updateMany).not.toHaveBeenCalled();
    expect(sendAndSettle).not.toHaveBeenCalled();
  });

  it('gửi ném lỗi dài: lastError ghi "RESUME: ..." và cắt đúng 500 ký tự', async () => {
    (sendAndSettle as jest.Mock).mockRejectedValue(new Error('x'.repeat(900)));
    const { cron, prisma } = setup();
    await cron.everyMinute();
    const failed = prisma.supportForward.updateMany.mock.calls.map((c: any[]) => c[0]).find((a: any) => a.data.status === 'FAILED');
    expect(failed.where).toEqual({ id: 'f1', status: 'PENDING' });
    expect(failed.data.lastError).toHaveLength(500);
    expect(failed.data.lastError.startsWith('RESUME: xxx')).toBe(true);
  });
});
