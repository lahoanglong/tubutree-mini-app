import { UsersService } from './users.service';

function make(requests: Array<{ createdAt: Date }>, user: { id: string } | null = { id: 'u1' }) {
  const findFirst = jest.fn(async ({ where }: any) => requests.find((r) => r.createdAt >= where.createdAt.gte) ?? null);
  const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(user) }, accountDeletionRequest: { findFirst } };
  const svc = new UsersService(prisma);
  const request = jest.spyOn(svc, 'requestAccountDeletion').mockResolvedValue({ alreadyRequested: false } as any);
  return { svc, request, findFirst };
}

describe('requestAccountDeletionByZaloId: chống gửi lại sự kiện cũ', () => {
  const eventAt = Date.now() - 3600_000;

  it('đã có yêu cầu (mọi trạng thái) tạo sau thời điểm sự kiện: coi là gửi lại, không tạo yêu cầu mới', async () => {
    const { svc, request } = make([{ createdAt: new Date(eventAt + 60_000) }]);
    await expect(svc.requestAccountDeletionByZaloId('z1', 'r', eventAt)).resolves.toEqual({ userId: 'u1', alreadyRequested: true });
    expect(request).not.toHaveBeenCalled();
  });

  it('chưa có yêu cầu nào sau sự kiện: tạo như cũ', async () => {
    const { svc, request } = make([{ createdAt: new Date(eventAt - 86_400_000) }]);
    await svc.requestAccountDeletionByZaloId('z1', 'r', eventAt);
    expect(request).toHaveBeenCalledWith('u1', 'r');
  });

  it('không truyền mốc sự kiện: giữ hành vi cũ', async () => {
    const { svc, request, findFirst } = make([{ createdAt: new Date() }]);
    await svc.requestAccountDeletionByZaloId('z1', 'r');
    expect(findFirst).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalled();
  });

  it('không có user khớp: userId null', async () => {
    const { svc } = make([], null);
    await expect(svc.requestAccountDeletionByZaloId('z1', 'r', eventAt)).resolves.toEqual({ userId: null, alreadyRequested: false });
  });
});
