// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_BLOG_KEYWORDS } from '@tubutree/shared-types';
import { answerConfirm, byText, click, confirmDialog, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { unlabeledFields } from '@/test-utils/a11y';
import { ApiError } from '@/lib/client-api';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  submit: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  merge: vi.fn(),
  aiDraft: vi.fn(),
  aiSeo: vi.fn(),
  topics: vi.fn(),
  createTopic: vi.fn(),
  updateTopic: vi.fn(),
  bySlugs: vi.fn(),
  gate: vi.fn(),
  quality: vi.fn(),
  links: vi.fn(),
  cloudOn: vi.fn(),
  upload: vi.fn(),
  prepare: vi.fn(),
}));

vi.mock('./articles-api', async (orig) => ({
  ...(await orig<typeof import('./articles-api')>()),
  listAdminArticles: mocks.list,
  getAdminArticle: mocks.get,
  createArticle: mocks.create,
  updateArticle: mocks.update,
  submitArticle: mocks.submit,
  publishArticle: mocks.publish,
  unpublishArticle: mocks.unpublish,
  mergeArticle: mocks.merge,
  aiDraftArticle: mocks.aiDraft,
  aiSeoDraftArticle: mocks.aiSeo,
  listArticleLinkSuggestions: mocks.links,
  listAdminTopics: mocks.topics,
  createTopic: mocks.createTopic,
  updateTopic: mocks.updateTopic,
  getQualityGate: mocks.gate,
  checkArticleQuality: mocks.quality,
}));
vi.mock('./article-autopilot-card', () => ({ ArticleAutopilotCard: () => <div data-testid="autopilot" /> }));
vi.mock('@tubutree/app-core/api/catalog', async (orig) => ({ ...(await orig<typeof import('@tubutree/app-core/api/catalog')>()), fetchProductsBySlugs: mocks.bySlugs }));
vi.mock('@/components/articles/article-body', async (orig) => ({
  ...(await orig<typeof import('@/components/articles/article-body')>()),
  ArticleBody: ({ html, products }: { html: string; products?: ReadonlyMap<string, unknown> }) => <div data-testid="preview">{`${html}|${[...(products?.keys() ?? [])].join(',')}`}</div>,
}));
vi.mock('@/components/account/cloudinary-upload', () => ({ isCloudinaryConfigured: mocks.cloudOn, uploadToCloudinary: mocks.upload }));
vi.mock('@/components/account/prepare-for-cloudinary', async (orig) => ({
  ...(await orig<typeof import('@/components/account/prepare-for-cloudinary')>()),
  prepareArticleCover: mocks.prepare,
}));
vi.mock('@/components/articles/article-products-rail', () => ({
  ArticleProductsRail: ({ items }: { items: readonly { slug: string }[] }) => <div data-testid="preview-rail">{items.map((p) => p.slug).join(',')}</div>,
}));
vi.mock('./product-picker', () => ({
  ProductPicker: ({ onPickHit, label }: { onPickHit?: (h: unknown) => void; label: string }) => (
    <button type="button" onClick={() => onPickHit?.({ id: 'p1', name: 'Kem chống nắng', slug: 'kem-chong-nang', isActive: true, brand: null, thumbnail: null, variations: [] })}>
      {`Chọn: ${label}`}
    </button>
  ),
}));

import { ArticlesCard, type ArticleBoard } from './articles-card';

const LOADED_AT = '2026-11-20T01:00:00.000Z';
const SAVED_AT = '2026-11-21T08:30:00.000Z';
const TOPIC = { id: 't1', slug: 'me-va-be', name: 'Mẹ và bé', intro: 'Chăm bé.', coverImage: null, articleCount: 2, sortOrder: 0, isActive: true };
const row = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: `bai-${id}`,
  title: `Bài ${id}`,
  status,
  topicId: 't1',
  publishedAt: status === 'PUBLISHED' ? '2026-11-20T01:00:00.000Z' : null,
  contentUpdatedAt: '2026-11-20T01:00:00.000Z',
  updatedAt: '2026-11-20T01:00:00.000Z',
  coverImage: 'https://cdn.example.com/c.jpg',
  ...over,
});
const full = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  ...row(id, status),
  description: 'Mô tả ngắn của bài.',
  coverAlt: 'Tuýp kem chống nắng trên khăn',
  bodyHtml: '<p>Nội dung bài.</p>',
  focusKeyword: 'kem chống nắng cho bé',
  faq: [{ q: 'Dùng thế nào?', a: 'Thoa mỏng.' }],
  sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn' }],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: status === 'PUBLISHED' ? '2026-11-20T02:00:00.000Z' : null,
  warnAck: [],
  productIds: ['p1'],
  products: [{ id: 'p1', name: 'Kem chống nắng', slug: 'kem-chong-nang', onSale: true }],
  ...over,
});

const QUALITY_OK = { block: [], warn: [], stats: { words: 812, internalLinks: 3, images: 2, sources: 1, similarity: 0.04, similarSlug: 'bai-khac' } };

let mounted: Rendered | null = null;
const mount = async (role: 'ADMIN' | 'STAFF' = 'ADMIN', board: ArticleBoard = 'articles') => {
  mounted = render(<ArticlesCard role={role} board={board} />);
  await flush(6);
  return mounted.container;
};
const field = (c: HTMLElement, label: string) => c.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
const btn = (c: HTMLElement, text: string) => byText(c, 'button', text) as HTMLButtonElement | null;
const labelled = (c: HTMLElement, label: string) => {
  const l = Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.includes(label));
  return l?.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select') ?? null;
};
const openArticle = async (c: HTMLElement, title: string) => {
  const li = Array.from(c.querySelectorAll('li')).find((x) => x.textContent?.includes(title))!;
  click(byText(li, 'button', 'Sửa'));
  await flush(6);
};

const BRIEF = {
  question: 'Bé mấy tháng dùng được kem chống nắng?',
  type: 'QUICK',
  sources: [
    { label: 'Bộ Y tế', url: 'https://moh.gov.vn/a', note: 'Bé dưới 6 tháng nên tránh nắng.' },
    { label: 'WHO', url: 'https://who.int/b', note: null },
  ],
  ownFacts: [{ kind: 'STAFF', detail: 'Nhân viên gợi ý thử ở cổ tay trước.', imageUrl: null }],
};
const BRIEF_SOURCES = BRIEF.sources.map(({ label, url }) => ({ label, url }));
const fillBrief = (c: HTMLElement) => {
  typeInto(labelled(c, 'Câu hỏi khách hỏi thật'), ` ${BRIEF.question} `);
  click(btn(c, 'Trả lời nhanh'));
  BRIEF.sources.forEach((s, i) => {
    typeInto(field(c, `Phiếu: tên nguồn ${i + 1}`), s.label);
    typeInto(field(c, `Phiếu: link nguồn ${i + 1}`), s.url);
    if (s.note) typeInto(field(c, `Phiếu: ý chính nguồn ${i + 1}`), s.note);
  });
  selectValue(field(c, 'Phiếu: loại thông tin 1') as HTMLSelectElement, 'STAFF');
  typeInto(field(c, 'Phiếu: thông tin riêng 1'), BRIEF.ownFacts[0]!.detail);
};
/** Form bài mới đã đủ từ khoá, chủ đề, sản phẩm và đang mở phiếu. */
const openBrief = async (c: HTMLElement) => {
  typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
  selectValue(labelled(c, 'Chủ đề') as HTMLSelectElement, 't1');
  click(btn(c, 'Chọn: Thêm sản phẩm'));
  await flush(1);
  click(btn(c, 'AI soạn nháp'));
  await flush(1);
};

beforeEach(() => {
  mocks.list.mockReset().mockResolvedValue([row('a', 'DRAFT'), row('b', 'IN_REVIEW'), row('c', 'PUBLISHED')]);
  mocks.get.mockReset().mockImplementation(async (id: string) => full(id, id === 'b' ? 'IN_REVIEW' : id === 'c' ? 'PUBLISHED' : 'DRAFT'));
  mocks.create.mockReset().mockImplementation(async () => full('n1', 'DRAFT'));
  mocks.update.mockReset().mockImplementation(async (id: string) => full(id, id === 'c' ? 'PUBLISHED' : id === 'b' ? 'IN_REVIEW' : 'DRAFT', { updatedAt: SAVED_AT }));
  mocks.submit.mockReset().mockImplementation(async (id: string) => full(id, 'IN_REVIEW'));
  mocks.publish.mockReset().mockImplementation(async (id: string) => full(id, 'PUBLISHED', { warnAck: [] }));
  mocks.unpublish.mockReset().mockImplementation(async (id: string) => full(id, 'DRAFT'));
  mocks.aiDraft.mockReset().mockResolvedValue({
    title: 'Chọn kem chống nắng cho bé',
    description: 'Cách chọn kem chống nắng cho bé.',
    bodyHtml: '<p>Bài do AI soạn.</p>',
    faq: [{ q: 'Có cần thoa lại không?', a: 'Có, sau 2 giờ.' }],
    sources: BRIEF_SOURCES,
    slug: 'chon-kem-chong-nang-cho-be',
    claims: { block: [], warn: [] },
    legacyOverlap: [],
  });
  mocks.aiSeo.mockReset().mockResolvedValue({
    article: full('s1', 'DRAFT', { title: 'Cách rửa bình sữa cho bé', focusKeyword: 'rửa bình sữa', coverImage: null }),
    outline: ['Rửa ngay sau cữ bú', 'Phơi khô'],
    claims: { block: [], warn: [] },
    legacyOverlap: [],
  });
  mocks.topics.mockReset().mockResolvedValue([TOPIC, { ...TOPIC, id: 't2', slug: 'gia-dinh', name: 'Gia đình', isActive: false }]);
  mocks.createTopic.mockReset().mockResolvedValue(TOPIC);
  mocks.updateTopic.mockReset().mockResolvedValue(TOPIC);
  mocks.bySlugs.mockReset().mockResolvedValue([]);
  mocks.gate.mockReset().mockResolvedValue({ enabled: false });
  mocks.quality.mockReset().mockResolvedValue(QUALITY_OK);
  mocks.cloudOn.mockReset().mockReturnValue(true);
  mocks.upload.mockReset().mockResolvedValue('https://res.cloudinary.com/tubu/moi.jpg');
  mocks.prepare.mockReset().mockImplementation(async (f: File) => f);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = '';
});

