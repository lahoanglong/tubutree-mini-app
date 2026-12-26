// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get } }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));

import { historyLines, WheelHistory, type HistoryItem } from './wheel-history';

const item = (over: Partial<HistoryItem>): HistoryItem => ({ id: 'l1', at: '2026-12-26T02:30:00.000Z', actorId: 'u1', by: 'Chị A', action: 'EVENT_WHEEL_PRIZE_SAVE', source: null, changes: [], ...over });
const PRIZE = item({ changes: [{ kind: 'prize', id: 'p1', label: 'Ly tre', before: { totalQuota: 10, weight: 30, ratePct: 30, variationId: 'v1' }, after: { totalQuota: null, weight: 130, ratePct: 65, variationId: 'v2' } }] });

let r: Rendered;
const open = async () => {
  const d = r.container.querySelector('details')!;
  // jsdom tự bắn `toggle` khi `open` đổi, như trình duyệt.
  await act(async () => {
    d.open = true;
  });
  await flush();
};
const button = (text: string) => [...r.container.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => r?.unmount());

describe('lịch sử thay đổi vòng quay', () => {
  it('chưa mở thì chưa gọi máy chủ; mở ra thấy ai, lúc nào (giờ Việt Nam), trước và sau', async () => {
    m.get.mockResolvedValue({ items: [PRIZE], nextCursor: null });
    r = render(<WheelHistory eventId="e1" />);
    await flush();
    expect(m.get).not.toHaveBeenCalled();
    await open();
    expect(m.get).toHaveBeenCalledWith('/admin/event-wheel/events/e1/history');
    const text = r.container.textContent!;
    for (const s of ['Lưu giải', 'Chị A', '09:30:00', '26/12/2026', 'Ly tre', 'Tỉ lệ trúng: 30% → 65%', 'Số suất: 10 → không giới hạn']) expect(text).toContain(s);
    expect(text).not.toContain('v2');
    expect(button('Xem thêm')).toBeUndefined();
  });

  it('Xem thêm nối trang kế bằng cursor, không mất trang trước', async () => {
    m.get.mockResolvedValueOnce({ items: [PRIZE], nextCursor: 'l1' }).mockResolvedValueOnce({ items: [item({ id: 'l0', action: 'EVENT_WHEEL_CREATE', by: null })], nextCursor: null });
    r = render(<WheelHistory eventId="e1" />);
    await open();
    await act(async () => click(button('Xem thêm')!));
    await flush();
    expect(m.get).toHaveBeenLastCalledWith('/admin/event-wheel/events/e1/history?cursor=l1');
    expect(r.container.querySelectorAll('li')).toHaveLength(2);
    expect(r.container.textContent).toContain('Không rõ tên (u1)');
  });

  it('lỗi mạng: báo lỗi và tải lại được; sự kiện chưa có dòng nào thì nói rõ', async () => {
    m.get.mockRejectedValueOnce(new Error('Mất mạng')).mockResolvedValueOnce({ items: [], nextCursor: null });
    r = render(<WheelHistory eventId="e1" />);
    await open();
    expect(r.container.textContent).toContain('Mất mạng');
    await act(async () => click(button('Tải lại')!));
    await flush();
    expect(r.container.textContent).toContain('Chưa có thay đổi nào được ghi.');
  });

  it('tạo sự kiện chỉ tóm tắt; thêm giải mới liệt kê giá trị ban đầu, bỏ trường trống', () => {
    const made = item({ changes: [{ kind: 'event', id: 'e1', label: 'X', before: null, after: { title: 'X' } }, { kind: 'mission', id: 'M', label: 'M', before: null, after: {} }, { kind: 'prize', id: 'p', label: 'P', before: null, after: {} }] });
    expect(historyLines(made)).toEqual([{ key: 'new', head: '', lines: ['1 giải, 1 nhiệm vụ'] }]);
    const added = item({ changes: [{ kind: 'prize', id: 'p', label: 'Ly tre', before: null, after: { label: 'Ly tre', type: 'POINTS', totalQuota: 5, sku: null, isActive: true, ratePct: 12.5 } }] });
    expect(historyLines(added)[0]).toEqual({ key: 'prize:p', head: 'Ly tre (mới)', lines: ['Tỉ lệ trúng: 12,5%, Số suất: 5, Loại: Điểm Xanh, Trạng thái: bật'] });
  });

  it('lưu một giải làm lệch tỉ lệ các giải khác thì nói rõ; đổi số suất thì không', () => {
    const note = 'Tỉ lệ các giải khác đổi theo.';
    expect(historyLines(PRIZE).flatMap((g) => g.lines)).toContain(note);
    expect(historyLines(item({ changes: [{ kind: 'prize', id: 'p', label: 'P', before: { totalQuota: 1 }, after: { totalQuota: 2 } }] })).flatMap((g) => g.lines)).not.toContain(note);
    expect(historyLines(item({ action: 'EVENT_WHEEL_RATES', changes: PRIZE.changes })).flatMap((g) => g.lines)).not.toContain(note);
  });

  it('sự kiện tạo bằng lệnh trên máy chủ không bị hiểu là tài khoản lạ', async () => {
    m.get.mockResolvedValue({ items: [item({ by: null, actorId: 'create-event.cli', action: 'EVENT_WHEEL_CREATE' })], nextCursor: null });
    r = render(<WheelHistory eventId="e1" />);
    await open();
    expect(r.container.textContent).toContain('Lệnh tạo trên máy chủ');
    expect(r.container.textContent).not.toContain('Không rõ tên');
  });

  it('trần điểm, trọng số theo hạng, thể lệ và ngày viết ra chữ nhân viên đọc được', () => {
    const c = item({
      changes: [
        { kind: 'event', id: 'e1', label: 'X', before: { 'config.pointsTotalCap': 1000, endsAt: '2026-12-27T16:59:59.000Z', isActive: false }, after: { 'config.pointsTotalCap': 5000000, endsAt: '2026-12-31T16:59:59.000Z', isActive: true } },
        { kind: 'prize', id: 'p', label: 'P', before: { tierWeights: null }, after: { tierWeights: { new: 1, buyer: 2, loyal: 3 } } },
      ],
    });
    const lines = historyLines(c).flatMap((g) => g.lines);
    expect(lines).toContain('Trần tổng Điểm Xanh: 1.000 → 5.000.000');
    expect(lines).toContain('Trạng thái: tắt → bật');
    expect(lines.find((l) => l.startsWith('Kết thúc'))).toMatch(/23:59:59.*27\/12\/2026 → .*31\/12\/2026/);
    expect(lines).toContain('Trọng số theo hạng: dùng chung → Mới 1 / Đã mua 2 / Thân thiết 3');
  });
});
