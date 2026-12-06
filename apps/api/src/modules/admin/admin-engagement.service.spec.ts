import { AdminEngagementService } from './admin-engagement.service';

const mission = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  code: 'FIRST_ORDER',
  kind: null,
  title: 'Đơn hàng đầu tiên',
  description: 'Hoàn tất đơn đầu tiên',
  rewardPoints: 15000,
  goal: 1,
  isRepeatable: false,
  disabledAt: null as Date | null,
  ...over,
});

const make = (found: Record<string, unknown> | null, active: unknown[] = [], stale: Record<string, unknown> | null = found) => {
  const calls: string[] = [];
  const update = jest.fn().mockImplementation(async ({ data }) => {
    calls.push('update');
    return { ...found, ...data };
  });
  const auditCreate = jest.fn().mockImplementation(async () => {
    calls.push('audit');
    return {};
  });
  const txFind = jest.fn().mockImplementation(async () => {
    calls.push('find');
    return found;
  });
  const lock = jest.fn().mockImplementation(async () => {
    calls.push('lock');
    return [];
  });
  const tx = {
    mission: { findUnique: txFind, findMany: jest.fn().mockResolvedValue(active), update },
    adminAuditLog: { create: auditCreate },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: lock,
  };
  const outsideFind = jest.fn().mockResolvedValue(stale);
  const root = { mission: { findUnique: outsideFind }, $transaction: (cb: (t: unknown) => unknown) => cb(tx) };
  return { svc: new AdminEngagementService(root as never), update, auditCreate, calls, lock, txFind, outsideFind };
};

