// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { STOREFRONT_TRUST_TITLE } from '@tubutree/app-core/commerce/storefront-trust';
import StorefrontPage from './page';

const mocks = vi.hoisted(() => ({ sf: null as unknown, config: undefined as unknown }));

vi.mock('@tubutree/app-core/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tubutree/app-core/api/config')>()),
  getPublicConfig: async () => mocks.config,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: () => undefined }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-next-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/storefront-tracker', () => ({ StorefrontTracker: () => null }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, status: 'unauthenticated', initialized: true }) }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getStorefront: async () => mocks.sf,
}));

const PRODUCT = { id: 'p1', name: 'Bình nước inox', slug: 'binh-nuoc', brand: 'Tubu', basePrice: 100000, salePrice: null, sold: 3 };
const SF = {
  id: 's1', slug: 'linh', type: 'CTV', isPartner: false, approved: false, title: 'Shop của Linh', headerNote: 'Hàng sống xanh',
  themeColor: '#16a34a', collections: [{ id: 'c1', title: 'Nổi bật', items: [{ id: 'i1', product: PRODUCT }] }],
};

const TICK = '[role="img"][aria-label="Đã được Tubu Tree duyệt"]';

/** Dải cam kết tìm qua tiêu đề mà `aria-labelledby` trỏ tới (id sinh bằng useId, không cố định). */
const trustSection = (box: HTMLElement) =>
  Array.from(box.querySelectorAll<HTMLElement>('section[aria-labelledby]')).find(
    (s) => box.querySelector(`[id="${s.getAttribute('aria-labelledby')}"]`)?.textContent === STOREFRONT_TRUST_TITLE,
  )!;

const html = async () => {
  const el = (await StorefrontPage({ params: Promise.resolve({ slug: 'linh' }) })) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.sf = SF;
  mocks.config = undefined;
});

describe('trang gian hàng /s/[slug] — tin cậy chỉ khi đúng sự thật (D3-02, D5-05)', () => {
  it('gian hàng CTV chưa được admin duyệt: không có tick xanh, không có chữ "CTV tuyển chọn"', async () => {
    const box = await html();
    expect(box.querySelector(TICK)).toBeNull();
    expect(box.textContent).not.toContain('CTV tuyển chọn');
  });

  it('gian hàng CTV đã duyệt: có tick xanh và chữ "CTV tuyển chọn"', async () => {
    mocks.sf = { ...SF, approved: true };
    const box = await html();
    expect(box.querySelector(TICK)).not.toBeNull();
    expect(box.textContent).toContain('CTV tuyển chọn');
  });

  it('API cũ chưa trả cờ approved: coi như chưa duyệt (không tự cấp tick)', async () => {
    const { approved: _omit, ...legacy } = SF;
    mocks.sf = legacy;
    expect((await html()).querySelector(TICK)).toBeNull();
  });

  it('gian hàng đối tác: nhãn "Đối tác của Tubu Tree", không hứa "chính hãng"', async () => {
    mocks.sf = { ...SF, type: 'MERCHANT', isPartner: true, approved: true };
    const box = await html();
    expect(box.textContent).toContain('Đối tác của Tubu Tree');
    expect(box.textContent).not.toContain('CTV tuyển chọn');
    expect(box.textContent).not.toMatch(/chính hãng/i);
  });

  it('dải cam kết không còn lời hứa cứng "100% Chính hãng", "Xuất kho tận gốc", "VietQR Napas247"', async () => {
    for (const sf of [SF, { ...SF, approved: true }, { ...SF, type: 'MERCHANT', isPartner: true, approved: true }]) {
      mocks.sf = sf;
      const text = (await html()).textContent ?? '';
      for (const claim of ['100% Chính hãng', 'Xuất kho tận gốc', 'VietQR', 'Napas']) expect(text).not.toContain(claim);
    }
  });

  it('dải cam kết nói điều luôn đúng: duyệt sản phẩm, thanh toán qua Tubu Tree, theo dõi đơn, đổi trả', async () => {
    const text = trustSection(await html()).textContent ?? '';
    expect(text).toContain('Sản phẩm đã qua duyệt của Tubu Tree');
    expect(text).toContain('Thanh toán qua Tubu Tree');
    expect(text).toContain('Theo dõi đơn trên Tubu Tree');
    expect(text).toContain('Đổi trả nếu sản phẩm lỗi');
  });
});

