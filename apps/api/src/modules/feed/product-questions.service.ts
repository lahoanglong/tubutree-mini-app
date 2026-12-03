import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { channelProductWhere } from '../catalog/miniapp-restricted';
import { authorBadge, type AuthorBadge } from './author-badge';

/** Cờ bật khối "Hỏi đáp" ở trang sản phẩm. Tắt (mặc định): API trả rỗng, web và Mini không vẽ gì. */
export const QA_ENABLED_KEY = 'catalog.qa_enabled';
export const QA_DEFAULT_ITEMS = 3;
export const QA_MAX_ITEMS = 5;
const QUESTION_SNIPPET_MAX = 240;
const ANSWER_MAX = 400;
/** Số bình luận đọc mỗi câu hỏi để chọn câu trả lời hiển thị; đủ cho luật "hay nhất, rồi nhân viên, rồi đầu tiên". */
const COMMENTS_READ = 20;

export interface ProductQuestionAnswer {
  body: string;
  badge: AuthorBadge;
  createdAt: Date;
}

export interface ProductQuestionItem {
  id: string;
  title: string;
  body: string;
  createdAt: Date;
  answerCount: number;
  answer: ProductQuestionAnswer;
}

export interface ProductQuestions {
  enabled: boolean;
  /** Tổng số câu hỏi đã có trả lời của món này (kể cả phần không liệt kê). */
  total: number;
  items: ProductQuestionItem[];
}

interface CommentRow {
  id: string;
  body: string;
  createdAt: Date;
  user: { role: string };
}
interface QuestionRow {
  id: string;
  title: string | null;
  body: string;
  createdAt: Date;
  bestCommentId: string | null;
  comments: CommentRow[];
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);

/** Nội dung câu hỏi gọn một dòng cho khối trang sản phẩm. */
export function questionSnippet(body: string): string {
  return clip(collapse(body), QUESTION_SNIPPET_MAX);
}

/**
 * Câu trả lời hiển thị cho một câu hỏi: câu người hỏi chọn "hay nhất" nếu còn, rồi câu đầu tiên của nhân viên (nhãn Chuyên gia), rồi câu đầu tiên.
 * Không trả danh tính tác giả, chỉ nhãn Chuyên gia suy từ vai trò.
 */
export function pickAnswer(q: Pick<QuestionRow, 'bestCommentId' | 'comments'>): ProductQuestionAnswer | null {
  const best = q.bestCommentId ? q.comments.find((c) => c.id === q.bestCommentId) : undefined;
  const chosen = best ?? q.comments.find((c) => authorBadge(c.user.role) === 'EXPERT') ?? q.comments[0];
  if (!chosen) return null;
  return { body: clip(collapse(chosen.body), ANSWER_MAX), badge: authorBadge(chosen.user.role), createdAt: chosen.createdAt };
}

const clampLimit = (n: number | undefined): number => {
  if (n === undefined || !Number.isFinite(n)) return QA_DEFAULT_ITEMS;
  return Math.max(1, Math.min(QA_MAX_ITEMS, Math.trunc(n)));
};

/**
 * Hỏi đáp trên trang sản phẩm, dựng trên bảng tin cộng đồng (không bảng mới): câu hỏi là bài loại QUESTION gắn sản phẩm (PostProductTag),
 * trả lời là bình luận, "hay nhất" là bestCommentId. Chỉ đọc. Chỉ hiện câu hỏi đã đăng VÀ đã có trả lời: bài chờ duyệt (người mới, từ cấm,
 * link lạ) và câu chưa ai trả lời không lộ ra trang sản phẩm.
 */
@Injectable()
export class ProductQuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async forProduct(slug: string, limit?: number): Promise<ProductQuestions> {
    if (!(await this.config.get<boolean>(QA_ENABLED_KEY, false))) return { enabled: false, total: 0, items: [] };
    const product = await this.prisma.product.findFirst({
      where: channelProductWhere({ slug, ...PUBLIC_PRODUCT_WHERE }),
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const where = {
      kind: 'QUESTION' as const,
      status: 'PUBLISHED' as const,
      productTags: { some: { productId: product.id } },
      comments: { some: { isRemoved: false } },
    };
    const [rows, total] = await Promise.all([
      this.prisma.feedPost.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: clampLimit(limit),
        select: {
          id: true,
          title: true,
          body: true,
          createdAt: true,
          bestCommentId: true,
          comments: {
            where: { isRemoved: false },
            orderBy: { createdAt: 'asc' },
            take: COMMENTS_READ,
            select: { id: true, body: true, createdAt: true, user: { select: { role: true } } },
          },
        },
      }),
      this.prisma.feedPost.count({ where }),
    ]);
    const items: ProductQuestionItem[] = [];
    for (const r of rows as QuestionRow[]) {
      const answer = pickAnswer(r);
      if (!answer) continue;
      items.push({
        id: r.id,
        title: collapse(r.title ?? '') || questionSnippet(r.body),
        body: questionSnippet(r.body),
        createdAt: r.createdAt,
        answerCount: r.comments.length,
        answer,
      });
    }
    return { enabled: true, total, items };
  }
}
