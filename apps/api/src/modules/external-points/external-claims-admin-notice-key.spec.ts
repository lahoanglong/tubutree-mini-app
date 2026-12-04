import { ExternalClaimsAdminService } from './external-claims-admin.service';
import { claimNoticeKey } from './claim-notice-key';

/** W361b: tin "điểm chờ không được cộng" của chu kỳ mới (claim mở lại) không bị nuốt bởi khoá của chu kỳ trước. */
function build(createdAt: Date) {
  const claim = { id: 'c1', userId: 'u1', kind: 'SCAN', state: 'PENDING', createdAt, externalOrder: { trackingCode: 'SPXVN0123456789' } };
  const tx = {
    externalPointsClaim: {
      findUnique: jest.fn(async () => ({ externalOrderId: 'x1', userId: 'u1' })),
      findUniqueOrThrow: jest.fn(async () => claim),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    externalClaimEvent: { create: jest.fn(async () => ({})) },
    user: { findUnique: jest.fn(async () => null) },
    $queryRaw: jest.fn(async () => []),
  };
  const prisma = { ...tx, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const notifications = { notify: jest.fn(async () => undefined) };
  const svc = new ExternalClaimsAdminService(prisma as never, {} as never, notifications as never, {} as never);
  jest.spyOn(svc as never, 'forbidSelf').mockResolvedValue(undefined as never);
  return { svc, notifications };
}

describe('ExternalClaimsAdminService.voidClaim: khoá tin theo chu kỳ claim', () => {
  const T1 = new Date('2026-12-01T03:00:00.000Z');
  const T2 = new Date('2026-12-04T03:00:00.000Z');
  it('hai chu kỳ của cùng claim: hai khoá khác nhau; cùng chu kỳ: cùng khoá', async () => {
    const keys: string[] = [];
    for (const t of [T1, T2, T2]) {
      const { svc, notifications } = build(t);
      await svc.voidClaim('c1', 'adm', 'đơn huỷ', true);
      keys.push(((notifications.notify.mock.calls as unknown[][])[0]![3] as { dedupeKey: string }).dedupeKey);
    }
    expect(keys).toEqual([claimNoticeKey('ext-void', 'c1', T1), claimNoticeKey('ext-void', 'c1', T2), claimNoticeKey('ext-void', 'c1', T2)]);
    expect(keys[0]).not.toBe(keys[1]);
  });
});
