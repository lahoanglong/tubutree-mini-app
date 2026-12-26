import { BadRequestException } from '@nestjs/common';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { hasPointsBudget, parseEventConfig } from './event-wheel.rules';

jest.mock('./event-wheel-audit', () => jest.requireActual('./event-wheel-audit.fixtures').auditPassthrough());

const FULL ={ milestones: [3, 5], pointsTotalCap: 50_000, pointsPerUserCap: 1_500 };

function svc(current: { isActive: boolean; configJson: unknown } | null) {
  const update = jest.fn(async (a: any) => ({ id: 'e1', ...a.data }));
  const create = jest.fn(async (a: any) => ({ id: 'e2', ...a.data }));
  const row = current && { id: 'e1', startsAt: new Date('2026-12-17'), endsAt: new Date('2027-01-01'), ...current };
  const prisma: any = {
    seasonalEvent: { findUnique: jest.fn(async () => row), update, create },
  };
  return { s: new EventWheelAdminService(prisma), update, create };
}

describe('trần Điểm Xanh trong configJson', () => {
  it('chỉ nhận số nguyên dương; thiếu một trần là chưa đủ', () => {
    expect(parseEventConfig({ pointsTotalCap: 100, pointsPerUserCap: 5 })).toMatchObject({ pointsTotalCap: 100, pointsPerUserCap: 5 });
    for (const bad of [0, -3, 1.5, '100', null, 2_000_000_000]) expect(parseEventConfig({ pointsTotalCap: bad }).pointsTotalCap).toBeNull();
    expect(hasPointsBudget(parseEventConfig({ pointsTotalCap: 100 }))).toBe(false);
    expect(hasPointsBudget(parseEventConfig(FULL))).toBe(true);
  });

  it('bật sự kiện chưa có trần bị từ chối; đặt trần cùng lúc thì được', async () => {
    const a = svc({ isActive: false, configJson: { milestones: [3] } });
    await expect(a.s.update('ad1', 'e1',{ isActive: true })).rejects.toBeInstanceOf(BadRequestException);
    expect(a.update).not.toHaveBeenCalled();
    await a.s.update('ad1', 'e1',{ isActive: true, config: { pointsTotalCap: 9_000, pointsPerUserCap: 300 } });
    expect(a.update).toHaveBeenCalledTimes(1);
    expect((a.update.mock.calls[0]![0] as any).data.configJson).toMatchObject({ pointsTotalCap: 9_000, pointsPerUserCap: 300 });
  });

  it('sự kiện đang bật mà sửa thể lệ (không gửi trần) vẫn giữ nguyên hai trần đã đặt', async () => {
    const a = svc({ isActive: true, configJson: FULL });
    await a.s.update('ad1', 'e1',{ config: { rules: ['Một ý'] } });
    expect((a.update.mock.calls[0]![0] as any).data.configJson).toMatchObject({ pointsTotalCap: 50_000, pointsPerUserCap: 1_500, rules: ['Một ý'] });
  });

  it('sự kiện đang bật mà chưa có trần: mọi lần lưu bị chặn tới khi đặt đủ', async () => {
    const a = svc({ isActive: true, configJson: {} });
    await expect(a.s.update('ad1', 'e1',{ title: 'Mới' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tắt sự kiện luôn được dù chưa có trần', async () => {
    const a = svc({ isActive: true, configJson: {} });
    await a.s.update('ad1', 'e1',{ isActive: false });
    expect(a.update).toHaveBeenCalledTimes(1);
  });

  it('tạo mới đang bật mà chưa có trần bị từ chối', async () => {
    const a = svc(null);
    await expect(a.s.create('ad1', { slug: 'x', title: 'X', startsAt: new Date('2026-12-17'), endsAt: new Date('2027-01-01'), isActive: true } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(a.create).not.toHaveBeenCalled();
  });
});
