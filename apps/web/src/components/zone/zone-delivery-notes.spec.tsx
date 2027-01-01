// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ZoneDeliveryNotes, vnMinutesNow } from './zone-delivery-notes';

const cfg = vi.hoisted(() => ({ zoneCutoff: undefined as string | undefined, flowerZoneEnabled: true as boolean | undefined, orderingPaused: undefined as true | undefined }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ zoneCutoff: cfg.zoneCutoff, flowerZoneEnabled: cfg.flowerZoneEnabled, orderingPaused: cfg.orderingPaused }) }));
const hyd = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/use-hydrated', () => ({ useHydrated: () => hyd.on }));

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
    expect(html).toMatch(/Nay đặt · Mai giao \(trước 21:00\)|đã quá giờ chốt 21:00/);
  });

  it('món đặt trước (Mua hộ): chỉ nói phạm vi giao, không hứa ngày, cả trước và sau hydrate', () => {
    for (const on of [false, true]) {
      hyd.on = on;
      const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ foodLine: true, preorderLine: true }]} />);
      expect(html).toContain('Chỉ giao TP.HCM');
      expect(html).not.toMatch(/mai|ngày kia|chốt/i);
    }
    hyd.on = false;
  });

  it('HTML máy chủ không phụ thuộc giờ máy: sau giờ chốt vẫn ra câu "Nay đặt · Mai giao (trước …)" (hết lệch hydrate #418 của trang dựng sẵn)', () => {
    cfg.zoneCutoff = '21:00';
    vi.useFakeTimers({ now: new Date('2026-12-09T15:30:00Z') }); // 22:30 giờ VN, sau giờ chốt
    try {
      const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />);
      expect(html).toContain('Nay đặt · Mai giao (trước 21:00)');
      expect(html).not.toContain('đã quá giờ chốt');
    } finally {
      vi.useRealTimers();
    }
  });

  it('hoa ở HTML máy chủ (chưa biết giờ): không hứa hoả tốc, chỉ "Chọn giờ giao"; giỏ cả hai khu có đủ hai dòng', () => {
    const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }, { foodLine: true }]} />);
    expect(html).toContain('Chọn giờ giao (08:00–20:00)');
    expect(html).not.toMatch(/hoả tốc/i);
    expect(html).toContain('Thực phẩm:');
  });

  it('hoa sau hydrate: 23:00 giờ VN ra câu ngoài giờ hoả tốc, không hứa giao trong ngày', () => {
    hyd.on = true;
    vi.useFakeTimers({ now: new Date('2026-12-09T16:00:00Z') }); // 23:00 giờ VN
    try {
      const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />);
      expect(html).not.toContain('giao hoả tốc trong ngày');
      expect(html).toMatch(/ngoài giờ|chọn ngày/);
    } finally {
      vi.useRealTimers();
      hyd.on = false;
    }
  });

  it('hoa sau hydrate, còn khung: một dòng đếm ngược tới khung hoả tốc sớm nhất hôm nay', () => {
    hyd.on = true;
    vi.useFakeTimers({ now: new Date('2026-12-10T02:15:00Z') }); // 09:15 giờ VN
    try {
      const html = renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />);
      expect(html).toContain('Hoa tươi: Đặt trong 45 phút nữa để giao hoả tốc khung 12:00 hôm nay');
    } finally {
      vi.useRealTimers();
      hyd.on = false;
    }
  });

  it('tạm ngưng đặt hàng: chỉ còn phạm vi giao (giữ tên người giao), không lịch, không giờ; khoá tắt thì lịch vẫn hiện', () => {
    const lines = [{ flowerLine: true }, { foodLine: true }];
    const render = () => renderToStaticMarkup(<ZoneDeliveryNotes lines={lines} lead="Giao bởi tiệm" />);
    expect(render()).toContain('Chọn giờ giao');
    cfg.orderingPaused = true;
    try {
      const html = render();
      expect(html).toContain('Giao bởi tiệm · Chỉ giao TP.HCM');
      expect(html).not.toMatch(/Chọn giờ giao|mai|chốt|hoả tốc|Thực phẩm|Hoa tươi/i);
      cfg.flowerZoneEnabled = undefined;
      expect(renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />)).toBe('');
    } finally {
      cfg.orderingPaused = undefined;
      cfg.flowerZoneEnabled = true;
    }
  });

  it('cờ khu Hoa TẮT: hàng Hoa không có dòng lịch giao, không hứa hoả tốc', () => {
    cfg.flowerZoneEnabled = undefined;
    try {
      expect(renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }]} />)).toBe('');
      expect(renderToStaticMarkup(<ZoneDeliveryNotes lines={[{ flowerLine: true }, { foodLine: true }]} />)).not.toMatch(/Hoa tươi/);
    } finally {
      cfg.flowerZoneEnabled = true;
    }
  });
});
