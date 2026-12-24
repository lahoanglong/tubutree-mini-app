import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';
import type { GuestCartLine } from './guest-cart/store';
import type { StorefrontContext } from './storefront-context';
import { isExcludedPath } from './mini-app-auto-open';
import { miniAppHandoffLink, needsMiniHiddenList, type HandoffInput } from './mini-app-handoff';

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);
const CTX: StorefrontContext = { slug: null, referralCode: null, kind: null, referralEligible: null, clickedAt: null, linkCode: null };
const HIDDEN = { slugs: ['kem-visante'], categoryIds: ['cat-skincare'], brands: ['Visante'], brandSlugs: ['visante'] };
const line = (variationId: string, slug: string, quantity = 1): GuestCartLine => ({ variationId, slug, quantity, addedAt: NOW });
const link = (over: Partial<HandoffInput> = {}) =>
  miniAppHandoffLink({ pathname: '/', search: '', via: 'button', cart: [], context: CTX, hidden: HIDDEN, now: NOW, ...over });
const opened = (over: Partial<HandoffInput> = {}) => {
  const url = link(over);
  if (!url) return null;
  const u = new URL(url);
  return { path: u.pathname.replace('/s/2070857098114207963', ''), q: Object.fromEntries(u.searchParams) };
};

describe('link sâu web sang Mini App: đúng màn, không có màn thì ở lại web', () => {
  it.each([
    ['/', '/'],
    ['/san-pham/nuoc-rua-chen', '/product/nuoc-rua-chen'],
    ['/san-pham', '/browse'],
    ['/cam-nang/song-xanh', '/guides/song-xanh'],
    ['/cam-nang/chu-de/nha-bep', '/guides/topic/nha-bep'],
    ['/chien-dich/tet', '/campaign/tet'],
    ['/s/gian-hang-an', '/s/gian-hang-an'],
    ['/quay-qua', '/quay-qua'],
    ['/su-kien/christmas-2026', '/su-kien/christmas-2026'],
    ['/quet-ma', '/points/scan'],
    ['/brand/fuwa3e', '/brand/fuwa3e'],
  ])('%s mở %s', (pathname, target) => expect(opened({ pathname })?.path).toBe(target));

  it.each(['/hoa-tuoi', '/tet', '/mua-le', '/hop-dinh-ky', '/channels', '/chinh-sach/doi-tra', '/kiem-tra-giao-hang', '/hoan-tien', '/su-kien/x/do-vui', '/su-kien/x/phan-loai-rac', '/trang-la'])(
    '%s chỉ có trên web: không có link',
    (pathname) => expect(link({ pathname })).toBeNull(),
  );

  it('trang một danh mục mở đúng danh mục trong Mini App; chưa rõ mã hoặc danh mục đang ẩn thì ở lại web', () => {
    expect(opened({ pathname: '/danh-muc/nha-bep', categoryId: 'cat-bep' })).toEqual({ path: '/browse', q: { category: 'cat-bep', via: 'button' } });
    expect(link({ pathname: '/danh-muc/nha-bep' })).toBeNull();
    expect(link({ pathname: '/danh-muc/cham-soc-da', categoryId: 'cat-skincare' })).toBeNull();
    expect(link({ pathname: '/danh-muc/nha-bep', categoryId: 'cat-bep', hidden: null })).toBeNull();
    expect(needsMiniHiddenList('/danh-muc/nha-bep', '', 0)).toBe(true);
  });

  it('Danh mục ở chế độ Mua xoay vòng: Mini App không lọc được nên ở lại web', () => {
    expect(link({ pathname: '/san-pham', search: '?filter=subscription' })).toBeNull();
  });

  it('trang của riêng tài khoản (đơn, địa chỉ, điểm...): ở lại web vì tài khoản Zalo có thể là tài khoản khác', () => {
    for (const pathname of ['/tai-khoan', '/tai-khoan/don-hang/TB1', '/ho-tro/chat', '/kho-qua/cua-toi', '/doi-rac/yeu-cau/1', '/vuon-xanh/so-tay']) {
      expect(link({ pathname }), pathname).toBeNull();
      expect(isExcludedPath(pathname), pathname).toBe(true);
    }
  });

  it('khu Thực phẩm mở gian hàng khu khi cấu hình có, không thì ở lại web', () => {
    expect(opened({ pathname: '/thuc-pham', foodSlug: 'cho-deli' })?.path).toBe('/s/cho-deli');
    expect(link({ pathname: '/thuc-pham' })).toBeNull();
  });

  it('món, thương hiệu, danh mục Mini App đang ẩn: ở lại web; chưa đọc được danh sách ẩn cũng ở lại', () => {
    expect(link({ pathname: '/san-pham/kem-visante' })).toBeNull();
    expect(link({ pathname: '/brand/visante' })).toBeNull();
    expect(link({ pathname: '/san-pham', search: '?category=cat-skincare' })).toBeNull();
    expect(link({ pathname: '/san-pham', search: '?brand=Fuwa3e,visante' })).toBeNull();
    expect(link({ pathname: '/san-pham/nuoc-rua-chen', hidden: null })).toBeNull();
    expect(link({ pathname: '/', hidden: null })).not.toBeNull();
  });

  it('needsMiniHiddenList: chỉ trang món, thương hiệu, danh mục lọc sẵn, hoặc giỏ có món', () => {
    expect(needsMiniHiddenList('/', '', 0)).toBe(false);
    expect(needsMiniHiddenList('/cam-nang/x', '', 0)).toBe(false);
    expect(needsMiniHiddenList('/', '', 1)).toBe(true);
    expect(needsMiniHiddenList('/san-pham/x', '', 0)).toBe(true);
    expect(needsMiniHiddenList('/brand/x', '', 0)).toBe(true);
    expect(needsMiniHiddenList('/san-pham', '?category=c', 0)).toBe(true);
    expect(needsMiniHiddenList('/san-pham', '?q=abc', 0)).toBe(false);
  });

  it('giữ bộ lọc Danh mục và phân loại đang chia sẻ; bỏ tham số lạ', () => {
    expect(opened({ pathname: '/san-pham', search: '?q=tre&sort=price_asc&category=c1&token=x' })?.q).toEqual({ q: 'tre', sort: 'price_asc', category: 'c1', via: 'button' });
    expect(opened({ pathname: '/san-pham/x', search: '?v=var1&q=bo' })?.q).toEqual({ v: 'var1', via: 'button' });
  });

  it('mọi trang trong apps/web/src/app đều đã quyết: có màn Mini App, hoặc nằm trong danh sách ở lại web', () => {
    const pages: string[] = [];
    const walk = (dir: string, url: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name), e.name.startsWith('(') ? url : `${url}/${decodeURIComponent(e.name)}`);
        else if (e.name === 'page.tsx') pages.push(url || '/');
      }
    };
    walk(path.join(__dirname, '../app'), '');
    expect(pages.length).toBeGreaterThan(60);
    const undecided = pages
      .map((p) => p.replace(/\/\[\[\.\.\.[^\]]+\]\]/g, '').replace(/\[[^\]]+\]/g, 'mau'))
      .filter((p) => !isExcludedPath(p) && link({ pathname: p, foodSlug: 'khu', categoryId: 'dm' }) === null);
    expect(undecided).toEqual([]);
  });
});

