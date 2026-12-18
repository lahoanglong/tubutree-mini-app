import { UnrecoverableError, type Job } from 'bullmq';
import { ChodeliPartnerOrderProcessor } from './chodeli-partner-order.processor';

const job = (name: string) => ({ name, data: { code: 'TB1' }, attemptsMade: 2 }) as unknown as Job;

function setup() {
  const sender = {
    deliver: jest.fn().mockResolvedValue('sent'),
    deliverCancel: jest.fn().mockResolvedValue('sent'),
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  return {
    sender,
    alerts,
    processor: new ChodeliPartnerOrderProcessor(sender as never, alerts as never),
  };
}

describe('ChodeliPartnerOrderProcessor', () => {
  it('chọn gửi hoặc huỷ theo tên job; lệnh gửi nhận số lần thử', async () => {
    const { sender, processor } = setup();
    await processor.process(job('push'));
    await processor.process(job('cancel'));
    expect(sender.deliver).toHaveBeenCalledWith('TB1', 3);
    expect(sender.deliverCancel).toHaveBeenCalledWith('TB1');
  });

  it('lỗi dứt khoát: báo Admin ngay (mã lỗi ngắn, không dữ liệu khách) rồi ném lại', async () => {
    const { sender, alerts, processor } = setup();
    sender.deliver.mockRejectedValue(new UnrecoverableError('chodeli_http_409_item_unavailable'));
    await expect(processor.process(job('push'))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(alerts.alert).toHaveBeenCalledWith('TB1', 'rejected', '409_item_unavailable');
  });

  it('đơn đã gửi rồi bị huỷ: báo Admin từ chối nháp trên ERP (ERP không có lệnh huỷ qua API)', async () => {
    const { sender, alerts, processor } = setup();
    sender.deliverCancel.mockRejectedValue(new UnrecoverableError('chodeli_cancel_manual'));
    await expect(processor.process(job('cancel'))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(alerts.alert).toHaveBeenCalledTimes(1);
    expect(alerts.alert).toHaveBeenCalledWith(
      'TB1',
      'cancel_manual',
      'từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay',
    );
  });

  it('lỗi tạm: không báo ngay (bộ quét báo sau 30 phút)', async () => {
    const { sender, alerts, processor } = setup();
    sender.deliver.mockRejectedValue(new Error('chodeli_network'));
    await expect(processor.process(job('push'))).rejects.toThrow('chodeli_network');
    expect(alerts.alert).not.toHaveBeenCalled();
  });
});
