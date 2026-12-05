import { UsersService } from './users.service';

function make(userCreatedAt: Date | null) {
  const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(userCreatedAt ? { id: 'u1', createdAt: userCreatedAt } : null) } };
  const svc = new UsersService(prisma);
  const request = jest.spyOn(svc, 'requestAccountDeletion').mockResolvedValue({ alreadyRequested: false } as any);
  return { svc, request };
}

describe('requestAccountDeletionByZaloId: chống gửi lại sự kiện cũ', () => {
  const eventAt = Date.now() - 3600_000;

  it('tài khoản sinh SAU sự kiện (khách vào lại sau khi bản cũ bị ẩn danh): bỏ qua, không tạo yêu cầu xoá', async () => {
    const { svc, request } = make(new Date(eventAt + 60_000));
    await expect(svc.requestAccountDeletionByZaloId('z1', 'r', eventAt)).resolves.toEqual({ userId: 'u1', alreadyRequested: true });
    expect(request).not.toHaveBeenCalled();
  });

  it('tài khoản có trước sự kiện: tạo yêu cầu như cũ', async () => {
    const { svc, request } = make(new Date(eventAt - 86_400_000));
    await svc.requestAccountDeletionByZaloId('z1', 'r', eventAt);
    expect(request).toHaveBeenCalledWith('u1', 'r');
  });

  it('không truyền mốc sự kiện: giữ hành vi cũ', async () => {
    const { svc, request } = make(new Date());
    await svc.requestAccountDeletionByZaloId('z1', 'r');
    expect(request).toHaveBeenCalled();
  });

  it('không có user khớp: userId null', async () => {
    const { svc } = make(null);
    await expect(svc.requestAccountDeletionByZaloId('z1', 'r', eventAt)).resolves.toEqual({ userId: null, alreadyRequested: false });
  });
});