describe('AdminEngagementService.updateMission — dấu vết người sửa', () => {
  it('đổi điểm thưởng: ghi adminAuditLog có người sửa, điểm trước và sau', async () => {
    const { svc, update, auditCreate } = make(mission());
    await svc.updateMission('admin1', 'm1', { rewardPoints: 99000 });
    expect(update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { rewardPoints: 99000 } });
    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate.mock.calls[0][0].data).toEqual({
      actorId: 'admin1',
      action: 'MISSION_UPDATE',
      targetType: 'MISSION',
      targetIds: ['m1'],
      payload: { code: 'FIRST_ORDER', before: { rewardPoints: 15000 }, after: { rewardPoints: 99000 } },
    });
  });

  it('ghi dấu vết cùng giao dịch với lần sửa, sau lần sửa', async () => {
    const { svc, calls } = make(mission());
    await svc.updateMission('admin1', 'm1', { rewardPoints: 99000 });
    expect(calls.slice(-2)).toEqual(['update', 'audit']);
  });

  it('đổi tiêu đề và mô tả: chỉ ghi trường đổi, trước và sau', async () => {
    const { svc, auditCreate } = make(mission());
    await svc.updateMission('admin1', 'm1', { title: 'Mua đơn đầu', description: 'Mô tả mới', rewardPoints: 15000 });
    expect(auditCreate.mock.calls[0][0].data.payload).toEqual({
      code: 'FIRST_ORDER',
      before: { title: 'Đơn hàng đầu tiên', description: 'Hoàn tất đơn đầu tiên' },
      after: { title: 'Mua đơn đầu', description: 'Mô tả mới' },
    });
  });

  it('tạm dừng: ghi disabledAt trước (null) và sau (giờ ISO)', async () => {
    const { svc, auditCreate } = make(mission());
    await svc.updateMission('admin1', 'm1', { disabled: true });
    const { before, after } = auditCreate.mock.calls[0][0].data.payload;
    expect(before).toEqual({ disabledAt: null });
    expect(after.disabledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('bật lại: ghi disabledAt trước (giờ ISO) và sau (null)', async () => {
    const paused = new Date('2026-10-01T00:00:00Z');
    const { svc, auditCreate } = make(mission({ kind: 'ORDER_COUNT', disabledAt: paused }));
    await svc.updateMission('admin1', 'm1', { disabled: false });
    expect(auditCreate.mock.calls[0][0].data.payload).toEqual({
      code: 'FIRST_ORDER',
      before: { disabledAt: '2026-10-01T00:00:00.000Z' },
      after: { disabledAt: null },
    });
  });

  it('không đổi gì (điểm giữ nguyên, tạm dừng lại khi đã tạm dừng) thì không ghi dấu vết', async () => {
    const same = make(mission());
    await same.svc.updateMission('admin1', 'm1', { rewardPoints: 15000, title: 'Đơn hàng đầu tiên' });
    expect(same.auditCreate).not.toHaveBeenCalled();

    const paused = make(mission({ disabledAt: new Date('2026-10-01T00:00:00Z') }));
    await paused.svc.updateMission('admin1', 'm1', { disabled: true });
    expect(paused.auditCreate).not.toHaveBeenCalled();

    const empty = make(mission());
    await empty.svc.updateMission('admin1', 'm1', {});
    expect(empty.auditCreate).not.toHaveBeenCalled();
  });

  it('bật lại bị chặn vì trùng nhiệm vụ đang bật (409): không sửa, không ghi dấu vết', async () => {
    const paused = mission({ id: 'm9', kind: 'ORDER_COUNT', disabledAt: new Date('2026-10-01T00:00:00Z') });
    const { svc, update, auditCreate } = make(paused, [{ id: 'm1', code: 'FIRST_ORDER', kind: null, goal: 1, title: 'Đơn hàng đầu tiên' }]);
    await expect(svc.updateMission('admin1', 'm9', { disabled: false })).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('nhiệm vụ không tồn tại: 404, không ghi dấu vết', async () => {
    const { svc, auditCreate } = make(null);
    await expect(svc.updateMission('admin1', 'nope', { rewardPoints: 1 })).rejects.toThrow('Không tìm thấy nhiệm vụ.');
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('khoá dòng nhiệm vụ (FOR UPDATE) trước khi đọc, cùng giao dịch; không đọc nhiệm vụ ngoài giao dịch', async () => {
    const { svc, calls, lock, outsideFind } = make(mission());
    await svc.updateMission('admin1', 'm1', { rewardPoints: 99000 });
    expect(calls).toEqual(['lock', 'find', 'update', 'audit']);
    expect(outsideFind).not.toHaveBeenCalled();
    const [strings, ...values] = lock.mock.calls[0];
    expect(strings.join('?')).toMatch(/FROM "missions" WHERE "id" = \? FOR UPDATE/);
    expect(values).toEqual(['m1']);
  });

  it('nhiệm vụ không tồn tại: vẫn khoá rồi đọc trong giao dịch, 404, không sửa', async () => {
    const { svc, calls, outsideFind } = make(null);
    await expect(svc.updateMission('admin1', 'nope', { rewardPoints: 1 })).rejects.toThrow('Không tìm thấy nhiệm vụ.');
    expect(calls).toEqual(['lock', 'find']);
    expect(outsideFind).not.toHaveBeenCalled();
  });

  it('hai quản trị sửa cùng lúc: dấu vết lấy giá trị "trước" từ bản đọc sau khoá, không từ bản đọc cũ', async () => {
    const afterFirstAdmin = mission({ rewardPoints: 20000 });
    const { svc, auditCreate } = make(afterFirstAdmin, [], mission({ rewardPoints: 15000 }));
    await svc.updateMission('admin2', 'm1', { rewardPoints: 30000 });
    expect(auditCreate.mock.calls[0][0].data.payload).toEqual({
      code: 'FIRST_ORDER',
      before: { rewardPoints: 20000 },
      after: { rewardPoints: 30000 },
    });
  });

  it('hai quản trị tạm dừng cùng lúc: lần sau giữ giờ tạm dừng của lần trước, không ghi đè và không ghi dấu vết', async () => {
    const pausedByFirst = new Date('2026-12-01T00:00:00Z');
    const { svc, update, auditCreate } = make(mission({ disabledAt: pausedByFirst }), [], mission());
    await svc.updateMission('admin2', 'm1', { disabled: true });
    expect(update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { disabledAt: pausedByFirst } });
    expect(auditCreate).not.toHaveBeenCalled();
  });
});
