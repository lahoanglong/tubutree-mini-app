import type { Queue } from 'bullmq';
import { resetQueueBreaker } from '../../../jobs/queue-timeout';
import {
  PANCAKE_JOB_CANCEL,
  PANCAKE_JOB_COD_SWITCH,
  PANCAKE_JOB_CUSTOMER_EDIT,
  PANCAKE_JOB_PAYMENT,
  PANCAKE_JOB_PUSH,
  PANCAKE_JOB_STAFF_NOTE,
  addPancakeJob,
  enqueuePancakeCancel,
  enqueuePancakeCodSwitch,
  enqueuePancakeCustomerEdit,
  enqueuePancakePayment,
  enqueuePancakePush,
  pancakeCancelJobId,
  pancakeCodSwitchJobId,
  pancakeCustomerEditJobId,
  pancakePaymentJobId,
  pancakePushJobId,
  pancakeStaffNoteJobId,
  removeFailedPancakePush,
} from './pancake-queue';

/** Queue giả mô phỏng dedupe của BullMQ: jobId còn tồn tại (kể cả đã xong, vì removeOnComplete giữ lại) thì add() không enqueue gì. */
function fakeBullQueue(initial: Record<string, string> = {}) {
  const jobs = new Map<string, { state: string }>(Object.entries(initial).map(([id, state]) => [id, { state }]));
  const enqueued: { name: string; data: unknown; opts: Record<string, unknown> }[] = [];
  const removed: string[] = [];
  const queue = {
    name: 'pancake-push',
    getJob: jest.fn(async (id: string) => {
      const j = jobs.get(id);
      if (!j) return undefined;
      return {
        getState: async () => j.state,
        remove: async () => {
          removed.push(id);
          jobs.delete(id);
        },
      };
    }),
    add: jest.fn(async (name: string, data: unknown, opts: { jobId: string }) => {
      if (jobs.has(opts.jobId)) return { id: opts.jobId };
      jobs.set(opts.jobId, { state: 'waiting' });
      enqueued.push({ name, data, opts });
      return { id: opts.jobId };
    }),
  };
  return { queue: queue as unknown as Queue, enqueued, removed, jobs, raw: queue };
}

beforeEach(() => resetQueueBreaker());

