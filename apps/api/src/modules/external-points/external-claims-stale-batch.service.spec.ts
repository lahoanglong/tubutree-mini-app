import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ExternalClaimsStaleBatchService, STALE_BATCH_AUDIT_ACTION, STALE_BATCH_MAX, STALE_BATCH_NOTE, batchApproveErrorText, staleOnlyBlock } from './external-claims-stale-batch.service';
import { PHONE_STALE_REASON, evaluateChatClaim } from './external-chat.rules';
import { canonicalUserId } from './external-claim-audit';
import { creatorIsReceiver, chatMonthPoints, creatorMonthPoints, phoneBelongsToStaff, resolveMemberByPhone } from './external-chat.claim';

jest.mock('./external-chat.config', () => ({ loadChatConfig: jest.fn(async () => ({ phoneVerifiedMaxDays: 90 })), loadStaffMap: jest.fn(async () => new Map()) }));
jest.mock('./external-claim-audit', () => ({ canonicalUserId: jest.fn(async (_db: unknown, id: string) => id) }));
jest.mock('./external-chat.claim', () => ({
  resolveMemberByPhone: jest.fn(),
  phoneBelongsToStaff: jest.fn(async () => false),
  chatMonthPoints: jest.fn(async () => 0),
  creatorIsReceiver: jest.fn(async () => false),
  creatorMonthPoints: jest.fn(async () => 0),
}));
jest.mock('./external-chat.rules', () => ({
  ...jest.requireActual('./external-chat.rules'),
  evaluateChatClaim: jest.fn(() => ({ kind: 'OK', state: 'PENDING' })),
  creatorStaffUserId: jest.fn(() => null),
  chatCarrierOk: jest.fn(() => true),
}));

/**
 * P-T-TG-EXT-STALE: điều phối của lượt "Duyệt nhanh SĐT cũ" với phụ thuộc giả. Race-spec test/integration-race/external-claims-stale-batch.race-spec.ts đã
 * phủ đường thật (xem trước, duyệt, bấm đúp, chưa nhận đơn app, ngưỡng tiền, tự duyệt, đổi chủ SĐT, 400 thiếu danh sách). Chưa có: kiểm đầu vào,
 * cắt 50 và truncated, thứ tự/id lạ, đếm kết quả, ánh xạ lỗi approve, sổ thao tác, từng rào của staleOnlyBlock, batchApproveErrorText.
 * Fixture tự dựng, không SĐT/mã vận đơn thật.
 */
const NOW = new Date('2026-12-07T05:00:00.000Z');
const claim = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'PHONE', state: 'REVIEW', reviewReason: PHONE_STALE_REASON, userId: `u-${id}`, orderPhone: '0900000001', points: 100, creatorRef: null, createdAt: new Date('2026-12-01T05:00:00Z'),
  externalOrder: { phone: '0900000001', trackingCode: 'TRK1234567890', trackingCodes: [], status: 'DELIVERED', pancakeStatus: 3, goodsValue: 500000, lastPayload: {}, pancakeInsertedAt: null, firstSeenAt: new Date('2026-12-01T00:00:00Z') },
  ...over,
});

function setup(over: { claims?: ReturnType<typeof claim>[]; approve?: jest.Mock; auditFail?: boolean; delivered?: number } = {}) {
  (resolveMemberByPhone as jest.Mock).mockImplementation(async () => ({ id: 'member', isBlocked: false }));
  const claims = over.claims ?? [claim('c1')];
  const prisma = {
    externalPointsClaim: { findMany: jest.fn(async () => claims) },
    user: { findMany: jest.fn(async () => claims.filter((c) => c.userId).map((c) => ({ id: c.userId, fullName: 'Thành Viên', phone: '0900000001' }))) },
    order: { groupBy: jest.fn(async () => claims.filter((c) => c.userId).map((c) => ({ userId: c.userId, _count: { _all: over.delivered ?? 2 } }))), count: jest.fn(async () => over.delivered ?? 2) },
    adminAuditLog: { create: jest.fn(async () => { if (over.auditFail) throw new Error('db down'); return { id: 'log1' }; }) },
  };
  const admin = { approve: over.approve ?? jest.fn(async () => ({})) };
  const svc = new ExternalClaimsStaleBatchService(prisma as never, {} as never, admin as never);
  (canonicalUserId as jest.Mock).mockImplementation(async (_db: unknown, id: string) => (id.startsWith('u-') ? 'member' : id));
  return { svc, prisma, admin };
}

