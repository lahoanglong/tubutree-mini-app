import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { channelProductWhere } from '../catalog/miniapp-restricted';
import { COMMUNITY_MODERATORS } from '../../common/staff-permissions';
import type { AuthorBadge } from './author-badge';
import { DEFAULT_BANNED_KEYWORDS, containsBannedContent, parseBannedKeywords } from './content-filter';
import { PUBLIC_PREVIEW_DEFAULT, PUBLIC_PREVIEW_KEY, publicSnippet, publicTitle, redactContact } from './community-public-preview';

/** Cờ bật khối "Hỏi đáp" ở trang sản phẩm. Tắt (mặc định): API trả rỗng, web và Mini không vẽ gì. */
export const QA_ENABLED_KEY = 'catalog.qa_enabled';
export const QA_DEFAULT_ITEMS = 3;
export const QA_MAX_ITEMS = 5;
const ANSWER_MAX = 400;
/** Số bình luận đọc mỗi câu hỏi để chọn câu trả lời hiển thị. */
const COMMENTS_READ = 20;
/** Cờ cho phép câu "hay nhất" của KHÁCH lên trang bán hàng (mặc định tắt: bình luận không qua duyệt, chờ cơ chế duyệt của admin). */
export const QA_CUSTOMER_ANSWERS_KEY = 'catalog.qa_customer_answers_enabled';
/** Nhóm việc của STAFF được tính là người trả lời chính thức (nhãn Chuyên gia). ADMIN luôn được. Cấu hình ở Config; mặc định như nhóm kiểm duyệt cộng đồng. */
export const QA_EXPERT_GROUPS_KEY = 'catalog.qa_expert_groups';

export interface AnswerPolicy {
  customerAnswers: boolean;
  expertGroups: readonly string[];
}
export const DEFAULT_ANSWER_POLICY: AnswerPolicy = { customerAnswers: false, expertGroups: COMMUNITY_MODERATORS };

const toGroups = (raw: unknown): readonly string[] =>
  Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string' && g.length > 0) : DEFAULT_ANSWER_POLICY.expertGroups;

/** ADMIN, hoặc STAFF có ít nhất một nhóm việc trong `groups`. Nhân viên không nhóm (thu ngân, chấm công) không phải chuyên gia. */
export function isQaExpert(user: { role: string; staffPermissions?: readonly string[] | null }, groups: readonly string[]): boolean {
  if (user.role === 'ADMIN') return true;
  return user.role === 'STAFF' && (user.staffPermissions ?? []).some((g) => groups.includes(g));
}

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
  /** Số câu đang hiện (= `items.length`): đếm riêng ở DB sẽ tính cả câu bị `pickAnswer` loại nên lệch với số câu khách thấy. */
  total: number;
  items: ProductQuestionItem[];
}

interface CommentRow {
  id: string;
  userId: string;
  body: string;
  createdAt: Date;
  user: { role: string; staffPermissions?: readonly string[] | null };
}
interface QuestionRow {
  id: string;
  userId: string;
  title: string | null;
  body: string;
  createdAt: Date;
  editedAt?: Date | null;
  bestCommentId: string | null;
  comments: CommentRow[];
  _count?: { comments: number };
}

/** Tên miền trần hay link nhóm Zalo: bộ lọc từ cấm chỉ bắt link có `http(s)://`, nên câu của khách phải qua thêm luật này. */
const BARE_LINK = /\b[\p{L}\p{N}-]+\.(?:vn|com|net|org|me|shop|xyz|info|biz|store|online|site|top|club|vip|app|link)\b|zalo\.me/iu;
const hasBareLink = (text: string) => BARE_LINK.test(text);

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);

/**
 * Câu trả lời hiển thị cho một câu hỏi. Chỉ hai loại được lên trang bán hàng: câu người hỏi chọn "hay nhất" và câu của nhân viên Tubu
 * (nhãn Chuyên gia). Bình luận của người lạ không tự thành câu trả lời (bình luận không qua duyệt, khách vãng lai cũng viết được), câu do
 * chính người hỏi viết không tính, và câu dính từ cấm/link lạ bị bỏ. Không trả danh tính tác giả; số điện thoại/email bị che.
 */
