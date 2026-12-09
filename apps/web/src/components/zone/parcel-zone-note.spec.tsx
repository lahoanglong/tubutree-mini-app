// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ParcelZoneNote } from './parcel-zone-note';

const cfg = vi.hoisted(() => ({ zoneCutoff: '21:00' as string | undefined }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ zoneCutoff: cfg.zoneCutoff }) }));
const at = (iso: string) => ({ now: new Date(iso), restore: () => vi.useRealTimers() });
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('ParcelZoneNote', () => {
  it('kiện thực phẩm: Chỉ giao TP.HCM + giao ngày mai kèm ngày; quá giờ chốt thì ngày kia', () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T05:00:00Z') }); // 12:00 giờ VN
    expect(html(<ParcelZoneNote lines={[{ foodLine: true }]} />)).toContain('Chỉ giao TP.HCM · Giao ngày mai (10/12)');
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z')); // 22:00 giờ VN
    expect(html(<ParcelZoneNote lines={[{ foodLine: true }]} />)).toContain('Giao ngày kia (11/12)');
    vi.useRealTimers();
  });

  it('kiện hoa: giao hoả tốc trong ngày; kiện thường: chỉ "Giao toàn quốc" khi giỏ có kiện khu', () => {
    expect(html(<ParcelZoneNote lines={[{ flowerLine: true }]} />)).toContain('Chỉ giao TP.HCM · Giao hoả tốc trong ngày');
    expect(html(<ParcelZoneNote lines={[{}]} nationwide />)).toContain('Giao toàn quốc');
    expect(html(<ParcelZoneNote lines={[{}]} />)).toBe('');
  });
});