describe('ArticlesCard: dòng địa chỉ và ngày trong danh sách', () => {
  it('ngày giờ đi liền một cụm, không ngắt giữa số ở điện thoại', async () => {
    mocks.list.mockResolvedValue([row('p', 'PUBLISHED')]);
    const c = await mount();
    const line = Array.from(c.querySelectorAll('li p')).find((p) => p.textContent?.includes('/cam-nang/bai-p'))!;
    expect(line.className).not.toContain('break-all');
    expect(Array.from(line.querySelectorAll('.whitespace-nowrap')).map((s) => s.textContent)).toEqual(['sửa 08:00 20/11/2026', 'đăng 08:00 20/11/2026']);
  });
});

describe('ArticlesCard: không mất chữ đang soạn', () => {
  const editTitle = async (c: HTMLElement) => {
    await openArticle(c, 'a');
    typeInto(labelled(c, 'Tiêu đề') as HTMLInputElement, 'Tiêu đề vừa sửa');
    await flush();
  };
  const back = async (c: HTMLElement) => {
    click(btn(c, '← Về danh sách'));
    await flush();
  };

  it('sửa dở mà bấm "Về danh sách": hỏi trước; Tiếp tục sửa giữ nguyên chữ, Bỏ thay đổi mới về danh sách', async () => {
    const c = await mount();
    await editTitle(c);
    await back(c);
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(false);
    await flush();
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Tiêu đề vừa sửa');
    await back(c);
    answerConfirm(true);
    await flush();
    expect(btn(c, 'Viết bài mới')).not.toBeNull();
  });

  it('chưa sửa gì hoặc vừa lưu xong thì về danh sách ngay, không hỏi', async () => {
    const c = await mount();
    await openArticle(c, 'a');
    await back(c);
    expect(btn(c, 'Viết bài mới')).not.toBeNull();
    await editTitle(c);
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    await back(c);
    expect(confirmDialog()).toBeNull();
    expect(btn(c, 'Viết bài mới')).not.toBeNull();
  });

  it('gõ tiếp trong lúc đang lưu thì phần gõ thêm vẫn tính là chưa lưu', async () => {
    let finish: (v: unknown) => void = () => undefined;
    mocks.update.mockImplementation(() => new Promise((r) => { finish = r; }));
    const c = await mount();
    await editTitle(c);
    click(btn(c, 'Lưu nháp'));
    await flush();
    typeInto(labelled(c, 'Tiêu đề') as HTMLInputElement, 'Tiêu đề gõ thêm');
    await flush();
    finish(full('a', 'DRAFT', { updatedAt: SAVED_AT }));
    await flush(6);
    await back(c);
    expect(confirmDialog()).not.toBeNull();
  });

  it('bài mới đang lưu lần đầu thì khoá ô nhập: form được dựng lại theo bản đã lưu, chữ gõ thêm sẽ mất', async () => {
    mocks.create.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    click(btn(c, 'Viết bài mới'));
    await flush(4);
    typeInto(labelled(c, 'Tiêu đề') as HTMLInputElement, 'Bài mới');
    typeInto(labelled(c, 'Mô tả SEO') as HTMLInputElement, 'Mô tả bài mới.');
    await flush();
    expect(labelled(c, 'Tiêu đề')!.matches(':disabled')).toBe(false);
    click(btn(c, 'Lưu nháp'));
    await flush();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(labelled(c, 'Tiêu đề')!.matches(':disabled')).toBe(true);
  });

  it('sửa dở mà đóng hay tải lại trang thì trình duyệt hỏi; chưa sửa thì không', async () => {
    const leaveBlocked = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const c = await mount();
    await openArticle(c, 'a');
    expect(leaveBlocked()).toBe(false);
    typeInto(labelled(c, 'Tiêu đề') as HTMLInputElement, 'Tiêu đề vừa sửa');
    await flush();
    expect(leaveBlocked()).toBe(true);
  });
});

describe('ArticlesCard: lọc bài chờ duyệt', () => {
  const titles = (c: HTMLElement) => [...c.querySelectorAll('section[aria-label="Danh sách bài"] li')].map((li) => li.querySelector('p')?.textContent);
  const mountReview = async () => {
    mounted = render(<ArticlesCard role="ADMIN" initialReviewOnly />);
    await flush(6);
    return mounted.container;
  };

  it('mở từ Hôm nay chỉ hiện bài chờ duyệt; bấm nút lọc để hiện đủ', async () => {
    const c = await mountReview();
    expect(titles(c)).toEqual(['Bài b']);
    expect(btn(c, 'Chờ duyệt (1)')?.getAttribute('aria-pressed')).toBe('true');
    click(btn(c, 'Chờ duyệt (1)'));
    await flush();
    expect(titles(c)).toEqual(['Bài a', 'Bài b', 'Bài c']);
  });

  it('đã duyệt hết thì nói rõ; bỏ lọc khi không có bài chờ thì nút lọc biến mất', async () => {
    mocks.list.mockResolvedValue([row('a', 'DRAFT')]);
    const c = await mountReview();
    expect(c.textContent).toContain('Không còn bài nào chờ duyệt.');
    click(btn(c, 'Chờ duyệt (0)'));
    await flush();
    expect(titles(c)).toEqual(['Bài a']);
    expect(btn(c, 'Chờ duyệt (0)')).toBeFalsy();
  });
});

describe('ArticlesCard: danh sách và hai bảng', () => {
  it('mỗi bài có nhãn trạng thái Nháp / Chờ duyệt / Đang đăng; bảng Chủ đề liệt kê chủ đề kèm bật/tắt', async () => {
    const c = await mount();
    const rows = Array.from(c.querySelectorAll('li')).map((li) => li.textContent ?? '');
    expect(rows[0]).toContain('Nháp');
    expect(rows[1]).toContain('Chờ duyệt');
    expect(rows[2]).toContain('Đang đăng');
    expect(c.querySelector('[aria-label="Chọn bảng Cẩm nang"]')).toBeNull();
    mounted!.unmount();
    const t = await mount('ADMIN', 'topics');
    expect(t.textContent).toContain('Mẹ và bé');
    expect(t.textContent).toContain('/cam-nang/chu-de/me-va-be · 2 bài đang đăng');
    expect(t.textContent).toContain('Đang tắt');
  });

  it('thêm chủ đề: tên tự sinh slug, lưu gửi đủ trường rồi quay về danh sách', async () => {
    const c = await mount('ADMIN', 'topics');
    click(btn(c, 'Thêm chủ đề'));
    await flush(2);
    typeInto(labelled(c, 'Tên chủ đề'), 'Quà Tết');
    typeInto(labelled(c, 'Đoạn mở đầu'), 'Gợi ý quà Tết xanh.');
    expect((labelled(c, 'Slug (đường dẫn)') as HTMLInputElement).value).toBe('qua-tet');
    click(btn(c, 'Lưu chủ đề'));
    await flush(6);
    expect(mocks.createTopic).toHaveBeenCalledWith({ slug: 'qua-tet', name: 'Quà Tết', intro: 'Gợi ý quà Tết xanh.', coverImage: null, sortOrder: 0, isActive: true, warnAck: [] });
    expect(c.querySelector('section[aria-label="Danh sách chủ đề"]')).not.toBeNull();
  });
});

describe('Chủ đề: chỉ quản trị viên thêm và sửa', () => {
  it('nhân viên xem được danh sách nhưng không có nút Thêm chủ đề / Sửa; có lời nói rõ', async () => {
    const c = await mount('STAFF', 'topics');
    expect(c.textContent).toContain('Mẹ và bé');
    expect(btn(c, 'Thêm chủ đề')).toBeNull();
    const li = Array.from(c.querySelectorAll('li')).find((x) => x.textContent?.includes('Mẹ và bé'))!;
    expect(byText(li, 'button', 'Sửa')).toBeNull();
    expect(c.textContent).toContain('Chỉ quản trị viên thêm và sửa chủ đề');
  });

  it('quản trị viên có nút Thêm chủ đề và Sửa', async () => {
    const c = await mount('ADMIN', 'topics');
    expect(btn(c, 'Thêm chủ đề')).not.toBeNull();
    const li = Array.from(c.querySelectorAll('li')).find((x) => x.textContent?.includes('Mẹ và bé'))!;
    expect(byText(li, 'button', 'Sửa')).not.toBeNull();
  });

  it('chữ CẢNH BÁO trong tên hay đoạn mở: phải tích xác nhận mới lưu, và gửi warnAck; câu CHẶN khoá nút Lưu', async () => {
    const c = await mount('ADMIN', 'topics');
    click(btn(c, 'Thêm chủ đề'));
    await flush(2);
    typeInto(labelled(c, 'Tên chủ đề'), 'Nước rửa tự nhiên');
    typeInto(labelled(c, 'Đoạn mở đầu'), 'Gợi ý cho cả nhà.');
    const box = c.querySelector<HTMLInputElement>('[data-testid="article-claims-warn"] input[type="checkbox"]')!;
    expect(btn(c, 'Lưu chủ đề')!.disabled).toBe(true);
    click(box);
    expect(btn(c, 'Lưu chủ đề')!.disabled).toBe(false);
    typeInto(labelled(c, 'Đoạn mở đầu'), 'Giúp điều trị mụn.');
    expect(c.querySelector('[data-testid="article-claims-block"]')!.textContent).toContain('Đoạn mở');
    expect(btn(c, 'Lưu chủ đề')!.disabled).toBe(true);
    typeInto(labelled(c, 'Đoạn mở đầu'), 'Gợi ý cho cả nhà.');
    click(btn(c, 'Lưu chủ đề'));
    await flush(6);
    expect(mocks.createTopic).toHaveBeenCalledWith(expect.objectContaining({ name: 'Nước rửa tự nhiên', warnAck: ['tự nhiên'] }));
  });
});

