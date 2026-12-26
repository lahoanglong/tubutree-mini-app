'use client';

import type { ArticleBrief, ArticleClaimProblem, ArticleQualityInput, ArticleQualityReport, PlaceCheckStatus } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';

export type ArticleStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED';

/** Tên người soạn khi để trống: cùng chữ với `ARTICLE_BYLINE_DEFAULT` của API (`dto/article.dto.ts`). */
export const BYLINE_DEFAULT = 'Biên tập Tubu Tree';

/** Một dòng của `GET /admin/articles` (`ArticlesService.adminList` ở `apps/api/src/modules/articles/articles.service.ts`). */
export interface AdminArticleRow {
  id: string;
  slug: string;
  title: string;
  status: ArticleStatus;
  topicId: string | null;
  /** Mốc hẹn đăng. Bài `PUBLISHED` có mốc ở tương lai là đang hẹn giờ, khách chưa thấy; lúc đó `publishedAt` bằng chính mốc này. */
  scheduledAt: string | null;
  publishedAt: string | null;
  contentUpdatedAt: string;
  updatedAt: string;
  coverImage: string | null;
  /** Ẩn khỏi Google; null như false. */
  noindex?: boolean | null;
}

/** Bài mà link của một bài chưa đăng đang dẫn tới; `live` false khi bài đích đang bị gỡ (link cũ tạm 404). */
export interface ArticleRedirectTo {
  slug: string;
  title: string;
  live: boolean;
}

/** Cùng luật với `isScheduledArticle` của API (`apps/api/src/modules/articles/public-article.ts`). */
export const isScheduledArticle = (a: Pick<AdminArticleRow, 'status' | 'scheduledAt'>): boolean =>
  a.status === 'PUBLISHED' && !!a.scheduledAt && Date.parse(a.scheduledAt) > Date.now();

export interface ArticleFaqItem {
  q: string;
  a: string;
}

export interface ArticleSourceItem {
  label: string;
  url: string;
}

/** Bản đầy đủ của một bài (`GET /admin/articles/:id`, cũng là thân trả về của POST/PATCH/submit/publish/unpublish). `faq` và `sources` lưu dạng Json: đọc bằng `listOf*`. */
export interface AdminArticle extends AdminArticleRow {
  description: string;
  coverAlt: string | null;
  bodyHtml: string;
  focusKeyword: string | null;
  faq: unknown;
  sources: unknown;
  bylineName: string;
  expertName: string | null;
  expertTitle: string | null;
  reviewedAt: string | null;
  warnAck: string[];
  productIds: string[];
  products: { id: string; name: string; slug: string | null; onSale: boolean }[];
  redirectTo?: ArticleRedirectTo | null;
}

/** Ý định của người soạn. Không có `status`: máy chủ không nhận, đổi trạng thái đi qua `submitArticle` / `publishArticle` / `unpublishArticle`. */
export interface ArticleInput {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  bodyHtml: string;
  productIds: string[];
  topicId: string | null;
  focusKeyword: string | null;
  faq: ArticleFaqItem[];
  sources: ArticleSourceItem[];
  bylineName: string;
  expertName: string | null;
  expertTitle: string | null;
  noindex: boolean;
}

export const listOfFaq = (v: unknown): ArticleFaqItem[] =>
  Array.isArray(v) ? v.flatMap((x) => (x && typeof x.q === 'string' && typeof x.a === 'string' ? [{ q: x.q, a: x.a }] : [])) : [];

export const listOfSources = (v: unknown): ArticleSourceItem[] =>
  Array.isArray(v) ? v.flatMap((x) => (x && typeof x.label === 'string' && typeof x.url === 'string' ? [{ label: x.label, url: x.url }] : [])) : [];

/** Bản nháp AI trả về (`ArticleAiService.draft`): chưa ghi gì vào DB. */
export interface ArticleAiDraft {
  title: string;
  description: string;
  bodyHtml: string;
  faq: ArticleFaqItem[];
  /** Nguồn trong phiếu, đúng thứ tự: chữ "nguồn 1" trong bài là dòng đầu. */
  sources: ArticleSourceItem[];
  slug: string;
  claims: { block: ArticleClaimProblem[]; warn: string[] };
  legacyOverlap: string[];
}

