import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ metaPixelId: undefined, isLoaded: true }) }));
vi.mock('./providers', () => ({ Providers: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/site-header', () => ({ default: () => <header data-testid="header" /> }));
vi.mock('@/components/site-footer', () => ({ default: () => <footer data-testid="footer" /> }));
vi.mock('@/components/admin/portal-header', () => ({ default: () => <header data-testid="portal-header" /> }));
vi.mock('@/components/hide-on-portals', () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/bottom-nav', () => ({ default: () => <nav data-testid="bottom-nav" /> }));
vi.mock('@/components/layout/mini-app-bar-boot', () => ({ MiniAppBarBoot: () => <script data-testid="mini-app-bar-boot" /> }));
vi.mock('@/components/app-gates', () => ({ AppGates: () => <i data-testid="app-gates" /> }));
vi.mock('@/components/storefront-tracker', () => ({ ReferralCapture: () => null }));

import RootLayout, { metadata, viewport } from './layout';

// D7 việc 10: quản trị/POS/đối tác có thanh đầu riêng; header bán hàng (giỏ, tìm sản phẩm) chỉ dành cho khách.
describe('RootLayout — thanh đầu theo khu vực', () => {
  // Thanh đầu, nút lùi, thanh đáy nằm trong LayoutShell (một thành phần client), layout.tsx chỉ đưa phần server vào.
  const src = readFileSync(fileURLToPath(new URL('./layout-shell.tsx', import.meta.url)), 'utf8');

  it('SiteHeader nằm trong HideOnPortals, PortalHeader đứng ngay sau và tự ẩn ở trang khách', () => {
    expect(src).toMatch(/<HideOnPortals>\s*<SiteHeader \/>\s*<\/HideOnPortals>\s*<PortalHeader \/>/);
  });

  it('gắn thanh đáy điện thoại sau chân trang và AppGates trước thanh đầu', () => {
    const html = renderToStaticMarkup(
      <RootLayout>
        <main>Nội dung</main>
      </RootLayout>,
    );
    expect(html.indexOf('data-testid="footer"')).toBeLessThan(html.indexOf('data-testid="bottom-nav"'));
    expect(html.indexOf('data-testid="app-gates"')).toBeLessThan(html.indexOf('data-testid="header"'));
  });

  it('cả hai thanh đầu đứng trước nội dung trang', () => {
    const html = renderToStaticMarkup(
      <RootLayout>
        <main>Nội dung</main>
      </RootLayout>,
    );
    expect(html.indexOf('data-testid="header"')).toBeLessThan(html.indexOf('data-testid="portal-header"'));
    expect(html.indexOf('data-testid="portal-header"')).toBeLessThan(html.indexOf('<main>'));
  });
});

// A11Y-10: liên kết bỏ qua là điểm dừng Tab đầu; nút lùi nổi đứng trước nội dung (không phải điểm dừng cuối sau chân trang).
describe('RootLayout — thứ tự Tab và liên kết bỏ qua', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <main>Nội dung</main>
    </RootLayout>,
  );

  it('liên kết "Bỏ qua đến nội dung" là phần tử tab được đầu tiên trong body và trỏ tới #main-content', () => {
    const body = html.slice(html.indexOf('<body'));
    expect(body.indexOf('href="#main-content"')).toBeGreaterThan(-1);
    expect(body.search(/<(a|button|input|select|textarea)\b/)).toBe(body.indexOf('<a href="#main-content"'));
    expect(html).toContain('Bỏ qua đến nội dung');
    expect(html).toMatch(/<a href="#main-content" class="sr-only focus:not-sr-only/);
  });

  it('khối nội dung có id main-content và không có tabindex cố định (SkipLink gắn khi kích hoạt, nên bấm chuột vào chữ không focus khung bọc)', () => {
    expect(html).toMatch(/<div id="main-content" class="flex-1[^"]*">\s*<main>/);
    expect(html).not.toMatch(/id="main-content"[^>]*tabindex/);
  });

  it('khối nội dung cao ít nhất phần khung nhìn dưới thanh đầu: chân trang luôn nằm ngoài màn đầu, khung chờ đổi chiều cao không đẩy nó trong tầm nhìn (CLS)', () => {
    expect(html).toMatch(/<div id="main-content" class="[^"]*\bmin-h-\[calc\(100svh_-_var\(--header-h\)\)\]/);
  });

  it('nút Quay lại nổi đứng trước nội dung trang trong DOM', () => {
    const src = readFileSync(fileURLToPath(new URL('./layout-shell.tsx', import.meta.url)), 'utf8');
    expect(src.indexOf('<BackButton')).toBeGreaterThan(-1);
    expect(src.indexOf('<BackButton')).toBeLessThan(src.indexOf('{children}'));
    expect(src.indexOf('<BackButton')).toBeLessThan(src.indexOf('{footer}'));
  });

  it('layout server chỉ dựng MỘT thành phần client (LayoutShell): mỗi thành phần client dựng thẳng từ layout thêm ~0,8 KB tham chiếu RSC vào HTML mọi trang (tubu-w10-01)', () => {
    const src = readFileSync(fileURLToPath(new URL('./layout.tsx', import.meta.url)), 'utf8');
    const used = [...src.matchAll(/<([A-Z][A-Za-z]*)\b/g)].map((m) => m[1]);
    expect([...new Set(used)].sort()).toEqual(['LayoutShell', 'MiniAppBarBoot', 'SiteFooter', 'Suspense', 'VitalsGate']);
    const boot = readFileSync(fileURLToPath(new URL('../components/layout/mini-app-bar-boot.tsx', import.meta.url)), 'utf8');
    expect(boot).not.toMatch(/['"]use client['"]/);
  });
});

// PC-7: ô tìm kiếm không được nháy trên host gian hàng CTV — xem tenantHostBootScript ở lib/site.ts.
describe('RootLayout — đánh dấu host gian hàng trước khi vẽ', () => {
  const html = renderToStaticMarkup(
    <RootLayout>
      <main>Nội dung</main>
    </RootLayout>,
  );

  it('có script đánh dấu host trong <head>, đứng trước <body>', () => {
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    expect(head).toContain('<script>');
    expect(head).toContain('data-tenant-host');
    expect(html.indexOf('</head>')).toBeLessThan(html.indexOf('<body'));
  });

  it('script điền từ khoá trên URL đứng sau ô tìm trong <body>, để ô có chữ trước khi React hydrate', () => {
    const at = html.indexOf("getElementById(\"site-search-q\")");
    // SiteHeader (chứa ô tìm) là bản giả ở spec này: lấy khung của nó làm mốc.
    const header = html.indexOf('data-testid="header"');
    expect(header).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(header);
    expect(at).toBeLessThan(html.indexOf('</body>'));
  });

  it('globals.css ẩn khung tìm kiếm khi <html> có data-tenant-host', () => {
    const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/html\[data-tenant-host\]\s+\[data-site-search\]\s*\{[^}]*display:\s*none/);
  });

  it('<html> cho phép thuộc tính do script thêm trước hydrate (suppressHydrationWarning)', () => {
    const src = readFileSync(fileURLToPath(new URL('./layout.tsx', import.meta.url)), 'utf8');
    expect(src).toMatch(/<html[^>]*suppressHydrationWarning/);
  });
});

// BUYERWEB-16: không có thư mục public nên /favicon.ico trả 404 và link chia sẻ không có ảnh mặc định.
describe('biểu tượng site và ảnh chia sẻ mặc định (BUYERWEB-16)', () => {
  const file = (name: string) => readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)));

  it('có đủ icon.png, apple-icon.png, favicon.ico theo quy ước thư mục app', () => {
    expect(file('icon.png').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(file('apple-icon.png').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const ico = file('favicon.ico');
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 1]);
    expect(ico.subarray(22, 30).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('opengraph-image.png đúng cỡ chuẩn 1200x630', () => {
    const png = file('opengraph-image.png');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('metadata gốc khai tên site và ngôn ngữ cho og', () => {
    expect(metadata.openGraph).toMatchObject({ siteName: 'Tubu Tree', locale: 'vi_VN' });
  });
});

// env(safe-area-inset-bottom) chỉ có giá trị khi trang xin viewport-fit=cover: không có thì thanh dính đáy đè lên thanh home của iPhone.
describe('RootLayout — viewport', () => {
  it('xin viewport-fit=cover, giữ width=device-width và scale 1', () => {
    expect(viewport).toMatchObject({ viewportFit: 'cover', width: 'device-width', initialScale: 1 });
    expect(viewport.themeColor).toBe('#245E3E');
  });

  it('globals.css chừa đệm đáy theo --sticky-bar-h (thanh dính đáy tự đo), có mặc định cho lúc chưa đo', () => {
    const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/--sticky-bar-h:\s*calc\(6rem/);
    expect(css).toMatch(/body\.has-sticky-bar\s*\{[^}]*padding-bottom:\s*var\(--sticky-bar-h\)/);
  });

  it('body chừa inset trái/phải của tai thỏ (viewport-fit=cover), bằng 0 trên máy không có', () => {
    const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');
    const body = css.match(/(?:^|\n)\s*body\s*\{[^}]*\}/)?.[0] ?? '';
    expect(body).toMatch(/padding-left:\s*env\(safe-area-inset-left,\s*0px\)/);
    expect(body).toMatch(/padding-right:\s*env\(safe-area-inset-right,\s*0px\)/);
  });
});
