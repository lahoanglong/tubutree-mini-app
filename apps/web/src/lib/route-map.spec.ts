import { describe, expect, it, vi } from 'vitest';
import routeMap from '@tubutree/app-core/route-map.json';
import {
  isWebRouteReady,
  miniappPathFor,
  miniappRedirects,
  privatePrefixes,
  publicAllowPaths,
  publicStaticRoutes,
} from './route-map';
import { FEED_POST_SOURCE, MINIAPP_PERMANENT_SOURCES, buildMiniappRedirects } from './miniapp-redirects.mjs';

const groups = (items: unknown[]) => [{ lane: 't', items }] as never;

describe('isWebRouteReady', () => {
  it('route đã xong (không pending) là sẵn sàng', () => {
    expect(isWebRouteReady('/gio-hang')).toBe(true);
    expect(isWebRouteReady('/')).toBe(true);
  });

  it('mọi đích mà web rẽ nhánh theo isWebRouteReady đã mở', () => {
    const opened = [
      '/thanh-toan/chuyen-khoan/x', '/tai-khoan/don-hang/x', '/tai-khoan/don-hang', '/tai-khoan/don-hang?tab=subscriptions',
      '/tai-khoan/thong-bao', '/cong-dong', '/cong-dong/su-kien', '/hoc-vien', '/tu-van', '/san-pham',
      '/vuon-xanh', '/kho-qua', '/ctv', '/ctv/gian-hang', '/dai-ly', '/nhan-vien', '/nhan-vien/bang-luong', '/chu-thuong-hieu',
      '/doi-rac', '/doi-rac/tao', '/doi-rac/yeu-cau/x',
    ];
    for (const p of opened) expect(isWebRouteReady(p), p).toBe(true);
  });

  it('route còn pending thì chưa sẵn sàng (bản đồ giả, không phụ thuộc lane nào đã xong chưa)', async () => {
    vi.resetModules();
    vi.doMock('@tubutree/app-core/route-map.json', () => ({
      default: { routes: [{ lane: 't', items: [{ miniapp: '/x', web: '/chua-xong', pending: true }, { miniapp: '/y', web: '/da-xong' }] }] },
    }));
    const fake = await import('./route-map');
    expect(fake.isWebRouteReady('/chua-xong')).toBe(false);
    expect(fake.isWebRouteReady('/da-xong')).toBe(true);
    vi.doUnmock('@tubutree/app-core/route-map.json');
    vi.resetModules();
  });

  it('khớp cả dòng có tham số và bỏ qua query của đường vào', () => {
    expect(isWebRouteReady('/san-pham/dau-goi')).toBe(true);
    expect(isWebRouteReady('/tai-khoan/don-hang/ABC123?x=1')).toBe(true);
  });

  it('đường dẫn không có trong bản đồ thì không coi là sẵn sàng', () => {
    expect(isWebRouteReady('/khong-co-trang-nay')).toBe(false);
  });
});

describe('miniappPathFor', () => {
  it('tra ngược đường tĩnh', () => {
    expect(miniappPathFor('/gio-hang')).toBe('/cart');
    expect(miniappPathFor('/tai-khoan')).toBe('/profile');
  });

  it('thay tham số bằng giá trị thật', () => {
    expect(miniappPathFor('/san-pham/dau-goi-bo-ket')).toBe('/product/dau-goi-bo-ket');
    expect(miniappPathFor('/tai-khoan/don-hang/TT123')).toBe('/order/TT123');
    expect(miniappPathFor('/doi-rac/yeu-cau/r1/sua')).toBe('/recycle/r/r1/edit');
  });

  it('dòng có query đích chỉ khớp khi query có mặt, ngược lại về dòng không query', () => {
    expect(miniappPathFor('/tai-khoan/don-hang?tab=subscriptions')).toBe('/subscriptions');
    expect(miniappPathFor('/tai-khoan/don-hang')).toBe('/orders');
    expect(miniappPathFor('/tai-khoan/don-hang?tab=other')).toBe('/orders');
    expect(miniappPathFor('/admin?tab=community')).toBe('/admin/community');
    expect(miniappPathFor('/admin')).toBe('/admin');
  });

  it('đường tĩnh thắng đường động cùng tầng', () => {
    expect(miniappPathFor('/doi-rac/yeu-cau')).toBe('/recycle/requests');
  });

  it('không có trong bản đồ: null', () => {
    expect(miniappPathFor('/khong-co')).toBeNull();
  });

  it('dòng skip (không có web) không bao giờ là đích', () => {
    expect(miniappPathFor('/points/scan')).toBeNull();
  });
});

