import { describe, expect, it } from 'vitest';
import { SERVICE_GRID_CELLS, serviceGridCells } from './home-service-grid';

const ids = (cfg: Parameters<typeof serviceGridCells>[0], opts?: Parameters<typeof serviceGridCells>[1]) => serviceGridCells(cfg, opts).map((c) => c.id);

describe('serviceGridCells (lưới 8 icon dịch vụ nhanh 2x4)', () => {
  it('luôn đúng 8 ô; bật hết các khu: Thực phẩm, Hoa tươi, Enzyme, Cẩm nang, Vườn Xanh, Refill, Combo, Mã giảm giá', () => {
    const cells = serviceGridCells({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true });
    expect(cells).toHaveLength(SERVICE_GRID_CELLS);
    expect(SERVICE_GRID_CELLS).toBe(8);
    expect(cells.map((c) => c.id)).toEqual(['food', 'flower', 'enzyme', 'guides', 'garden', 'refill', 'combo', 'voucher']);
    expect(cells.map((c) => c.href)).toEqual(['/thuc-pham', '/hoa-tuoi', '/san-pham?q=enzyme', '/cam-nang', '/vuon-xanh', '/tiet-kiem-refill', expect.any(String), expect.any(String)]);
  });
  it('ô Thực phẩm và Hoa đọc rõ "chỉ giao TP.HCM" trong tên truy cập (luật giao hàng của chủ), vẫn bắt đầu bằng chữ nhìn thấy', () => {
    const cells = serviceGridCells({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true });
    for (const id of ['food', 'flower']) expect(cells.find((c) => c.id === id)!.ariaLabel).toMatch(/chỉ giao TP\.HCM/i);
  });
  it('khu tắt cờ thì ô đó nhường chỗ cho lối khác (vẫn đủ 8 ô, không ô chết): Thực phẩm → Giờ vàng, Hoa → Mua chung', () => {
    const cells = serviceGridCells({});
    expect(cells).toHaveLength(8);
    expect(cells.map((c) => c.id)).toEqual(['flash', 'groupBuy', 'enzyme', 'guides', 'garden', 'refill', 'combo', 'voucher']);
    expect(ids({ flowerZoneEnabled: true })).toContain('flower');
    expect(ids({ flowerZoneEnabled: true })).not.toContain('groupBuy');
  });
  it('chưa có suất Giờ vàng nào (flashLive=false) và khu Thực phẩm tắt: ô đầu đổi sang Giao định kỳ, không ô Giờ vàng chết', () => {
    expect(ids({}, { flashLive: false })[0]).toBe('subscription');
    expect(ids({}, { flashLive: true })[0]).toBe('flash');
    expect(ids({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } }, { flashLive: false })[0]).toBe('food');
  });
  it('mọi ô có nhãn ngắn (≤ 12 ký tự để vừa 2 dòng ở ô 4 cột), đọc rõ, đích bắt đầu bằng /, id không trùng', () => {
    const cells = serviceGridCells({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true });
    for (const c of cells) {
      expect(c.label.length).toBeLessThanOrEqual(12);
      // WCAG 2.5.3: tên truy cập bắt đầu bằng chữ nhìn thấy.
      expect(c.ariaLabel.toLowerCase().startsWith(c.label.toLowerCase()), `${c.ariaLabel} / ${c.label}`).toBe(true);
      expect(c.href.startsWith('/')).toBe(true);
    }
    expect(new Set(cells.map((c) => c.id)).size).toBe(cells.length);
  });
  it('chấm "có việc hôm nay" chỉ ở ô Vườn Xanh và chỉ khi truyền gardenDot', () => {
    const on = serviceGridCells({}, { gardenDot: true });
    expect(on.filter((c) => c.dot).map((c) => c.id)).toEqual(['garden']);
    expect(serviceGridCells({}).some((c) => c.dot)).toBe(false);
  });

  it('khu bật mà cờ Thực phẩm tắt (không có foodZone, /thuc-pham sẽ 404): KHÔNG có ô Thực phẩm, ô nhường cho lối đang chạy', () => {
    const cells = serviceGridCells({ zoneCards: [{ key: 'food', slug: 'a' }] });
    expect(cells.map((c) => c.id)).not.toContain('food');
  });
});
