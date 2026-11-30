// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_BLOG_KEYWORDS } from '@tubutree/shared-types';
import { answerConfirm, byText, click, confirmDialog, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { unlabeledFields } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  submit: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  aiDraft: vi.fn(),
  topics: vi.fn(),
  createTopic: vi.fn(),
  updateTopic: vi.fn(),
  bySlugs: vi.fn(),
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
  aiDraftArticle: mocks.aiDraft,
  listAdminTopics: mocks.topics,
  createTopic: mocks.createTopic,
  updateTopic: mocks.updateTopic,
}));
vi.mock('@tubutree/app-core/api/catalog', async (orig) => ({ ...(await orig<typeof import('@tubutree/app-core/api/catalog')>()), fetchProductsBySlugs: mocks.bySlugs }));
vi.mock('@/components/articles/article-body', () => ({
  ArticleBody: ({ html, products }: { html: string; products?: ReadonlyMap<string, unknown> }) => <div data-testid="preview">{`${html}|${[...(products?.keys() ?? [])].join(',')}`}</div>,
}));
vi.mock('./product-picker', () => ({
  ProductPicker: ({ onPickHit, label }: { onPickHit?: (h: unknown) => void; label: string }) => (
    <button type="button" onClick={() => onPickHit?.({ id: 'p1', name: 'Kem chống nắng', slug: 'kem-chong-nang', isActive: true, brand: null, thumbnail: null, variations: [] })}>
      {`Chọn: ${label}`}
    </button>
  ),
}));

import { ArticlesCard } from './articles-card';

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
  coverAlt: null,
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