describe('privatePrefixes', () => {
  it('cắt từ tham số đầu, bỏ query, khử trùng — giữ khu cá nhân nhưng không chặn các landing tăng trưởng công khai', () => {
    const p = privatePrefixes();
    expect(p).toEqual(
      expect.arrayContaining(['/doi-rac/tao', '/doi-rac/yeu-cau', '/kho-qua/cua-toi', '/ctv/gian-hang', '/hoc-vien', '/tai-khoan', '/admin']),
    );
    for (const pub of ['/doi-rac', '/kho-qua', '/ctv', '/dai-ly', '/vuon-xanh', '/tu-van']) {
      expect(p).not.toContain(pub);
    }
    expect(p.filter((x) => x === '/admin')).toHaveLength(1);
    expect(p.every((x) => !x.includes(':') && !x.includes('?'))).toBe(true);
    expect(p.every((x) => x.startsWith('/'))).toBe(true);
  });

  it('không chứa tiền tố nằm dưới tiền tố khác', () => {
    const p = privatePrefixes();
    for (const a of p) for (const b of p) if (a !== b) expect(a.startsWith(`${b}/`)).toBe(false);
  });

  it('không chứa route công khai thuần', () => {
    expect(privatePrefixes()).not.toContain('/san-pham');
    expect(privatePrefixes()).not.toContain('/');
  });
});

describe('publicStaticRoutes', () => {
  it('chỉ route công khai, không tham số, không pending, không query (gồm cả 6 landing Bento công khai)', () => {
    const r = publicStaticRoutes();
    expect(r).toEqual(
      expect.arrayContaining(['/', '/gioi-thieu', '/dai-ly', '/ctv', '/vuon-xanh', '/tu-van', '/doi-rac', '/kho-qua', '/doi-rac/quy-dinh']),
    );
    const pendingPublic = (routeMap.routes as { items: { web?: string; private?: boolean; pending?: boolean }[] }[])
      .flatMap((g) => g.items)
      .filter((i) => i.pending && !i.private && i.web && !i.web.includes(':') && !i.web.includes('?'))
      .map((i) => i.web!);
    for (const w of pendingPublic) expect(r).not.toContain(w);
    expect(r.every((x) => !x.includes(':') && !x.includes('?'))).toBe(true);
    expect(r.every((x) => x.startsWith('/'))).toBe(true);
  });

  it('bỏ route công khai còn pending (bản đồ giả: bản đồ thật nay không còn route pending)', async () => {
    vi.resetModules();
    vi.doMock('@tubutree/app-core/route-map.json', () => ({
      default: { routes: [{ lane: 't', items: [{ miniapp: '/x', web: '/chua-xong', pending: true }, { miniapp: '/y', web: '/da-xong' }] }] },
    }));
    const fake = await import('./route-map');
    expect(fake.publicStaticRoutes()).toContain('/da-xong');
    expect(fake.publicStaticRoutes()).not.toContain('/chua-xong');
    vi.doUnmock('@tubutree/app-core/route-map.json');
    vi.resetModules();
  });
});

describe('lane chỉ ở bản dev (ds)', () => {
  it('bản đồ thật: /ds-gallery có trong bản đồ nhưng không vào sitemap', () => {
    expect(isWebRouteReady('/ds-gallery')).toBe(true);
    expect(publicStaticRoutes()).not.toContain('/ds-gallery');
    expect(publicAllowPaths(['/ds-gallery'])).not.toContain('/ds-gallery');
  });

  it('bản đồ giả: lane ds bị bỏ khỏi route công khai, lane khác giữ', async () => {
    vi.resetModules();
    vi.doMock('@tubutree/app-core/route-map.json', () => ({
      default: {
        routes: [
          { lane: 'ds', items: [{ miniapp: '/dev', web: '/dev' }] },
          { lane: 't', items: [{ miniapp: '/y', web: '/da-xong' }] },
        ],
      },
    }));
    const fake = await import('./route-map');
    expect(fake.publicStaticRoutes()).toEqual(['/da-xong']);
    expect(fake.publicAllowPaths(['/dev', '/da-xong'])).toEqual(['/da-xong']);
    vi.doUnmock('@tubutree/app-core/route-map.json');
    vi.resetModules();
  });
});

