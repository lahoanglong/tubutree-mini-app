import { BadGatewayException, BadRequestException, GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import type { ArticleBrief } from '@tubutree/shared-types';
import { AnthropicCallError, type AnthropicClient } from '../ai-advisor/anthropic.client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';
import { ArticleAiService } from './article-ai.service';
import { ARTICLE_SEO_SCHEMA } from './article-seo-prompt';
import type { ArticlesService } from './articles.service';

const REPLY = {
  title: 'Cách vệ sinh bình sữa cho bé',
  description: 'Gợi ý rửa bình sữa gọn.',
  bodyHtml: '<h2>Rửa đúng cách</h2><p>Rửa ngay sau mỗi cữ bú.</p><p>{{product:nuoc-rua-binh-sua}}</p>',
  faq: [{ q: 'Rửa mấy lần?', a: 'Sau mỗi cữ.' }],
};

const flush = () => new Promise<void>((res) => setImmediate(res));

const PRODUCT = { slug: 'nuoc-rua-binh-sua', name: 'Nước rửa bình sữa', brand: 'Pineboo', shortDesc: null, description: 'Mô tả.', ingredients: null };
const SOURCES = [
  { label: 'Sổ tay nuôi con', url: 'https://a.vn/1' },
  { label: 'WHO', url: 'https://who.int/b' },
];
const BRIEF: ArticleBrief = {
  question: 'Rửa bình sữa bao lâu một lần?',
  type: 'GUIDE',
  sources: [{ ...SOURCES[0]!, note: 'Rửa sau mỗi cữ.' }, SOURCES[1]!],
  ownFacts: [{ kind: 'STAFF', detail: 'Nhân viên khuyên phơi úp bình.' }],
};
const INPUT = { focusKeyword: 'vệ sinh bình sữa', topicId: 'topic-me-va-be', productIds: ['p1'], brief: BRIEF };

function setup(opts: { configured?: boolean; reply?: string | (() => Promise<string>) } = {}) {
  const complete = jest.fn(async () => (typeof opts.reply === 'function' ? opts.reply() : (opts.reply ?? JSON.stringify(REPLY))));
  const client = { isConfigured: jest.fn(() => opts.configured ?? true), complete };
  const prisma = {
    articleTopic: { findUnique: jest.fn().mockResolvedValue({ name: 'Mẹ & bé', intro: 'Gợi ý chăm sóc đồ dùng của bé.' }) },
    product: { findMany: jest.fn().mockResolvedValue([PRODUCT]) },
  };
  const svc = new ArticleAiService(prisma as unknown as PrismaService, client as unknown as AnthropicClient, {} as CatalogService, {} as ArticlesService);
  return { svc, client, complete, prisma };
}

describe('ArticleAiService.draft', () => {
  it('chưa cấu hình khoá: 503 "AI chưa được cấu hình", không gọi model', async () => {
    const { svc, complete } = setup({ configured: false });
    const err = await svc.draft(INPUT).catch((e: Error) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as Error).message).toBe('AI chưa được cấu hình');
    expect(complete).not.toHaveBeenCalled();
  });

  it('trả bản nháp + slug + báo cáo chữ + trùng từ khoá blog cũ; gọi model với 4500 token, 50 giây; không ghi DB', async () => {
    const { svc, complete, prisma } = setup();
    const r = await svc.draft(INPUT);
    expect(complete).toHaveBeenCalledTimes(1);
    const [system, user, maxTokens, timeoutMs] = complete.mock.calls[0] as unknown as [string, string, number, number];
    expect(system).toContain('chữa');
    expect(user).toContain('nuoc-rua-binh-sua');
    expect(maxTokens).toBe(4500);
    expect(timeoutMs).toBe(50_000);
    expect(r).toEqual({
      title: REPLY.title,
      description: REPLY.description,
      bodyHtml: expect.stringContaining('<h2>Rửa đúng cách</h2>'),
      faq: REPLY.faq,
      sources: SOURCES,
      slug: 'cach-ve-sinh-binh-sua-cho-be',
      claims: { block: [], warn: [] },
      legacyOverlap: [],
    });
    expect(prisma.articleTopic.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'topic-me-va-be' } }));
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['p1'] } } }));
  });

  it('bản nháp có chữ cấm: claims.block báo ngay (kể cả trong FAQ), warn báo từ cần xác nhận', async () => {
    const reply = JSON.stringify({ ...REPLY, bodyHtml: '<p>Giúp chữa nứt da. Rau còn vi khuẩn.</p>', faq: [{ q: 'Có điều trị được không?', a: 'Không.' }] });
    const { svc } = setup({ reply });
    const r = await svc.draft(INPUT);
    expect(r.claims.block.map((p) => p.field).sort()).toEqual(['body', 'faq']);
    expect(r.claims.warn).toContain('vi khuẩn');
  });

  it('từ khoá gần bài blog cũ: legacyOverlap không rỗng', async () => {
    const { svc } = setup();
    const r = await svc.draft({ ...INPUT, focusKeyword: 'nước rửa chén an toàn' });
    expect(r.legacyOverlap.length).toBeGreaterThan(0);
  });

  it('model trả chữ không đọc được: 502 "AI trả bài không đọc được"', async () => {
    const { svc } = setup({ reply: 'xin lỗi, tôi không làm được' });
    const err = await svc.draft(INPUT).catch((e: Error) => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect((err as Error).message).toBe('AI trả bài không đọc được');
  });

  it('model dừng sớm (client ném lỗi thường): 502 không đọc được; lỗi mạng: 502; bận: 503; hết giờ: 504', async () => {
    const reject = (e: Error) => () => Promise.reject(e);
    expect(await setup({ reply: reject(new Error('Claude dừng sớm: max_tokens')) }).svc.draft(INPUT).catch((e: Error) => e)).toBeInstanceOf(BadGatewayException);
    expect(await setup({ reply: reject(new AnthropicCallError('Claude 500 x', 'error')) }).svc.draft(INPUT).catch((e: Error) => e)).toBeInstanceOf(BadGatewayException);
    expect(await setup({ reply: reject(new AnthropicCallError('Claude 429 x', 'busy')) }).svc.draft(INPUT).catch((e: Error) => e)).toBeInstanceOf(ServiceUnavailableException);
    expect(await setup({ reply: reject(new AnthropicCallError('timeout', 'timeout')) }).svc.draft(INPUT).catch((e: Error) => e)).toBeInstanceOf(GatewayTimeoutException);
  });

  it('lỗi gửi lên không mang prompt hay khoá', async () => {
    const { svc } = setup({ reply: () => Promise.reject(new AnthropicCallError('Claude 401 authentication_error', 'error')) });
    const err = (await svc.draft(INPUT).catch((e: Error) => e)) as Error;
    expect(err.message).not.toMatch(/authentication|401|vệ sinh bình sữa/);
  });

  it('chủ đề không có: 400, không gọi model', async () => {
    const { svc, prisma, complete } = setup();
    prisma.articleTopic.findUnique.mockResolvedValue(null);
    await expect(svc.draft(INPUT)).rejects.toBeInstanceOf(BadRequestException);
    expect(complete).not.toHaveBeenCalled();
  });

  it('sản phẩm không có (thiếu một trong hai): 400, không gọi model', async () => {
    const { svc, prisma, complete } = setup();
    prisma.product.findMany.mockResolvedValue([]);
    await expect(svc.draft(INPUT)).rejects.toBeInstanceOf(BadRequestException);
    prisma.product.findMany.mockResolvedValue([PRODUCT]);
    await expect(svc.draft({ ...INPUT, productIds: ['p1', 'p2'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(complete).not.toHaveBeenCalled();
  });

  it('thành phần dạng Json (danh sách {name}) vào prompt thành một dòng chữ', async () => {
    const { svc, prisma, complete } = setup();
    prisma.product.findMany.mockResolvedValue([{ ...PRODUCT, ingredients: [{ name: 'Nước' }, { name: 'Dầu dừa' }] }]);
    await svc.draft(INPUT);
    const user = (complete.mock.calls[0] as unknown as string[])[1]!;
    expect(user).toContain('"ingredients":"Nước, Dầu dừa"');
  });

  it('mã sản phẩm trùng gộp một; không gửi quá 2 sản phẩm', async () => {
    const { svc, prisma } = setup();
    await svc.draft({ ...INPUT, productIds: ['p1', 'p1'] });
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['p1'] } } }));
    await expect(svc.draft({ ...INPUT, productIds: ['p1', 'p2', 'p3'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.draft({ ...INPUT, productIds: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('một lượt soạn một lúc: lượt thứ hai khi lượt đầu còn treo bị 503; xong thì mở lại', async () => {
    let release!: (text: string) => void;
    const hang = () => new Promise<string>((res) => (release = res));
    const { svc } = setup({ reply: hang });
    const first = svc.draft(INPUT);
    await flush();
    const second = await svc.draft(INPUT).catch((e: Error) => e);
    expect(second).toBeInstanceOf(ServiceUnavailableException);
    expect((second as Error).message).toBe('AI đang soạn bài khác, thử lại sau ít phút');
    release(JSON.stringify(REPLY));
    await expect(first).resolves.toMatchObject({ title: REPLY.title });
    const third = svc.draft(INPUT);
    await flush();
    release(JSON.stringify(REPLY));
    await expect(third).resolves.toMatchObject({ title: REPLY.title });
  });

  it('lỗi giữa chừng vẫn nhả cổng', async () => {
    const { svc, client } = setup();
    client.complete.mockRejectedValueOnce(new AnthropicCallError('Claude 500 x', 'error'));
    await expect(svc.draft(INPUT)).rejects.toBeInstanceOf(BadGatewayException);
    client.complete.mockResolvedValueOnce(JSON.stringify(REPLY));
    await expect(svc.draft(INPUT)).resolves.toMatchObject({ title: REPLY.title });
  });
});

describe('ArticleAiService.seoDraft', () => {
  const SEO_REPLY = {
    title: 'Cách rửa bình sữa cho bé',
    description: 'Mẹo rửa bình sữa gọn gàng mỗi ngày.',
    outline: ['Rửa ngay sau cữ bú'],
    bodyHtml: '<p>Mở đầu.</p><h2>Rửa ngay sau cữ bú</h2><p>{{product:nuoc-rua-binh-sua}}</p><p>{{product:hang-la}}</p>',
    faq: [{ q: 'Rửa mấy lần?', a: 'Sau mỗi cữ.' }],
    topic: 'MẸ & BÉ',
  };
  const card = (id: string, slug: string, name: string, over: Record<string, unknown> = {}) => ({ id, slug, name, brand: 'Pineboo', basePrice: 95_000, salePrice: null, inStock: true, ...over });

  function seoSetup(opts: { reply?: string | (() => Promise<string>); rows?: { id: string; categoryIds: string[]; shortDesc: string | null }[]; taken?: string[]; redirected?: string[] } = {}) {
    const complete = jest.fn(async () => (typeof opts.reply === 'function' ? opts.reply() : (opts.reply ?? JSON.stringify(SEO_REPLY))));
    const client = { isConfigured: jest.fn(() => true), complete };
    const prisma = {
      articleTopic: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([
          { id: 't-nha', name: 'Nhà sạch', intro: 'Dọn nhà.' },
          { id: 't-be', name: 'Mẹ & bé', intro: 'Chăm bé.' },
        ]),
      },
      product: {
        findMany: jest.fn().mockResolvedValue(
          opts.rows ?? [
            { id: 'p-lau', categoryIds: ['c-nha'], shortDesc: null },
            { id: 'p-binh', categoryIds: ['c-be'], shortDesc: 'Rửa bình sữa.' },
            { id: 'p-het', categoryIds: [], shortDesc: null },
            { id: 'p-0d', categoryIds: [], shortDesc: null },
          ],
        ),
      },
      category: { findMany: jest.fn().mockResolvedValue([{ id: 'c-be', name: 'Đồ dùng em bé' }, { id: 'c-nha', name: 'Nhà cửa' }]) },
      article: { findMany: jest.fn().mockResolvedValue((opts.taken ?? []).map((slug) => ({ slug }))) },
      articleRedirect: { findMany: jest.fn().mockResolvedValue((opts.redirected ?? []).map((fromSlug) => ({ fromSlug }))) },
    };
    const catalog = {
      cardsByIds: jest.fn().mockResolvedValue([
        card('p-lau', 'nuoc-lau-san', 'Nước lau sàn'),
        card('p-binh', 'nuoc-rua-binh-sua', 'Nước rửa bình sữa', { salePrice: 79_000 }),
        card('p-het', 'hang-het', 'Hàng hết', { inStock: false }),
        card('p-0d', 'hang-0d', 'Hàng 0đ', { basePrice: 0 }),
      ]),
    };
    const articles = { create: jest.fn(async (dto: Record<string, unknown>) => ({ id: 'a-1', status: 'DRAFT', ...dto })) };
    const svc = new ArticleAiService(
      prisma as unknown as PrismaService,
      client as unknown as AnthropicClient,
      catalog as unknown as CatalogService,
      articles as unknown as ArticlesService,
    );
    return { svc, complete, prisma, catalog, articles };
  }

  it('đưa Claude hàng đang bán còn hàng (bỏ nhóm Mini ẩn), xếp theo từ khoá, có JSON Schema; lưu bài nháp với món có thật và chủ đề khớp tên', async () => {
    const { svc, complete, prisma, articles } = seoSetup({ taken: ['cach-rua-binh-sua-cho-be'] });
    const r = await svc.seoDraft({ brief: BRIEF, focusKeyword: '  rửa bình sữa ' }, 'admin-1');

    const where = (prisma.product.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0].where;
    expect(where.AND[0]).toMatchObject({ isActive: true, approvalStatus: 'APPROVED', variations: { some: { isActive: true, stock: { gt: 0 } } } });
    expect(where.AND[1]).toEqual({ NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE });

    const [, user, maxTokens, timeoutMs, opts] = complete.mock.calls[0] as unknown as [string, string, number, number, { jsonSchema: unknown }];
    expect([maxTokens, timeoutMs]).toEqual([4500, 50_000]);
    expect(opts.jsonSchema).toBe(ARTICLE_SEO_SCHEMA);
    expect(user.indexOf('nuoc-rua-binh-sua')).toBeLessThan(user.indexOf('nuoc-lau-san'));
    expect(user).toContain('"gia":79000');
    expect(user).not.toContain('hang-het');
    expect(user).not.toContain('hang-0d');

    expect(articles.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'cach-rua-binh-sua-cho-be-2',
        title: SEO_REPLY.title,
        productIds: ['p-binh'],
        topicId: 't-be',
        focusKeyword: 'rửa bình sữa',
        faq: SEO_REPLY.faq,
        sources: SOURCES,
      }),
      'admin-1',
    );
    const saved = (articles.create.mock.calls[0] as unknown as [{ bodyHtml: string }])[0].bodyHtml;
    expect(saved).toContain('{{product:nuoc-rua-binh-sua}}');
    expect(saved).not.toContain('hang-la');
    expect(r.article).toMatchObject({ id: 'a-1', status: 'DRAFT' });
    expect(r.outline).toEqual(['Rửa ngay sau cữ bú']);
    expect(r.claims).toEqual(expect.objectContaining({ block: [] }));
  });

  it('tiêu đề ra đúng slug dành riêng (vd "chu-de") thì lưu "chu-de-2", không báo lỗi sau khi đã gọi AI', async () => {
    const { svc, articles } = seoSetup({ reply: JSON.stringify({ ...SEO_REPLY, title: 'Chủ đề' }) });
    await svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1');
    expect(articles.create).toHaveBeenCalledWith(expect.objectContaining({ slug: 'chu-de-2' }), 'admin-1');
  });

  it('slug đang chuyển hướng sang bài khác cũng bị tránh, không 409 sau khi đã gọi AI', async () => {
    const { svc, articles } = seoSetup({ reply: JSON.stringify({ ...SEO_REPLY, title: 'Bài đã gộp' }), redirected: ['bai-da-gop'] });
    await svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1');
    expect(articles.create).toHaveBeenCalledWith(expect.objectContaining({ slug: 'bai-da-gop-2' }), 'admin-1');
  });

  it('chủ đề chọn sẵn: phải có thật (không có thì 400, không gọi model); có thì dùng đúng chủ đề đó', async () => {
    const missing = seoSetup();
    await expect(missing.svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình', topicId: 't-x' }, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(missing.complete).not.toHaveBeenCalled();

    const given = seoSetup();
    given.prisma.articleTopic.findUnique.mockResolvedValue({ id: 't-nha', name: 'Nhà sạch', intro: 'Dọn nhà.' });
    await given.svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình', topicId: 't-nha' }, 'admin-1');
    expect(given.prisma.articleTopic.findMany).not.toHaveBeenCalled();
    expect(given.articles.create).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't-nha' }), 'admin-1');
  });

  it('không còn món nào để gợi ý: 400, không gọi model', async () => {
    const { svc, complete } = seoSetup({ rows: [] });
    await expect(svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(complete).not.toHaveBeenCalled();
  });

  it('Claude trả chữ không đọc được: 502, không lưu bài; Claude quá hạn: 504', async () => {
    const bad = seoSetup({ reply: 'xin lỗi' });
    await expect(bad.svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1')).rejects.toBeInstanceOf(BadGatewayException);
    expect(bad.articles.create).not.toHaveBeenCalled();
    const slow = seoSetup({ reply: () => Promise.reject(new AnthropicCallError('hết giờ', 'timeout')) });
    await expect(slow.svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1')).rejects.toBeInstanceOf(GatewayTimeoutException);
  });

  it('chung cổng một lượt với soạn nháp thường: đang soạn SEO thì soạn nháp bị 503', async () => {
    let release!: (v: string) => void;
    const { svc } = seoSetup({ reply: () => new Promise<string>((res) => (release = res)) });
    const first = svc.seoDraft({ brief: BRIEF, focusKeyword: 'rửa bình' }, 'admin-1');
    await flush();
    await expect(svc.draft(INPUT)).rejects.toBeInstanceOf(ServiceUnavailableException);
    release(JSON.stringify(SEO_REPLY));
    await expect(first).resolves.toMatchObject({ article: { id: 'a-1' } });
  });
});
