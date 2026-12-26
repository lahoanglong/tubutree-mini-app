import { EventWheelShareService } from './event-wheel-share';

const SPIN = 'ckspin0000000000000001';

function setup(o: { enabled?: unknown; spin?: object | null; event?: object | null; prize?: object | null; variation?: object | null } = {}) {
  const prisma = {
    seasonalEventSpin: {
      findUnique: jest.fn().mockResolvedValue(
        o.spin === undefined ? { eventId: 'e1', prizeId: 'p1', prizeLabel: 'Ly tre', prizeType: 'PHYSICAL_GIFT', userId: 'u1' } : o.spin,
      ),
    },
    seasonalEvent: {
      findUnique: jest.fn().mockResolvedValue(
        o.event === undefined ? { id: 'e1', slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', bannerImage: 'https://cdn.example.vn/banner.jpg' } : o.event,
      ),
    },
    seasonalEventPrize: { findUnique: jest.fn().mockResolvedValue(o.prize === undefined ? { variationId: 'v1' } : o.prize) },
    variation: {
      findUnique: jest.fn().mockResolvedValue(
        o.variation === undefined ? { imageUrl: 'https://cdn.example.vn/ly-tre.jpg', product: { images: ['https://cdn.example.vn/sp.jpg', 'https://cdn.example.vn/ly-tre.jpg'] } } : o.variation,
      ),
    },
  };
  const config = { get: jest.fn().mockResolvedValue(o.enabled === undefined ? true : o.enabled) };
  return { svc: new EventWheelShareService(prisma as never, config as never), prisma };
}

describe('EventWheelShareService.card — thẻ chia sẻ lượt trúng (công khai, không lộ khách)', () => {
  it('quà hiện vật: tên quà, theme, tên sự kiện, ảnh biến thể; không có id/SĐT/tên khách', async () => {
    const { svc } = setup();
    const card = await svc.card('christmas-2026', SPIN);
    expect(card).toEqual({ prize: 'Ly tre', themeKey: 'christmas', eventTitle: 'Vòng quay Giáng Sinh 2026', image: 'https://cdn.example.vn/ly-tre.jpg' });
    expect(JSON.stringify(card)).not.toMatch(/u1|userId|phone/);
  });

  it('slug dài đúng trần DTO 120 ký tự vẫn ra thẻ khi khớp sự kiện; mã lượt vẫn bị chặn khuôn', async () => {
    const slug = `${'a'.repeat(119)}b`;
    expect(slug).toHaveLength(120);
    const { svc } = setup({ event: { id: 'e1', slug, title: 'T', themeKey: 'christmas', bannerImage: null } });
    expect(await svc.card(slug, SPIN)).not.toBeNull();
    expect(await svc.card(slug, 'x'.repeat(41))).toBeNull();
  });

  it('biến thể không có ảnh: lấy ảnh đầu của sản phẩm; ảnh không phải https thì dùng ảnh sự kiện', async () => {
    expect((await setup({ variation: { imageUrl: null, product: { images: ['https://cdn.example.vn/sp.jpg'] } } }).svc.card('christmas-2026', SPIN))!.image).toBe('https://cdn.example.vn/sp.jpg');
    expect((await setup({ variation: { imageUrl: '/uploads/a.jpg', product: { images: [] } } }).svc.card('christmas-2026', SPIN))!.image).toBe('https://cdn.example.vn/banner.jpg');
  });

  it('ảnh biến thể đã gỡ khỏi thư viện của món: lấy ảnh đầu của món', async () => {
    const variation = { imageUrl: 'https://cdn.example.vn/da-go.jpg', product: { images: ['https://cdn.example.vn/sp.jpg'] } };
    expect((await setup({ variation }).svc.card('christmas-2026', SPIN))!.image).toBe('https://cdn.example.vn/sp.jpg');
  });

  it('voucher/điểm: ảnh sự kiện; sự kiện không có ảnh https thì null (trang dùng ảnh mặc định)', async () => {
    const voucher = { eventId: 'e1', prizeId: 'p2', prizeLabel: 'Voucher 20k', prizeType: 'VOUCHER', userId: 'u1' };
    const a = setup({ spin: voucher });
    expect((await a.svc.card('christmas-2026', SPIN))!.image).toBe('https://cdn.example.vn/banner.jpg');
    expect(a.prisma.variation.findUnique).not.toHaveBeenCalled();
    const b = setup({ spin: voucher, event: { id: 'e1', slug: 'christmas-2026', title: 'T', themeKey: 'christmas', bannerImage: null } });
    expect((await b.svc.card('christmas-2026', SPIN))!.image).toBeNull();
  });

  it('null (trang dùng thẻ chung): cờ tắt, mã lượt sai khuôn, không có lượt, lượt của sự kiện khác, lượt quay thêm', async () => {
    expect(await setup({ enabled: false }).svc.card('christmas-2026', SPIN)).toBeNull();
    const bad = setup();
    expect(await bad.svc.card('christmas-2026', "x' OR 1=1")).toBeNull();
    expect(bad.prisma.seasonalEventSpin.findUnique).not.toHaveBeenCalled();
    expect(await setup({ spin: null }).svc.card('christmas-2026', SPIN)).toBeNull();
    expect(await setup().svc.card('tet-2027', SPIN)).toBeNull();
    expect(await setup({ spin: { eventId: 'e1', prizeId: 'p3', prizeLabel: 'Thêm 1 lượt', prizeType: 'EXTRA_SPIN', userId: 'u1' } }).svc.card('christmas-2026', SPIN)).toBeNull();
  });
});
