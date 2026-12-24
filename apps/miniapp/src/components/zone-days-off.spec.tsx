// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => cfg.current }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: vi.fn().mockRejectedValue(new Error('không có máy chủ trong test này')) } }));

import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';
import { FlowerOrderFields } from './flower-order-fields';
import { ZoneCutoffStrip } from './shop-page/zone-market-grid';
import { ZoneDeliveryNotes } from './zone-delivery-notes';

const OFF = { dates: ['2027-01-01'], weekdays: [] };

beforeEach(() => {
  // 10:00 giờ VN ngày 31/12/2026: trước giờ chốt, ngày mai 01/01 nghỉ.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T03:00:00Z') });
  resetServerClockForTests();
  cfg.current = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true, zoneCutoff: '21:00' };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Ngày nghỉ giao của khu (Mini)', () => {
  it('lịch giao Thực phẩm: ngày mai nghỉ thì nói ngày giao thật', () => {
    cfg.current = { ...cfg.current, zoneDaysOff: { food: OFF } };
    render(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
    expect(screen.getByTestId('zone-delivery-notes')).toHaveTextContent('02/01');
    expect(screen.getByTestId('zone-delivery-notes')).not.toHaveTextContent('giao ngày mai (01/01)');
  });

  it('dải giờ chốt ở trang khu: bị dời thì nói ngày giao, không thì giữ câu cũ', () => {
    const { rerender } = render(<ZoneCutoffStrip cutoff="21:00" />);
    const before = screen.getByRole('status').textContent;
    expect(before).toContain('21:00');
    rerender(<ZoneCutoffStrip cutoff="21:00" daysOff={{ dates: ['2027-01-09'], weekdays: [] }} />);
    expect(screen.getByRole('status').textContent).toBe(before);
    rerender(<ZoneCutoffStrip cutoff="21:00" daysOff={OFF} />);
    expect(screen.getByRole('status').textContent).toBe('Đơn đặt bây giờ giao ngày 02/01');
  });

  it('ô đặt hoa: chọn trúng ngày nghỉ thì khung giờ khoá, nói lý do một lần', () => {
    cfg.current = { ...cfg.current, zoneDaysOff: { flower: OFF } };
    const value = { recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: '2027-01-01', deliverySlot: '10:00-12:00' };
    const { container, rerender } = render(<FlowerOrderFields value={value} onChange={() => undefined} />);
    expect(screen.getByRole('button', { name: '10:00 – 12:00' })).toBeDisabled();
    expect(screen.getByTestId('flower-express-hint')).toHaveTextContent('01/01 nghỉ giao hoa');
    rerender(<FlowerOrderFields value={value} onChange={() => undefined} showErrors />);
    expect(container.textContent!.split('nghỉ giao hoa')).toHaveLength(2);
  });
});