describe('giỏ khách vãng lai đi cùng link', () => {
  it('mang đủ món và số lượng', () => {
    const q = opened({ cart: [line('v1', 'a', 2), line('v2', 'b')] })!.q;
    expect(decodeWebCart(q.cart!, NOW)).toMatchObject([{ variationId: 'v1', quantity: 2 }, { variationId: 'v2', quantity: 1 }]);
  });
  it('bấm lại hôm sau với giỏ không đổi: từng dòng giữ nguyên dấu để Mini App không nhập lại', () => {
    const cart = [line('v1', 'a', 2)];
    const later = NOW + 86_400_000;
    expect(decodeWebCart(opened({ cart, now: later })!.q.cart!, later)).toEqual(decodeWebCart(opened({ cart })!.q.cart!, NOW));
  });
  it('giỏ có món Mini App đang ẩn, hoặc chưa biết danh sách ẩn: ở lại web để giỏ không bị tách đôi', () => {
    expect(link({ cart: [line('v1', 'a'), line('v2', 'kem-visante')] })).toBeNull();
    expect(link({ cart: [line('v1', 'a')], hidden: null })).toBeNull();
  });
});

describe('nguồn đơn đi cùng link', () => {
  it('nguồn chạm đầu trên web thắng tham số của trang đang xem, như đơn đặt trên web', () => {
    const q = opened({ search: '?utm_source=zalo&utm_campaign=b&card=2611', firstTouch: { source: 'facebook', campaign: 'tet', medium: 'cpc' } })!.q;
    expect(q).toEqual({ src: 'facebook', utm_campaign: 'tet', utm_medium: 'cpc', via: 'button' });
  });
  it('không có chạm đầu: giữ tham số của trang; vào thẳng thì không bịa nguồn', () => {
    expect(opened({ search: '?utm_source=zalo&ref=A1' })!.q).toEqual({ ref: 'A1', utm_source: 'zalo', via: 'button' });
    expect(opened()!.q).toEqual({ via: 'button' });
  });
  it('mã giới thiệu, gian hàng CTV và mã link nhớ trong phiên được gửi kèm khi địa chỉ không còn', () => {
    const context = { ...CTX, slug: 'an', kind: 'CTV', referralCode: 'AN01', linkCode: 'lk12' };
    expect(opened({ context })!.q).toEqual({ ref: 'AN01', s: 'an', l: 'lk12', via: 'button' });
    expect(opened({ context: { ...context, kind: 'BRAND' } })!.q).toEqual({ ref: 'AN01', l: 'lk12', via: 'button' });
  });
  it('phiên chỉ nhớ gian hàng CTV (link `?s=` không kèm mã): vẫn gửi gian hàng, như đơn đặt trên web', () => {
    expect(opened({ context: { ...CTX, slug: 'an', kind: 'CTV' } })!.q).toEqual({ s: 'an', via: 'button' });
    expect(opened({ context: { ...CTX, slug: 'nhan', kind: 'BRAND' } })!.q).toEqual({ via: 'button' });
  });
  it('mã máy chủ đã báo không phải của CTV: không gửi; địa chỉ có mã thì theo địa chỉ, không trộn với phiên', () => {
    expect(opened({ context: { ...CTX, referralCode: 'KHACH', referralEligible: false } })!.q).toEqual({ via: 'button' });
    expect(opened({ search: '?ref=MOI', context: { ...CTX, slug: 'an', kind: 'CTV', referralCode: 'AN01', linkCode: 'lk12' } })!.q).toEqual({ ref: 'MOI', via: 'button' });
  });
});
