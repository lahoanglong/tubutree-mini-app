import { SubscriptionBoxesService } from './subscription-boxes.service';

type Notices = { skipped: string[]; detached: { subId: string; name: string; code: string }[] };
const make = () => {
  const notifySafe = jest.fn().mockResolvedValue(undefined);
  const svc = Object.create(SubscriptionBoxesService.prototype) as SubscriptionBoxesService & { notifications: unknown };
  (svc as unknown as { notifications: unknown }).notifications = { notifySafe };
  const send = (n: Notices, placed: boolean) => (svc as unknown as { sendNotices: (u: string, b: string, n: Notices, p: boolean) => Promise<void> }).sendNotices('u1', 'box1', n, placed);
  return { notifySafe, send };
};

describe('hộp định kỳ: tin món hết hàng (review release #7)', () => {
  it('đơn vẫn ra (còn món khác): mẫu riêng SUBSCRIPTION_BOX_SKIPPED, nói phần còn lại vẫn được giao; KHÔNG dùng "chưa đặt được"', async () => {
    const { notifySafe, send } = make();
    await send({ skipped: ['Nước rửa chén', 'Xà phòng'], detached: [] }, true);
    expect(notifySafe).toHaveBeenCalledTimes(1);
    const [user, code, vars] = notifySafe.mock.calls[0]!;
    expect(user).toBe('u1');
    expect(code).toBe('SUBSCRIPTION_BOX_SKIPPED');
    expect(vars.items).toBe('Nước rửa chén, Xà phòng');
    expect(vars.note).toContain('Phần còn lại của hộp vẫn được giao');
  });

  it('mọi món hết hàng (không ra đơn): chỉ báo kỳ sau giao lại, KHÔNG hứa giao phần còn lại', async () => {
    const { notifySafe, send } = make();
    await send({ skipped: ['Nước rửa chén'], detached: [] }, false);
    const vars = notifySafe.mock.calls[0]![2] as { note: string };
    expect(vars.note).toBe('Tubu sẽ giao lại ở kỳ sau.');
    expect(vars.note).not.toContain('phần còn lại');
  });

  it('không có món hết hàng: không gửi tin này; món bị tách khỏi hộp vẫn báo tạm dừng như cũ', async () => {
    const { notifySafe, send } = make();
    await send({ skipped: [], detached: [{ subId: 's1', name: 'Món A', code: 'discontinued' }] }, true);
    expect(notifySafe.mock.calls.map((c) => c[1])).toEqual(['SUBSCRIPTION_PAUSED']);
  });
});
