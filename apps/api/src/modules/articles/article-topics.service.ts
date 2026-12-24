import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ARTICLE_SLUG_RE, articleClaimTexts } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateArticleTopicDto, UpdateArticleTopicDto } from './dto/article-topic.dto';
import { normalizeCover } from './articles.service';
import { publicArticleWhere } from './public-article';

export interface ArticleTopicSummary {
  slug: string;
  name: string;
  intro: string;
  coverImage: string | null;
  /** Số bài khách đang thấy của chủ đề (không tính bài hẹn giờ chưa tới). */
  articleCount: number;
}

// Hàm chứ không phải hằng: mốc "bây giờ" phải lấy ở từng lần đọc.
const publicSelect = () =>
  ({ slug: true, name: true, intro: true, coverImage: true, _count: { select: { articles: { where: publicArticleWhere(new Date()) } } } }) satisfies Prisma.ArticleTopicSelect;
const adminSelect = () => ({ ...publicSelect(), id: true, sortOrder: true, isActive: true }) satisfies Prisma.ArticleTopicSelect;

type PublicRow = Prisma.ArticleTopicGetPayload<{ select: ReturnType<typeof publicSelect> }>;

const toSummary = (t: PublicRow): ArticleTopicSummary => ({ slug: t.slug, name: t.name, intro: t.intro, coverImage: t.coverImage, articleCount: t._count.articles });

const isP2002 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

const TOPIC_FIELD_LABEL = { name: 'Tên chủ đề', intro: 'Đoạn mở' } as const;

/**
 * Tên và đoạn mở của chủ đề hiện công khai (đoạn mở còn vào meta description) nên qua cùng bộ lọc 2 mức của bài viết, chỉ với các ô gửi lên:
 * câu CHẶN bị từ chối; chữ CẢNH BÁO bị từ chối trừ khi `warnAck` (ADMIN đã tích) phủ hết. Chủ đề không lưu `warnAck`, nên mỗi lần đổi chữ phải xác nhận lại.
 */
function assertTopicText(fields: { name?: string; intro?: string }, warnAck: readonly string[] | undefined) {
  const parts = (['name', 'intro'] as const).flatMap((field) => (fields[field] === undefined ? [] : [{ field, text: fields[field] }]));
  const { block, warn } = articleClaimTexts(parts);
  if (block.length > 0) {
    const first = block[0]!;
    throw new BadRequestException(`${TOPIC_FIELD_LABEL[first.field]} có chữ không được dùng (hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối): "${first.sentence}"`);
  }
  const acked = new Set((warnAck ?? []).map((w) => w.trim().toLowerCase()));
  const unacked = warn.filter((w) => !acked.has(w));
  if (unacked.length > 0) throw new BadRequestException(`Tên hoặc đoạn mở còn chữ cần xác nhận: ${unacked.join(', ')}. Tích xác nhận từng từ rồi lưu lại.`);
}

/** Độ dài tối đa của slug do DTO chặn (`@MaxLength(TOPIC_SLUG_MAX)`); ở đây chỉ kiểm khuôn chữ. */
function assertTopicSlug(slug: string): string {
  if (!ARTICLE_SLUG_RE.test(slug)) throw new BadRequestException('Slug chỉ gồm chữ thường không dấu, số và dấu gạch nối (vd me-va-be).');
  return slug;
}

/** Chủ đề của Cẩm nang: trang trụ cột /cam-nang/chu-de/<slug>. Công khai chỉ thấy chủ đề đang bật. */
@Injectable()
export class ArticleTopicsService {
  constructor(private readonly prisma: PrismaService) {}

  async listPublic(): Promise<ArticleTopicSummary[]> {
    const rows = await this.prisma.articleTopic.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], select: publicSelect() });
    return rows.map(toSummary);
  }

  async getPublic(slug: string): Promise<ArticleTopicSummary> {
    const t = await this.prisma.articleTopic.findFirst({ where: { slug, isActive: true }, select: publicSelect() });
    if (!t) throw new NotFoundException('Không tìm thấy chủ đề');
    return toSummary(t);
  }

  async adminList() {
    const rows = await this.prisma.articleTopic.findMany({ orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], select: adminSelect() });
    return rows.map((t) => ({ id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive }));
  }

  async create(dto: CreateArticleTopicDto) {
    assertTopicText(dto, dto.warnAck);
    try {
      const t = await this.prisma.articleTopic.create({
        data: {
          slug: assertTopicSlug(dto.slug),
          name: dto.name.trim(),
          intro: dto.intro.trim(),
          coverImage: normalizeCover(dto.coverImage),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: adminSelect(),
      });
      return { id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive };
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có chủ đề khác dùng.') : e;
    }
  }

  async update(id: string, dto: UpdateArticleTopicDto) {
    const cur = await this.prisma.articleTopic.findUnique({ where: { id }, select: { id: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy chủ đề');
    assertTopicText(dto, dto.warnAck);
    try {
      const t = await this.prisma.articleTopic.update({
        where: { id },
        data: {
          ...(dto.slug !== undefined ? { slug: assertTopicSlug(dto.slug) } : {}),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.intro !== undefined ? { intro: dto.intro.trim() } : {}),
          ...(dto.coverImage !== undefined ? { coverImage: normalizeCover(dto.coverImage) } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: adminSelect(),
      });
      return { id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive };
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có chủ đề khác dùng.') : e;
    }
  }
}
