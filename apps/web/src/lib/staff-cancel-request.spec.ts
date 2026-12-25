import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('./client-api', () => ({ apiFetch, apiBlob: vi.fn(), apiDownload: vi.fn() }));

import { updateOrderStatus } from './admin-client';
import { bulkOrderStatus } from './admin-bulk-ops-client';

const rejected = (message: string, status = 400) => Object.assign(new Error(message), { status });
const OLD_API = 'Không nhận trường «cancelReasonCode».';

describe('nhân viên huỷ đơn khi API bản cũ chưa nhận mã lý do', () => {
  beforeEach(() => apiFetch.mockReset());

  it('huỷ một đơn: 400 vì trường lạ thì gửi lại một lần không kèm mã, giữ lời nhắn', async () => {
    apiFetch.mockRejectedValueOnce(rejected(OLD_API)).mockResolvedValueOnce({ id: 'o1' });
    await expect(updateOrderStatus('o1', 'CANCELLED', 'Hết hàng', 'OUT_OF_STOCK')).resolves.toEqual({ id: 'o1' });
    expect(apiFetch.mock.calls.map((c) => c[1].body)).toEqual([
      { status: 'CANCELLED', note: 'Hết hàng', cancelReasonCode: 'OUT_OF_STOCK' },
      { status: 'CANCELLED', note: 'Hết hàng' },
    ]);
  });

  it('huỷ hàng loạt: cũng gửi lại, giữ hạn chờ', async () => {
    apiFetch.mockRejectedValueOnce(rejected(OLD_API)).mockResolvedValueOnce({ okCount: 1 });
    await bulkOrderStatus({ orderIds: ['o1'], targetStatus: 'CANCELLED', dryRun: false, cancelReasonCode: 'OTHER' }, { timeoutMs: 9 });
    expect(apiFetch).toHaveBeenNthCalledWith(2, '/admin/orders/bulk-status', { method: 'POST', body: { orderIds: ['o1'], targetStatus: 'CANCELLED', dryRun: false }, timeoutMs: 9 });
  });

  it('lỗi khác, hoặc API mới đòi chọn lý do: không gửi lại', async () => {
    for (const e of [rejected('Chọn lý do huỷ đơn. Không thấy ô chọn thì tải lại trang.'), rejected(OLD_API, 500)]) {
      apiFetch.mockReset();
      apiFetch.mockRejectedValueOnce(e);
      await expect(updateOrderStatus('o1', 'CANCELLED', undefined, 'OTHER')).rejects.toBe(e);
      expect(apiFetch).toHaveBeenCalledTimes(1);
    }
  });
});