describe('trang gian hàng /s/[slug] — JSON-LD OnlineStore + ItemList', () => {
  const ldOf = (box: HTMLElement) => Array.from(box.querySelectorAll('script[type="application/ld+json"]')).map((n) => JSON.parse(n.textContent ?? 'null'));

  it('gian hàng đã đăng: một khối OnlineStore + ItemList đúng các sản phẩm trong HTML', async () => {
    const [ld, ...rest] = ldOf(await html());
    expect(rest).toEqual([]);
    const graph = ld['@graph'] as { '@type': string; name?: string; itemListElement?: { url: string }[] }[];
    expect(graph.map((n) => n['@type'])).toEqual(['OnlineStore', 'ItemList']);
    expect(graph[0]!.name).toBe('Shop của Linh');
    expect(graph[1]!.itemListElement!.map((e) => e.url.endsWith('/san-pham/binh-nuoc'))).toEqual([true]);
  });

  it('gian hàng mẫu: không có JSON-LD', async () => {
    mocks.sf = { ...SF, isSample: true };
    expect(ldOf(await html())).toEqual([]);
  });

  it('tên gian hàng có "</script>": khối JSON-LD không đóng thẻ sớm', async () => {
    mocks.sf = { ...SF, title: 'Shop </script><img src=x onerror=alert(1)>' };
    const box = await html();
    expect(box.querySelector('img[src="x"]')).toBeNull();
    expect(ldOf(box)[0]['@graph'][0].name).toBe('Shop </script><img src=x onerror=alert(1)>');
  });
});

// Kiểu Mini App ở điện thoại (StorePageShell + ProductTile): bìa tràn mép 84px, đầu trang phẳng không thẻ, thẻ sản phẩm chung; dải cam kết là hàng chip gọn.
describe('trang gian hàng /s/[slug] — gian hàng mẫu và lối mở gian hàng', () => {
  it('gian hàng mẫu: có nhãn "Gian hàng mẫu" và dòng giải thích; gian hàng thật thì không', async () => {
    mocks.sf = { ...SF, isSample: true };
    const box = await html();
    expect(box.textContent).toContain('Gian hàng mẫu');
    expect(box.querySelector('[data-testid="sample-note"]')?.textContent).toContain('không phải người bán thật');
    mocks.sf = SF;
    const real = await html();
    expect(real.textContent).not.toContain('Gian hàng mẫu');
    expect(real.querySelector('[data-testid="sample-note"]')).toBeNull();
  });

  it('gian hàng CTV của người khác: khách thấy một dòng chữ phụ "Tìm hiểu" như Mini App, không còn thẻ + nút Mở gian hàng; link dẫn tới /ctv/gian-hang, vùng chạm 44px', async () => {
    const box = await html();
    const link = box.querySelector('[data-testid="learn-storefront"] a')!;
    expect(link.textContent).toBe('Muốn có gian hàng như thế này? Tìm hiểu thêm');
    expect(link.getAttribute('href')).toBe('/ctv/gian-hang');
    expect(link.className).toContain('tubu-hit-44');
    expect(link.querySelector('svg')).not.toBeNull();
    expect(box.querySelector('[data-testid="open-storefront-cta"]')).toBeNull();
    expect(box.textContent).not.toContain('Bạn cũng muốn có gian hàng như này?');
    expect(Array.from(box.querySelectorAll('a')).some((a) => a.textContent === 'Mở gian hàng')).toBe(false);
  });

  it('dòng "Tìm hiểu" nằm ngay trên link "Xem thêm ở Tubu Tree"', async () => {
    const box = await html();
    const learn = box.querySelector('[data-testid="learn-storefront"]')!;
    const more = box.querySelector('[data-testid="more-at-tubu"]')!;
    expect(more.textContent).toBe('Xem thêm ở Tubu Tree');
    expect(learn.nextElementSibling).toBe(more);
  });

  it('gian hàng đối tác không có dòng mời mở gian hàng CTV', async () => {
    mocks.sf = { ...SF, type: 'MERCHANT', isPartner: true, approved: true };
    expect((await html()).querySelector('[data-testid="learn-storefront"]')).toBeNull();
  });
});

