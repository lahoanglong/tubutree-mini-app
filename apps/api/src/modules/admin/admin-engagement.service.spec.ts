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

const make = (found: Record<string, unknown> | null, active: unknown[] = []) => {
  const calls: string[] = [];
  const update = jest.fn().mockImplementation(async ({ data }) => {
    calls.push('update');
    return { ...found, ...data };
  });
  const auditCreate = jest.fn().mockImplementation(async () => {
    calls.push('audit');
    return {};
  });
  const client: Record<string, unknown> = {
    mission: { findUnique: jest.fn().mockResolvedValue(found), findMany: jest.fn().mockResolvedValue(active), update },
    adminAuditLog: { create: auditCreate },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  client.$transaction = (cb: (tx: unknown) => unknown) => cb(client);
  return { svc: new AdminEngagementService(client as never), update, auditCreate, calls };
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
    expect(calls).toEqual(['update', 'audit']);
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
});