export interface ArticleAiDraftInput {
  focusKeyword: string;
  topicId: string;
  productIds: string[];
  brief: ArticleBrief;
}

/** "AI soạn bài SEO": máy chủ lưu luôn một bài nháp (chưa đăng) và trả bài đó, kèm dàn ý (đúng các tiêu đề h2 trong bài) và báo cáo chữ. */
export interface ArticleSeoDraft {
  article: AdminArticle;
  outline: string[];
  claims: { block: ArticleClaimProblem[]; warn: string[] };
  legacyOverlap: string[];
}

/** Từ khoá, phiếu và chủ đề (null là để AI tự xếp): máy chủ tự lấy hàng đang bán còn hàng. */
export interface ArticleSeoDraftInput {
  focusKeyword: string;
  topicId: string | null;
  brief: ArticleBrief;
}

/** Một chủ đề ở `GET /admin/article-topics`: kèm chủ đề đang tắt; `articleCount` chỉ đếm bài đã đăng. */
export interface AdminArticleTopic {
  id: string;
  slug: string;
  name: string;
  intro: string;
  coverImage: string | null;
  articleCount: number;
  sortOrder: number;
  isActive: boolean;
}

export interface ArticleTopicInput {
  slug: string;
  name: string;
  intro: string;
  coverImage: string | null;
  sortOrder: number;
  isActive: boolean;
}

/** Một gợi ý của `GET /admin/articles/:id/link-suggestions` (`suggestArticleLinks` của API), tính trên thân bài đã lưu. */
export interface ArticleLinkSuggestion {
  kind: 'article' | 'topic' | 'product' | 'page';
  anchor: string;
  context: string;
  before: string;
  after: string;
  href: string;
  label: string;
  reason: string;
}

/** Thêm vào thân PATCH một bài: `warnAck` chỉ ADMIN sửa bài đang đăng gửi (máy chủ bỏ qua với bài chưa đăng); `expectedUpdatedAt` là phiên bản máy khách đã tải, khác bản đang lưu thì 409. */
export interface ArticleSaveExtras {
  warnAck?: string[];
  expectedUpdatedAt?: string;
}

/** Chủ đề kèm các từ cảnh báo ADMIN đã tích (không lưu vào DB, chỉ để máy chủ cho qua bộ lọc chữ). */
export type ArticleTopicSave = ArticleTopicInput & { warnAck: string[] };

/** Một địa điểm ở `GET /admin/places` (`PlacesService` của API): chỉ chữ biên tập, không có dữ liệu của Google. */
export interface AdminPlace {
  id: string;
  slug: string;
  name: string;
  area: string;
  kind: string;
  googlePlaceId: string | null;
  note: string;
  photoUrl: string | null;
  openingHours: string | null;
  mapsUrl: string;
  status: PlaceCheckStatus;
  checkedAt: string | null;
  expiresAt: string | null;
  checkedByName: string | null;
  deletedAt: string | null;
}

export type PlaceView = 'all' | 'due' | 'deleted';

/** Ba ô không bắt buộc gửi chuỗi rỗng khi bỏ trống; máy chủ lưu thành null. */
export interface PlaceInput {
  slug: string;
  name: string;
  area: string;
  kind: string;
  note: string;
  openingHours: string;
  photoUrl: string;
  googlePlaceId: string;
}
export type PlaceSave = PlaceInput & { warnAck: string[] };

export interface AdminPlacePage {
  data: AdminPlace[];
  meta: { page: number; limit: number; total: number };
  dueCount: number;
}

export const PLACES_KEY = ['admin', 'places'] as const;
export const ARTICLES_KEY = ['admin', 'articles'] as const;
export const TOPICS_KEY = ['admin', 'article-topics'] as const;

const BASE = '/admin/articles';
const TOPICS = '/admin/article-topics';
/** Soạn bài chạy tới 50 giây phía máy chủ (`ARTICLE_AI_TIMEOUT_MS`): hạn của máy khách phải dài hơn. */
const AI_DRAFT_TIMEOUT_MS = 60_000;

