import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { ArticleTopicsService } from './article-topics.service';

const NOW = new Date('2026-11-30T15:00:00.000Z');
const topic = (over: Record<string, unknown> = {}) => ({
  id: 'topic-me-va-be',
  slug: 'me-va-be',
  name: 'Mẹ & bé',
  intro: 'Gợi ý chăm sóc đồ dùng của bé mỗi ngày.',
  coverImage: null as string | null,
  sortOrder: 2,
  isActive: true,
  createdAt: NOW,
  updatedAt: NOW,
  _count: { articles: 3 },
  ...over,
});

function setup() {
  const prisma = {
    articleTopic: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => topic(data)),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => topic(data)),
    },
  };
  return { prisma, svc: new ArticleTopicsService(prisma as unknown as PrismaService) };
}

describe('ArticleTopicsService công khai', () => {
  it('chỉ chủ đề đang bật, theo thứ tự sortOrder; articleCount là số bài PUBLISHED', async () => {
    const { prisma, svc } = setup();
    prisma.articleTopic.findMany.mockResolvedValue([topic()]);
    const list = await svc.listPublic();
    expect(prisma.articleTopic.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
        select: expect.objectContaining({ _count: { select: { articles: { where: { status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: expect.any(Date) } }] }] } } } } }),
      }),
    );
    expect(list).toEqual([{ slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Gợi ý chăm sóc đồ dùng của bé mỗi ngày.', coverImage: null, articleCount: 3 }]);
  });

  it('một chủ đề theo slug; chủ đề tắt hoặc không có: 404', async () => {
    const { prisma, svc } = setup();
    await expect(svc.getPublic('khong-co')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.articleTopic.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'khong-co', isActive: true } }));
    prisma.articleTopic.findFirst.mockResolvedValue(topic());
    await expect(svc.getPublic('me-va-be')).resolves.toMatchObject({ slug: 'me-va-be', articleCount: 3 });
  });
});

