import { BadGatewayException, BadRequestException, GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { AnthropicCallError, type AnthropicClient } from '../ai-advisor/anthropic.client';
import type { PrismaService } from '../../prisma/prisma.service';
import { ArticleAiService } from './article-ai.service';

const REPLY = {
  title: 'Cách vệ sinh bình sữa cho bé',
  description: 'Gợi ý rửa bình sữa gọn.',
  bodyHtml: '<h2>Rửa đúng cách</h2><p>Rửa ngay sau mỗi cữ bú.</p><p>{{product:nuoc-rua-binh-sua}}</p>',
  faq: [{ q: 'Rửa mấy lần?', a: 'Sau mỗi cữ.' }],
};

const flush = () => new Promise<void>((res) => setImmediate(res));

const PRODUCT = { slug: 'nuoc-rua-binh-sua', name: 'Nước rửa bình sữa', brand: 'Pineboo', shortDesc: null, description: 'Mô tả.', ingredients: null };
const INPUT = { focusKeyword: 'vệ sinh bình sữa', topicId: 'topic-me-va-be', productIds: ['p1'] };

function setup(opts: { configured?: boolean; reply?: string | (() => Promise<string>) } = {}) {
  const complete = jest.fn(async () => (typeof opts.reply === 'function' ? opts.reply() : (opts.reply ?? JSON.stringify(REPLY))));
  const client = { isConfigured: jest.fn(() => opts.configured ?? true), complete };
  const prisma = {
    articleTopic: { findUnique: jest.fn().mockResolvedValue({ name: 'Mẹ & bé', intro: 'Gợi ý chăm sóc đồ dùng của bé.' }) },
    product: { findMany: jest.fn().mockResolvedValue([PRODUCT]) },
  };
  const svc = new ArticleAiService(prisma as unknown as PrismaService, client as unknown as AnthropicClient);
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
