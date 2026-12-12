import 'reflect-metadata';
import { ContentKitService } from './content-kit.service';
import { fallbackKitCopy, kitPriceText } from './content-kit-fallback-notice';
import { PUBLIC_VARIATION_WHERE } from '../catalog/price-hygiene';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/**
 * P-T-TG-CONTENTKIT: đường chưa phủ của content-kit.service.spec.ts (vai trò đã phủ ở ctv-tools-roles.spec và staff-permissions.matrix.spec,
 * DTO ở dto/content-kit.dto.spec.ts). Fixture tự dựng, không dữ liệu khách thật.
 */
const config = (base = '') => ({ get: async <T>(k: string, fb?: T) => (k === 'app.miniapp_base_url' ? (base as unknown as T) : k === 'miniapp.live_enabled' ? (true as unknown as T) : (fb as T)) }) as unknown as SystemConfigService;

const PRODUCT = {
  id: 'p1', name: 'Trà thử', images: ['a.jpg'], isActive: true, affiliateBlocked: false,
  basePrice: 150000, salePrice: null, brand: null, brandRef: null, variations: [],
};

function setup(over: { product?: Record<string, unknown> | null; kit?: Record<string, unknown> | null; user?: Record<string, unknown> | Error } = {}) {
  const productFind = jest.fn().mockResolvedValue(over.product === undefined ? PRODUCT : over.product && { ...PRODUCT, ...over.product });
  const kitFind = jest.fn().mockResolvedValue(over.kit ?? null);
  const userFind = jest.fn(async () => {
    if (over.user instanceof Error) throw over.user;
    return over.user ?? { fullName: 'CTV Thử', referralCode: 'REF1' };
  });
  const prisma = {
    product: { findUnique: productFind },
    productContentKit: { findUnique: kitFind, upsert: jest.fn() },
    user: { findUniqueOrThrow: userFind },
  } as unknown as PrismaService;
  return { svc: new ContentKitService(prisma, config()), productFind, kitFind, userFind };
}

