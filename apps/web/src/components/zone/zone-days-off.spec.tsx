// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const FOOD_OFF = { dates: ['2027-01-01'], weekdays: [] };
const cfg = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => cfg.current }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn().mockRejectedValue(new Error('không có máy chủ trong test này')) } }));
vi.mock('@/lib/client-api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/geo-client', () => ({ getCommunes: vi.fn() }));

import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';
import { PdpFoodDeliveryText } from '@/app/san-pham/[slug]/pdp-food-delivery';
import { FlowerOrderFields } from '@/components/flower/flower-order-fields';
import { serviceGridCells } from '@/lib/home-service-grid';
import { verticalShelves } from '@/lib/home-vertical-shelves';
import { ZoneCheckerView } from './zone-checker';
import { ZoneDeliveryNotes } from './zone-delivery-notes';

// 10:00 giờ VN ngày 31/12/2026: trước giờ chốt, ngày mai 01/01 nghỉ.
const NOW = new Date('2026-12-31T03:00:00Z');
const FOOD_ZONE = { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } as const;

let mounted: Rendered[] = [];
const mount = async (ui: ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  await act(async () => {});
  return r.container;
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  resetServerClockForTests();
  window.sessionStorage.clear();
  cfg.current = { flowerZoneEnabled: true, zoneCutoff: '21:00' };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});

describe('Ngày nghỉ giao của khu (web)', () => {
  it('lịch giao đầu trang: có ngày nghỉ thì nói ngày giao thật, không có thì "ngày mai" như trước', async () => {
    expect((await mount(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />)).textContent).toContain('giao ngày mai (01/01)');
    cfg.current = { ...cfg.current, zoneDaysOff: { food: FOOD_OFF } };
    const text = (await mount(<ZoneDeliveryNotes lines={[{ foodLine: true }]} />)).textContent!;
    expect(text).toContain('02/01');
    expect(text).not.toContain('giao ngày mai (01/01)');
  });

  it('chữ giao Thực phẩm ở trang món: HTML máy chủ giữ chữ dựng sẵn, trình duyệt đổi sang ngày theo giờ thật', async () => {
    const el = <PdpFoodDeliveryText part="promise" initial="chữ dựng sẵn" schedule={{ foodCutoff: '21:00', daysOff: { food: FOOD_OFF } }} />;
    expect(renderToStaticMarkup(el)).toBe('chữ dựng sẵn');
    expect((await mount(el)).textContent).toBe('Thực phẩm tươi · Giao ngày 02/01');
  });

  it('kệ Trang chủ: chưa biết giờ thì không hứa ngày; biết giờ thì nói ngày thật; ngày thường giữ câu cũ', () => {
    const c = { zoneCards: [{ key: 'food' as const, slug: 'cho-deli' }], foodZone: FOOD_ZONE, flowerZoneEnabled: true, zoneDaysOff: { food: FOOD_OFF, flower: { dates: ['2026-12-31'], weekdays: [] } } };
    const note = (id: string, now: Date | null) => verticalShelves(c, now).find((s) => s.id === id)!.note;
    expect(note('food', null)).toBe('Chỉ giao TP.HCM');
    expect(note('food', NOW)).toBe('Giao ngày 02/01 · TP.HCM');
    expect(note('food', new Date('2027-01-05T03:00:00Z'))).toBe('Nay đặt trước 21:00, mai giao · TP.HCM');
    expect(note('flower', NOW)).not.toContain('Hoả tốc');
    expect(note('flower', new Date('2027-01-05T03:00:00Z'))).toContain('Hoả tốc');
  });

  it('ô Thực phẩm ở lưới dịch vụ: khu có ngày nghỉ thì tên truy cập không hứa "mai giao"', () => {
    const label = (zoneDaysOff?: { food: typeof FOOD_OFF }) => serviceGridCells({ foodZone: FOOD_ZONE, flowerZoneEnabled: true, zoneDaysOff }).find((x) => x.id === 'food')!.ariaLabel;
    expect(label()).toContain('nay đặt mai giao');
    expect(label({ food: FOOD_OFF })).toBe('Thực phẩm giao bởi Chợ Deli, chỉ giao TP.HCM');
  });

  it('ô kiểm tra giao hàng theo phường: ngày giao thật của Thực phẩm, hôm nay nghỉ giao hoa', () => {
    const picked = { code: '84_VN129001', name: 'Phường Bến Thành' };
    const html = renderToStaticMarkup(
      <ZoneCheckerView wards={[picked]} warehouses={[]} query="" picked={picked} now={NOW} daysOff={{ food: FOOD_OFF, flower: { dates: ['2026-12-31'], weekdays: [] } }} onQuery={() => undefined} onPick={() => undefined} />,
    );
    expect(html).toContain('Thực phẩm: giao ngày 02/01');
    expect(html).toContain('Ngày mai nghỉ giao, đơn đặt bây giờ giao ngày 02/01.');
    expect(html).toContain('Hôm nay nghỉ giao hoa.');
  });

  it('ô đặt hoa: chọn trúng ngày nghỉ thì mọi khung giờ khoá, nói lý do một lần', async () => {
    cfg.current = { ...cfg.current, zoneDaysOff: { flower: FOOD_OFF } };
    const initial = { recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: '2027-01-01', deliverySlot: '10:00-12:00' };
    const plain = await mount(<FlowerOrderFields mode="checkout" initial={initial} />);
    expect([...plain.querySelectorAll<HTMLInputElement>('input[type="radio"]')].every((r) => r.disabled)).toBe(true);
    expect(plain.querySelector('[data-testid="flower-express-hint"]')?.textContent).toContain('01/01 nghỉ giao hoa');
    const shown = await mount(<FlowerOrderFields mode="checkout" initial={initial} showErrors />);
    expect(shown.textContent!.split('nghỉ giao hoa')).toHaveLength(2);
  });
});
