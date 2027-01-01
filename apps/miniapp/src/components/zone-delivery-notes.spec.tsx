import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => cfg.current }));
const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: http.get } }));

import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';
import { ZoneDeliveryNotes } from './zone-delivery-notes';
import { OrderingPausedContext } from './consult/ordering-paused';

const food = [{ foodLine: true }];

describe('ZoneDeliveryNotes (Mini)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetServerClockForTests();
    http.get.mockReset().mockRejectedValue(new Error('không có máy chủ trong test này'));
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCutoff: '21:00' };
  });
  afterEach(() => vi.useRealTimers());

  it('có hàng Thực phẩm và khu bật: "Chỉ giao TP.HCM" + đếm ngược giao ngày mai (trước giờ chốt)', () => {
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z')); // 17:00 giờ VN
    render(<ZoneDeliveryNotes lines={food} />);
    const list = screen.getByTestId('zone-delivery-notes');
    expect(list).toHaveAttribute('aria-label', 'Lịch giao hàng');
    expect(list).toHaveTextContent('Chỉ giao TP.HCM');
    expect(list).toHaveTextContent(/Thực phẩm: .*giao ngày mai.*21:00/);
  });

  it('tạm ngưng đặt hàng: chỉ nói phạm vi giao; khoá tắt thì vẫn có lịch giao', () => {
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z')); // 17:00 giờ VN
    const view = (paused: boolean) => (
      <OrderingPausedContext.Provider value={paused}>
        <ZoneDeliveryNotes lines={food} />
      </OrderingPausedContext.Provider>
    );
    const { rerender } = render(view(true));
    expect(screen.getByTestId('zone-delivery-notes').textContent).toBe('Chỉ giao TP.HCM');
    rerender(view(false));
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent(/giao ngày mai.*21:00/);
  });

  it('món đặt trước (Mua hộ): chỉ nói phạm vi giao, không đếm ngược, không hứa ngày', () => {
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z')); // 17:00 giờ VN
    render(<ZoneDeliveryNotes lines={[{ foodLine: true, preorderLine: true }]} />);
    expect(screen.getByTestId('zone-delivery-notes').textContent).toBe('Chỉ giao TP.HCM');
  });

  it('quá giờ chốt (theo giờ VN, không theo múi giờ máy): chuyển giao ngày kia', () => {
    vi.setSystemTime(new Date('2026-12-10T15:00:00Z')); // 22:00 giờ VN
    render(<ZoneDeliveryNotes lines={food} />);
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent(/giao ngày kia/);
  });

  it('thiếu giờ chốt trong cấu hình: dùng 21:00 mặc định', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' } };
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    render(<ZoneDeliveryNotes lines={food} />);
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent('21:00');
  });

  it('đồng hồ chạy: qua mốc chốt thì chữ tự đổi sau tối đa 1 phút', () => {
    vi.setSystemTime(new Date('2026-12-10T13:59:30Z')); // 20:59:30 VN
    render(<ZoneDeliveryNotes lines={food} />);
    expect(screen.getByTestId('zone-delivery-notes')).not.toHaveTextContent(/giao ngày kia/);
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent(/giao ngày kia/);
  });

  it('cờ khu thực phẩm TẮT (API không trả foodZone): không vẽ gì dù có hàng Chợ Deli', () => {
    cfg.current = {};
    const { container } = render(<ZoneDeliveryNotes lines={food} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('hàng Hoa, khu Hoa bật: một dòng đếm ngược tới khung hoả tốc sớm nhất hôm nay', () => {
    cfg.current = { flowerZoneEnabled: true };
    vi.setSystemTime(new Date('2026-12-10T02:15:00Z')); // 09:15 giờ VN
    render(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />);
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent('Hoa tươi: Đặt trong 45 phút nữa để giao hoả tốc khung 12:00 hôm nay');
  });

  it('hàng Hoa nhưng cờ khu Hoa TẮT: không vẽ gì', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' } };
    const { container } = render(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('không có hàng khu nào (giỏ Gia dụng thường): không vẽ gì', () => {
    const { container } = render(<ZoneDeliveryNotes lines={[{}, {}]} />);
    expect(container).toBeEmptyDOMElement();
    expect(http.get).not.toHaveBeenCalled();
  });

  describe('đồng hồ điện thoại lệch: đếm theo giờ máy chủ (GET /config/time)', () => {
    const HOUR = 3_600_000;
    /** Giờ thật của máy chủ là `serverIso`; điện thoại lệch `skewMs`. */
    async function mountAt(serverIso: string, skewMs: number) {
      vi.setSystemTime(Date.parse(serverIso) + skewMs);
      http.get.mockReset().mockImplementation(async (path: string) => {
        if (path !== '/config/time') throw new Error(`không mong gọi ${path}`);
        return { serverNow: new Date(Date.now() - skewMs).toISOString() };
      });
      render(<ZoneDeliveryNotes lines={food} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      return screen.getByTestId('zone-delivery-notes').textContent ?? '';
    }

    it('máy nhanh 2 giờ (máy 22:30, thật 20:30): còn 30 phút tới giờ chốt', async () => {
      expect(await mountAt('2026-12-09T13:30:00Z', 2 * HOUR)).toContain('Đặt trong 30 phút nữa để giao ngày mai (10/12) · chốt 21:00');
    });

    it('máy chậm 2 giờ (máy 19:30, thật 21:30): đã quá giờ chốt, giao ngày kia', async () => {
      expect(await mountAt('2026-12-09T14:30:00Z', -2 * HOUR)).toContain('Đã quá giờ chốt 21:00 · đơn đặt bây giờ giao ngày kia (11/12)');
    });

    it('qua nửa đêm: máy còn 22:10 ngày 09/12, thật đã 00:10 ngày 10/12 nên mở chốt mới, giao 11/12', async () => {
      expect(await mountAt('2026-12-09T17:10:00Z', -2 * HOUR)).toContain('Đặt trong 20h50p nữa để giao ngày mai (11/12) · chốt 21:00');
    });

    it('cờ khu tắt: không gọi đo giờ', async () => {
      cfg.current = {};
      render(<ZoneDeliveryNotes lines={food} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(http.get).not.toHaveBeenCalled();
    });
  });
});
