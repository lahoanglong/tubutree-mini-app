// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { render, type Rendered } from '@/test-utils/dom';
import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ zoneCutoff: '21:00' }) }));
vi.mock('@/lib/use-hydrated', () => ({ useHydrated: () => true }));

import { ZoneDeliveryNotes } from './zone-delivery-notes';

const HOUR = 3_600_000;
let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});
beforeEach(() => {
  mocks.get.mockReset();
  resetServerClockForTests();
});

/** Giờ thật của máy chủ là `serverIso`; điện thoại lệch `skewMs` so với giờ đó. */
async function mountAt(serverIso: string, skewMs: number) {
  const serverMs = Date.parse(serverIso);
  vi.useFakeTimers({ now: serverMs + skewMs });
  mocks.get.mockImplementation(async (path: string) => {
    if (path !== '/config/time') throw new Error(`không mong gọi ${path}`);
    return { serverNow: new Date(Date.now() - skewMs).toISOString() };
  });
  const r = render(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
  mounted.push(r);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return r.container.textContent ?? '';
}

describe('Lịch giao Thực phẩm (web) theo giờ máy chủ, không theo đồng hồ máy khách', () => {
  it('máy nhanh 2 giờ (máy 22:30, thật 20:30): vẫn còn 30 phút tới giờ chốt 21:00', async () => {
    const text = await mountAt('2026-12-09T13:30:00Z', 2 * HOUR);
    expect(text).toContain('Đặt trong 30 phút nữa để giao ngày mai (10/12) · chốt 21:00');
    expect(text).not.toContain('Đã quá giờ chốt');
  });

  it('máy chậm 2 giờ (máy 19:30, thật 21:30): đã quá giờ chốt, giao ngày kia', async () => {
    const text = await mountAt('2026-12-09T14:30:00Z', -2 * HOUR);
    expect(text).toContain('Đã quá giờ chốt 21:00 · đơn đặt bây giờ giao ngày kia (11/12)');
  });

  it('qua nửa đêm: máy chậm 2 giờ còn ở 22:10 ngày 09/12, thật đã 00:10 ngày 10/12 nên mở chốt mới, giao 11/12', async () => {
    const text = await mountAt('2026-12-09T17:10:00Z', -2 * HOUR);
    expect(text).toContain('Đặt trong 20h50p nữa để giao ngày mai (11/12) · chốt 21:00');
  });

  it('một request đo giờ cho cả trang dù có hai khối đếm ngược mount cùng lúc (lượt đo đầu chưa xong)', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-09T15:30:00Z') });
    mocks.get.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 200));
      return { serverNow: new Date(Date.now() - 2 * HOUR).toISOString() };
    });
    const a = render(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
    const b = render(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
    mounted.push(a, b);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(a.container.textContent).toContain('Đặt trong 30 phút nữa');
    expect(b.container.textContent).toContain('Đặt trong 30 phút nữa');
  });

  it('máy chủ không trả lời: giữ giờ máy như trước, không vỡ trang', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-09T13:30:00Z') });
    mocks.get.mockRejectedValue(new Error('mạng'));
    const r = render(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
    mounted.push(r);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(r.container.textContent).toContain('Đặt trong 30 phút nữa');
  });
});
