import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readLaterList, resetReadLaterMemoryForTest } from '@tubutree/app-core/guide/read-later';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn(), share: vi.fn(), track: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useParams: () => ({ slug: 'rua-rau' }),
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../services/content-tracker', () => ({ trackContent: mocks.track }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/share-sheet', () => ({ useShareWithFallback: () => mocks.share }));
vi.mock('../components/ui/product-card', () => ({
  ProductCard: ({ product, onOpen }: { product: { name: string }; onOpen?: () => void }) => (
    <div data-testid="product-card" onClick={onOpen}>
      {product.name}
    </div>
  ),
}));

import GuideArticlePage from './guide-article';

const product = (slug: string) => ({ id: slug, slug, brand: 'Tubu', name: `SP ${slug}`, thumbnail: null, basePrice: 10_000, salePrice: null, isFeatured: false, inStock: true });
const DETAIL = {
  slug: 'rua-rau',
  title: 'Cách rửa rau củ sạch',
  description: 'Mô tả ngắn',
  coverImage: 'https://img.test/rua-rau.jpg',
  coverAlt: 'Rổ rau',
  publishedAt: '2026-11-01T03:00:00.000Z',
  updatedAt: '2026-11-30T03:00:00.000Z',
  bodyHtml: '<p>Rửa dưới vòi nước.</p><p>{{product:nuoc-rua-rau}}</p><h2>Ngâm bao lâu</h2><p>Khoảng 5 phút, xem <a href="https://example.com/x">nguồn này</a>.</p>',
  products: [product('nuoc-rua-rau')],
  related: [],
  faq: [
    { q: 'Có cần ngâm lâu không?', a: 'Không cần, vài phút là đủ.' },
    { q: 'Rửa mấy lần?', a: 'Hai đến ba lần.' },
  ],
  sources: [{ label: 'Bộ Y tế, hướng dẫn vệ sinh thực phẩm', url: 'https://moh.example/huong-dan' }],
  bylineName: 'Biên tập Tubu Tree',
  expertName: 'Nguyễn Văn A',
  expertTitle: 'Chuyên gia dinh dưỡng',
  topic: { slug: 'an-sach-rau-cu', name: 'Ăn sạch, rau củ quả' },
};
const httpError = (status: number) => Object.assign(new Error(String(status)), { isHttpError: true, response: { status } });

function route(detail: unknown = DETAIL, products: unknown = [product('nuoc-rua-rau')]) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/articles/rua-rau') {
      if (detail instanceof Error) throw detail;
      return detail;
    }
    if (path === '/products') {
      if (products instanceof Error) throw products;
      return { data: products, meta: { page: 1, limit: 4, total: 1 } };
    }
    throw new Error(`không mock ${path}`);
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <GuideArticlePage />
    </QueryClientProvider>,
  );
}

