// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ZoneDeliveryNotes, vnMinutesNow } from './zone-delivery-notes';

const cfg = vi.hoisted(() => ({ zoneCutoff: undefined as string | undefined }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ zoneCutoff: cfg.zoneCutoff }) }));

describe('vnMinutesNow', () => {
  it('đổi sang giờ Việt Nam (UTC+7) bất kể múi giờ máy', () => {
    expect(vnMinutesNow(new Date('2026-12-09T14:00:00Z'))).toBe(21 * 60);
    expect(vnMinutesNow(new Date('2026-12-09T20:30:00Z'))).toBe(3 * 60 + 30);
  });
});

describe('ZoneDeliveryNotes', () => {
  it('giỏ không có hàng khu: không vẽ gì', () => {
    expect(renderToStaticMarkup(<ZoneDeliveryNotes lines={[{}, {}]} />)).toBe('');
  });

  it('thực phẩm: nhãn Chỉ giao TP.HCM và lịch giao ngày mai theo giờ chốt', () => {
    cfg.zoneCutoff = '21:00';
    const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
    expect(html).toContain('Chỉ giao TP.HCM');
    expect(html).toMatch(/giao ngày mai|đã quá giờ chốt 21:00/);
  });

  it('hoa: giao hỏa tốc trong ngày; giỏ cả hai khu có đủ hai dòng', () => {
    const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }, { foodLine: true }]} />);
    expect(html).toContain('hỏa tốc');
    expect(html).toContain('Thực phẩm:');
  });
});