export function pickAnswer(
  q: Pick<QuestionRow, 'userId' | 'bestCommentId' | 'comments' | 'editedAt'>,
  banned: readonly string[] = DEFAULT_BANNED_KEYWORDS,
  policy: AnswerPolicy = DEFAULT_ANSWER_POLICY,
): ProductQuestionAnswer | null {
  const expert = (c: CommentRow) => isQaExpert(c.user, policy.expertGroups);
  const usable = q.comments.filter((c) => c.userId !== q.userId && !containsBannedContent(c.body, banned));
  // Câu hỏi sửa SAU khi câu trả lời được viết thì câu trả lời đang trả lời một câu hỏi khác: không ghép lên trang bán hàng dưới nhãn Chuyên gia.
  const stillMatches = (c: CommentRow) => !q.editedAt || q.editedAt <= c.createdAt;
  // Câu "hay nhất" do người hỏi chọn có thể do tài khoản của chính họ viết: câu của khách thường không được mang tên miền/link nhóm lên trang món.
  // Câu của khách chỉ lên khi cờ bật; mặc định chỉ câu của chuyên gia (ADMIN hoặc STAFF nhóm cấu hình).
  const best = q.bestCommentId
    ? usable.find((c) => c.id === q.bestCommentId && stillMatches(c) && (expert(c) || (policy.customerAnswers && !hasBareLink(c.body))))
    : undefined;
  const chosen = best ?? usable.find((c) => expert(c) && stillMatches(c));
  if (!chosen) return null;
  return { body: clip(redactContact(collapse(chosen.body)), ANSWER_MAX), badge: expert(chosen) ? 'EXPERT' : null, createdAt: chosen.createdAt };
}

const clampLimit = (n: number | undefined): number => {
  if (n === undefined || !Number.isFinite(n)) return QA_DEFAULT_ITEMS;
  return Math.max(1, Math.min(QA_MAX_ITEMS, Math.trunc(n)));
};

/**
 * Hỏi đáp trên trang sản phẩm, dựng trên bảng tin cộng đồng (không bảng mới): câu hỏi là bài loại QUESTION gắn sản phẩm (PostProductTag),
 * trả lời là bình luận, "hay nhất" là bestCommentId. Chỉ đọc. Chỉ hiện câu hỏi đã đăng VÀ có câu trả lời đủ điều kiện (xem `pickAnswer`): bài chờ
 * duyệt (người mới, từ cấm, link lạ), câu chưa ai trả lời và bình luận của tài khoản bị khoá không lộ ra trang sản phẩm. Cộng đồng đang tắt xem
 * trước công khai (`community.public_preview`) thì khối cũng tắt, vì câu trả lời vốn chỉ đọc được sau đăng nhập.
 */
@Injectable()
export class ProductQuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async forProduct(slug: string, limit?: number): Promise<ProductQuestions> {
    const off: ProductQuestions = { enabled: false, total: 0, items: [] };
    if (!(await this.config.get<boolean>(QA_ENABLED_KEY, false))) return off;
    if ((await this.config.get<boolean>(PUBLIC_PREVIEW_KEY, PUBLIC_PREVIEW_DEFAULT)) !== true) return off;
    const product = await this.prisma.product.findFirst({
      where: channelProductWhere({ slug, ...PUBLIC_PRODUCT_WHERE }),
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const [customerAnswers, groupsRaw] = await Promise.all([
      this.config.get<boolean>(QA_CUSTOMER_ANSWERS_KEY, false),
      this.config.get<unknown>(QA_EXPERT_GROUPS_KEY, DEFAULT_ANSWER_POLICY.expertGroups),
    ]);
    const policy: AnswerPolicy = { customerAnswers: customerAnswers === true, expertGroups: toGroups(groupsRaw) };
    const where = {
      kind: 'QUESTION' as const,
      status: 'PUBLISHED' as const,
      user: { isBlocked: false },
      productTags: { some: { productId: product.id } },
      OR: [
        ...(policy.customerAnswers ? [{ bestCommentId: { not: null } }] : []),
        {
          comments: {
            some: {
              isRemoved: false,
              user: { isBlocked: false, OR: [{ role: 'ADMIN' as const }, { role: 'STAFF' as const, staffPermissions: { hasSome: [...policy.expertGroups] } }] },
            },
          },
        },
      ],
    };
    const banned = parseBannedKeywords(await this.config.get<unknown>('community.banned_keywords', DEFAULT_BANNED_KEYWORDS));
    const rows = await this.prisma.feedPost.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: clampLimit(limit),
      select: {
        id: true,
        userId: true,
        title: true,
        body: true,
        createdAt: true,
        editedAt: true,
        bestCommentId: true,
        _count: { select: { comments: { where: { isRemoved: false } } } },
        comments: {
          where: { isRemoved: false, user: { isBlocked: false } },
          orderBy: { createdAt: 'asc' },
          take: COMMENTS_READ,
          select: { id: true, userId: true, body: true, createdAt: true, user: { select: { role: true, staffPermissions: true } } },
        },
      },
    });
    const items: ProductQuestionItem[] = [];
    for (const r of rows as QuestionRow[]) {
      const answer = pickAnswer(r, banned, policy);
      if (!answer) continue;
      const snippet = publicSnippet(r.body);
      items.push({
        id: r.id,
        title: publicTitle(r.title) ?? snippet,
        body: snippet,
        createdAt: r.createdAt,
        answerCount: r._count?.comments ?? r.comments.length,
        answer,
      });
    }
    return { enabled: true, total: items.length, items };
  }
}
