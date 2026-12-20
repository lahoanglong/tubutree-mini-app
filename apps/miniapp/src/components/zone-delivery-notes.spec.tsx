import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => cfg.current }));

import { ZoneDeliveryNotes } from './zone-delivery-notes';

const food = [{ foodLine: true }];

describe('ZoneDeliveryNotes (Mini)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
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
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent('Hoa tươi: Đặt trong 46 phút nữa để giao hoả tốc khung 12:00 hôm nay');
  });

  it('hàng Hoa nhưng cờ khu Hoa TẮT: không vẽ gì', () => {
    cfg.current = { foodZone: { partner: 'CHODELI', badge: 'x' } };
    const { container } = render(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('không có hàng khu nào (giỏ Gia dụng thường): không vẽ gì', () => {
    const { container } = render(<ZoneDeliveryNotes lines={[{}, {}]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