describe('ArticleEditor: bài mới', () => {
  const startNew = async () => {
    const c = await mount();
    click(btn(c, 'Viết bài mới'));
    await flush(4);
    return c;
  };

  it('lưu nháp gửi chủ đề, từ khoá, câu hỏi, nguồn, người viết mặc định và KHÔNG gửi status; dòng câu hỏi để trống bị bỏ', async () => {
    const c = await startNew();
    typeInto(labelled(c, 'Tiêu đề'), 'Chọn kem chống nắng cho bé');
    typeInto(labelled(c, 'Mô tả SEO'), 'Cách chọn kem chống nắng.');
    selectValue(labelled(c, 'Chủ đề'), 't1');
    typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
    click(btn(c, 'Thêm câu hỏi'));
    click(btn(c, 'Thêm câu hỏi'));
    typeInto(field(c, 'Câu hỏi 1'), 'Dùng thế nào?');
    typeInto(field(c, 'Trả lời 1'), 'Thoa mỏng.');
    click(btn(c, 'Thêm nguồn'));
    typeInto(field(c, 'Tên nguồn 1'), 'Bộ Y tế');
    typeInto(field(c, 'Link nguồn 1'), 'https://moh.gov.vn');
    click(btn(c, 'Chọn: Thêm sản phẩm'));
    await flush(1);
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const body = mocks.create.mock.calls[0]![0];
    expect(body).toEqual({
      slug: 'chon-kem-chong-nang-cho-be',
      title: 'Chọn kem chống nắng cho bé',
      description: 'Cách chọn kem chống nắng.',
      coverImage: null,
      coverAlt: null,
      bodyHtml: '',
      productIds: ['p1'],
      topicId: 't1',
      focusKeyword: 'kem chống nắng cho bé',
      faq: [{ q: 'Dùng thế nào?', a: 'Thoa mỏng.' }],
      sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn' }],
      bylineName: 'Biên tập Tubu Tree',
      expertName: null,
      expertTitle: null,
      noindex: false,
    });
    expect('status' in body).toBe(false);
  });

  it('câu hỏi thiếu trả lời hoặc nguồn không phải link http(s) thì chưa lưu được và có lời báo', async () => {
    const c = await startNew();
    typeInto(labelled(c, 'Tiêu đề'), 'Bài thử');
    typeInto(labelled(c, 'Mô tả SEO'), 'Mô tả.');
    click(btn(c, 'Thêm câu hỏi'));
    typeInto(field(c, 'Câu hỏi 1'), 'Chỉ có câu hỏi');
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('thiếu chữ hay link');
    typeInto(field(c, 'Trả lời 1'), 'Đã có trả lời');
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
    click(btn(c, 'Thêm nguồn'));
    typeInto(field(c, 'Tên nguồn 1'), 'Nguồn');
    typeInto(field(c, 'Link nguồn 1'), 'ftp://x.vn');
    expect(c.textContent).toContain('Link phải bắt đầu bằng http');
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(true);
  });

  it('từ khoá trùng bài blog cũ thì hiện cảnh báo vàng nhưng vẫn lưu được', async () => {
    const c = await startNew();
    typeInto(labelled(c, 'Tiêu đề'), 'Bài thử');
    typeInto(labelled(c, 'Mô tả SEO'), 'Mô tả.');
    typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
    expect(c.textContent).not.toContain('trùng bài blog cũ');
    typeInto(labelled(c, 'Từ khoá chính'), LEGACY_BLOG_KEYWORDS[0]!);
    expect(c.textContent).toContain('trùng bài blog cũ');
    expect(c.textContent).toContain(`"${LEGACY_BLOG_KEYWORDS[0]}"`);
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
  });

  it('"AI soạn nháp" tắt tới khi có từ khoá, chủ đề và 1–2 sản phẩm; bấm thì điền tiêu đề, mô tả, nội dung, câu hỏi và slug, chưa lưu gì', async () => {
    const c = await startNew();
    expect(btn(c, 'AI soạn nháp')!.disabled).toBe(true);
    expect(c.textContent).toContain('AI soạn nháp cần từ khoá chính, chủ đề và 1 đến 2 sản phẩm');
    typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
    selectValue(labelled(c, 'Chủ đề'), 't1');
    expect(btn(c, 'AI soạn nháp')!.disabled).toBe(true);
    click(btn(c, 'Chọn: Thêm sản phẩm'));
    await flush(1);
    expect(btn(c, 'AI soạn nháp')!.disabled).toBe(false);
    click(btn(c, 'AI soạn nháp'));
    await flush(1);
    fillBrief(c);
    click(btn(c, 'Soạn theo phiếu'));
    await flush(6);
    expect(mocks.aiDraft).toHaveBeenCalledWith({ focusKeyword: 'kem chống nắng cho bé', topicId: 't1', productIds: ['p1'], brief: BRIEF });
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Chọn kem chống nắng cho bé');
    expect((labelled(c, 'Slug (đường dẫn)') as HTMLInputElement).value).toBe('chon-kem-chong-nang-cho-be');
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Bài do AI soạn.</p>');
    expect((field(c, 'Câu hỏi 1') as HTMLInputElement).value).toBe('Có cần thoa lại không?');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(c.textContent).toContain('Chưa có gì được lưu');
  });

  it('bài đã có nội dung thì hỏi xác nhận trước khi AI ghi đè; huỷ thì không gọi AI', async () => {
    const c = await startNew();
    await openBrief(c);
    fillBrief(c);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Đã viết dở.</p>');
    click(btn(c, 'Soạn theo phiếu'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Soạn lại bằng AI?');
    expect(confirmDialog()?.textContent).toContain('nguồn tham khảo');
    answerConfirm(false);
    await flush(2);
    expect(mocks.aiDraft).not.toHaveBeenCalled();
    click(btn(c, 'Soạn theo phiếu'));
    await flush(2);
    answerConfirm(true);
    await flush(6);
    expect(mocks.aiDraft).toHaveBeenCalledTimes(1);
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Bài do AI soạn.</p>');
  });

  it('AI lỗi thì hiện lời báo và không đổi nội dung đang soạn', async () => {
    mocks.aiDraft.mockRejectedValue(new Error('boom'));
    const c = await startNew();
    await openBrief(c);
    fillBrief(c);
    click(btn(c, 'Soạn theo phiếu'));
    await flush(6);
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('');
    expect((labelled(c, 'Câu hỏi khách hỏi thật') as HTMLInputElement).value).toContain(BRIEF.question);
  });

  it('phiếu thiếu mục nào thì nói mục đó và khoá nút; ảnh tự chụp đòi link https', async () => {
    const c = await startNew();
    await openBrief(c);
    const problem = () => c.querySelector('[data-testid="brief-problem"]')?.textContent ?? '';
    expect(btn(c, 'Soạn theo phiếu')!.disabled).toBe(true);
    expect(problem()).toContain('câu hỏi');
    fillBrief(c);
    expect(problem()).toBe('');
    expect(btn(c, 'Soạn theo phiếu')!.disabled).toBe(false);
    typeInto(field(c, 'Phiếu: thông tin riêng 1'), ' ');
    expect(problem()).toContain('thông tin riêng');
    typeInto(field(c, 'Phiếu: thông tin riêng 1'), 'Ảnh vỉ kem.');
    selectValue(field(c, 'Phiếu: loại thông tin 1') as HTMLSelectElement, 'PHOTO');
    expect(problem()).toContain('ảnh');
    typeInto(field(c, 'Phiếu: link ảnh 1'), 'https://cdn.example.com/a.jpg');
    expect(btn(c, 'Soạn theo phiếu')!.disabled).toBe(false);
    typeInto(field(c, 'Phiếu: tên nguồn 2'), '');
    typeInto(field(c, 'Phiếu: link nguồn 2'), '');
    expect(problem()).toContain('nguồn');
    expect(unlabeledFields(c)).toEqual([]);
  });

  it('AI xong: nguồn trong phiếu nằm sẵn ở ô nguồn của bài; còn [CẦN KIỂM] thì báo số chỗ và khoá Đăng tới khi sửa hết', async () => {
    mocks.aiDraft.mockResolvedValue({
      title: 'Chọn kem chống nắng cho bé',
      description: 'Cách chọn kem.',
      bodyHtml: '<p>Bé nên tránh nắng trưa. Kem chịu nước 80 phút. [CẦN KIỂM]</p>',
      faq: [],
      sources: BRIEF_SOURCES,
      slug: 'chon-kem-chong-nang-cho-be',
      claims: { block: [{ field: 'body', sentence: 'Kem chịu nước 80 phút. [CẦN KIỂM]', reason: 'unverified' }], warn: [] },
      legacyOverlap: [],
    });
    const c = await startNew();
    await openBrief(c);
    fillBrief(c);
    typeInto(labelled(c, 'Link ảnh bìa'), 'https://cdn.example.com/c.jpg');
    typeInto(labelled(c, 'Chữ thay thế ảnh'), 'Tuýp kem trên khăn');
    click(btn(c, 'Soạn theo phiếu'));
    await flush(6);
    expect((field(c, 'Tên nguồn 1') as HTMLInputElement).value).toBe('Bộ Y tế');
    expect((field(c, 'Link nguồn 2') as HTMLInputElement).value).toBe('https://who.int/b');
    expect(c.textContent).toContain('Còn 1 chỗ [CẦN KIỂM]');
    expect(c.querySelector('[data-testid="article-claims-unverified"]')!.textContent).toContain('Kem chịu nước 80 phút');
    expect(c.querySelector('[data-testid="article-claims-block"]')).toBeNull();
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Bé nên tránh nắng trưa.</p>');
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
  });

  it('bài đã có nguồn thì phiếu điền sẵn nguồn đó; phiếu bỏ bớt nguồn của bài thì hỏi trước khi thay', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'AI soạn nháp'));
    await flush(1);
    expect((field(c, 'Phiếu: tên nguồn 1') as HTMLInputElement).value).toBe('Bộ Y tế');
    expect((field(c, 'Phiếu: link nguồn 1') as HTMLInputElement).value).toBe('https://moh.gov.vn');
    typeInto(field(c, 'Nội dung (HTML)'), '');
    fillBrief(c);
    click(btn(c, 'Soạn theo phiếu'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Soạn lại bằng AI?');
    answerConfirm(false);
    await flush(2);
    expect(mocks.aiDraft).not.toHaveBeenCalled();
  });

  it('mọi ô gõ và chọn đều có nhãn đọc được', async () => {
    const c = await startNew();
    click(btn(c, 'Thêm câu hỏi'));
    click(btn(c, 'Thêm nguồn'));
    expect(unlabeledFields(c)).toEqual([]);
  });
});

describe('ArticleEditor: vùng báo chữ và duyệt đăng', () => {
  const BLOCK_BODY = '<p>Sản phẩm giúp điều trị mụn nhanh.</p>';
  const WARN_BODY = '<p>Công thức tự nhiên cho cả nhà.</p>';

  it('quản trị viên: câu CHẶN hiện đỏ và khoá nút Đăng; sửa hết thì mở khoá', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(field(c, 'Nội dung (HTML)'), BLOCK_BODY);
    const block = c.querySelector('[data-testid="article-claims-block"]');
    expect(block?.textContent).toContain('Nội dung');
    expect(block?.textContent).toContain('điều trị mụn');
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('Còn câu bị chặn');
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Thoa mỏng lên da mỗi sáng.</p>');
    expect(c.querySelector('[data-testid="article-claims-block"]')).toBeNull();
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
  });

  it('chữ CẢNH BÁO: mỗi từ một ô tích, chưa tích thì chưa đăng, tích rồi đăng gửi đúng warnAck sau khi lưu nội dung', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(field(c, 'Nội dung (HTML)'), WARN_BODY);
    const boxes = c.querySelectorAll<HTMLInputElement>('[data-testid="article-claims-warn"] input[type="checkbox"]');
    expect(boxes).toHaveLength(1);
    expect(c.querySelector('[data-testid="article-claims-warn"]')!.textContent).toContain('tự nhiên');
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('chưa tích xác nhận');
    click(boxes[0]!);
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
    click(btn(c, 'Đăng'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledWith('a', ['tự nhiên'], SAVED_AT);
    expect(mocks.update.mock.invocationCallOrder[0]!).toBeLessThan(mocks.publish.mock.invocationCallOrder[0]!);
    expect(c.textContent).toContain('Đã đăng. Bài hiện trên web sau tối đa 10 phút.');
  });

  it('thiếu ảnh bìa, chủ đề hay sản phẩm thì nêu rõ còn thiếu gì và khoá nút Đăng', async () => {
    mocks.get.mockResolvedValue(full('a', 'DRAFT', { coverImage: null, topicId: null, productIds: [], products: [] }));
    const c = await mount();
    await openArticle(c, 'Bài a');
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('ảnh bìa, chủ đề, sản phẩm gắn kèm');
  });

  it('đăng không được thì nội dung vẫn đã lưu và lời của máy chủ hiện ra', async () => {
    mocks.publish.mockRejectedValue(new Error('boom'));
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Đăng'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Đã lưu nội dung nhưng chưa đăng được.');
  });

  it('nhân viên: nháp có "Gửi duyệt" (lưu rồi gửi), không có Đăng / Gỡ; câu CHẶN khoá nút gửi', async () => {
    const c = await mount('STAFF');
    await openArticle(c, 'Bài a');
    expect(btn(c, 'Đăng')).toBeNull();
    expect(btn(c, 'Gỡ bài')).toBeNull();
    typeInto(field(c, 'Nội dung (HTML)'), BLOCK_BODY);
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-claims-warn"] input')).toBeNull();
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Thoa mỏng.</p>');
    click(btn(c, 'Gửi duyệt'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.submit).toHaveBeenCalledWith('a');
    expect(c.textContent).toContain('Đã gửi duyệt.');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('nhân viên: từ cảnh báo chỉ để xem, không có ô tích', async () => {
    const c = await mount('STAFF');
    await openArticle(c, 'Bài a');
    typeInto(field(c, 'Nội dung (HTML)'), WARN_BODY);
    expect(c.querySelector('[data-testid="article-claims-warn"]')!.textContent).toContain('tự nhiên');
    expect(c.querySelector('[data-testid="article-claims-warn"] input')).toBeNull();
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(false);
  });

  it('nhân viên: bài chờ duyệt chỉ lưu được; bài đã đăng thì khoá cả form và nói nhờ quản trị viên', async () => {
    const c = await mount('STAFF');
    await openArticle(c, 'Bài b');
    expect(btn(c, 'Gửi duyệt')).toBeNull();
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('chờ quản trị viên duyệt');
    expect(btn(c, 'Lưu')!.disabled).toBe(false);
    click(btn(c, '← Về danh sách'));
    await flush(3);
    await openArticle(c, 'Bài c');
    expect(c.querySelector('fieldset')!.disabled).toBe(true);
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('chỉ quản trị viên sửa được');
  });

  it('quản trị viên: bài chờ duyệt có Đăng và "Trả về nháp"; trả về nháp phải xác nhận rồi gọi gỡ', async () => {
    const c = await mount();
    await openArticle(c, 'Bài b');
    expect(btn(c, 'Đăng')).not.toBeNull();
    click(btn(c, 'Trả về nháp'));
    await flush(2);
    answerConfirm(true);
    await flush(6);
    expect(mocks.unpublish).toHaveBeenCalledWith('b');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('quản trị viên: bài đang đăng có "Gỡ bài" (hỏi xác nhận, không có nút Đăng) và hiện giờ đã duyệt', async () => {
    const c = await mount();
    await openArticle(c, 'Bài c');
    expect(btn(c, 'Đăng')).toBeNull();
    expect(c.textContent).toContain('Đã duyệt lúc');
    click(btn(c, 'Gỡ bài'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Gỡ bài về nháp?');
    answerConfirm(false);
    await flush(2);
    expect(mocks.unpublish).not.toHaveBeenCalled();
    click(btn(c, 'Gỡ bài'));
    await flush(2);
    answerConfirm(true);
    await flush(6);
    expect(mocks.unpublish).toHaveBeenCalledWith('c');
    expect(c.textContent).toContain('Đã gỡ về nháp.');
  });

  describe('hẹn giờ đăng', () => {
    const AT = '2099-01-05T00:00:00.000Z';
    const pending = (id: string, over: Record<string, unknown> = {}) => full(id, 'PUBLISHED', { scheduledAt: AT, publishedAt: AT, contentUpdatedAt: AT, ...over });
    const pickDay = async (c: HTMLElement, vn: string) => {
      typeInto(field(c, 'Hẹn giờ đăng: ngày'), vn);
      await flush(2);
    };

    it('chọn ngày giờ thì nút Đăng thành "Hẹn giờ đăng": lưu nội dung rồi gửi mốc theo giờ VN', async () => {
      mocks.publish.mockImplementation(async (id: string) => pending(id));
      const c = await mount();
      await openArticle(c, 'Bài b');
      await pickDay(c, '05/01/2099');
      selectValue(field(c, 'Hẹn giờ đăng: giờ'), '07');
      await flush(2);
      expect(btn(c, 'Đăng')).toBeNull();
      click(btn(c, 'Hẹn giờ đăng'));
      await flush(6);
      expect(mocks.update).toHaveBeenCalled();
      expect(mocks.publish).toHaveBeenCalledWith('b', [], SAVED_AT, AT);
      expect(c.textContent).toContain('Đã hẹn đăng lúc 07:00 05/01/2099');
    });

    it('ngày gõ dở hoặc đã qua thì khoá nút, không lỡ đăng ngay', async () => {
      const c = await mount();
      await openArticle(c, 'Bài b');
      await pickDay(c, '05/01');
      expect(btn(c, 'Đăng')!.disabled).toBe(true);
      await pickDay(c, '05/01/2020');
      expect(btn(c, 'Hẹn giờ đăng')!.disabled).toBe(true);
      expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('Giờ hẹn đã qua');
    });

    it('bài đang hẹn: nhãn Hẹn giờ, có Huỷ hẹn, không có Xem trên web; lưu làm bài về chờ duyệt thì nói rõ', async () => {
      mocks.get.mockImplementation(async (id: string) => pending(id));
      mocks.update.mockImplementation(async (id: string) => full(id, 'IN_REVIEW', { scheduledAt: null, updatedAt: SAVED_AT }));
      const c = await mount();
      await openArticle(c, 'Bài c');
      expect(btn(c, 'Huỷ hẹn')).not.toBeNull();
      expect(byText(c, 'a', 'Xem trên web')).toBeNull();
      expect((field(c, 'Hẹn giờ đăng: ngày') as HTMLInputElement).value).toBe('05/01/2099');
      click(btn(c, 'Lưu thay đổi'));
      await flush(6);
      expect(mocks.publish).not.toHaveBeenCalled();
      expect(c.textContent).toContain('Bài về Chờ duyệt');
    });

    it('bài đang hẹn mà xoá ngày thì khoá nút: muốn đăng ngay phải huỷ hẹn trước', async () => {
      mocks.get.mockImplementation(async (id: string) => pending(id));
      const c = await mount();
      await openArticle(c, 'Bài c');
      await pickDay(c, '');
      expect(btn(c, 'Hẹn giờ đăng')!.disabled).toBe(true);
    });

    it('bài mới: đặt giờ rồi Lưu nháp thì giờ vẫn còn trong ô, nút không quay về "Đăng"', async () => {
      const c = await mount();
      click(btn(c, 'Viết bài mới'));
      await flush(4);
      typeInto(labelled(c, 'Tiêu đề'), 'Bài mới');
      typeInto(labelled(c, 'Mô tả SEO'), 'Mô tả.');
      await pickDay(c, '05/01/2099');
      click(btn(c, 'Lưu nháp'));
      await flush(8);
      expect(mocks.create).toHaveBeenCalled();
      expect((field(c, 'Hẹn giờ đăng: ngày') as HTMLInputElement).value).toBe('05/01/2099');
      expect(btn(c, 'Đăng')).toBeNull();
      click(btn(c, '← Về danh sách'));
      await flush(3);
      await openArticle(c, 'Bài a');
      expect((field(c, 'Hẹn giờ đăng: ngày') as HTMLInputElement).value).toBe('');
    });

    it('409 rồi "Tải lại bài": giờ đã chọn vẫn còn', async () => {
      const c = await mount();
      await openArticle(c, 'Bài b');
      await pickDay(c, '05/01/2099');
      mocks.update.mockRejectedValueOnce(new ApiError('Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.', 409));
      click(btn(c, 'Hẹn giờ đăng'));
      await flush(6);
      click(btn(c, 'Tải lại bài'));
      await flush(6);
      expect((field(c, 'Hẹn giờ đăng: ngày') as HTMLInputElement).value).toBe('05/01/2099');
      expect(btn(c, 'Đăng')).toBeNull();
    });

    it('chọn giờ mà quên ngày: khoá nút Đăng và nói rõ, không đăng ngay', async () => {
      const c = await mount();
      await openArticle(c, 'Bài b');
      selectValue(field(c, 'Hẹn giờ đăng: giờ'), '07');
      await flush(2);
      expect(btn(c, 'Đăng')!.disabled).toBe(true);
      expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('chưa có ngày');
      selectValue(field(c, 'Hẹn giờ đăng: giờ'), '00');
      await flush(2);
      expect(btn(c, 'Đăng')!.disabled).toBe(false);
    });

    it('bấm Huỷ hẹn khi bài vừa tới giờ và đã hiện: không gỡ, báo bài đã lên', async () => {
      const soon = new Date(Date.now() + 60_000).toISOString();
      mocks.get.mockImplementation(async (id: string) => pending(id, { scheduledAt: soon, publishedAt: soon }));
      const c = await mount();
      await openArticle(c, 'Bài c');
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(soon) + 1000);
      click(btn(c, 'Huỷ hẹn'));
      await flush(2);
      answerConfirm(true);
      await flush(4);
      now.mockRestore();
      expect(mocks.unpublish).not.toHaveBeenCalled();
      expect(c.textContent).toContain('Bài đã tới giờ và đang hiện');
    });

    it('nhân viên không thấy ô hẹn giờ', async () => {
      const c = await mount('STAFF');
      await openArticle(c, 'Bài a');
      expect(field(c, 'Hẹn giờ đăng: ngày')).toBeNull();
    });

    it('danh sách: bài hẹn hiện mốc hẹn, không có link web; có bảng Lịch đăng', async () => {
      mocks.list.mockResolvedValue([row('h', 'PUBLISHED', { scheduledAt: AT, publishedAt: AT, contentUpdatedAt: AT })]);
      const c = await mount();
      const li = Array.from(c.querySelectorAll('li')).find((x) => x.textContent?.includes('Bài h'))!;
      expect(li.textContent).toContain('hẹn đăng 07:00 05/01/2099');
      expect(li.textContent).not.toContain('Đang đăng');
      expect(byText(li, 'a', 'Xem trên web')).toBeNull();
      mounted!.unmount();
      const schedule = await mount('ADMIN', 'schedule');
      expect(schedule.querySelectorAll('[data-day]')).toHaveLength(28);
      expect(schedule.querySelector('[data-testid="autopilot"]')).not.toBeNull();
    });
  });

  it('quản trị viên sửa bài đang đăng: từ cảnh báo đã xác nhận trước đó hiện sẵn dấu tích; Lưu gửi warnAck và phiên bản đã tải', async () => {
    mocks.get.mockImplementation(async () => full('c', 'PUBLISHED', { bodyHtml: '<p>Công thức tự nhiên.</p>', warnAck: ['tự nhiên'] }));
    const c = await mount();
    await openArticle(c, 'Bài c');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    const box = c.querySelector<HTMLInputElement>('[data-testid="article-claims-warn"] input')!;
    expect(box.checked).toBe(true);
    click(btn(c, 'Lưu thay đổi'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledWith('c', expect.objectContaining({ title: 'Bài c' }), { expectedUpdatedAt: LOADED_AT, warnAck: ['tự nhiên'] });
  });

  it('quản trị viên sửa bài đang đăng mà có từ cảnh báo chưa xác nhận (vd bài nhập từ blog): hiện ô tích, Lưu mở sau khi tích, không phải gỡ bài', async () => {
    mocks.get.mockImplementation(async () => full('c', 'PUBLISHED', { bodyHtml: '<p>Công thức tự nhiên.</p>', warnAck: [] }));
    const c = await mount();
    await openArticle(c, 'Bài c');
    const boxes = c.querySelectorAll<HTMLInputElement>('[data-testid="article-claims-warn"] input[type="checkbox"]');
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.checked).toBe(false);
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    const why = c.querySelector('[data-testid="article-why"]')!.textContent ?? '';
    expect(why).toContain('Tích');
    expect(why).not.toContain('Gỡ bài');
    typeInto(labelled(c, 'Tiêu đề'), 'Bài c đã sửa chính tả');
    click(boxes[0]!);
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    click(btn(c, 'Lưu thay đổi'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledWith('c', expect.objectContaining({ title: 'Bài c đã sửa chính tả' }), { expectedUpdatedAt: LOADED_AT, warnAck: ['tự nhiên'] });
    expect(c.textContent).toContain('Đã lưu. Bài hiện trên web sau tối đa 10 phút.');
  });

  it('bài đang đăng thêm từ cảnh báo mới: phải tích từ mới; thêm câu bị chặn thì khoá Lưu', async () => {
    mocks.get.mockImplementation(async () => full('c', 'PUBLISHED', { bodyHtml: '<p>Công thức tự nhiên.</p>', warnAck: ['tự nhiên'] }));
    const c = await mount();
    await openArticle(c, 'Bài c');
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Công thức tự nhiên, dịu nhẹ và an toàn.</p>');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    const boxes = c.querySelectorAll<HTMLInputElement>('[data-testid="article-claims-warn"] input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    click(boxes[1]!);
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Giúp điều trị mụn.</p>');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('bị chặn');
  });

  it('lưu gửi phiên bản đã tải; bài bị sửa ở nơi khác (409): hiện lời máy chủ, có nút Tải lại bài nạp bản mới và lần lưu sau dùng phiên bản mới', async () => {
    const STALE_TEXT = 'Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.';
    mocks.update.mockRejectedValueOnce(new ApiError(STALE_TEXT, 409));
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(labelled(c, 'Tiêu đề'), 'Bài a sửa dở');
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update).toHaveBeenLastCalledWith('a', expect.objectContaining({ title: 'Bài a sửa dở' }), { expectedUpdatedAt: LOADED_AT });
    expect(c.querySelector('[role="alert"]')!.textContent).toContain(STALE_TEXT);
    mocks.get.mockImplementation(async (id: string) => full(id, 'DRAFT', { title: 'Bài a bản mới', updatedAt: '2026-11-22T00:00:00.000Z', bodyHtml: '<p>Bản của người khác.</p>' }));
    click(btn(c, 'Tải lại bài'));
    await flush(6);
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Bài a bản mới');
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Bản của người khác.</p>');
    expect(btn(c, 'Tải lại bài')).toBeNull();
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update).toHaveBeenLastCalledWith('a', expect.anything(), { expectedUpdatedAt: '2026-11-22T00:00:00.000Z' });
  });

  it('lần lưu thứ hai dùng phiên bản mà máy chủ vừa trả (không phải bản đã tải ban đầu)', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update).toHaveBeenLastCalledWith('a', expect.anything(), { expectedUpdatedAt: LOADED_AT });
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update).toHaveBeenLastCalledWith('a', expect.anything(), { expectedUpdatedAt: SAVED_AT });
  });

  it('nhân viên lưu bài đang chờ duyệt: máy chủ trả về nháp, lời báo nói rõ và hiện nút Gửi duyệt lại', async () => {
    mocks.update.mockResolvedValue(full('b', 'DRAFT', { updatedAt: SAVED_AT }));
    const c = await mount('STAFF');
    await openArticle(c, 'Bài b');
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('đưa bài về nháp');
    click(btn(c, 'Lưu'));
    await flush(6);
    expect(c.textContent).toContain('Bài về lại bản nháp');
    expect(btn(c, 'Gửi duyệt')).not.toBeNull();
  });

  it('người viết, chuyên gia có lời hứa bị CHẶN; nhãn nguồn có chữ y tế chỉ là cảnh báo', async () => {
    const c = await mount('STAFF');
    await openArticle(c, 'Bài a');
    typeInto(labelled(c, 'Người viết'), 'Chữa bệnh tại nhà');
    expect(c.querySelector('[data-testid="article-claims-block"]')!.textContent).toContain('Tên người viết');
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(true);
    typeInto(labelled(c, 'Người viết'), 'Biên tập Tubu Tree');
    expect(c.querySelector('[data-testid="article-claims-block"]')).toBeNull();
    typeInto(field(c, 'Tên nguồn 1'), 'Viện dinh dưỡng quốc gia');
    expect(c.querySelector('[data-testid="article-claims-warn"]')!.textContent).toContain('viện');
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(false);
  });

  it('xem trước lấy sản phẩm theo mã {{product:…}} trong nội dung', async () => {
    mocks.bySlugs.mockResolvedValue([{ slug: 'kem-chong-nang', id: 'p1', name: 'Kem' }]);
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Mở đầu.</p><p>{{product:kem-chong-nang}}</p>');
    click(btn(c, 'Xem trước'));
    await flush(6);
    expect(mocks.bySlugs).toHaveBeenCalledWith(expect.anything(), ['kem-chong-nang']);
    expect(c.querySelector('[data-testid="preview"]')!.textContent).toContain('|kem-chong-nang');
  });
});

describe('ArticleEditor: khối chất lượng bài', () => {
  const BLOCK = { code: 'chat-luong:ngan', message: 'Bài mới có 3 chữ, cần ít nhất 600.' };
  const WARN = { code: 'chat-luong:anh', message: 'Chưa có ảnh trong thân bài.' };
  const panel = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="article-quality"]');
  /** Màn soạn đợi người gõ dừng tay rồi mới hỏi máy chủ. */
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 850));
    });
    await flush(4);
  };

  it('cờ tắt: không hỏi máy chủ, không có khối nào, Đăng và warnAck như cũ', async () => {
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, block: [BLOCK], warn: [WARN] });
    const c = await mount();
    await openArticle(c, 'Bài a');
    await settle();
    expect(mocks.quality).not.toHaveBeenCalled();
    expect(panel(c)).toBeNull();
    click(btn(c, 'Đăng'));
    await flush(6);
    expect(mocks.publish).toHaveBeenCalledWith('a', [], SAVED_AT);
  });

  it('cờ bật, có mục chặn: nêu mục đó, khoá Đăng nhưng vẫn lưu nháp được; sửa xong thì mở khoá', async () => {
    mocks.gate.mockResolvedValue({ enabled: true });
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, block: [BLOCK] });
    const c = await mount();
    await openArticle(c, 'Bài a');
    await settle();
    expect(mocks.quality).toHaveBeenCalledTimes(1);
    expect(mocks.quality).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', slug: 'bai-a', focusKeyword: 'kem chống nắng cho bé', sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn' }] }));
    expect(panel(c)!.textContent).toContain(BLOCK.message);
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('chất lượng');

    mocks.quality.mockResolvedValue(QUALITY_OK);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Nội dung dài hơn.</p>');
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    await settle();
    expect(panel(c)!.textContent).toContain('812 chữ');
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
  });

  it('mục cảnh báo: tích xác nhận rồi mới đăng, gửi mã trong warnAck', async () => {
    mocks.gate.mockResolvedValue({ enabled: true });
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, warn: [WARN] });
    const c = await mount();
    await openArticle(c, 'Bài a');
    await settle();
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    const box = panel(c)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    click(box);
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
    click(btn(c, 'Đăng'));
    await flush(6);
    expect(mocks.publish).toHaveBeenCalledWith('a', [WARN.code], SAVED_AT);
  });

  it('bài đang đăng: khối chỉ để xem, vẫn lưu được và không gửi mã chất lượng', async () => {
    mocks.gate.mockResolvedValue({ enabled: true });
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, block: [BLOCK], warn: [WARN] });
    const c = await mount();
    await openArticle(c, 'Bài c');
    await settle();
    expect(panel(c)!.textContent).toContain('vẫn lưu được');
    expect(panel(c)!.querySelector('input')).toBeNull();
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    click(btn(c, 'Lưu thay đổi'));
    await flush(6);
    expect(mocks.update.mock.calls[0]![2]).toEqual({ expectedUpdatedAt: LOADED_AT, warnAck: [] });
  });

  it('nhân viên: thấy các mục, không có ô tích, vẫn gửi duyệt được', async () => {
    mocks.gate.mockResolvedValue({ enabled: true });
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, warn: [WARN] });
    const c = await mount('STAFF');
    await openArticle(c, 'Bài a');
    await settle();
    expect(panel(c)!.textContent).toContain(WARN.message);
    expect(panel(c)!.querySelector('input')).toBeNull();
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(false);
  });

  it('không kiểm được (mất mạng): nói rõ và vẫn cho bấm Đăng, máy chủ quyết', async () => {
    mocks.gate.mockResolvedValue({ enabled: true });
    mocks.quality.mockRejectedValue(new ApiError('lỗi', 500));
    const c = await mount();
    await openArticle(c, 'Bài a');
    await settle();
    expect(panel(c)!.textContent).toContain('Chưa kiểm được');
    expect(btn(c, 'Đăng')!.disabled).toBe(false);

    mocks.quality.mockResolvedValue({ ...QUALITY_OK, warn: [WARN] });
    click(btn(c, 'Kiểm lại'));
    await flush(6);
    expect(panel(c)!.querySelector('input[type="checkbox"]')).not.toBeNull();
  });

  it('cờ vừa bật ở nơi khác: máy chủ từ chối đăng thì khối hiện ra để tích, không phải mở lại bài', async () => {
    mocks.gate.mockResolvedValueOnce({ enabled: false }).mockResolvedValue({ enabled: true });
    mocks.quality.mockResolvedValue({ ...QUALITY_OK, warn: [WARN] });
    mocks.publish.mockRejectedValueOnce(new ApiError('Còn mục chất lượng cần xác nhận', 400));
    const c = await mount();
    await openArticle(c, 'Bài a');
    expect(panel(c)).toBeNull();
    click(btn(c, 'Đăng'));
    await flush(6);
    await settle();
    click(panel(c)!.querySelector('input[type="checkbox"]')!);
    click(btn(c, 'Đăng'));
    await flush(6);
    expect(mocks.publish).toHaveBeenLastCalledWith('a', [WARN.code], SAVED_AT);
  });
});