describe('ArticleTopicsService admin', () => {
  it('danh sách admin gồm cả chủ đề đã tắt, kèm id và trạng thái', async () => {
    const { prisma, svc } = setup();
    prisma.articleTopic.findMany.mockResolvedValue([topic({ isActive: false })]);
    const list = await svc.adminList();
    expect(prisma.articleTopic.findMany).toHaveBeenCalledWith(expect.not.objectContaining({ where: expect.anything() }));
    expect(list[0]).toMatchObject({ id: 'topic-me-va-be', isActive: false, sortOrder: 2, articleCount: 3 });
  });

  it('tạo chủ đề: cắt khoảng trắng, ảnh chỉ http(s)', async () => {
    const { prisma, svc } = setup();
    await svc.create({ slug: 'cham-soc-be', name: ' Chăm sóc bé ', intro: ' Mẹo cho mẹ. ', coverImage: 'https://img.test/a.jpg', sortOrder: 5 });
    expect(prisma.articleTopic.create.mock.calls[0]![0].data).toMatchObject({ slug: 'cham-soc-be', name: 'Chăm sóc bé', intro: 'Mẹo cho mẹ.', coverImage: 'https://img.test/a.jpg', sortOrder: 5 });
    await expect(svc.create({ slug: 'cham-soc-be', name: 'x', intro: 'y', coverImage: 'javascript:alert(1)' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('slug sai khuôn: 400', async () => {
    const { prisma, svc } = setup();
    for (const slug of ['Me-Va-Be', 'mẹ-và-bé', 'a--b', '-a']) {
      await expect(svc.create({ slug, name: 'x', intro: 'y' })).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.articleTopic.create).not.toHaveBeenCalled();
  });

  it('tên hay đoạn mở có chữ thuộc mức CHẶN của bài: 400 (đoạn này vào meta trang chủ đề)', async () => {
    const { prisma, svc } = setup();
    await expect(svc.create({ slug: 'x', name: 'Chữa bệnh', intro: 'y' })).rejects.toThrow(/Tên chủ đề/);
    await expect(svc.create({ slug: 'x', name: 'x', intro: 'Sản phẩm tốt nhất thị trường.' })).rejects.toThrow(/Đoạn mở/);
    expect(prisma.articleTopic.create).not.toHaveBeenCalled();
  });

  it('tên hay đoạn mở có chữ trong < >, chữ nối dấu hay không dấu của mức CHẶN: 400', async () => {
    const { prisma, svc } = setup();
    for (const [name, intro] of [
      ['Mẹo <chữa ho>', 'y'],
      ['x', 'Sản phẩm kháng-khuẩn'],
      ['x', 'Meo dieu tri ho tai nha'],
    ] as const) {
      await expect(svc.create({ slug: 'x', name, intro })).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.articleTopic.create).not.toHaveBeenCalled();
  });

  describe('chữ CẢNH BÁO của tên và đoạn mở cần ADMIN xác nhận (warnAck)', () => {
    it('tạo: có chữ cảnh báo mà không xác nhận thì 400 nêu từ; xác nhận đủ thì tạo và warnAck không đi vào dữ liệu', async () => {
      const { prisma, svc } = setup();
      await expect(svc.create({ slug: 'x', name: 'Nước rửa tự nhiên', intro: 'Chọn loại an toàn cho da tay.' })).rejects.toThrow('tự nhiên, an toàn');
      expect(prisma.articleTopic.create).not.toHaveBeenCalled();
      await svc.create({ slug: 'x', name: 'Nước rửa tự nhiên', intro: 'Chọn loại an toàn cho da tay.', warnAck: ['Tự nhiên', ' an toàn '] });
      const data = prisma.articleTopic.create.mock.calls[0]![0].data;
      expect(data).toMatchObject({ name: 'Nước rửa tự nhiên' });
      expect(data).not.toHaveProperty('warnAck');
    });

    it('xác nhận thiếu một từ: 400 nêu từ còn thiếu', async () => {
      const { prisma, svc } = setup();
      await expect(svc.create({ slug: 'x', name: 'Nước rửa tự nhiên', intro: 'Chọn loại an toàn.', warnAck: ['tự nhiên'] })).rejects.toThrow(/an toàn/);
      expect(prisma.articleTopic.create).not.toHaveBeenCalled();
    });

    it('warnAck không cứu được chữ CHẶN', async () => {
      const { prisma, svc } = setup();
      await expect(svc.create({ slug: 'x', name: 'Chữa bệnh', intro: 'y', warnAck: ['chữa'] })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.articleTopic.create).not.toHaveBeenCalled();
    });

    it('sửa: chỉ quét ô gửi lên; đổi tên có chữ cảnh báo cần xác nhận, tắt chủ đề thì không', async () => {
      const { prisma, svc } = setup();
      prisma.articleTopic.findUnique.mockResolvedValue(topic({ intro: 'Công thức tự nhiên cho cả nhà.' }));
      await svc.update('topic-me-va-be', { isActive: false });
      expect(prisma.articleTopic.update).toHaveBeenCalledTimes(1);
      await expect(svc.update('topic-me-va-be', { name: 'Nước rửa lành tính' })).rejects.toThrow(/lành tính/);
      expect(prisma.articleTopic.update).toHaveBeenCalledTimes(1);
      await svc.update('topic-me-va-be', { name: 'Nước rửa lành tính', warnAck: ['lành tính'] });
      expect(prisma.articleTopic.update).toHaveBeenCalledTimes(2);
      expect(prisma.articleTopic.update.mock.calls[1]![0].data).not.toHaveProperty('warnAck');
    });
  });

  it('slug trùng thành 409', async () => {
    const { prisma, svc } = setup();
    prisma.articleTopic.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(svc.create({ slug: 'me-va-be', name: 'x', intro: 'y' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('sửa một phần: chỉ ghi trường gửi lên; tắt chủ đề; xoá ảnh bằng null', async () => {
    const { prisma, svc } = setup();
    prisma.articleTopic.findUnique.mockResolvedValue(topic({ coverImage: 'https://img.test/a.jpg' }));
    await svc.update('topic-me-va-be', { isActive: false, coverImage: null });
    expect(prisma.articleTopic.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'topic-me-va-be' }, data: { isActive: false, coverImage: null } }));
  });

  it('sửa chủ đề không có: 404; chữ mới thuộc mức CHẶN: 400', async () => {
    const { prisma, svc } = setup();
    await expect(svc.update('x', { name: 'a' })).rejects.toBeInstanceOf(NotFoundException);
    prisma.articleTopic.findUnique.mockResolvedValue(topic());
    await expect(svc.update('topic-me-va-be', { intro: 'Giúp chữa nứt da.' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.articleTopic.update).not.toHaveBeenCalled();
  });
});