beforeEach(() => {
  jest.clearAllMocks();
  (evaluateChatClaim as jest.Mock).mockReturnValue({ kind: 'OK', state: 'PENDING' });
  (phoneBelongsToStaff as jest.Mock).mockResolvedValue(false);
});

describe('run — kiểm đầu vào', () => {
  it('mặc định là xem trước; chỉ dryRun === false mới là lượt thật; lượt thật cần danh sách', async () => {
    const t = setup();
    expect((await t.svc.run('admin1', {}, NOW)).dryRun).toBe(true);
    expect((await t.svc.run('admin1', { dryRun: undefined }, NOW)).dryRun).toBe(true);
    await expect(t.svc.run('admin1', { dryRun: false }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(t.svc.run('admin1', { dryRun: false, claimIds: ['  ', ''] }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(t.admin.approve).not.toHaveBeenCalled();
    expect(t.prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it(`trần ${STALE_BATCH_MAX} claim mỗi lượt: đúng ${STALE_BATCH_MAX} qua, +1 là 400; id được cắt khoảng trắng và bỏ trùng trước khi đếm`, async () => {
    const t = setup();
    const ids = Array.from({ length: STALE_BATCH_MAX }, (_, i) => `c${i}`);
    await expect(t.svc.run('a', { claimIds: [...ids, ...ids.map((i) => ` ${i} `)] }, NOW)).resolves.toBeDefined();
    await expect(t.svc.run('a', { claimIds: [...ids, 'thua'] }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(t.prisma.externalPointsClaim.findMany).toHaveBeenLastCalledWith(expect.anything());
  });
});

describe('run — truy vấn và danh sách', () => {
  it('không kèm id: quét claim PHONE REVIEW vì SĐT cũ, cũ nhất trước, lấy 51 để biết có dư; kèm id: đúng các id đó', async () => {
    const t = setup();
    await t.svc.run('a', {}, NOW);
    expect(t.prisma.externalPointsClaim.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { kind: 'PHONE', state: 'REVIEW', reviewReason: PHONE_STALE_REASON }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: STALE_BATCH_MAX + 1,
    }));
    await t.svc.run('a', { claimIds: ['c1', 'c2'] }, NOW);
    expect(t.prisma.externalPointsClaim.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: { in: ['c1', 'c2'] } } }));
  });

  it('quá 50 claim chờ (không kèm id): cắt còn 50 và truncated true; kèm id không bao giờ truncated', async () => {
    const many = Array.from({ length: STALE_BATCH_MAX + 1 }, (_, i) => claim(`c${String(i).padStart(2, '0')}`));
    const t = setup({ claims: many });
    const out = await t.svc.run('a', {}, NOW);
    expect(out.truncated).toBe(true);
    expect(out.total).toBe(STALE_BATCH_MAX);
    const withIds = await t.svc.run('a', { claimIds: ['c00'] }, NOW);
    expect(withIds.truncated).toBe(false);
  });

  it('đúng 50 claim chờ: chưa truncated', async () => {
    const t = setup({ claims: Array.from({ length: STALE_BATCH_MAX }, (_, i) => claim(`c${i}`)) });
    expect((await t.svc.run('a', {}, NOW)).truncated).toBe(false);
  });

  it('id không tìm thấy: FAILED "Không tìm thấy claim." giữ đúng thứ tự người dùng gửi; kết quả mang mã che và SĐT che', async () => {
    const t = setup({ claims: [claim('c1')] });
    const out = await t.svc.run('a', { claimIds: ['ma-la', 'c1'] }, NOW);
    expect(out.results.map((r) => [r.id, r.outcome, r.reason])).toEqual([['ma-la', 'FAILED', 'Không tìm thấy claim.'], ['c1', 'READY', null]]);
    expect(out.results[1]).toMatchObject({ maskedCode: 'TRK*******890', userName: 'Thành Viên', userPhoneMasked: expect.stringContaining('*'), points: 100, deliveredAppOrders: 2, ok: true });
    expect(JSON.stringify(out)).not.toContain('0900000001');
  });
});

describe('run — từng claim', () => {
  it('claim đã xử lý (state khác REVIEW hoặc lý do khác): SKIPPED, không tính là lỗi', async () => {
    const t = setup({ claims: [claim('c1', { state: 'PENDING' }), claim('c2', { reviewReason: 'khác' })] });
    const out = await t.svc.run('a', { claimIds: ['c1', 'c2'] }, NOW);
    expect(out.results.map((r) => r.outcome)).toEqual(['SKIPPED', 'SKIPPED']);
    expect([out.skippedCount, out.failedCount, out.okCount]).toEqual([2, 0, 0]);
  });

  it('claim của chính người bấm (trực tiếp hoặc cùng tài khoản gốc sau gộp): FAILED, không duyệt', async () => {
    const t = setup({ claims: [claim('c1', { userId: 'admin1' }), claim('c2', { userId: 'old-acc' })] });
    (canonicalUserId as jest.Mock).mockImplementation(async (_db: unknown, id: string) => (id === 'old-acc' || id === 'admin1' ? 'root-admin' : id));
    const out = await t.svc.run('admin1', { dryRun: false, claimIds: ['c1', 'c2'] }, NOW);
    expect(out.results.map((r) => [r.outcome, r.reason])).toEqual([['FAILED', 'Bạn không được xử lý claim của chính mình.'], ['FAILED', 'Bạn không được xử lý claim của chính mình.']]);
    expect(t.admin.approve).not.toHaveBeenCalled();
  });

  it('xem trước: claim đủ điều kiện READY, claim vướng rào là FAILED kèm lý do; không gọi approve, không ghi sổ', async () => {
    (resolveMemberByPhone as jest.Mock).mockResolvedValue(null);
    const t = setup();
    (resolveMemberByPhone as jest.Mock).mockResolvedValue(null);
    const out = await t.svc.run('a', {}, NOW);
    expect(out.results[0]).toMatchObject({ ok: false, outcome: 'FAILED', reason: expect.stringContaining('không còn gắn một thành viên') });
    expect(t.admin.approve).not.toHaveBeenCalled();
    expect(out.auditLogId).toBeNull();
    expect(out.auditError).toBeNull();
  });
});

describe('run — lượt thật', () => {
  const ids = ['c1', 'c2', 'c3'];
  const three = () => ids.map((id) => claim(id));

  it('approve từng claim đủ điều kiện với ghi chú duyệt nhanh và guard; kết quả APPROVED; sổ thao tác chỉ ghi claim đã duyệt', async () => {
    const t = setup({ claims: three() });
    const out = await t.svc.run('admin1', { dryRun: false, claimIds: ids }, NOW);
    expect(t.admin.approve).toHaveBeenCalledTimes(3);
    expect(t.admin.approve).toHaveBeenCalledWith('c1', 'admin1', NOW, STALE_BATCH_NOTE, { guard: expect.any(Function) });
    expect(out).toMatchObject({ dryRun: false, total: 3, okCount: 3, skippedCount: 0, failedCount: 0, auditLogId: 'log1', auditError: null });
    expect(t.prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: 'admin1', action: STALE_BATCH_AUDIT_ACTION, targetType: 'EXTERNAL_POINTS_CLAIM', targetIds: ids, payload: expect.objectContaining({ requested: ids, approved: ids, note: STALE_BATCH_NOTE }) }),
      select: { id: true },
    });
  });

  it('approve báo "không ở trạng thái chờ duyệt" hoặc "vừa được xử lý": SKIPPED; lỗi khác: FAILED; đếm đúng; sổ chỉ chứa claim thật sự duyệt', async () => {
    const approve = jest.fn(async (id: string) => {
      if (id === 'c1') throw new ConflictException('Claim không ở trạng thái chờ duyệt.');
      if (id === 'c2') throw new ConflictException('Claim vừa được xử lý bởi người khác.');
      if (id === 'c3') throw new Error('boom');
      return {};
    });
    const t = setup({ claims: [...three(), claim('c4')], approve });
    const out = await t.svc.run('admin1', { dryRun: false, claimIds: [...ids, 'c4'] }, NOW);
    expect(out.results.map((r) => r.outcome)).toEqual(['SKIPPED', 'SKIPPED', 'FAILED', 'APPROVED']);
    expect([out.okCount, out.skippedCount, out.failedCount]).toEqual([1, 2, 1]);
    expect(out.results[2]!.reason).toContain('Lỗi máy chủ');
    const data = (t.prisma.adminAuditLog.create.mock.calls[0] as unknown as [{ data: { targetIds: string[]; payload: { approved: string[]; rows: { id: string; outcome: string }[] } } }])[0].data;
    expect(data.targetIds).toEqual(['c4']);
    expect(data.payload.approved).toEqual(['c4']);
    expect(data.payload.rows.map((r) => r.outcome)).toEqual(['SKIPPED', 'SKIPPED', 'FAILED', 'APPROVED']);
  });

  it('claim không đủ điều kiện (FAILED/SKIPPED lúc xem xét) không bao giờ được gửi tới approve', async () => {
    const t = setup({ claims: [claim('c1'), claim('c2', { state: 'PENDING' })] });
    await t.svc.run('admin1', { dryRun: false, claimIds: ['c1', 'c2'] }, NOW);
    expect(t.admin.approve).toHaveBeenCalledTimes(1);
    expect(t.admin.approve).toHaveBeenCalledWith('c1', 'admin1', NOW, STALE_BATCH_NOTE, expect.anything());
  });

  it('ghi sổ thao tác lỗi: lượt vẫn trả kết quả đã duyệt, auditLogId null, auditError nói rõ', async () => {
    const t = setup({ auditFail: true });
    const out = await t.svc.run('admin1', { dryRun: false, claimIds: ['c1'] }, NOW);
    expect(out.okCount).toBe(1);
    expect(out.auditLogId).toBeNull();
    expect(out.auditError).toContain('Chưa ghi được sổ thao tác quản trị');
  });

  it('guard truyền cho approve chạy staleOnlyBlock trên tx: SĐT đã đổi chủ thì chặn', async () => {
    const t = setup();
    await t.svc.run('admin1', { dryRun: false, claimIds: ['c1'] }, NOW);
    const guard = (t.admin.approve.mock.calls[0] as unknown as [string, string, Date, string, { guard: (tx: unknown, c: unknown) => Promise<string | null> }])[4].guard;
    (resolveMemberByPhone as jest.Mock).mockResolvedValueOnce({ id: 'nguoi-khac' });
    await expect(guard({ order: { count: jest.fn() } }, claim('c1'))).resolves.toContain('thuộc một tài khoản khác');
  });
});

describe('batchApproveErrorText', () => {
  it('HttpException: lấy message chuỗi, hoặc phần tử đầu của mảng, cắt 300 ký tự', () => {
    expect(batchApproveErrorText(new ConflictException('x'.repeat(400)))).toHaveLength(300);
    expect(batchApproveErrorText(new BadRequestException({ message: ['dòng 1', 'dòng 2'] }))).toBe('dòng 1');
    expect(batchApproveErrorText(new BadRequestException({ message: 'câu' }))).toBe('câu');
  });
  it('lỗi thường hoặc HttpException không có message chuỗi: câu chung kèm mô tả lỗi, không lộ stack', () => {
    const generic = batchApproveErrorText(new Error('secret-stack-detail'));
    expect(generic).toMatch(/^Lỗi máy chủ khi duyệt claim này \(/);
    expect(batchApproveErrorText(new BadRequestException({ message: 5 }))).toMatch(/^Lỗi máy chủ/);
    expect(batchApproveErrorText(undefined)).toMatch(/^Lỗi máy chủ/);
  });
});

describe('staleOnlyBlock — từng rào', () => {
  const ctx = { now: NOW, cfg: { phoneVerifiedMaxDays: 90 } as never, staffMap: new Map() };
  const db = (delivered = 1) => ({ order: { count: jest.fn(async () => delivered) } }) as never;
  beforeEach(() => (resolveMemberByPhone as jest.Mock).mockResolvedValue({ id: 'member' }));

  it('claim không phải PHONE, không REVIEW, hoặc lý do khác: chặn ngay, không đọc thành viên', async () => {
    for (const patch of [{ kind: 'TRACKING' }, { state: 'PENDING' }, { reviewReason: 'khác' }]) {
      expect(await staleOnlyBlock(db(), claim('c1', patch) as never, ctx)).toContain('không còn chờ duyệt vì SĐT');
    }
    expect(resolveMemberByPhone).not.toHaveBeenCalled();
  });

  it('chưa gắn thành viên; đơn không còn SĐT: chặn', async () => {
    expect(await staleOnlyBlock(db(), claim('c1', { userId: null }) as never, ctx)).toBe('Claim chưa gắn thành viên.');
    const noPhone = claim('c1', { orderPhone: null, externalOrder: { ...claim('c1').externalOrder, phone: null } });
    expect(await staleOnlyBlock(db(), noPhone as never, ctx)).toBe('Đơn không còn SĐT để đối chiếu người nhận.');
  });

  it('SĐT lấy từ orderPhone trước, rồi từ đơn ngoài; tra thành viên với hạn xác minh trong cấu hình', async () => {
    await staleOnlyBlock(db(), claim('c1', { orderPhone: '0911111111' }) as never, ctx);
    expect((resolveMemberByPhone as jest.Mock).mock.calls[0]).toEqual([expect.anything(), '0911111111', { now: NOW, maxDays: 90 }]);
    await staleOnlyBlock(db(), claim('c1', { orderPhone: null }) as never, ctx);
    expect((resolveMemberByPhone as jest.Mock).mock.calls[1]![1]).toBe('0900000001');
  });

  it('SĐT không còn thành viên đủ điều kiện; thuộc tài khoản khác; chưa nhận đơn app nào: chặn đúng lý do', async () => {
    (resolveMemberByPhone as jest.Mock).mockResolvedValueOnce(null);
    expect(await staleOnlyBlock(db(), claim('c1') as never, ctx)).toContain('không còn gắn một thành viên');
    expect(await staleOnlyBlock(db(), claim('c1', { userId: 'khac' }) as never, ctx)).toContain('thuộc một tài khoản khác');
    (canonicalUserId as jest.Mock).mockImplementation(async (_d: unknown, id: string) => (id === 'u-c1' ? 'member' : id));
    expect(await staleOnlyBlock(db(0), claim('c1') as never, ctx)).toContain('chưa nhận đơn app nào');
  });

  it('đếm đơn app theo thành viên với bộ lọc đơn bán trực tiếp đã giao', async () => {
    (canonicalUserId as jest.Mock).mockImplementation(async (_d: unknown, id: string) => (id === 'u-c1' ? 'member' : id));
    const d = db(1);
    await staleOnlyBlock(d, claim('c1') as never, ctx);
    expect((d as unknown as { order: { count: jest.Mock } }).order.count).toHaveBeenCalledWith({ where: { userId: 'member', status: 'DELIVERED', type: 'RETAIL', placedForCustomer: false } });
  });

  it('chuỗi luật chat: SKIP hoặc ra trạng thái khác PENDING thì chặn kèm lý do; PENDING thì null (duyệt được); đánh giá với SĐT coi như mới', async () => {
    (canonicalUserId as jest.Mock).mockImplementation(async (_d: unknown, id: string) => (id === 'u-c1' ? 'member' : id));
    (evaluateChatClaim as jest.Mock).mockReturnValueOnce({ kind: 'SKIP', reason: 'STAFF_PHONE' });
    expect(await staleOnlyBlock(db(), claim('c1') as never, ctx)).toMatch(/duyệt tay\.$/);
    (evaluateChatClaim as jest.Mock).mockReturnValueOnce({ kind: 'OK', state: 'REVIEW', reviewReason: 'Vượt ngưỡng tiền' });
    expect(await staleOnlyBlock(db(), claim('c1') as never, ctx)).toBe('Còn vướng: Vượt ngưỡng tiền.');
    (evaluateChatClaim as jest.Mock).mockReturnValueOnce({ kind: 'OK', state: 'REVIEW', reviewReason: null });
    expect(await staleOnlyBlock(db(), claim('c1') as never, ctx)).toBe('Còn vướng: luật khác.');
    expect(await staleOnlyBlock(db(), claim('c1') as never, ctx)).toBeNull();
    const arg = (evaluateChatClaim as jest.Mock).mock.calls.at(-1)![0] as { member: { phoneStale: boolean } };
    expect(arg.member.phoneStale).toBe(false);
  });

  it('trần theo người tạo đơn chỉ đếm khi claim có creatorRef; trần tháng SĐT loại chính claim này', async () => {
    (canonicalUserId as jest.Mock).mockImplementation(async (_d: unknown, id: string) => (id === 'u-c1' ? 'member' : id));
    await staleOnlyBlock(db(), claim('c1') as never, ctx);
    expect(creatorMonthPoints).not.toHaveBeenCalled();
    expect(chatMonthPoints).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ phone: '0900000001', userId: 'member', excludeClaimId: 'c1' }));
    await staleOnlyBlock(db(), claim('c1', { creatorRef: 'nv1' }) as never, ctx);
    expect(creatorMonthPoints).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ creatorRef: 'nv1', excludeClaimId: 'c1' }));
    expect(creatorIsReceiver).toHaveBeenCalled();
  });
});
