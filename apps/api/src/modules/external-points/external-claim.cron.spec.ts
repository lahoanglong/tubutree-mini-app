import 'reflect-metadata';
import { ExternalClaimCron } from './external-claim.cron';
import { releaseDueClaims } from './external-claim-release';

jest.mock('./external-claim-release', () => ({ releaseDueClaims: jest.fn(async () => ({ credited: 0, toReview: 0, held: 0 })) }));

/**
 * P-T-TG-EXT-POINTS: hai cron điểm đơn ngoài app (chưa có spec). Cộng điểm chạy ở đây nên thứ tự bước, cờ chạy chồng và "lỗi không ném khỏi @Cron" là điều giữ
 * cho điểm không cộng đôi và cron không sập. Phụ thuộc giả; race-spec đã phủ chính việc cộng (releaseDueClaims).
 */
function setup(over: { rematch?: jest.Mock; sweep?: jest.Mock; poll?: jest.Mock } = {}) {
  const order: string[] = [];
  const claims = {
    rematchUnmatched: over.rematch ?? jest.fn(async () => { order.push('rematch'); return { matched: 0, resolved: 0 }; }),
    repriceGoodsPending: jest.fn(async () => { order.push('reprice'); return { pending: 0, review: 0 }; }),
  };
  const chat = { sweep: over.sweep ?? jest.fn(async () => { order.push('sweep'); return { linked: 0, created: 0, lapsed: 0 }; }) };
  const poll = { pollOnce: over.poll ?? jest.fn(async () => undefined) };
  const loyalty = { recalcTier: jest.fn(async () => undefined) };
  (releaseDueClaims as jest.Mock).mockImplementation(async () => { order.push('release'); return { credited: 0, toReview: 0, held: 0 }; });
  const prisma = {};
  const config = {};
  const notifications = {};
  const cron = new ExternalClaimCron(prisma as never, config as never, notifications as never, claims as never, poll as never, chat as never, loyalty as never);
  return { cron, claims, chat, poll, loyalty, order, prisma, config, notifications };
}

beforeEach(() => jest.clearAllMocks());

describe('everyThirtyMinutes', () => {
  it('chạy đúng thứ tự: ghép lại mã chưa thấy đơn, tính lại claim chờ tiền hàng, quét đơn chat, rồi cộng claim tới hạn', async () => {
    const t = setup();
    await t.cron.everyThirtyMinutes();
    expect(t.order).toEqual(['rematch', 'reprice', 'sweep', 'release']);
  });

  it('cộng điểm nhận đúng phụ thuộc (prisma, cấu hình, thông báo), giờ hiện tại và hàm tính lại hạng của chính LoyaltyService', async () => {
    const t = setup();
    const before = Date.now();
    await t.cron.everyThirtyMinutes();
    const args = (releaseDueClaims as jest.Mock).mock.calls[0] as unknown[];
    expect(args[0]).toBe(t.prisma);
    expect(args[1]).toBe(t.config);
    expect(args[2]).toBe(t.notifications);
    expect((args[3] as Date).getTime()).toBeGreaterThanOrEqual(before);
    await (args[4] as { recalcTier: (id: string) => Promise<void> }).recalcTier('u1');
    expect(t.loyalty.recalcTier).toHaveBeenCalledWith('u1');
  });

  it('lượt đang chạy trong cùng tiến trình: lượt gọi chồng bị bỏ qua (không cộng hai lần); xong rồi chạy lại được', async () => {
    let release!: () => void;
    const rematch = jest.fn(async () => { await new Promise<void>((r) => { release = r; }); return { matched: 0, resolved: 0 }; });
    const t = setup({ rematch });
    const first = t.cron.everyThirtyMinutes();
    await Promise.resolve();
    await t.cron.everyThirtyMinutes();
    expect(rematch).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(releaseDueClaims).toHaveBeenCalledTimes(1);
    rematch.mockImplementation(async () => ({ matched: 0, resolved: 0 }));
    await t.cron.everyThirtyMinutes();
    expect(releaseDueClaims).toHaveBeenCalledTimes(2);
  });

  it('một bước lỗi: không ném khỏi cron, các bước sau không chạy, cờ chạy được nhả để lượt sau chạy lại', async () => {
    const rematch = jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue({ matched: 0, resolved: 0 });
    const t = setup({ rematch });
    await expect(t.cron.everyThirtyMinutes()).resolves.toBeUndefined();
    expect(releaseDueClaims).not.toHaveBeenCalled();
    await t.cron.everyThirtyMinutes();
    expect(releaseDueClaims).toHaveBeenCalledTimes(1);
  });

  it('quét chat lỗi thì không cộng điểm lượt này (cộng chỉ chạy sau khi hai bước trước xong)', async () => {
    const sweep = jest.fn().mockRejectedValue(new Error('chat down'));
    const t = setup({ sweep });
    await expect(t.cron.everyThirtyMinutes()).resolves.toBeUndefined();
    expect(releaseDueClaims).not.toHaveBeenCalled();
  });

  it('cộng điểm lỗi: không ném', async () => {
    const t = setup();
    (releaseDueClaims as jest.Mock).mockRejectedValueOnce(new Error('ledger down'));
    await expect(t.cron.everyThirtyMinutes()).resolves.toBeUndefined();
  });
});

describe('pollFallback', () => {
  it('gọi pollOnce một lần; lỗi bị nuốt, không ném khỏi cron', async () => {
    const t = setup();
    await t.cron.pollFallback();
    expect(t.poll.pollOnce).toHaveBeenCalledTimes(1);
    const bad = setup({ poll: jest.fn().mockRejectedValue(new Error('pancake down')) });
    await expect(bad.cron.pollFallback()).resolves.toBeUndefined();
  });

  it('không dùng chung cờ chạy với lượt 30 phút (kéo dự phòng chạy được khi lượt cộng đang chạy)', async () => {
    let release!: () => void;
    const rematch = jest.fn(async () => { await new Promise<void>((r) => { release = r; }); return { matched: 0, resolved: 0 }; });
    const t = setup({ rematch });
    const slow = t.cron.everyThirtyMinutes();
    await Promise.resolve();
    await t.cron.pollFallback();
    expect(t.poll.pollOnce).toHaveBeenCalledTimes(1);
    release();
    await slow;
  });
});