describe('pancake-queue: jobId', () => {
  const builders = [pancakePushJobId, pancakePaymentJobId, pancakeCancelJobId, pancakeCodSwitchJobId, pancakeCustomerEditJobId, pancakeStaffNoteJobId];

  it('mỗi loại việc một jobId riêng cho cùng một đơn (job thanh toán không chặn job huỷ, job đẩy không chặn job thanh toán)', () => {
    const ids = builders.map((b) => b('o1'));
    expect(new Set(ids).size).toBe(builders.length);
    expect(ids).toEqual(['o1', 'payment-o1', 'cancel-o1', 'cod-switch-o1', 'customer-edit-o1', 'staff-note-o1']);
  });

  it('không chứa ":" (BullMQ 5 từ chối) và khác nhau giữa hai đơn', () => {
    for (const b of builders) {
      expect(b('o1')).not.toContain(':');
      expect(b('o1')).not.toBe(b('o2'));
    }
  });

  it('tên job khớp từng loại và không trùng nhau', () => {
    const names = [PANCAKE_JOB_PUSH, PANCAKE_JOB_PAYMENT, PANCAKE_JOB_CANCEL, PANCAKE_JOB_COD_SWITCH, PANCAKE_JOB_CUSTOMER_EDIT, PANCAKE_JOB_STAFF_NOTE];
    expect(names).toEqual(['push', 'payment', 'cancel', 'cod-switch', 'customer-edit', 'staff-note']);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('addPancakeJob: job cùng jobId đã KẾT THÚC thì xoá rồi xếp lại (cron cứu hộ không được "re-enqueue" vào hư không)', () => {
  it('chưa có job → thêm đúng tên, dữ liệu chỉ mang orderId, jobId', async () => {
    const { queue, enqueued } = fakeBullQueue();
    await addPancakeJob(queue, 'push', 'o1', 'o1');
    expect(enqueued).toEqual([{ name: 'push', data: { orderId: 'o1' }, opts: { jobId: 'o1' } }]);
  });

  it.each(['completed', 'failed'])('job %s: xoá rồi thêm lại', async (state) => {
    const { queue, enqueued, removed } = fakeBullQueue({ o1: state });
    await addPancakeJob(queue, 'push', 'o1', 'o1');
    expect(removed).toEqual(['o1']);
    expect(enqueued).toHaveLength(1);
  });

  it.each(['waiting', 'active', 'delayed', 'waiting-children', 'prioritized'])('job %s: GIỮ nguyên, không xoá, không xếp trùng (BullMQ tự dedupe)', async (state) => {
    const { queue, enqueued, removed } = fakeBullQueue({ o1: state });
    await addPancakeJob(queue, 'push', 'o1', 'o1');
    expect(removed).toEqual([]);
    expect(enqueued).toHaveLength(0);
  });

  it('đọc trạng thái lỗi (Redis chập): vẫn gọi add, không ném', async () => {
    const { queue, raw } = fakeBullQueue();
    raw.getJob.mockRejectedValueOnce(new Error('redis'));
    await addPancakeJob(queue, 'push', 'o1', 'o1');
    expect(raw.add).toHaveBeenCalledWith('push', { orderId: 'o1' }, { jobId: 'o1' });
  });

  it('xoá job cũ lỗi (Redis chập giữa chừng): vẫn gọi add', async () => {
    const { queue, raw } = fakeBullQueue({ o1: 'completed' });
    raw.getJob.mockResolvedValueOnce({ getState: async () => 'completed', remove: async () => Promise.reject(new Error('redis')) });
    await addPancakeJob(queue, 'push', 'o1', 'o1');
    expect(raw.add).toHaveBeenCalledTimes(1);
  });

  it('lệnh add lỗi thì lỗi nổi lên cho người gọi (không báo đã xếp giả)', async () => {
    const { queue, raw } = fakeBullQueue();
    raw.add.mockRejectedValueOnce(new Error('redis down'));
    await expect(addPancakeJob(queue, 'push', 'o1', 'o1')).rejects.toThrow('redis down');
  });
});

describe('enqueuePancake*: đúng tên job + jobId theo từng việc', () => {
  it.each([
    ['push', enqueuePancakePush, 'o1'],
    ['payment', enqueuePancakePayment, 'payment-o1'],
    ['cancel', enqueuePancakeCancel, 'cancel-o1'],
    ['cod-switch', enqueuePancakeCodSwitch, 'cod-switch-o1'],
  ] as const)('%s', async (name, enqueue, jobId) => {
    const { queue, enqueued } = fakeBullQueue();
    await enqueue(queue, 'o1');
    expect(enqueued).toEqual([{ name, data: { orderId: 'o1' }, opts: { jobId } }]);
  });

  it('job đẩy đã completed không chặn job thanh toán/huỷ cùng đơn (jobId khác nhau)', async () => {
    const { queue, enqueued } = fakeBullQueue({ o1: 'completed' });
    await enqueuePancakePayment(queue, 'o1');
    await enqueuePancakeCancel(queue, 'o1');
    expect(enqueued.map((e) => e.name)).toEqual(['payment', 'cancel']);
  });

  it('job thanh toán đã completed (lần trả trước) được xoá và xếp lại khi cần báo lại', async () => {
    const { queue, enqueued, removed } = fakeBullQueue({ 'payment-o1': 'completed' });
    await enqueuePancakePayment(queue, 'o1');
    expect(removed).toEqual(['payment-o1']);
    expect(enqueued).toHaveLength(1);
  });
});

describe('enqueuePancakeCustomerEdit: sửa địa chỉ đang chạy không được làm mất lần sửa mới nhất', () => {
  it('chưa có job: thêm đúng id customer-edit-<id>', async () => {
    const { queue, enqueued } = fakeBullQueue();
    await enqueuePancakeCustomerEdit(queue, 'o1');
    expect(enqueued).toEqual([{ name: 'customer-edit', data: { orderId: 'o1' }, opts: { jobId: 'customer-edit-o1' } }]);
  });

  it('job đang chạy (active): xếp THÊM job nối tiếp id riêng, hoãn 5 giây; không xoá job đang chạy', async () => {
    const { queue, enqueued, removed } = fakeBullQueue({ 'customer-edit-o1': 'active' });
    await enqueuePancakeCustomerEdit(queue, 'o1');
    expect(removed).toEqual([]);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]!.opts).toEqual({ jobId: expect.stringMatching(/^customer-edit-o1-\d+$/), delay: 5_000 });
  });

  it.each(['completed', 'failed'])('job %s: xoá rồi xếp lại đúng id gốc', async (state) => {
    const { queue, enqueued, removed } = fakeBullQueue({ 'customer-edit-o1': state });
    await enqueuePancakeCustomerEdit(queue, 'o1');
    expect(removed).toEqual(['customer-edit-o1']);
    expect(enqueued[0]!.opts).toEqual({ jobId: 'customer-edit-o1' });
  });

  it.each(['waiting', 'delayed'])('job %s: giữ nguyên (job chưa chạy sẽ dựng thân từ đơn mới nhất), add trùng bị BullMQ bỏ', async (state) => {
    const { queue, enqueued, removed } = fakeBullQueue({ 'customer-edit-o1': state });
    await enqueuePancakeCustomerEdit(queue, 'o1');
    expect(removed).toEqual([]);
    expect(enqueued).toHaveLength(0);
  });

  it('đọc trạng thái lỗi: vẫn thêm job id gốc', async () => {
    const { queue, raw } = fakeBullQueue();
    raw.getJob.mockRejectedValueOnce(new Error('redis'));
    await enqueuePancakeCustomerEdit(queue, 'o1');
    expect(raw.add).toHaveBeenCalledWith('customer-edit', { orderId: 'o1' }, { jobId: 'customer-edit-o1' });
  });
});

describe('removeFailedPancakePush: gỡ dấu lỗi của job đẩy đã có kết cục', () => {
  it('chỉ job đã failed bị gỡ (true)', async () => {
    const { queue, removed } = fakeBullQueue({ o1: 'failed' });
    await expect(removeFailedPancakePush(queue, 'o1')).resolves.toBe(true);
    expect(removed).toEqual(['o1']);
  });

  it.each(['completed', 'waiting', 'active', 'delayed'])('job %s giữ nguyên (false)', async (state) => {
    const { queue, removed } = fakeBullQueue({ o1: state });
    await expect(removeFailedPancakePush(queue, 'o1')).resolves.toBe(false);
    expect(removed).toEqual([]);
  });

  it('không có job → false; chỉ nhắm job đẩy (jobId = orderId), không đụng job thanh toán/huỷ lỗi', async () => {
    const { queue, removed } = fakeBullQueue({ 'payment-o1': 'failed', 'cancel-o1': 'failed' });
    await expect(removeFailedPancakePush(queue, 'o1')).resolves.toBe(false);
    expect(removed).toEqual([]);
  });

  it('Redis lỗi: nuốt lỗi, trả false (việc đang làm không hỏng vì dọn dẹp)', async () => {
    const { queue, raw } = fakeBullQueue({ o1: 'failed' });
    raw.getJob.mockRejectedValueOnce(new Error('redis'));
    await expect(removeFailedPancakePush(queue, 'o1')).resolves.toBe(false);
  });
});