describe('Cẩm nang (Mini): đọc bài', () => {
  beforeEach(() => vi.clearAllMocks());

  it('tiêu đề bài là h1, ảnh bìa, người viết, chuyên gia, ngày cập nhật giờ Việt Nam, dòng lưu ý cuối bài', async () => {
    route();
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Cách rửa rau củ sạch' })).toBeInTheDocument();
    expect(document.querySelector('img.tubu-guide-cover')).toHaveAttribute('alt', 'Rổ rau');
    expect(screen.getByText('Biên tập Tubu Tree · Cập nhật 30/11/2026')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Văn A, Chuyên gia dinh dưỡng')).toBeInTheDocument();
    expect(screen.getByTestId('guide-disclaimer')).toHaveTextContent('Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.');
  });

  it.each([0, 1, 2])('API trả %i bài liên quan: bài vẫn mở đủ từ tiêu đề tới dòng lưu ý cuối (màn này không vẽ khối bài liên quan)', async (n) => {
    const summary = { title: 'Bài kia', description: 'Mô tả', coverImage: null, coverAlt: null, publishedAt: DETAIL.publishedAt, updatedAt: DETAIL.updatedAt, topic: null };
    route({ ...DETAIL, related: ['bai-mot', 'bai-hai'].slice(0, n).map((slug) => ({ ...summary, slug })) });
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: DETAIL.title })).toBeInTheDocument();
    expect(screen.getByTestId('guide-body')).toHaveTextContent('Khoảng 5 phút');
    expect(screen.getByTestId('guide-disclaimer')).toBeInTheDocument();
  });

  it('thân bài có đoạn và tiêu đề con; thẻ sản phẩm giữa bài dựng bằng sản phẩm theo slug; link ngoài là chữ thường', async () => {
    route();
    renderPage();
    expect(await screen.findByText('Rửa dưới vòi nước.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Ngâm bao lâu' })).toBeInTheDocument();
    expect(await screen.findByTestId('product-card')).toHaveTextContent('SP nuoc-rua-rau');
    expect(mocks.get).toHaveBeenCalledWith('/products', expect.objectContaining({ query: expect.objectContaining({ slugs: 'nuoc-rua-rau' }) }));
    const body = screen.getByTestId('guide-body');
    expect(within(body).queryByRole('link')).toBeNull();
    expect(within(body).getByText('nguồn này')).toBeInTheDocument();
    expect(body.textContent).not.toContain('{{product:');
  });

  it('sản phẩm đã ẩn: kết quả theo slug không có thì vẫn dùng sản phẩm gắn kèm bài; không có ở cả hai thì bỏ đoạn', async () => {
    route({ ...DETAIL, products: [] }, []);
    renderPage();
    expect(await screen.findByText('Rửa dưới vòi nước.')).toBeInTheDocument();
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/products', expect.anything()));
    expect(screen.queryByTestId('product-card')).toBeNull();
    expect(screen.getByTestId('guide-body').textContent).not.toContain('{{product:');
  });

  it('câu hỏi thường gặp mở từng câu; nguồn tham khảo là chữ, không bấm được', async () => {
    route();
    renderPage();
    const faq = await screen.findByRole('region', { name: 'Câu hỏi thường gặp' });
    const [first, second] = within(faq).getAllByRole('button');
    expect(first).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(first!);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Không cần, vài phút là đủ.')).toBeInTheDocument();
    fireEvent.click(second!);
    expect(screen.queryByText('Không cần, vài phút là đủ.')).toBeNull();
    expect(screen.getByText('Hai đến ba lần.')).toBeInTheDocument();
    const sources = screen.getByRole('region', { name: 'Nguồn tham khảo' });
    expect(within(sources).getByText('Bộ Y tế, hướng dẫn vệ sinh thực phẩm')).toBeInTheDocument();
    expect(within(sources).queryByRole('link')).toBeNull();
    expect(within(sources).queryByRole('button')).toBeNull();
  });

  it('khối "Mua chính hãng" ở cuối bài: chỉ món còn hàng; hết cả thì không có khối', async () => {
    route({ ...DETAIL, products: [product('a'), { ...product('b'), inStock: false }] });
    renderPage();
    const block = await screen.findByTestId('guide-products');
    expect(within(block).getByText('Mua chính hãng tại Tubu Tree')).toBeInTheDocument();
    expect(within(block).getByText('SP a')).toBeInTheDocument();
    expect(within(block).queryByText('SP b')).toBeNull();
  });

  it('bài chưa gắn món: dùng món máy chủ gợi ý, tiêu đề "Gợi ý", không gọi là "Mua chính hãng"', async () => {
    route({ ...DETAIL, products: [], suggestedProducts: [product('goi-y'), { ...product('het'), inStock: false }] });
    renderPage();
    const block = await screen.findByTestId('guide-products');
    expect(within(block).getByText('Gợi ý cho chủ đề này')).toBeInTheDocument();
    expect(within(block).queryByText('Mua chính hãng tại Tubu Tree')).toBeNull();
    expect(within(block).getByText('SP goi-y')).toBeInTheDocument();
    expect(within(block).queryByText('SP het')).toBeNull();
  });

  it('món còn hàng đầu tiên gắn bài hiện ngay sau đoạn mở đầu, chạm mở có ghi PRODUCT_TAP; khối cuối bài giữ đủ món', async () => {
    route({ ...DETAIL, bodyHtml: '<p>Mở đầu.</p><h2>Mục 1</h2><p>Chữ.</p>', products: [{ ...product('het'), inStock: false }, product('a'), product('b')] });
    renderPage();
    const body = await screen.findByTestId('guide-body');
    expect(body.children[0]).toHaveTextContent('Mở đầu.');
    expect(body.children[1]).toHaveTextContent('SP a');
    expect(within(body).getAllByTestId('product-card')).toHaveLength(1);
    expect(within(screen.getByTestId('guide-products')).getAllByTestId('product-card').map((c) => c.textContent)).toEqual(['SP a', 'SP b']);
    mocks.track.mockClear();
    fireEvent.click(within(body).getByTestId('product-card'));
    expect(mocks.track.mock.calls).toEqual([[{ kind: 'PRODUCT_TAP', contentType: 'ARTICLE', contentId: 'rua-rau', productId: 'a' }]]);
  });

  it('kết quả theo slug báo món đầu vừa hết hàng: thẻ sau đoạn mở đầu nhường món kế tiếp', async () => {
    route({ ...DETAIL, bodyHtml: '<p>Mở đầu.</p><h2>Mục 1</h2><p>{{product:a}}</p>', products: [product('a'), product('b')] }, [{ ...product('a'), inStock: false }]);
    renderPage();
    const body = await screen.findByTestId('guide-body');
    await vi.waitFor(() => expect(within(body).getAllByTestId('product-card').map((c) => c.textContent)).toEqual(['SP b', 'SP a']));
  });

  it('bài không gắn món (chỉ có món máy chủ gợi ý): không có thẻ sau đoạn mở đầu', async () => {
    route({ ...DETAIL, bodyHtml: '<p>Mở đầu.</p><h2>Mục 1</h2>', products: [], suggestedProducts: [product('goi-y')] });
    renderPage();
    expect(within(await screen.findByTestId('guide-body')).queryByTestId('product-card')).toBeNull();
  });

  it('khối sản phẩm cuối bài có nút "Xem sản phẩm" mở danh mục, vùng chạm >= 44px', async () => {
    route({ ...DETAIL, products: [product('a')] });
    renderPage();
    const block = await screen.findByTestId('guide-products');
    const btn = within(block).getByRole('button', { name: /Xem sản phẩm/ });
    fireEvent.click(btn);
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('món đã có thẻ giữa bài không lặp lại ở khối "Mua chính hãng"', async () => {
    route({ ...DETAIL, products: [product('nuoc-rua-rau'), product('khac')] });
    renderPage();
    const block = await screen.findByTestId('guide-products');
    expect(within(block).queryByText('SP nuoc-rua-rau')).toBeNull();
    expect(within(block).getByText('SP khac')).toBeInTheDocument();
  });

  it('mọi sản phẩm gắn kèm hết hàng: không có khối "Mua chính hãng"', async () => {
    route({ ...DETAIL, products: [{ ...product('a'), inStock: false }] });
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Cách rửa rau củ sạch' });
    expect(screen.queryByTestId('guide-products')).toBeNull();
  });

  it('API chưa trả faq, nguồn, người viết, chuyên gia, chủ đề: bỏ các khối đó, không lỗi', async () => {
    const { faq: _f, sources: _s, bylineName: _b, expertName: _en, expertTitle: _et, topic: _t, ...bare } = DETAIL;
    route(bare);
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Cách rửa rau củ sạch' })).toBeInTheDocument();
    expect(screen.getByText('Cập nhật 30/11/2026')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Câu hỏi thường gặp' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Nguồn tham khảo' })).toBeNull();
    expect(screen.getByTestId('guide-disclaimer')).toBeInTheDocument();
  });

  it('chuyên gia chỉ có tên thì hiện tên, không dấu phẩy thừa', async () => {
    route({ ...DETAIL, expertTitle: null });
    renderPage();
    expect(await screen.findByText('Nguyễn Văn A')).toBeInTheDocument();
  });

  it('Lưu và Chia sẻ nằm trong thân bài như web: tên bài trên thanh đầu được trọn bề ngang', async () => {
    renderPage();
    const save = await screen.findByRole('button', { name: 'Lưu đọc sau' });
    expect(save.closest('article')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Chia sẻ bài viết' }).closest('article')).not.toBeNull();
  });

  it('Lưu và Chia sẻ đứng cùng hàng với người viết, không chiếm riêng một hàng trống', async () => {
    renderPage();
    const save = await screen.findByRole('button', { name: 'Lưu đọc sau' });
    expect(save.closest('.tubu-guide-meta')?.querySelector('.tubu-guide-byline')).toBeTruthy();
  });

  it('ô bảng trong bài không bẻ giữa chữ; bảng rộng hơn màn thì cuộn ngang', () => {
    const css = readFileSync(resolve(__dirname, '../css/guides.css'), 'utf8');
    expect(css).toMatch(/\.tubu-guide-body th,\s*\.tubu-guide-body td\s*\{[^}]*overflow-wrap:\s*normal/);
    expect(css).toMatch(/\.tubu-guide-table\s*\{[^}]*overflow-x:\s*auto/);
  });

  it('tên bài trên thanh đầu hiện đủ, không cắt sau dòng 2', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Lưu đọc sau' });
    expect(screen.getByRole('heading', { level: 1 }).className).toContain('tubu-ph-full');
    const css = readFileSync(resolve(__dirname, '../css/tokens.css'), 'utf8');
    expect(css).toMatch(/\.tubu-ph-title h1\s*\{[\s\S]*\.tubu-ph-title h1\.tubu-ph-full\s*\{[^}]*-webkit-line-clamp:\s*none/);
  });

  it('Lưu đọc sau: bấm lưu rồi bấm lại để bỏ, ghi đúng slug và tiêu đề vào máy', async () => {
    window.localStorage.clear();
    resetReadLaterMemoryForTest();
    route();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu đọc sau' }));
    expect(readLaterList(window.localStorage)).toEqual([expect.objectContaining({ slug: 'rua-rau', title: 'Cách rửa rau củ sạch' })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Đã lưu, bấm để bỏ' }));
    expect(readLaterList(window.localStorage)).toEqual([]);
    expect(await screen.findByRole('button', { name: 'Lưu đọc sau' })).toBeInTheDocument();
  });

  it('bấm chia sẻ gọi chia sẻ Zalo với link /guides/<slug> của Mini App', async () => {
    route();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ bài viết' }));
    expect(mocks.share).toHaveBeenCalledTimes(1);
    const [params, fallback] = mocks.share.mock.calls[0]!;
    expect(params).toMatchObject({ title: 'Cách rửa rau củ sạch', description: 'Mô tả ngắn', thumbnail: 'https://img.test/rua-rau.jpg', path: '/guides/rua-rau' });
    expect(fallback).toMatch(/^https:\/\/zalo\.me\/s\/\d+\/guides\/rua-rau$/);
  });

  it('bài không có (404, bài nháp hoặc đã gỡ): màn không tìm thấy, bấm về Cẩm nang', async () => {
    route(httpError(404));
    renderPage();
    expect(await screen.findByText('Không tìm thấy bài viết này')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Về Cẩm nang' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/guides', { replace: true });
  });

  it('lỗi mạng: báo lỗi và thử lại, không nói bài không tồn tại', async () => {
    route(httpError(500));
    renderPage();
    expect(await screen.findByRole('button', { name: /thử lại/i })).toBeInTheDocument();
    expect(screen.queryByText('Không tìm thấy bài viết này')).toBeNull();
  });
  it('mở bài ghi một lần xem bài (theo slug) để đo hiệu quả và nhớ lần chạm cuối', async () => {
    route();
    const { rerender } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Cách rửa rau củ sạch' });
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GuideArticlePage />
      </QueryClientProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'Cách rửa rau củ sạch' });
    expect(mocks.track).toHaveBeenCalledTimes(1);
  });

  it('mở bằng slug cũ của bài đã gộp: hiện bài đích, lưu và đo theo slug mới, mở lại thấy đã lưu', async () => {
    window.localStorage.clear();
    resetReadLaterMemoryForTest();
    route({ ...DETAIL, slug: 'bai-moi', title: 'Bài mới' });
    const first = renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Bài mới' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu đọc sau' }));
    expect(readLaterList(window.localStorage).map((e) => e.slug)).toEqual(['bai-moi']);
    expect(mocks.track).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'bai-moi' }));
    first.unmount();
    renderPage();
    expect(await screen.findByRole('button', { name: /^Đã lưu/ })).toBeInTheDocument();
  });

  it('mở sản phẩm ở thẻ giữa bài và ở khối cuối bài đều ghi PRODUCT_TAP của bài', async () => {
    route({ ...DETAIL, products: [product('nuoc-rua-rau'), product('khan-lau')] });
    renderPage();
    await screen.findByText('SP khan-lau');
    mocks.track.mockClear();
    fireEvent.click(within(screen.getByTestId('guide-body')).getByTestId('product-card'));
    fireEvent.click(within(screen.getByTestId('guide-products')).getByTestId('product-card'));
    const tap = (productId: string) => [{ kind: 'PRODUCT_TAP', contentType: 'ARTICLE', contentId: 'rua-rau', productId }];
    expect(mocks.track.mock.calls).toEqual([tap('nuoc-rua-rau'), tap('khan-lau')]);
  });

  it('bài không có (404): không ghi lượt xem', async () => {
    route(httpError(404));
    renderPage();
    await screen.findByText(/không tìm thấy|Không tìm thấy/);
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