let mounted: Rendered | null = null;
const mount = async (role: 'ADMIN' | 'STAFF' = 'ADMIN') => {
  mounted = render(<ArticlesCard role={role} />);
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

beforeEach(() => {
  mocks.list.mockReset().mockResolvedValue([row('a', 'DRAFT'), row('b', 'IN_REVIEW'), row('c', 'PUBLISHED')]);
  mocks.get.mockReset().mockImplementation(async (id: string) => full(id, id === 'b' ? 'IN_REVIEW' : id === 'c' ? 'PUBLISHED' : 'DRAFT'));
  mocks.create.mockReset().mockImplementation(async () => full('n1', 'DRAFT'));
  mocks.update.mockReset().mockImplementation(async (id: string) => full(id, id === 'c' ? 'PUBLISHED' : id === 'b' ? 'IN_REVIEW' : 'DRAFT'));
  mocks.submit.mockReset().mockImplementation(async (id: string) => full(id, 'IN_REVIEW'));
  mocks.publish.mockReset().mockImplementation(async (id: string) => full(id, 'PUBLISHED', { warnAck: [] }));
  mocks.unpublish.mockReset().mockImplementation(async (id: string) => full(id, 'DRAFT'));
  mocks.aiDraft.mockReset().mockResolvedValue({
    title: 'Chọn kem chống nắng cho bé',
    description: 'Cách chọn kem chống nắng cho bé.',
    bodyHtml: '<p>Bài do AI soạn.</p>',
    faq: [{ q: 'Có cần thoa lại không?', a: 'Có, sau 2 giờ.' }],
    slug: 'chon-kem-chong-nang-cho-be',
    claims: { block: [], warn: [] },
    legacyOverlap: [],
  });
  mocks.topics.mockReset().mockResolvedValue([TOPIC, { ...TOPIC, id: 't2', slug: 'gia-dinh', name: 'Gia đình', isActive: false }]);
  mocks.createTopic.mockReset().mockResolvedValue(TOPIC);
  mocks.updateTopic.mockReset().mockResolvedValue(TOPIC);
  mocks.bySlugs.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = '';
});

describe('ArticlesCard: danh sách và hai bảng', () => {
  it('mỗi bài có nhãn trạng thái Nháp / Chờ duyệt / Đang đăng; bảng Chủ đề liệt kê chủ đề kèm bật/tắt', async () => {
    const c = await mount();
    const rows = Array.from(c.querySelectorAll('li')).map((li) => li.textContent ?? '');
    expect(rows[0]).toContain('Nháp');
    expect(rows[1]).toContain('Chờ duyệt');
    expect(rows[2]).toContain('Đang đăng');
    click(btn(c, 'Chủ đề'));
    await flush(4);
    expect(c.textContent).toContain('Mẹ và bé');
    expect(c.textContent).toContain('/cam-nang/chu-de/me-va-be · 2 bài đang đăng');
    expect(c.textContent).toContain('Đang tắt');
  });

  it('thêm chủ đề: tên tự sinh slug, lưu gửi đủ trường rồi quay về danh sách', async () => {
    const c = await mount();
    click(btn(c, 'Chủ đề'));
    await flush(4);
    click(btn(c, 'Thêm chủ đề'));
    await flush(2);
    typeInto(labelled(c, 'Tên chủ đề'), 'Quà Tết');
    typeInto(labelled(c, 'Đoạn mở đầu'), 'Gợi ý quà Tết xanh.');
    expect((labelled(c, 'Slug (đường dẫn)') as HTMLInputElement).value).toBe('qua-tet');
    click(btn(c, 'Lưu chủ đề'));
    await flush(6);
    expect(mocks.createTopic).toHaveBeenCalledWith({ slug: 'qua-tet', name: 'Quà Tết', intro: 'Gợi ý quà Tết xanh.', coverImage: null, sortOrder: 0, isActive: true });
    expect(c.querySelector('section[aria-label="Danh sách chủ đề"]')).not.toBeNull();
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
    await flush(6);
    expect(mocks.aiDraft).toHaveBeenCalledWith({ focusKeyword: 'kem chống nắng cho bé', topicId: 't1', productIds: ['p1'] });
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('Chọn kem chống nắng cho bé');
    expect((labelled(c, 'Slug (đường dẫn)') as HTMLInputElement).value).toBe('chon-kem-chong-nang-cho-be');
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Bài do AI soạn.</p>');
    expect((field(c, 'Câu hỏi 1') as HTMLInputElement).value).toBe('Có cần thoa lại không?');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(c.textContent).toContain('Chưa có gì được lưu');
  });

  it('bài đã có nội dung thì hỏi xác nhận trước khi AI ghi đè; huỷ thì không gọi AI', async () => {
    const c = await startNew();
    typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
    selectValue(labelled(c, 'Chủ đề'), 't1');
    click(btn(c, 'Chọn: Thêm sản phẩm'));
    await flush(1);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Đã viết dở.</p>');
    click(btn(c, 'AI soạn nháp'));
    await flush(2);
    expect(confirmDialog()?.textContent).toContain('Soạn lại bằng AI?');
    answerConfirm(false);
    await flush(2);
    expect(mocks.aiDraft).not.toHaveBeenCalled();
    click(btn(c, 'AI soạn nháp'));
    await flush(2);
    answerConfirm(true);
    await flush(6);
    expect(mocks.aiDraft).toHaveBeenCalledTimes(1);
    expect((field(c, 'Nội dung (HTML)') as HTMLTextAreaElement).value).toBe('<p>Bài do AI soạn.</p>');
  });

  it('AI lỗi thì hiện lời báo và không đổi nội dung đang soạn', async () => {
    mocks.aiDraft.mockRejectedValue(new Error('boom'));
    const c = await startNew();
    typeInto(labelled(c, 'Từ khoá chính'), 'kem chống nắng cho bé');
    selectValue(labelled(c, 'Chủ đề'), 't1');
    click(btn(c, 'Chọn: Thêm sản phẩm'));
    await flush(1);
    click(btn(c, 'AI soạn nháp'));
    await flush(6);
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect((labelled(c, 'Tiêu đề') as HTMLInputElement).value).toBe('');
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
    expect(mocks.publish).toHaveBeenCalledWith('a', ['tự nhiên']);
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

  it('bài đang đăng mà thêm từ cảnh báo chưa từng xác nhận thì khoá Lưu và chỉ đường gỡ về nháp; từ đã xác nhận trước đó thì vẫn lưu được', async () => {
    mocks.get.mockImplementation(async () => full('c', 'PUBLISHED', { bodyHtml: '<p>Công thức tự nhiên.</p>', warnAck: ['tự nhiên'] }));
    const c = await mount();
    await openArticle(c, 'Bài c');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(false);
    const box = c.querySelector<HTMLInputElement>('[data-testid="article-claims-warn"] input')!;
    expect(box.checked).toBe(true);
    typeInto(field(c, 'Nội dung (HTML)'), '<p>Công thức tự nhiên, dịu nhẹ và an toàn.</p>');
    expect(btn(c, 'Lưu thay đổi')!.disabled).toBe(true);
    expect(c.querySelector('[data-testid="article-why"]')!.textContent).toContain('Gỡ bài');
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
