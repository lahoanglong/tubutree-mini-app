import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: { user: null as { fullName: string } | null, status: 'anonymous', initialized: true, sessionUnavailable: false }, cart: { itemCount: 0 }, notifications: [] as { status: string }[], hydrated: false as boolean | 'real', path: '/' }));
const DEFAULTS = { auth: mocks.auth, cart: mocks.cart, notifications: mocks.notifications };
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
// Mặc định như máy chủ/hydrate đầu (useHydrated=false); ca cần pha phiên thật bật true để giả lập sau hydrate; 'real' chạy hook thật.
vi.mock('@/lib/use-hydrated', async (orig) => {
  const actual = await orig<typeof import('@/lib/use-hydrated')>();
  return { useHydrated: () => (mocks.hydrated === 'real' ? actual.useHydrated() : mocks.hydrated) };
});
vi.mock('@tanstack/react-query', async (orig) => ({
  ...(await orig<object>()),
  useQuery: (o: { queryKey: unknown[]; select?: (s: unknown) => unknown }) => ({
    data:
      o.queryKey.join('/') === 'me-summary'
        ? o.select?.({ orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: mocks.notifications.filter((n) => n.status !== 'READ').length, activeSubscriptions: 0 })
        : mocks.cart,
  }),
}));
vi.mock('@/lib/shop-client', () => ({ getCart: vi.fn() }));
vi.mock('@/lib/route-map', async (orig) => ({
  ...(await orig<object>()),
  isWebRouteReady: (p: string) => ['/', '/tai-khoan', '/san-pham', '/bo-qua-tang', '/vuon-xanh', '/doi-rac', '/uu-dai', '/cau-chuyen', '/tai-khoan/thong-bao'].includes(p),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => mocks.path, useSearchParams: () => new URLSearchParams() }));

import SiteHeader from './site-header';

const render = () => renderToStaticMarkup(<SiteHeader />);

afterEach(() => {
  mocks.auth = DEFAULTS.auth;
  mocks.cart = DEFAULTS.cart;
  mocks.notifications = DEFAULTS.notifications;
  mocks.hydrated = false;
  mocks.path = '/';
});