describe('publicAllowPaths', () => {
  it('route công khai tĩnh nằm dưới tiền tố riêng tư, kể cả pending', () => {
    expect(publicAllowPaths(['/doi-rac', '/tai-khoan'])).toEqual(['/doi-rac', '/doi-rac/quy-dinh']);
  });

  it('route công khai trùng đúng tiền tố cũng được cho phép', () => {
    expect(publicAllowPaths(['/cong-dong'])).toContain('/cong-dong');
  });

  it('không ghi literal tham số', () => {
    for (const p of publicAllowPaths(privatePrefixes())) expect(p).not.toContain(':');
  });
});

describe('miniappRedirects', () => {
  const list = miniappRedirects();

  it('307 (permanent false) cho mọi dòng, trừ ba đường trùng URL WooCommerce cũ (/cart, /checkout, /refill) là 301', () => {
    expect(list.length).toBeGreaterThan(20);
    for (const r of list) {
      if (MINIAPP_PERMANENT_SOURCES.includes(r.source)) expect(r, r.source).toEqual({ source: r.source, destination: r.destination, statusCode: 301 });
      else expect(r.permanent, r.source).toBe(false);
    }
    expect(list.filter((r) => r.statusCode === 301).map((r) => r.source).sort()).toEqual(['/cart', '/checkout', '/refill']);
  });

  it('bỏ dòng hai bên cùng đường dẫn, /product/:slug và dòng skip', () => {
    const sources = list.map((r) => r.source);
    for (const s of ['/', '/s/:slug', '/brand/:slug', '/admin', '/product/:slug']) {
      expect(sources).not.toContain(s);
    }
  });

  it('chuyển đúng đích, giữ query đích', () => {
    expect(list).toContainEqual({ source: '/cart', destination: '/gio-hang', statusCode: 301 });
    expect(list).toContainEqual({
      source: '/subscriptions',
      destination: '/tai-khoan/don-hang?tab=subscriptions',
      permanent: false,
    });
    expect(list).toContainEqual({ source: '/order/:code', destination: '/tai-khoan/don-hang/:code', permanent: false });
    expect(list).toContainEqual({ source: '/points/scan', destination: '/quet-ma', permanent: false });
  });

  it('đường tĩnh đứng trước đường động', () => {
    const sources = list.map((r) => r.source);
    expect(sources).toContain(FEED_POST_SOURCE);
    expect(sources.indexOf('/feed/events')).toBeLessThan(sources.indexOf(FEED_POST_SOURCE));
    expect(sources.indexOf('/feed/leaderboard')).toBeLessThan(sources.indexOf(FEED_POST_SOURCE));
    expect(sources.indexOf('/recycle/requests')).toBeLessThan(sources.indexOf('/recycle/r/:id'));
  });

  it('mọi tham số ở đích đều có ở nguồn (Next từ chối nếu không)', () => {
    for (const r of list) {
      const src = new Set(r.source.match(/:\w+/g) ?? []);
      for (const p of r.destination.match(/:\w+/g) ?? []) expect(src.has(p)).toBe(true);
    }
  });

  it('không có nguồn trùng', () => {
    const sources = list.map((r) => r.source);
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('hàm sinh danh sách là hàm thuần trên dữ liệu vào', () => {
    const out = buildMiniappRedirects(
      groups([
        { miniapp: '/a/:x', web: '/b/:x' },
        { miniapp: '/a/fixed', web: '/c' },
        { miniapp: '/same', web: '/same' },
        { miniapp: '/skipme', skip: 'why' },
      ]),
    );
    expect(out).toEqual([
      { source: '/a/fixed', destination: '/c', permanent: false },
      { source: '/a/:x', destination: '/b/:x', permanent: false },
    ]);
  });

  it('khớp với route map thật', () => {
    expect(buildMiniappRedirects(routeMap.routes as never)).toEqual(list);
  });
});