describe('trang gian hàng — khung shop giống Mini App', () => {
  const col = (n: number) => ({ id: `c${n}`, title: `Bộ ${n}`, items: [{ id: `i${n}`, product: { ...PRODUCT, id: `p${n}`, slug: `sp-${n}`, name: `SP ${n}` } }] });

  it('h1 là tên shop; chưa có ảnh bìa thì không vẽ bìa, có ảnh thì vẽ; avatar là biểu tượng lá, không chữ cái', async () => {
    mocks.sf = { ...SF, coverUrl: 'https://cdn.x/bia.jpg' };
    expect((await html()).querySelector('[data-testid="shop-cover"] img')).not.toBeNull();
    mocks.sf = SF;
    const box = await html();
    expect(box.querySelector('h1')!.textContent).toBe('Shop của Linh');
    expect(box.querySelector('[data-testid="shop-cover"]')).toBeNull();
    expect(box.innerHTML).not.toContain('linear-gradient');
    const avatar = box.querySelector('[data-testid="shop-avatar"]')!;
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
  });

  it('đầu shop gọn, không khung thẻ (StoreLayout plainHead)', async () => {
    const box = await html();
    expect(box.querySelector('[data-testid="shop-header-compact"]')).not.toBeNull();
    expect(box.querySelector('[data-testid="store-head"]')!.className).not.toContain('md:grid');
  });

  it('số liệu một dòng dưới tên, số món chỉ nói ở tab "Sản phẩm (1)"; một bộ thì không có tab Danh mục', async () => {
    mocks.sf = { ...SF, collections: [{ id: 'c1', title: 'Nổi bật', items: [{ id: 'i1', product: { ...PRODUCT, sold: 1200 } }] }] };
    const box = await html();
    expect(Array.from(box.querySelectorAll('[data-testid="shop-meta"] [data-testid="shop-stat"]')).map((s) => s.textContent)).toEqual(['Đã bán hơn 1.200']);
    expect(Array.from(box.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toEqual(['Shop', 'Sản phẩm (1)']);
  });

  it('nhiều hơn một bộ: có tab Danh mục; tab Shop chỉ vẽ tối đa 6 khối', async () => {
    mocks.sf = { ...SF, collections: Array.from({ length: 8 }, (_, i) => col(i + 1)) };
    const box = await html();
    expect(Array.from(box.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toContain('Danh mục');
    expect(box.querySelectorAll('section[id^="shop-col-"]')).toHaveLength(6);
  });

  it('bậc CTV thấp nhất (publicBadge=false hoặc không có cờ) không hiện huy hiệu; bậc từ thứ 2 hiện', async () => {
    mocks.sf = { ...SF, ownerTier: { name: 'Tân binh', emoji: '🌱', publicBadge: false } };
    expect((await html()).textContent).not.toContain('Tân binh');
    mocks.sf = { ...SF, ownerTier: { name: 'Tân binh', emoji: '🌱' } };
    expect((await html()).textContent).not.toContain('Tân binh');
    mocks.sf = { ...SF, ownerTier: { name: 'Cây Con', emoji: '🌿', publicBadge: true } };
    expect((await html()).textContent).toContain('CTV Cây Con');
  });

  const PARTNER = { type: 'MERCHANT', isPartner: true, approved: true, warehouseAddress: '12 Lê Lợi', warehousePhone: '0900000000' };

  it('món lên trước: tab, bộ đầu, kho xuất hàng và cam kết, bộ hai, rồi mới tới lời mời sang khu khác', async () => {
    mocks.config = { zoneCards: [{ key: 'food', slug: 'linh' }] };
    mocks.sf = { ...SF, ...PARTNER, collections: [col(1), col(2)] };
    const box = await html();
    const marks: [string, Element | null][] = [
      ['tab', box.querySelector('[role="tablist"]')],
      ['bộ 1', box.querySelector('a[href="/san-pham/sp-1"]')],
      ['hotline', box.querySelector('a[href="tel:0900000000"]')],
      ['cam kết', trustSection(box)],
      ['bộ 2', box.querySelector('a[href="/san-pham/sp-2"]')],
      ['khu khác', box.querySelector('[data-testid="zone-switcher"]')],
    ];
    for (const [name, el] of marks) expect(el, name).toBeTruthy();
    const sorted = [...marks].sort(([, a], [, b]) => (a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    expect(sorted.map(([n]) => n)).toEqual(marks.map(([n]) => n));
  });

  it('gian hàng chưa có món: kho xuất hàng và cam kết vẫn còn', async () => {
    mocks.sf = { ...SF, ...PARTNER, collections: [] };
    const box = await html();
    expect(box.querySelector('a[href="tel:0900000000"]')).not.toBeNull();
    expect(trustSection(box)).toBeTruthy();
  });

  it('dải cam kết có cả ở điện thoại: hàng chip gọn chữ ngắn (dưới md), bốn ô chữ đủ từ md; một bộ thẻ cho mọi khổ', async () => {
    const box = await html();
    const section = trustSection(box);
    expect(section.className).not.toContain('hidden');
    const list = section.querySelector<HTMLElement>('ul')!;
    for (const cls of ['flex', 'flex-wrap', 'md:grid', 'md:grid-cols-4']) expect(list.className.split(' ')).toContain(cls);
    const chips = Array.from(list.querySelectorAll<HTMLElement>(':scope > li'));
    expect(chips).toHaveLength(4);
    const short = chips.map((li) => li.querySelector('.md\\:hidden')!.textContent);
    expect(short).toEqual(['Hàng đã qua duyệt', 'Theo dõi đơn', 'Thanh toán qua Tubu', 'Đổi trả nếu lỗi']);
    // Chữ ngắn đủ gọn để bốn chip nằm trong hai hàng ở 375px (mỗi hàng hai chip).
    for (const t of short) expect(t!.length).toBeLessThanOrEqual(19);
    expect(chips.map((li) => li.querySelector('.hidden.md\\:inline')!.textContent)).toEqual([
      'Sản phẩm đã qua duyệt của Tubu Tree',
      'Theo dõi đơn trên Tubu Tree',
      'Thanh toán qua Tubu Tree',
      'Đổi trả nếu sản phẩm lỗi',
    ]);
  });

  it('thẻ sản phẩm là thẻ chung của web (có tim); ghi chú của chủ nằm trong thẻ', async () => {
    mocks.sf = { ...SF, collections: [{ id: 'c1', title: 'Nổi bật', items: [{ id: 'i1', note: 'Mình dùng hằng ngày', product: { ...PRODUCT, reviewCount: 8, ratingAvg: 4.5 } }] }] };
    const box = await html();
    const link = box.querySelector<HTMLAnchorElement>('a[href="/san-pham/binh-nuoc"]')!;
    const tile = link.closest('[data-ds="product-tile"]')!;
    expect(tile.textContent).toContain('4,5 sao');
    expect(tile.querySelector('button[aria-label^="Yêu thích"]')).not.toBeNull();
    expect(tile.textContent).toContain('Mình dùng hằng ngày');
  });

  // D15-01: màu chủ đề cũ không còn đi vào style: bìa là token phẳng, nên chuỗi độc không có đường nào lọt vào HTML.
  it.each(['red;background:url(https://evil.example/x)', '}body{display:none', 'url(javascript:alert(1))'])(
    'màu chủ đề độc %j không xuất hiện trong HTML',
    async (bad) => {
      mocks.sf = { ...SF, themeColor: bad };
      const box = await html();
      expect(box.innerHTML).not.toContain('evil.example');
      expect(box.innerHTML).not.toContain('display:none');
    },
  );

  it('kho, ngân hàng và hotline của gian hàng CTV không đi xuống thân trang client (SELLER-8)', async () => {
    mocks.sf = { ...SF, warehouseAddress: '1 Lê Lợi', warehousePhone: '0912345678', bankAccountNo: '123456' };
    const box = await html();
    expect(box.textContent).not.toContain('0912345678');
    expect(box.innerHTML).not.toContain('123456');
  });
});

describe('trang gian hàng — trạng thái rỗng (D5-05)', () => {
  it('gian hàng chưa có sản phẩm nào: có thông báo rỗng và nút về danh mục, không tiêu đề bộ sưu tập trống', async () => {
    mocks.sf = { ...SF, collections: [{ id: 'c1', title: 'Nổi bật', items: [] }] };
    const box = await html();
    expect(box.textContent).toContain('Gian hàng chưa có sản phẩm nào để xem');
    const cta = Array.from(box.querySelectorAll<HTMLAnchorElement>('a[href="/san-pham"]')).find((a) => a.textContent?.includes('Xem sản phẩm trên Tubu Tree'))!;
    expect(cta).toBeDefined();
    expect(cta.className).toContain('min-h-11');
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Nổi bật');
  });

  it('thiếu cả danh sách bộ sưu tập (collections undefined): vẫn hiện thông báo rỗng, không vỡ', async () => {
    mocks.sf = { ...SF, collections: undefined };
    expect((await html()).textContent).toContain('Gian hàng chưa có sản phẩm nào để xem');
  });

  it('có sản phẩm: không hiện thông báo rỗng; bộ sưu tập rỗng bị bỏ, bộ có hàng giữ nguyên', async () => {
    mocks.sf = { ...SF, collections: [{ id: 'c0', title: 'Trống', items: [] }, ...SF.collections] };
    const box = await html();
    expect(box.textContent).not.toContain('Gian hàng chưa có sản phẩm nào để xem');
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).toContain('Nổi bật');
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Trống');
  });
});

describe('trang gian hàng — mô tả khi chia sẻ (D3-02)', () => {
  it('gian hàng không có lời giới thiệu: mô tả mặc định không dùng chữ "tuyển chọn"', async () => {
    mocks.sf = { ...SF, headerNote: null };
    const { generateMetadata } = await import('./page');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'linh' }) });
    expect(meta.description).toBe('Gian hàng sống xanh trên Tubu Tree');
  });
});

describe('trang gian hàng /s/[slug] — link subdomain theo cờ (D3-11)', () => {
  // Chữ khách thấy: bỏ khối JSON-LD (khối đó mang URL canonical app.tubutree.com, không phải link subdomain).
  const visibleText = (box: HTMLElement) => {
    const copy = box.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('script').forEach((n) => n.remove());
    return copy.textContent ?? '';
  };

  it('cờ tắt: không hiện URL subdomain dù dữ liệu có subdomain', async () => {
    mocks.sf = { ...SF, subdomain: 'linh-xanh', subdomainEnabled: false };
    const box = await html();
    expect(visibleText(box)).not.toContain('tubutree.com');
    expect(box.textContent).not.toContain('linh-xanh');
  });

  it('API cũ chưa trả cờ: coi như tắt', async () => {
    mocks.sf = { ...SF, subdomain: 'linh-xanh' };
    expect((await html()).textContent).not.toContain('linh-xanh');
  });

  it('cờ bật và có subdomain: hiện URL subdomain', async () => {
    mocks.sf = { ...SF, subdomain: 'linh-xanh', subdomainEnabled: true };
    expect((await html()).textContent).toContain('https://linh-xanh.tubutree.com');
  });
});

describe('trang gian hàng /s/[slug] — canonical và thẻ chia sẻ (D3-10)', () => {
  const meta = async (slug = 'linh') => {
    const { generateMetadata } = await import('./page');
    return generateMetadata({ params: Promise.resolve({ slug }) });
  };

  it('canonical là /s/<slug> trên gốc web, dù khách vào bằng subdomain hay chữ hoa/thường khác', async () => {
    const m = await meta('LINH');
    expect(m.alternates?.canonical).toBe('https://tubutree.com/s/linh');
    expect((m.openGraph as { url?: string }).url).toBe('https://tubutree.com/s/linh');
  });

  it('gian hàng mẫu: noindex; gian hàng thật: không chặn công cụ tìm kiếm', async () => {
    mocks.sf = { ...SF, isSample: true };
    const sample = await meta();
    expect(sample.robots).toEqual({ index: false, follow: false });
    expect(sample.alternates).toBeUndefined();
    expect((sample.openGraph as { url?: string }).url).toBeUndefined();
    mocks.sf = { ...SF };
    expect((await meta()).robots).toBeUndefined();
  });

  it('gian hàng mẫu: tiêu đề và mô tả chia sẻ có tiền tố "Gian hàng mẫu · "; gian hàng thật thì không', async () => {
    mocks.sf = { ...SF, isSample: true };
    const m = await meta();
    expect(m.title).toBe('Gian hàng mẫu · Shop của Linh');
    expect(m.description).toBe('Gian hàng mẫu · Hàng sống xanh');
    expect((m.openGraph as { title?: string }).title).toBe('Gian hàng mẫu · Shop của Linh — Tubu Tree');
    mocks.sf = { ...SF };
    expect((await meta()).title).toBe('Shop của Linh');
  });

  it('ảnh chia sẻ do opengraph-image của trang dựng: metadata không nhét ảnh gốc (kể cả base64) vào og:image', async () => {
    mocks.sf = {
      ...SF, coverUrl: 'data:image/png;base64,AAAA',
      collections: [{ id: 'c1', title: 'A', items: [{ id: 'i1', product: { ...PRODUCT, thumbnail: 'data:image/png;base64,BBBB' } }] }],
    };
    const m = await meta();
    expect((m.openGraph as { images?: unknown }).images).toBeUndefined();
    expect((m.twitter as { images?: unknown }).images).toBeUndefined();
    expect(JSON.stringify(m)).not.toContain('base64');
    expect((m.twitter as { card?: string }).card).toBe('summary_large_image');
  });

  it('không có gian hàng: tiêu đề mặc định, không canonical', async () => {
    mocks.sf = null;
    const m = await meta();
    expect(m.title).toBe('Gian hàng');
    expect(m.alternates).toBeUndefined();
  });
});

// Ở 640-767px lớp `sm:` thắng `max-md:` (Tailwind sắp khối max-md trước sm), nên bố cục điện thoại chỉ được đổi bằng `md:`.
describe('trang gian hàng — khổ 640-767px vẫn là bố cục điện thoại', () => {
  it('main không dùng lớp sm: đè lên lớp điện thoại', async () => {
    const main = (await html()).querySelector('main')!;
    expect(main.className).toContain('max-md:pb-[calc(90px+var(--safe-bottom))]');
    expect(main.className).not.toMatch(/(^|\s)sm:py-/);
  });

  it('không có bộ sưu tập: vẫn chừa 90px đệm đáy cho chủ gian hàng; khách không có thanh dính đáy kéo họ rời gian hàng', async () => {
    mocks.sf = { ...SF, collections: [] };
    const box = await html();
    expect(box.querySelector('main')!.className).toContain('max-md:pb-[calc(90px+var(--safe-bottom))]');
    expect(box.querySelector('[data-sticky-bar]')).toBeNull();
  });

  it('không className nào ghép max-md:<thuộc tính> với sm:<cùng thuộc tính> (sm: thắng ở 640-767px)', async () => {
    const box = await html();
    const bad: string[] = [];
    box.querySelectorAll<HTMLElement>('[class]').forEach((el) => {
      const cls = el.getAttribute('class')!.split(/\s+/);
      const props = (v: string) => cls.filter((c) => c.startsWith(v)).map((c) => c.slice(v.length).replace(/^(\[?[a-z-]+).*$/, '$1').replace(/^(text|py|px|pt|pb|h|w|mt|p|mb)-.*$/, '$1'));
      const m = new Set(props('max-md:'));
      props('sm:').forEach((p) => m.has(p) && bad.push(el.getAttribute('class')!));
    });
    expect(bad).toEqual([]);
  });
});

describe('trang gian hàng — lối sang Tubu Tree (D7-35)', () => {
  it('khách không có nút đẩy ra danh mục ở đầu trang, chỉ có link phụ cuối trang', async () => {
    const box = await html();
    const head = box.querySelector('h1')!.closest('[data-testid="store-layout"]')!;
    const topLinks = Array.from(head.querySelectorAll('a[href="/san-pham"]')).filter((a) => a.textContent !== 'Xem thêm ở Tubu Tree');
    expect(topLinks).toHaveLength(0);
    const more = Array.from(box.querySelectorAll('a')).find((a) => a.textContent === 'Xem thêm ở Tubu Tree');
    expect(more?.getAttribute('href')).toBe('/san-pham');
  });
});