describe('SiteHeader', () => {
  it('nhãn menu máy tính: cờ tắt giữ "Đổi rác & Kho quà" / "Mua chung & Xoay vòng"; cờ web.nav_labels_v2_enabled bật thì nhãn đơn, cùng đường dẫn, không mục nào mất (W327)', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    const hrefsOf = (html: string) => Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g)).map((m) => m[1]);
    const off = render();
    expect(off).toContain('Đổi rác &amp; Kho quà');
    expect(off).toContain('Mua chung &amp; Xoay vòng');
    // Giả `useQuery` trả cùng một đối tượng cho mọi khoá: ở đây nó cũng đóng vai cấu hình công khai.
    mocks.cart = { itemCount: 0, webNavLabelsV2Enabled: true } as typeof mocks.cart;
    const on = render();
    expect(on).toContain('Đổi rác lấy quà');
    expect(on).toContain('Mua chung và ưu đãi');
    expect(on).not.toContain('Đổi rác &amp; Kho quà');
    expect(on).not.toContain('Mua chung &amp; Xoay vòng');
    expect(hrefsOf(on)).toEqual(hrefsOf(off));
  });

  it('header dính đầu trang chừa inset phía trên (thanh trạng thái, tai thỏ) để không chui xuống dưới', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    const header = render().match(/<header[^>]*>/)?.[0] ?? '';
    expect(header).toMatch(/\bsticky\b/);
    expect(header).toContain('padding-top:env(safe-area-inset-top, 0px)');
  });

  it('tài khoản email chưa có tên: hiện phần trước @, không hiện cả địa chỉ', () => {
    mocks.auth = { user: { fullName: null, email: 'mai.tran@example.com' } as never, status: 'authenticated', initialized: true, sessionUnavailable: false };
    const out = render();
    expect(out).toContain('mai.tran');
    expect(out).not.toContain('@example.com');
  });

  it('không dẫn khách vào Kênh Đối Tác (/merchant) — C-025', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    const out = render();
    expect(out).not.toContain('/merchant');
    expect(out).not.toContain('Đối Tác');
  });

  it('khách chưa đăng nhập thấy nút Đăng nhập; đã đăng nhập thấy tên và link tài khoản', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    expect(render()).toContain('href="/dang-nhap"');
    mocks.auth = { user: { fullName: 'Nguyễn Văn An' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    const out = render();
    expect(out).toContain('href="/tai-khoan"');
    expect(out).toContain('>An<');
  });

  it('nút tài khoản dùng tên gọi như lời chào thẻ thành viên: họ tên có khoảng trắng thừa hay emoji vẫn ra từ cuối, thiếu tên thì "Tài khoản" (P2 #7)', () => {
    mocks.auth = { user: { fullName: 'Nguyễn Thị Quay Lại ' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    expect(render()).toContain('>Lại<');
    mocks.auth = { user: { fullName: '🌸 Hoa 🌸' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    expect(render()).toContain('>Hoa<');
    mocks.auth = { user: { fullName: '' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    expect(render()).toContain('>Tài khoản<');
  });

  // R2-BUYERWEB-5: mất mạng lúc khôi phục phiên thì khách vẫn là khách đã đăng nhập, header không được mời đăng nhập lại.
  it('phiên tạm không khôi phục được (mất mạng): header giữ lối vào Tài khoản, không hiện Đăng nhập', () => {
    mocks.auth = { user: null, status: 'idle', initialized: true, sessionUnavailable: true };
    mocks.hydrated = true;
    try {
      const out = render();
      expect(out).not.toContain('href="/dang-nhap"');
      expect(out).toContain('href="/tai-khoan"');
    } finally {
      mocks.hydrated = false;
      mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    }
  });

  // Header không có dải báo mất kết nối riêng; trạng thái "phiên tạm lỗi" chỉ đổi nút Đăng nhập thành lối vào Tài khoản.
  // Máy chủ không được mang trạng thái đó, nếu không hydrate lệch.
  it('HTML máy chủ (lượt vẽ đầu) không mang trạng thái mất kết nối dù phiên tạm lỗi', () => {
    mocks.auth = { user: null, status: 'idle', initialized: true, sessionUnavailable: true };
    mocks.hydrated = 'real';
    const out = renderToString(<SiteHeader />);
    expect(out).not.toContain('role="alert"');
    expect(out).not.toMatch(/mất kết nối/i);
    expect(out).toContain('href="/dang-nhap"');
    expect(out).not.toContain('href="/tai-khoan"');
  });

  it('nút giỏ hàng có tên truy cập kèm số lượng và vùng chạm 44px', () => {
    mocks.auth = { user: { fullName: 'An' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    mocks.cart = { itemCount: 3 };
    const out = render();
    expect(out).toContain('aria-label="Giỏ hàng, 3 sản phẩm"');
    expect(out).toMatch(/<a [^>]*class="[^"]*\bh-11 w-11\b[^"]*"[^>]*href="\/gio-hang"/);
    mocks.cart = { itemCount: 0 };
    expect(render()).toContain('aria-label="Giỏ hàng"');
  });

  it('có ô tìm kiếm sản phẩm ở header — C-025', () => {
    const out = render();
    expect(out).toContain('role="search"');
    expect(out).toContain('name="q"');
    expect(out).toContain('aria-label="Tìm kiếm"');
  });

  // PC-7: khung chứa ô tìm kiếm mang data-site-search để CSS ẩn nó ngay từ khung hình đầu trên host gian hàng CTV
  // (html[data-tenant-host]), thay vì chờ effect gỡ ô sau hydrate làm ô nháy lên rồi biến mất.
  it('ô tìm kiếm nằm trong khung data-site-search để ẩn được trước khi vẽ trên host gian hàng', () => {
    expect(render()).toMatch(/<div [^>]*data-site-search[^>]*>\s*<form[^>]*role="search"/);
  });

  it('thương hiệu hiện bằng ảnh logo thật, không còn chữ + biểu tượng dựng tay', () => {
    const out = render();
    expect(out).toMatch(/<img[^>]*alt="Tubu Tree"/);
    expect(out).not.toContain('SỐNG XANH AN LÀNH');
  });

  it('máy tính: điều hướng chính gồm 5 mục ổn định (+ Bộ quà tặng từ lg) từ khung đầu, không cuộn ngang và khớp nhóm đường dẫn con', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    const out = render();
    const desk = out.match(/<nav[^>]*data-desktop-nav[^>]*>.*?<\/nav>/s)?.[0] ?? '';
    expect(desk).not.toContain('scroll-x');
    expect(desk).not.toContain('>Trang chủ<');
    expect(desk).not.toContain('>Cá nhân<');
    expect(desk).toContain('>Sản phẩm<');
    expect(desk).toContain('>Vườn Xanh<');
    expect(desk).toContain('>Đổi rác &amp; Kho quà<');
    expect(desk).toContain('>Mua chung &amp; Xoay vòng<');
    expect(desk).toContain('>Hành trình nguyên liệu<');
    expect(desk).toMatch(/href="\/san-pham"/);
    expect(desk).toMatch(/href="\/doi-rac"/);
    expect(desk).toMatch(/href="\/uu-dai"/);
    expect(desk).toMatch(/href="\/cau-chuyen"/);
    // "Bộ quà tặng" là mục thứ 6, có trong HTML từ khung đầu (không chèn sau hydrate) nhưng chỉ hiện từ lg; 5 mục còn lại hiện từ md.
    const items = desk.match(/<li[^>]*>.*?<\/li>/gs) ?? [];
    expect(items).toHaveLength(6);
    expect(items[1]).toMatch(/^<li class="flex-none max-lg:hidden">.*href="\/bo-qua-tang".*>Bộ quà tặng<\/a><\/li>$/s);
    expect(items.filter((li) => li.includes('max-lg:hidden'))).toHaveLength(1);

    mocks.path = '/kho-qua/cua-toi';
    const onRewards = render().match(/<nav[^>]*data-desktop-nav[^>]*>.*?<\/nav>/s)?.[0] ?? '';
    expect(onRewards).toMatch(/href="\/doi-rac"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/doi-rac"/);

    mocks.path = '/bo-qua-tang';
    const onGifts = render().match(/<nav[^>]*data-desktop-nav[^>]*>.*?<\/nav>/s)?.[0] ?? '';
    expect(onGifts).toMatch(/href="\/bo-qua-tang"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/bo-qua-tang"/);

    for (const path of ['/uu-dai', '/mua-chung', '/gio-vang']) {
      mocks.path = path;
      const onOffers = render().match(/<nav[^>]*data-desktop-nav[^>]*>.*?<\/nav>/s)?.[0] ?? '';
      expect(onOffers, path).toMatch(/href="\/uu-dai"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/uu-dai"/);
    }
  });

  it('thanh đầu một hàng chính cao 64px, chuông thông báo có số chưa đọc cho khách đã đăng nhập', () => {
    mocks.auth = { user: { fullName: 'Lan Anh' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    mocks.notifications = [{ status: 'UNREAD' }, { status: 'READ' }, { status: 'UNREAD' }];
    const out = render();
    expect(out).not.toMatch(/flex-wrap/);
    expect(out).toMatch(/aria-label="Thông báo, 2 chưa đọc"/);
    expect(out).toMatch(/>2<\/span>/);
    mocks.notifications = [];
  });

  it('khách chưa đăng nhập không có chuông', () => {
    mocks.auth = { user: null, status: 'anonymous', initialized: true, sessionUnavailable: false };
    expect(render()).not.toContain('/tai-khoan/thong-bao');
  });

  it('A11Y-11: hai nav đặt tên đúng vai, chữ cái đầu ở nút tài khoản bị ẩn khỏi tên, mục đang mở có gạch chân ngoài màu', () => {
    mocks.auth = { user: { fullName: 'Nguyễn Văn An' }, status: 'authenticated', initialized: true, sessionUnavailable: false };
    mocks.path = '/vuon-xanh';
    const out = render();
    expect(out).toContain('<nav aria-label="Tài khoản và giỏ hàng"');
    expect(out).toContain('<nav aria-label="Điều hướng chính" data-desktop-nav');
    expect(out).not.toContain('aria-label="Mục chính"');
    expect(out).toMatch(/<div aria-hidden="true"[^>]*>N<\/div>/);
    expect(out).toMatch(/aria-current="page"[^>]*underline decoration-2/);
  });
});