describe('ArticleEditor: gợi ý liên kết', () => {
  const LINKS = [
    { kind: 'article', anchor: 'nấm mốc', context: 'Lau nấm mốc bằng khăn ẩm.', before: 'Lau ', after: ' bằng khăn ẩm.', href: '/cam-nang/nam-moc', label: 'Nấm mốc trong nhà', reason: 'Trùng từ khoá chính.' },
    { kind: 'product', anchor: 'nước lau sàn', context: 'Pha nước lau sàn.', before: 'Pha ', after: '.', href: '/san-pham/lau-san', label: 'Nước lau sàn 1L', reason: 'Trùng tên sản phẩm.' },
  ];
  const BODY = '<p>Lau nấm mốc bằng khăn ẩm.</p>\n<p>Pha nước lau sàn.</p>';
  const rowOf = (c: HTMLElement, text: string) => Array.from(c.querySelectorAll('[data-testid="link-suggestions"] li')).find((x) => x.textContent?.includes(text)) as HTMLElement;

  beforeEach(() => {
    mocks.links.mockReset().mockResolvedValue(LINKS);
    mocks.get.mockImplementation(async (id: string) => full(id, id === 'c' ? 'PUBLISHED' : 'DRAFT', { bodyHtml: BODY }));
  });

  it('bấm mới tải; mỗi gợi ý hiện cụm chữ, đích và lý do; Chèn chỉ sửa ô nội dung, chưa lưu gì', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    expect(mocks.links).not.toHaveBeenCalled();
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    expect(mocks.links).toHaveBeenCalledWith('a');
    const li = rowOf(c, 'nấm mốc');
    expect(li.textContent).toContain('Nấm mốc trong nhà');
    expect(li.textContent).toContain('Trùng từ khoá chính.');
    click(byText(li, 'button', 'Chèn'));
    await flush(2);
    expect(field(c, 'Nội dung (HTML)').value).toBe('<p>Lau <a href="/cam-nang/nam-moc">nấm mốc</a> bằng khăn ẩm.</p>\n<p>Pha nước lau sàn.</p>');
    expect((byText(rowOf(c, 'nấm mốc'), 'button', 'Đã chèn') as HTMLButtonElement).disabled).toBe(true);
    expect((byText(rowOf(c, 'nước lau sàn'), 'button', 'Chèn') as HTMLButtonElement).disabled).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('bài đang đăng: chèn vào form, máy chủ không nhận gì tới khi quản trị viên bấm Lưu thay đổi', async () => {
    const c = await mount();
    await openArticle(c, 'Bài c');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    click(byText(rowOf(c, 'nấm mốc'), 'button', 'Chèn'));
    await flush(2);
    expect(mocks.update).not.toHaveBeenCalled();
    click(btn(c, 'Lưu thay đổi'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![1].bodyHtml).toContain('<a href="/cam-nang/nam-moc">nấm mốc</a>');
  });

  it('cụm chữ đã bị sửa khỏi bài thì nút Chèn khoá và nói rõ', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    typeInto(field(c, 'Nội dung (HTML)') as HTMLTextAreaElement, '<p>Pha nước lau sàn.</p>');
    await flush(2);
    expect((byText(rowOf(c, 'nấm mốc'), 'button', 'Chèn') as HTMLButtonElement).disabled).toBe(true);
    expect(rowOf(c, 'nấm mốc').textContent).toContain('Câu này đã sửa');
  });

  const FULL = 'Bài đã đủ 4 liên kết tới trang Tubu Tree. Thêm nữa dễ rối nên không gợi ý tiếp.';
  const linked = (n: number) => `<p>${['a', 'b', 'c', 'd'].slice(0, n).map((x) => `<a href="/cam-nang/${x}">${x}</a>`).join(' ')} <a href="https://cdc.gov/x">CDC</a></p>`;

  it('chèn đủ 4 liên kết thì ngừng gợi ý và nói lý do; xoá bớt một liên kết thì gợi ý trở lại', async () => {
    mocks.get.mockImplementation(async (id: string) => full(id, 'DRAFT', { bodyHtml: linked(3) + BODY }));
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    expect(c.textContent).not.toContain(FULL);
    click(byText(rowOf(c, 'nấm mốc'), 'button', 'Chèn'));
    await flush(2);
    expect(c.textContent).toContain(FULL);
    expect(byText(rowOf(c, 'nấm mốc'), 'button', 'Đã chèn')).toBeTruthy();
    expect(rowOf(c, 'nước lau sàn')).toBeUndefined();
    typeInto(field(c, 'Nội dung (HTML)') as HTMLTextAreaElement, linked(2) + BODY);
    await flush(2);
    expect(c.textContent).not.toContain(FULL);
    expect(rowOf(c, 'nước lau sàn')).toBeTruthy();
  });

  it('mở bài đã có sẵn 4 liên kết: chỉ nói lý do, không gọi máy chủ', async () => {
    mocks.get.mockImplementation(async (id: string) => full(id, 'DRAFT', { bodyHtml: linked(4) + BODY }));
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    expect(c.textContent).toContain(FULL);
    expect(mocks.links).not.toHaveBeenCalled();
  });

  it('không có gợi ý thì nói rõ; tải lỗi thì báo và cho thử lại', async () => {
    mocks.links.mockResolvedValueOnce([]);
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    expect(c.textContent).toContain('Chưa tìm thấy cụm chữ nào hợp để gắn liên kết.');
    click(btn(c, '← Về danh sách'));
    await flush(2);
    mocks.links.mockRejectedValue(new ApiError('Máy chủ bận', 400));
    await openArticle(c, 'Bài b');
    click(btn(c, 'Gợi ý liên kết'));
    await flush(6);
    expect(c.querySelector('[data-testid="link-suggestions"] [role="alert"]')).not.toBeNull();
  });

  it('không có nút ở bài mới chưa lưu và ở bài đã đăng mà nhân viên chỉ được xem', async () => {
    const c = await mount('STAFF');
    await openArticle(c, 'Bài c');
    expect(btn(c, 'Gợi ý liên kết')).toBeNull();
    click(btn(c, '← Về danh sách'));
    await flush(2);
    click(btn(c, 'Viết bài mới'));
    await flush(2);
    expect(btn(c, 'Gợi ý liên kết')).toBeNull();
  });
});

describe('ArticleEditor: gộp bài, ẩn khỏi Google, đổi link', () => {
  const PUBLISHED = 'Bài đang đăng A';
  beforeEach(() => {
    mocks.list.mockResolvedValue([row('a', 'PUBLISHED', { title: PUBLISHED }), row('b', 'PUBLISHED', { title: 'Bài giữ lại' }), row('n', 'DRAFT', { title: 'Bài nháp', noindex: true })]);
    mocks.get.mockImplementation(async (id: string) => full(id, id === 'n' ? 'DRAFT' : 'PUBLISHED', { title: id === 'a' ? PUBLISHED : 'Bài nháp' }));
    mocks.merge.mockReset().mockImplementation(async (id: string) => full(id, 'DRAFT', { publishedAt: LOADED_AT, redirectTo: { slug: 'bai-b', title: 'Bài giữ lại', live: true } }));
  });

  it('quản trị viên gộp: chỉ chọn được bài đang đăng khác, phải xác nhận, xong thì báo link đang chuyển', async () => {
    const c = await mount();
    await openArticle(c, PUBLISHED);
    const select = labelled(c, 'Bài giữ lại') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Chọn bài đang đăng', 'Bài giữ lại']);
    expect(btn(c, 'Gộp bài')!.disabled).toBe(true);
    selectValue(select, 'b');
    click(btn(c, 'Gộp bài'));
    await flush(2);
    answerConfirm(false);
    await flush(4);
    expect(mocks.merge).not.toHaveBeenCalled();
    click(btn(c, 'Gộp bài'));
    await flush(2);
    answerConfirm(true);
    await flush(6);
    expect(mocks.merge).toHaveBeenCalledWith('a', 'b');
    expect(c.querySelector('[data-testid="article-redirect-to"]')!.textContent).toContain('đang chuyển sang "Bài giữ lại"');
    expect(unlabeledFields(c)).toEqual([]);
  });

  it('nhân viên và bài chưa từng đăng không có ô gộp; bài đích bị gỡ thì báo link cũ chưa mở được', async () => {
    const staff = await mount('STAFF');
    await openArticle(staff, PUBLISHED);
    expect(staff.querySelector('[data-testid="article-merge"]')).toBeNull();
    mounted!.unmount();
    mocks.get.mockImplementation(async (id: string) => full(id, 'DRAFT', { title: 'Bài nháp', redirectTo: { slug: 'b', title: 'Bài giữ lại', live: false } }));
    const admin = await mount();
    expect(Array.from(admin.querySelectorAll('li')).find((x) => x.textContent?.includes('Bài nháp'))!.textContent).toContain('Ẩn khỏi Google');
    await openArticle(admin, 'Bài nháp');
    expect(admin.querySelector('[data-testid="article-merge"]')).toBeNull();
    expect(admin.querySelector('[data-testid="article-redirect-to"]')!.textContent).toContain('link cũ chưa mở được');
  });

  it('bài đang hẹn giờ: không có trong ô chọn bài giữ lại, không có ô gộp, và đổi slug không hứa link cũ tự chuyển', async () => {
    const later = '2099-01-05T00:00:00.000Z';
    mocks.list.mockResolvedValue([row('a', 'PUBLISHED', { title: PUBLISHED }), row('b', 'PUBLISHED', { title: 'Bài giữ lại' }), row('s', 'PUBLISHED', { title: 'Bài đang hẹn', scheduledAt: later, publishedAt: later })]);
    mocks.get.mockImplementation(async (id: string) => (id === 's' ? full(id, 'PUBLISHED', { title: 'Bài đang hẹn', scheduledAt: later, publishedAt: later }) : full(id, 'PUBLISHED', { title: PUBLISHED })));
    const c = await mount();
    await openArticle(c, PUBLISHED);
    expect(Array.from((labelled(c, 'Bài giữ lại') as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(['Chọn bài đang đăng', 'Bài giữ lại']);
    click(btn(c, '← Về danh sách'));
    await flush(4);
    await openArticle(c, 'Bài đang hẹn');
    expect(c.querySelector('[data-testid="article-merge"]')).toBeNull();
    typeInto(labelled(c, 'Slug (đường dẫn)'), 'slug-moi');
    expect(c.textContent).not.toContain('Link cũ tự chuyển');
  });

  it('tích "Ẩn khỏi Google" gửi noindex; đổi slug bài đã đăng thì nhắc link cũ tự chuyển', async () => {
    const c = await mount();
    await openArticle(c, PUBLISHED);
    click(labelled(c, 'Ẩn khỏi Google'));
    expect(c.textContent).not.toContain('Link cũ tự chuyển');
    typeInto(labelled(c, 'Slug (đường dẫn)'), 'slug-moi');
    expect(c.textContent).toContain('Link cũ tự chuyển sang link mới');
    click(btn(c, 'Lưu thay đổi'));
    await flush(6);
    expect(mocks.update).toHaveBeenCalledWith('a', expect.objectContaining({ noindex: true, slug: 'slug-moi' }), expect.anything());
  });
});

describe('ArticlesCard: để AI soạn cả bài', () => {
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const openAi = async (c: HTMLElement) => {
    click(btn(c, 'Viết bài mới'));
    await flush(3);
    click(btn(c, 'Để AI soạn'));
    await flush(3);
    return dialog()!;
  };

  it('danh sách không còn khối AI; nút "Để AI soạn" nằm ở bài mới, ẩn khi đã gõ dở và không có ở bài đang sửa', async () => {
    const c = await mount();
    expect(labelled(c, 'Từ khoá chính')).toBeNull();
    expect(btn(c, 'Để AI soạn')).toBeNull();
    await openArticle(c, 'Bài a');
    expect(btn(c, 'Để AI soạn')).toBeNull();
    click(btn(c, '← Về danh sách'));
    await flush(2);
    click(btn(c, 'Viết bài mới'));
    await flush(2);
    expect(btn(c, 'Để AI soạn')).not.toBeNull();
    typeInto(labelled(c, 'Tiêu đề'), 'Đang gõ dở');
    await flush(2);
    expect(btn(c, 'Để AI soạn')).toBeNull();
  });

  it('đóng ngăn khi đã điền thì hỏi trước; đang soạn thì chưa đóng được', async () => {
    mocks.aiSeo.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    const panel = await openAi(c);
    typeInto(labelled(panel, 'Từ khoá chính'), 'rửa bình sữa');
    click(panel.querySelector('[aria-label="Đóng"]'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    answerConfirm(false);
    await flush(2);
    fillBrief(panel);
    click(btn(panel, 'AI soạn bài'));
    await flush(3);
    click(panel.querySelector('[aria-label="Đóng"]'));
    await flush(2);
    expect(confirmDialog()).toBeNull();
    expect(dialog()).not.toBeNull();
  });

  it('cần từ khoá và phiếu; chủ đề chỉ liệt kê chủ đề đang bật, mặc định để AI tự chọn; xong thì mở bài nháp vừa lưu kèm dàn ý', async () => {
    const c = await mount('STAFF');
    const panel = await openAi(c);
    expect(btn(panel, 'AI soạn bài')!.disabled).toBe(true);
    fillBrief(panel);
    expect(btn(panel, 'AI soạn bài')!.disabled).toBe(true);
    const topic = labelled(panel, 'Chủ đề') as HTMLSelectElement;
    await flush(2);
    expect(Array.from(topic.options).map((o) => o.textContent)).toEqual(['AI tự chọn', 'Mẹ và bé']);
    typeInto(labelled(panel, 'Từ khoá chính'), '  rửa bình sữa ');
    click(btn(panel, 'AI soạn bài'));
    await flush(8);
    expect(dialog()).toBeNull();
    expect(mocks.aiSeo).toHaveBeenCalledWith({ focusKeyword: 'rửa bình sữa', topicId: null, brief: BRIEF });
    expect(mocks.create).not.toHaveBeenCalled();
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Cách rửa bình sữa cho bé');
    expect(c.textContent).toContain('AI đã soạn và lưu thành bản nháp, chưa đăng. Dàn ý: Rửa ngay sau cữ bú · Phơi khô.');
  });

  it('đã chọn giờ hẹn rồi mới bấm Để AI soạn: bài AI mở ra vẫn giữ giờ đó', async () => {
    const c = await mount();
    click(btn(c, 'Viết bài mới'));
    await flush(3);
    typeInto(c.querySelector('[aria-label="Hẹn giờ đăng: ngày"]'), '05/01/2099');
    await flush(2);
    click(btn(c, 'Để AI soạn'));
    await flush(3);
    const panel = dialog()!;
    typeInto(labelled(panel, 'Từ khoá chính'), 'rửa bình sữa');
    fillBrief(panel);
    click(btn(panel, 'AI soạn bài'));
    await flush(8);
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Cách rửa bình sữa cho bé');
    expect(c.querySelector<HTMLInputElement>('[aria-label="Hẹn giờ đăng: ngày"]')!.value).toBe('05/01/2099');
  });

  it('chọn chủ đề thì gửi kèm; AI lỗi thì báo ngay trong ngăn, chữ đã điền còn nguyên', async () => {
    mocks.aiSeo.mockRejectedValue(new ApiError('AI đang soạn bài khác, thử lại sau ít phút', 503));
    const c = await mount();
    const panel = await openAi(c);
    typeInto(labelled(panel, 'Từ khoá chính'), 'kem chống nắng');
    selectValue(labelled(panel, 'Chủ đề'), 't1');
    fillBrief(panel);
    click(btn(panel, 'AI soạn bài'));
    await flush(8);
    expect(mocks.aiSeo).toHaveBeenCalledWith({ focusKeyword: 'kem chống nắng', topicId: 't1', brief: BRIEF });
    expect(panel.querySelector('[role="alert"]')!.textContent).toContain('AI đang soạn bài khác');
    expect(labelled(panel, 'Từ khoá chính')!.value).toBe('kem chống nắng');
    expect(unlabeledFields(panel)).toEqual([]);
  });
});

describe('ArticleEditor: ảnh bìa', () => {
  const pickCover = (c: HTMLElement) => {
    const input = c.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'bia.jpg', { type: 'image/jpeg' })], configurable: true });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const alt = (c: HTMLElement) => labelled(c, 'Chữ thay thế ảnh') as HTMLInputElement;
  const link = (c: HTMLElement) => labelled(c, 'Link ảnh bìa') as HTMLInputElement;
  const why = (c: HTMLElement) => c.querySelector('[data-testid="article-why"]')?.textContent ?? '';

  it('tải ảnh trong form: đang tải thì khoá Lưu; xong thì có link và phải tả lại ảnh mới mới đăng được', async () => {
    let done: (v: string) => void = () => undefined;
    mocks.upload.mockImplementation(
      () =>
        new Promise((r) => {
          done = r;
        }),
    );
    const c = await mount();
    await openArticle(c, 'Bài a');
    pickCover(c);
    await flush(2);
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(true);
    done('https://res.cloudinary.com/tubu/moi.jpg');
    await flush(3);
    expect(link(c).value).toBe('https://res.cloudinary.com/tubu/moi.jpg');
    expect(alt(c).value).toBe('');
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
    expect(why(c)).toContain('chữ thay thế ảnh');
    typeInto(alt(c), 'Mẹ thoa kem cho bé');
    expect(btn(c, 'Đăng')!.disabled).toBe(false);
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update.mock.calls[0]![1]).toMatchObject({ coverImage: 'https://res.cloudinary.com/tubu/moi.jpg', coverAlt: 'Mẹ thoa kem cho bé' });
  });

  it('bài chưa có ảnh mà đã gõ chữ tả trước thì tải ảnh không xoá chữ đó', async () => {
    mocks.get.mockResolvedValue(full('a', 'DRAFT', { coverImage: null, coverAlt: null }));
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(alt(c), 'Đã tả trước');
    pickCover(c);
    await flush(4);
    expect(alt(c).value).toBe('Đã tả trước');
  });

  it('gõ chữ tả mới rồi mới bấm đổi ảnh: chữ vừa gõ còn nguyên; đổi tiếp ảnh nữa thì phải tả lại', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(alt(c), 'Tả cho ảnh sắp thay');
    pickCover(c);
    await flush(4);
    expect(alt(c).value).toBe('Tả cho ảnh sắp thay');
    mocks.upload.mockResolvedValueOnce('https://res.cloudinary.com/tubu/nua.jpg');
    pickCover(c);
    await flush(4);
    expect(link(c).value).toBe('https://res.cloudinary.com/tubu/nua.jpg');
    expect(alt(c).value).toBe('');
  });

  it('đang tải ảnh mà bấm về danh sách thì hỏi lại', async () => {
    mocks.upload.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    await openArticle(c, 'Bài a');
    pickCover(c);
    await flush(2);
    click(btn(c, '← Về danh sách'));
    await flush(1);
    expect(confirmDialog()).not.toBeNull();
  });

  it('tải lỗi rồi dán link thay: lời báo lỗi tự mất', async () => {
    mocks.upload.mockResolvedValueOnce(null);
    const c = await mount();
    await openArticle(c, 'Bài a');
    pickCover(c);
    await flush(3);
    typeInto(link(c), 'https://cdn.example.com/khac.jpg');
    expect(c.textContent).not.toContain('Chưa tải được ảnh lên');
  });

  it('ảnh bị từ chối hoặc tải lỗi: nói lý do, ảnh cũ và chữ tả giữ nguyên', async () => {
    const { ArticleCoverError } = await import('@/components/account/prepare-for-cloudinary');
    const c = await mount();
    await openArticle(c, 'Bài a');
    mocks.prepare.mockRejectedValueOnce(new ArticleCoverError('small'));
    pickCover(c);
    await flush(3);
    expect(c.textContent).toContain('rộng ít nhất 800px');
    expect(mocks.upload).not.toHaveBeenCalled();
    mocks.upload.mockResolvedValueOnce(null);
    pickCover(c);
    await flush(3);
    expect(c.textContent).toContain('Chưa tải được ảnh lên');
    expect(link(c).value).toBe('https://cdn.example.com/c.jpg');
    expect(alt(c).value).toBe('Tuýp kem chống nắng trên khăn');
  });

  it('bản web chưa bật kho ảnh: không có nút tải, vẫn dán link được', async () => {
    mocks.cloudOn.mockReturnValue(false);
    const c = await mount();
    await openArticle(c, 'Bài a');
    expect(c.querySelector('input[type="file"]')).toBeNull();
    expect(link(c)).not.toBeNull();
  });

  it('nhân viên: có ảnh mà chưa tả thì chưa gửi duyệt được, vẫn lưu nháp được', async () => {
    mocks.get.mockResolvedValue(full('a', 'DRAFT', { coverAlt: null }));
    const c = await mount('STAFF');
    await openArticle(c, 'Bài a');
    expect(btn(c, 'Gửi duyệt')!.disabled).toBe(true);
    expect(btn(c, 'Lưu nháp')!.disabled).toBe(false);
    expect(why(c)).toContain('chữ thay thế ảnh');
  });

  it('bài đang đăng từ trước chưa có chữ tả: vẫn sửa và lưu được; đổi sang ảnh mới thì phải tả', async () => {
    mocks.get.mockResolvedValue(full('c', 'PUBLISHED', { coverAlt: null }));
    const c = await mount();
    await openArticle(c, 'Bài c');
    typeInto(labelled(c, 'Tiêu đề'), 'Tiêu đề mới');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    pickCover(c);
    await flush(4);
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    expect(why(c)).toContain('chữ thay thế ảnh');
    typeInto(alt(c), 'Ảnh mới');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
  });
});

describe('ArticleEditor: thanh chèn', () => {
  const body = (c: HTMLElement) => field(c, 'Nội dung (HTML)') as HTMLTextAreaElement;

  it('chèn tiêu đề tại chỗ con trỏ và đặt con trỏ vào trong thẻ; chưa chạm ô chữ thì chèn cuối bài', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Tiêu đề mục'));
    expect(body(c).value).toBe('<p>Nội dung bài.</p>\n<h2></h2>');
    expect(body(c).selectionStart).toBe('<p>Nội dung bài.</p>\n<h2>'.length);
    typeInto(body(c), '<p>Một</p>\n<p>Hai</p>');
    act(() => {
      body(c).focus();
      body(c).setSelectionRange(4, 4);
    });
    click(btn(c, 'Gạch đầu dòng'));
    expect(body(c).value).toBe('<p>Một</p>\n<ul>\n  <li></li>\n</ul>\n<p>Hai</p>');
    expect(document.activeElement).toBe(body(c));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('danh sách chèn rồi bỏ trống: không gửi lên máy chủ, và không được tính là đã có nội dung', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Gạch đầu dòng'));
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect((mocks.update.mock.calls[0]![1] as { bodyHtml: string }).bodyHtml.trim()).toBe('<p>Nội dung bài.</p>');
    typeInto(body(c), '<ul>\n  <li></li>\n</ul>');
    expect(btn(c, 'Đăng')!.disabled).toBe(true);
  });

  it('chèn thẻ sản phẩm đã gắn chỉ một chạm; món tìm thêm thì chèn và gắn luôn vào bài', async () => {
    mocks.get.mockResolvedValue(full('a', 'DRAFT', { productIds: ['p9'], products: [{ id: 'p9', name: 'Nước rửa bình', slug: 'nuoc-rua-binh', onSale: true }] }));
    const c = await mount();
    await openArticle(c, 'Bài a');
    click(btn(c, 'Sản phẩm'));
    click(c.querySelector('[aria-label="Chèn thẻ Nước rửa bình"]'));
    expect(body(c).value).toContain('\n<p>{{product:nuoc-rua-binh}}</p>');
    click(btn(c, 'Sản phẩm'));
    click(btn(c, 'Chọn: Tìm sản phẩm để chèn'));
    expect(body(c).value).toContain('<p>{{product:kem-chong-nang}}</p>');
    click(btn(c, 'Lưu nháp'));
    await flush(6);
    expect(mocks.update.mock.calls[0]![1]).toMatchObject({ productIds: ['p9', 'p1'] });
  });

  it('đủ 4 thẻ khác nhau thì không chèn thêm món thứ 5 và nói rõ', async () => {
    const c = await mount();
    await openArticle(c, 'Bài a');
    const four = ['a', 'b', 'c', 'd'].map((s) => `<p>{{product:sp-${s}}}</p>`).join('\n');
    typeInto(body(c), four);
    click(btn(c, 'Sản phẩm'));
    click(c.querySelector('[aria-label="Chèn thẻ Kem chống nắng"]'));
    expect(body(c).value).toBe(four);
    expect(c.textContent).toContain('Mỗi bài hiện tối đa 4 thẻ sản phẩm');
  });
});

describe('ArticleEditor: xem trước đúng khung trang bài', () => {
  it('có tiêu đề, chủ đề, ảnh bìa kèm chữ tả, câu hỏi, nguồn và món cuối bài; bấm link trong bản xem thử không rời trang', async () => {
    mocks.bySlugs.mockResolvedValue([{ slug: 'kem-chong-nang', id: 'p1', name: 'Kem', inStock: true }]);
    const c = await mount();
    await openArticle(c, 'Bài a');
    typeInto(labelled(c, 'Tiêu đề'), 'Tiêu đề chưa lưu');
    click(btn(c, 'Xem trước'));
    await flush(6);
    const view = c.querySelector('[data-testid="article-preview"]')!;
    expect(view.hasAttribute('data-inert-links')).toBe(true);
    expect(view.querySelector('h1')!.textContent).toBe('Tiêu đề chưa lưu');
    expect(view.textContent).toContain('Mẹ và bé');
    expect(view.querySelector('img[src="https://cdn.example.com/c.jpg"]')!.getAttribute('alt')).toBe('Tuýp kem chống nắng trên khăn');
    expect(view.textContent).toContain('Dùng thế nào?');
    expect(view.textContent).toContain('Bộ Y tế');
    expect(view.querySelector('[data-testid="preview-rail"]')!.textContent).toBe('kem-chong-nang');
    expect(btn(c, 'Tiêu đề mục')).toBeNull();
    const e = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      view.querySelector('a')!.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    click(btn(c, 'Sửa HTML'));
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Nội dung bài.</p>');
  });
});