export const listAdminArticles = () => apiFetch<AdminArticleRow[]>(BASE);
export const getAdminArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`);
// wave-preflight-ignore mock-api-fallback: chỉ gọi khi bấm "Gợi ý liên kết"; spec tự mock
export const listArticleLinkSuggestions = (id: string) => apiFetch<ArticleLinkSuggestion[]>(`${BASE}/${encodeURIComponent(id)}/link-suggestions`);
export const createArticle = (body: ArticleInput) => apiFetch<AdminArticle>(BASE, { method: 'POST', body });
export const updateArticle = (id: string, body: ArticleInput, extras: ArticleSaveExtras = {}) =>
  apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { ...body, ...extras } });
export const submitArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/submit`, { method: 'POST' });
/** Cờ `articles.quality_gate_enabled`; tắt thì màn soạn không gọi `checkArticleQuality` và không vẽ khối chất lượng. */
export const getQualityGate = () => apiFetch<{ enabled: boolean }>(`${BASE}/quality-gate`);
export const checkArticleQuality = (body: ArticleQualityInput & { id?: string }) => apiFetch<ArticleQualityReport>(`${BASE}/quality-check`, { method: 'POST', body });
/** `scheduledAt` (ISO, tương lai): hẹn giờ hoặc đổi giờ hẹn. Không gửi là đăng ngay. */
export const publishArticle = (id: string, warnAck: string[] = [], expectedUpdatedAt?: string, scheduledAt?: string) =>
  apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    body: { warnAck, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), ...(scheduledAt ? { scheduledAt } : {}) },
  });
export const unpublishArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/unpublish`, { method: 'POST' });
export const mergeArticle = (id: string, targetId: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/merge`, { method: 'POST', body: { targetId } });
export const aiDraftArticle = (body: ArticleAiDraftInput) => apiFetch<ArticleAiDraft>(`${BASE}/ai-draft`, { method: 'POST', body, timeoutMs: AI_DRAFT_TIMEOUT_MS });
export const aiSeoDraftArticle = (body: ArticleSeoDraftInput) => apiFetch<ArticleSeoDraft>(`${BASE}/ai-seo-draft`, { method: 'POST', body, timeoutMs: AI_DRAFT_TIMEOUT_MS });

const PLACES = '/admin/places';
const placeUrl = (id: string, action = '') => `${PLACES}/${encodeURIComponent(id)}${action}`;

export const listAdminPlaces = (q: { view: PlaceView; page: number; limit: number }) => apiFetch<AdminPlacePage>(`${PLACES}?view=${q.view}&page=${q.page}&limit=${q.limit}`);
/** Các địa điểm chưa xoá có slug nằm trong bài đang soạn. */
export const listPlacesBySlugs = (slugs: readonly string[]) => apiFetch<AdminPlacePage>(`${PLACES}?limit=100&slugs=${encodeURIComponent(slugs.join(','))}`);
export const createPlace = (body: PlaceSave) => apiFetch<AdminPlace>(PLACES, { method: 'POST', body });
export const updatePlace = (id: string, body: PlaceSave) => apiFetch<AdminPlace>(placeUrl(id), { method: 'PATCH', body });
export const checkPlace = (id: string, days: number) => apiFetch<AdminPlace>(placeUrl(id, '/check'), { method: 'POST', body: { days } });
export const removePlace = (id: string) => apiFetch<AdminPlace>(placeUrl(id), { method: 'DELETE' });
export const restorePlace = (id: string) => apiFetch<AdminPlace>(placeUrl(id, '/restore'), { method: 'POST' });

export const listAdminTopics = () => apiFetch<AdminArticleTopic[]>(TOPICS);
export const createTopic = (body: ArticleTopicSave) => apiFetch<AdminArticleTopic>(TOPICS, { method: 'POST', body });
export const updateTopic = (id: string, body: ArticleTopicSave) => apiFetch<AdminArticleTopic>(`${TOPICS}/${encodeURIComponent(id)}`, { method: 'PATCH', body });
