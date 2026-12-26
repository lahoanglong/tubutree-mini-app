// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ZoneCheckoutFunnelDTO, ZoneFunnelRowDTO } from '@tubutree/shared-types';
import { click, flush, mockFetch, render } from '@/test-utils/dom';
import { ZoneCheckoutFunnelCard, zoneFunnelView } from './zone-checkout-funnel-card';

const row = (
  zone: ZoneFunnelRowDTO['zone'],
  s: [number, number, number, number],
): ZoneFunnelRowDTO => ({
  zone,
  steps: { pdp_view: s[0], add_to_cart: s[1], address_ok: s[2], order_placed: s[3] },
});
const dto = (window: ZoneCheckoutFunnelDTO['window'] = 'd7'): ZoneCheckoutFunnelDTO => ({
  generatedAt: '2026-12-18T03:00:00.000Z',
  window,
  hcmOnly: true,
  rows: [
    row('household', [1000, 300, 150, 120]),
    row('food', [400, 200, 50, 40]),
    row('flower', [0, 0, 0, 0]),
  ],
});

afterEach(() => vi.unstubAllGlobals());

const mount = async (routes: Parameters<typeof mockFetch>[0], window?: 'd30' | null) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<ZoneCheckoutFunnelCard window={window} />);
  await flush();
  return { api, ...r };
};

describe('zoneFunnelView', () => {
  it('% đi tiếp từ bước trước, tỉ lệ chốt = đặt xong / xem; bước rơi nhiều nhất là bước có % thấp nhất', () => {
    const v = zoneFunnelView(row('food', [400, 200, 50, 40]));
    expect(v.cells.map((c) => c.pctOfPrev)).toEqual([null, 50, 25, 80]);
    expect(v.weakest).toBe('address_ok');
    expect(v.conversionPct).toBe(10);
  });

  it('chưa có phiên: không có % và không tô bước nào', () => {
    const v = zoneFunnelView(row('flower', [0, 0, 0, 0]));
    expect(v.cells.every((c) => c.pctOfPrev === null)).toBe(true);
    expect(v.weakest).toBeNull();
    expect(v.conversionPct).toBeNull();
  });
});

describe('ZoneCheckoutFunnelCard', () => {
  it('mặc định 7 ngày; ba khu đúng thứ tự, mỗi ô có số phiên và % đi tiếp; bước rơi nhiều nhất có chữ cho trình đọc màn hình', async () => {
    const { api, container } = await mount({ '/admin/analytics/zone-funnel': { body: dto() } });
    expect(api.calls[0]!.url).toContain('/admin/analytics/zone-funnel?window=d7');
    const rows = Array.from(container.querySelectorAll('tbody tr'));
    expect(rows.map((r) => r.querySelector('th')!.textContent)).toEqual([
      'Tubu Tree',
      'Thực phẩm',
      'Hoa',
    ]);
    const food = rows[1]!;
    expect(food.querySelector('[data-step="pdp_view"]')!.textContent).toBe('400');
    expect(food.querySelector('[data-step="add_to_cart"]')!.textContent).toBe('20050%');
    expect(food.querySelector('[data-step="address_ok"]')!.textContent).toBe(
      '5025% (rơi nhiều nhất)',
    );
    expect(food.lastElementChild!.textContent).toBe('10%');
    expect(rows[2]!.lastElementChild!.textContent).toBe('—');
    expect(Array.from(container.querySelectorAll('thead th')).map((th) => th.textContent)).toEqual([
      'Khu',
      'Xem SP',
      'Thêm giỏ',
      'Chọn địa chỉ',
      'Đặt xong',
      'Chốt đơn',
    ]);
  });

  it('chú thích theo hàng rào TP.HCM: bật thì nói rõ, tắt thì bỏ câu đó; luôn nói chưa gồm đơn khách không đăng nhập', async () => {
    const on = await mount({ '/admin/analytics/zone-funnel': { body: dto() } });
    expect(on.container.textContent).toContain('Thực phẩm, Hoa chỉ tính địa chỉ TP.HCM.');
    expect(on.container.textContent).toContain('Chưa gồm đơn khách không đăng nhập.');
    on.unmount();
    const off = await mount({ '/admin/analytics/zone-funnel': { body: { ...dto(), hcmOnly: false } } });
    expect(off.container.textContent).not.toContain('TP.HCM');
    expect(off.container.textContent).toContain('Chưa gồm đơn khách không đăng nhập.');
  });

  it('gọi đúng cửa sổ nơi gọi chọn; kỳ không có số theo khu thì nói rõ và không gọi API', async () => {
    const d30 = await mount({ '/admin/analytics/zone-funnel': { body: dto('d30') } }, 'd30');
    expect(d30.api.calls[0]!.url).toContain('window=d30');
    d30.unmount();
    const none = await mount({ '/admin/analytics/zone-funnel': { body: dto() } }, null);
    expect(none.api.calls).toHaveLength(0);
    expect(none.container.textContent).toContain('Chọn 3 ngày, 7 ngày hoặc 30 ngày');
  });

  it('không có phiên: báo rỗng gọn; lỗi: có nút thử lại', async () => {
    const empty = await mount({
      '/admin/analytics/zone-funnel': {
        body: {
          ...dto(),
          rows: [
            row('household', [0, 0, 0, 0]),
            row('food', [0, 0, 0, 0]),
            row('flower', [0, 0, 0, 0]),
          ],
        },
      },
    });
    expect(empty.container.textContent).toContain('Chưa có phiên mua nào');
    expect(empty.container.querySelector('table')).toBeNull();
    empty.unmount();
    const bad = await mount({
      '/admin/analytics/zone-funnel': { status: 500, body: { message: 'x' } },
    });
    expect(bad.container.textContent).toContain('Không tải được phễu theo khu');
  });
});