describe('ContentKitService.getForCtv — truy vấn và dữ liệu trả về', () => {
  it('tra sản phẩm theo slug, bộ nội dung theo id sản phẩm, CTV theo userId của token (không nhận id khác)', async () => {
    const t = setup();
    await t.svc.getForCtv('u-token', 'tra-thu');
    expect(t.productFind).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'tra-thu' } }));
    expect(t.kitFind).toHaveBeenCalledWith({ where: { productId: 'p1' } });
    expect(t.userFind).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u-token' }, select: { fullName: true, referralCode: true } }));
  });

  it('chỉ đọc phân loại công khai (PUBLIC_VARIATION_WHERE): phân loại giá lỗi/ẩn không vào giá câu mẫu', async () => {
    const t = setup();
    await t.svc.getForCtv('u1', 'tra-thu');
    const arg = t.productFind.mock.calls[0]![0] as { select: { variations: { where: unknown } } };
    expect(arg.select.variations.where).toEqual(PUBLIC_VARIATION_WHERE);
  });

  it('kết quả chỉ có đúng các trường dành cho CTV: không lộ id, isActive, affiliateBlocked, giá gốc/giá giảm thô, hay bộ nội dung thô', async () => {
    const t = setup({ kit: { id: 'k1', productId: 'p1', captions: ['x'], usps: [], faqs: null, videoUrls: [], createdAt: new Date() } });
    const out = await t.svc.getForCtv('u1', 'tra-thu');
    expect(Object.keys(out).sort()).toEqual(['brandName', 'captions', 'faqs', 'images', 'priceVnd', 'productName', 'referralCode', 'shareLink', 'usps', 'videoUrls']);
  });

  it('CTV không còn trong cơ sở dữ liệu: lỗi nổi lên, không trả bộ nội dung kèm link của người khác', async () => {
    const t = setup({ user: new Error('No User found') });
    await expect(t.svc.getForCtv('ghost', 'tra-thu')).rejects.toThrow('No User found');
  });

  it('{ten_ctv} và {link} lặp nhiều lần trong một caption đều được thay; {chỗ_khác} lạ giữ nguyên', async () => {
    const t = setup({ kit: { captions: ['{ten_ctv}: {link} | {link} | {ten_ctv} {gia}'], usps: [], faqs: [], videoUrls: [] } });
    const out = await t.svc.getForCtv('u1', 'tra-thu');
    expect(out.captions).toEqual(['CTV Thử: /product/tra-thu?ref=REF1 | /product/tra-thu?ref=REF1 | CTV Thử {gia}']);
  });

  it('giá bán: giá giảm chỉ dùng khi thấp hơn giá gốc; giảm cao hơn/bằng gốc hoặc 0 thì lấy giá gốc; không có giá thì 0 và câu bỏ phần giá', async () => {
    expect((await setup({ product: { basePrice: 150000, salePrice: 200000 } }).svc.getForCtv('u1', 's')).priceVnd).toBe(150000);
    expect((await setup({ product: { basePrice: 150000, salePrice: 150000 } }).svc.getForCtv('u1', 's')).priceVnd).toBe(150000);
    expect((await setup({ product: { basePrice: 150000, salePrice: 0 } }).svc.getForCtv('u1', 's')).priceVnd).toBe(150000);
    const none = await setup({ product: { basePrice: null, salePrice: null } }).svc.getForCtv('u1', 's');
    expect(none.priceVnd).toBe(0);
    expect(none.captions[0]).not.toMatch(/0đ|giá/);
  });

  it('thương hiệu: tên ở bảng thương hiệu thắng; để trắng thì rơi về trường cũ; cả hai trắng thì null và câu không có "của"', async () => {
    expect((await setup({ product: { brand: 'Cũ', brandRef: { name: 'Mới' } } }).svc.getForCtv('u1', 's')).brandName).toBe('Mới');
    expect((await setup({ product: { brand: ' Cũ ', brandRef: { name: '   ' } } }).svc.getForCtv('u1', 's')).brandName).toBe('Cũ');
    const none = await setup({ product: { brand: '  ', brandRef: { name: '' } } }).svc.getForCtv('u1', 's');
    expect(none.brandName).toBeNull();
    expect(none.captions[0]).not.toContain(' của ');
  });

  it('tên CTV toàn khoảng trắng: caption admin chèn "Shop", câu dựng sẵn bỏ "Mình là …"', async () => {
    const withKit = await setup({ user: { fullName: '   ', referralCode: 'REF1' }, kit: { captions: ['Chào, {ten_ctv} đây'], usps: [], faqs: [], videoUrls: [] } }).svc.getForCtv('u1', 's');
    expect(withKit.captions).toEqual(['Chào, Shop đây']);
    const fallback = await setup({ user: { fullName: '   ', referralCode: 'REF1' } }).svc.getForCtv('u1', 's');
    expect(fallback.captions[1]).toMatch(/^Mình đang giới thiệu/);
  });

  it('sản phẩm không tồn tại hay bị chặn: dừng trước khi đọc bộ nội dung và CTV (không lộ link giới thiệu)', async () => {
    for (const product of [null, { isActive: false }, { affiliateBlocked: true }]) {
      const t = setup({ product });
      await expect(t.svc.getForCtv('u1', 's')).rejects.toMatchObject({ status: 404 });
      expect(t.kitFind).not.toHaveBeenCalled();
      expect(t.userFind).not.toHaveBeenCalled();
    }
  });
});

describe('ContentKitService.get (admin) — chỉ theo sản phẩm được hỏi', () => {
  it('đọc đúng productId, không kèm điều kiện khác', async () => {
    const t = setup();
    await t.svc.get('p9');
    expect(t.kitFind).toHaveBeenCalledWith({ where: { productId: 'p9' } });
  });
});

describe('kitPriceText / fallbackKitCopy', () => {
  it.each([[0, '0đ'], [999, '999đ'], [1000, '1.000đ'], [129000, '129.000đ'], [1234567, '1.234.567đ'], [999.6, '1.000đ']])('kitPriceText(%d) = %s', (n, s) => {
    expect(kitPriceText(n)).toBe(s);
  });

  it('không thương hiệu, không giá, không tên CTV: câu ngắn gọn, không "của", không "(…)", không "Mình là"', () => {
    const out = fallbackKitCopy({ productName: '  Trà thử  ', brandName: null, priceVnd: 0, ctvName: null, link: 'L' });
    expect(out.captions).toEqual([
      'Trà thử đang bán tại Tubu Tree. Xem chi tiết và đặt hàng: L',
      'Mình đang giới thiệu Trà thử. Thông tin chi tiết và cách dùng có trên trang sản phẩm: L',
      'Bạn cần Trà thử thì đặt qua link này để mình hỗ trợ đơn hàng nhé: L',
    ]);
    expect(out.usps).toEqual(['Đặt trực tuyến, giao tận nơi', 'Thông tin chi tiết và cách dùng có trên trang sản phẩm']);
  });

  it('giá âm hoặc thương hiệu toàn khoảng trắng bị bỏ như không có', () => {
    const out = fallbackKitCopy({ productName: 'X', brandName: '   ', priceVnd: -5, ctvName: null, link: 'L' });
    expect(out.captions[0]).toBe('X đang bán tại Tubu Tree. Xem chi tiết và đặt hàng: L');
    expect(out.usps).toHaveLength(2);
  });
});
