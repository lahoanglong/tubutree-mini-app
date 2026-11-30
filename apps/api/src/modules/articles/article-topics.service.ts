import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ARTICLE_SLUG_RE, articleClaimLevels } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateArticleTopicDto, UpdateArticleTopicDto } from './dto/article-topic.dto';
import { normalizeCover } from './articles.service';

export interface ArticleTopicSummary {
  slug: string;
  name: string;
  intro: string;
  coverImage: string | null;
  /** Số bài PUBLISHED của chủ đề. */
  articleCount: number;
}

const PUBLISHED_COUNT = { select: { articles: { where: { status: 'PUBLISHED' } } } } as const;

const PUBLIC_SELECT = { slug: true, name: true, intro: true, coverImage: true, _count: PUBLISHED_COUNT } satisfies Prisma.ArticleTopicSelect;
const ADMIN_SELECT = { ...PUBLIC_SELECT, id: true, sortOrder: true, isActive: true } satisfies Prisma.ArticleTopicSelect;

type PublicRow = Prisma.ArticleTopicGetPayload<{ select: typeof PUBLIC_SELECT }>;

const toSummary = (t: PublicRow): ArticleTopicSummary => ({ slug: t.slug, name: t.name, intro: t.intro, coverImage: t.coverImage, articleCount: t._count.articles });

const isP2002 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

/** Tên và đoạn mở của chủ đề hiện công khai (đoạn mở còn vào meta description) nên qua cùng mức CHẶN của bài viết. */
function assertTopicText(label: string, text: string | undefined) {
  if (text === undefined) return;
  const { block } = articleClaimLevels(text);
  if (block.length > 0) throw new BadRequestException(`${label} có chữ không được dùng (hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối): "${block[0]}"`);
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
    const rows = await this.prisma.articleTopic.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], select: PUBLIC_SELECT });
    return rows.map(toSummary);
  }

  async getPublic(slug: string): Promise<ArticleTopicSummary> {
    const t = await this.prisma.articleTopic.findFirst({ where: { slug, isActive: true }, select: PUBLIC_SELECT });
    if (!t) throw new NotFoundException('Không tìm thấy chủ đề');
    return toSummary(t);
  }

  async adminList() {
    const rows = await this.prisma.articleTopic.findMany({ orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], select: ADMIN_SELECT });
    return rows.map((t) => ({ id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive }));
  }

  async create(dto: CreateArticleTopicDto) {
    assertTopicText('Tên chủ đề', dto.name);
    assertTopicText('Đoạn mở', dto.intro);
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
        select: ADMIN_SELECT,
      });
      return { id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive };
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có chủ đề khác dùng.') : e;
    }
  }

  async update(id: string, dto: UpdateArticleTopicDto) {
    const cur = await this.prisma.articleTopic.findUnique({ where: { id }, select: { id: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy chủ đề');
    assertTopicText('Tên chủ đề', dto.name);
    assertTopicText('Đoạn mở', dto.intro);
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
        select: ADMIN_SELECT,
      });
      return { id: t.id, ...toSummary(t), sortOrder: t.sortOrder, isActive: t.isActive };
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có chủ đề khác dùng.') : e;
    }
  }
}
