import { notifyAdmins } from './notify-admins';

function setup(opts: { admins?: { id: string }[]; wired?: boolean; notify?: jest.Mock } = {}) {
  const findMany = jest.fn().mockResolvedValue(opts.admins ?? [{ id: 'a1' }]);
  const notify = opts.notify ?? jest.fn().mockResolvedValue(undefined);
  const warn = jest.fn();
  const ctx = {
    prisma: { user: { findMany } } as never,
    notifications: opts.wired === false ? undefined : { notify },
    logger: { warn },
  };
  return { ctx, findMany, notify, warn };
}

describe('notifyAdmins', () => {
  it('báo từng admin chưa khoá (tối đa 20) với template và dữ liệu của sự việc', async () => {
    const { ctx, findMany, notify } = setup({ admins: [{ id: 'a1' }, { id: 'a2' }] });
    await notifyAdmins(ctx, { template: 'T', subject: 's', data: () => ({ k: 'v' }) });
    expect(findMany).toHaveBeenCalledWith({ where: { role: 'ADMIN', isBlocked: false }, select: { id: true }, take: 20 });
    expect(notify).toHaveBeenCalledWith('a1', 'T', { k: 'v' });
    expect(notify).toHaveBeenCalledWith('a2', 'T', { k: 'v' });
  });

  it('mặc định chỉ ADMIN: lời gọi cũ không truyền audience giữ nguyên bộ lọc', async () => {
    const { ctx, findMany } = setup();
    await notifyAdmins(ctx, { template: 'T', subject: 's', data: () => ({}) });
    expect(findMany.mock.calls[0]![0].where).toEqual({ role: 'ADMIN', isBlocked: false });
  });

  it("audience 'admins' nói rõ cũng chỉ ADMIN", async () => {
    const { ctx, findMany } = setup();
    await notifyAdmins(ctx, { template: 'T', subject: 's', audience: 'admins', data: () => ({}) });
    expect(findMany.mock.calls[0]![0].where).toEqual({ role: 'ADMIN', isBlocked: false });
  });

  it("audience 'admins+cskh': ADMIN hoặc STAFF có quyền CSKH, vẫn bỏ tài khoản bị khoá", async () => {
    const { ctx, findMany, notify } = setup({ admins: [{ id: 'a1' }, { id: 'cs1' }] });
    await notifyAdmins(ctx, { template: 'T', subject: 's', audience: 'admins+cskh', data: () => ({ k: 'v' }) });
    expect(findMany).toHaveBeenCalledWith({
      where: { isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { has: 'CSKH' } }] },
      select: { id: true },
      orderBy: { role: 'desc' },
      take: 20,
    });
    expect(notify).toHaveBeenCalledWith('cs1', 'T', { k: 'v' });
  });

  it("nhóm 'admins+cskh' sắp ADMIN trước STAFF (enum UserRole: STAFF đứng trước ADMIN nên phải `desc`), để mức trần 20 không cắt mất ADMIN", async () => {
    const { ctx, findMany } = setup();
    await notifyAdmins(ctx, { template: 'T', subject: 's', audience: 'admins+cskh', data: () => ({}) });
    expect(findMany.mock.calls[0]![0]).toMatchObject({ orderBy: { role: 'desc' }, take: 20 });
  });

  it("audience 'admins+kho': ADMIN hoặc STAFF có quyền KHO, bỏ tài khoản bị khoá, ADMIN đứng trước để mức trần 20 không cắt mất", async () => {
    const { ctx, findMany, notify } = setup({ admins: [{ id: 'a1' }, { id: 'k1' }] });
    await notifyAdmins(ctx, { template: 'T', subject: 's', audience: 'admins+kho', data: () => ({ k: 'v' }) });
    expect(findMany).toHaveBeenCalledWith({
      where: { isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { has: 'KHO' } }] },
      select: { id: true },
      orderBy: { role: 'desc' },
      take: 20,
    });
    expect(notify).toHaveBeenCalledWith('k1', 'T', { k: 'v' });
  });

  it("nhóm 'admins' (mặc định) không thêm orderBy: truy vấn của các lời gọi cũ giữ nguyên", async () => {
    for (const audience of [undefined, 'admins'] as const) {
      const { ctx, findMany } = setup();
      await notifyAdmins(ctx, { template: 'T', subject: 's', audience, data: () => ({}) });
      expect(findMany.mock.calls[0]![0]).not.toHaveProperty('orderBy');
    }
  });

  it('data bất đồng bộ chạy song song với truy vấn admin', async () => {
    const order: string[] = [];
    const { ctx, findMany } = setup();
    findMany.mockImplementation(async () => {
      order.push('admins:start');
      await Promise.resolve();
      order.push('admins:end');
      return [{ id: 'a1' }];
    });
    await notifyAdmins(ctx, {
      template: 'T',
      subject: 's',
      data: async () => {
        order.push('data:start');
        return { k: 'v' };
      },
    });
    expect(order.slice(0, 2)).toEqual(['admins:start', 'data:start']);
  });

  it('chưa wiring -> không truy vấn, cảnh báo nêu sự việc', async () => {
    const { ctx, findMany, warn } = setup({ wired: false });
    await notifyAdmins(ctx, { template: 'T', subject: 'yêu cầu X', data: () => ({}) });
    expect(findMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('NotificationsService chưa wiring — không báo được admin yêu cầu X.');
  });

  it('không có admin -> không notify, cảnh báo', async () => {
    const { ctx, notify, warn } = setup({ admins: [] });
    await notifyAdmins(ctx, { template: 'T', subject: 'yêu cầu X', data: () => ({}) });
    expect(notify).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Không có tài khoản ADMIN nào để báo yêu cầu X.');
  });

  it('một admin lỗi -> admin còn lại vẫn nhận, cảnh báo đếm lỗi, không throw', async () => {
    const notify = jest.fn(async (id: string) => {
      if (id === 'a1') throw new Error('zns down');
    });
    const { ctx, warn } = setup({ admins: [{ id: 'a1' }, { id: 'a2' }], notify });
    await expect(notifyAdmins(ctx, { template: 'T', subject: 'yêu cầu X', data: () => ({}) })).resolves.toBe(1);
    expect(notify).toHaveBeenCalledWith('a2', 'T', {});
    expect(warn).toHaveBeenCalledWith('Báo admin yêu cầu X: lỗi 1/2.');
  });

  it.each([
    ['chưa wiring', { wired: false }],
    ['không có admin', { admins: [] }],
    ['mọi admin đều lỗi', { notify: jest.fn(async () => Promise.reject(new Error('db read-only'))) }],
  ])('chưa ai nhận được (%s) -> trả 0', async (_name, opts) => {
    const { ctx } = setup(opts);
    await expect(notifyAdmins(ctx, { template: 'T', subject: 's', data: () => ({}) })).resolves.toBe(0);
  });

  it('truy vấn admin lỗi -> ném ra để nơi gọi bắt', async () => {
    const { ctx, findMany } = setup();
    findMany.mockRejectedValue(new Error('db down'));
    await expect(notifyAdmins(ctx, { template: 'T', subject: 's', data: () => ({}) })).rejects.toThrow('db down');
  });

  it('data lỗi -> ném ra để nơi gọi bắt, không notify', async () => {
    const { ctx, notify } = setup();
    await expect(
      notifyAdmins(ctx, {
        template: 'T',
        subject: 's',
        data: async () => {
          throw new Error('no dealer');
        },
      }),
    ).rejects.toThrow('no dealer');
    expect(notify).not.toHaveBeenCalled();
  });
});
