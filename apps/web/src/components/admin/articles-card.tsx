'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ARTICLE_DESC_MAX,
  ARTICLE_PRODUCTS_MAX,
  ARTICLE_SLUG_MAX,
  ARTICLE_SLUG_RE,
  ARTICLE_TITLE_MAX,
  ARTICLE_UNVERIFIED_MARK,
  articleClaimReport,
  articleSlugFromTitle,
  legacyKeywordOverlap,
  misplacedPlaceTokens,
  parseArticleHtml,
  PLACES_PER_ARTICLE_MAX,
  placeTokenSlugs,
  type ArticleBrief,
  type ArticleClaimProblem,
  type PublicPlace,
} from '@tubutree/shared-types';
import { fetchProductsBySlugs } from '@tubutree/app-core/api/catalog';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { invalidateInbox, type AdminProductHit } from '@/lib/admin-client';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { ApiError } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { formatDateTime } from '@/lib/format-date';
import { articlePath, type ArticleDetail } from '@/lib/articles';
import { useArticlePlacesEnabled } from '@/lib/use-public-config';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { useDiscardGuard } from '@/components/admin/use-discard-guard';
import { ProductPicker } from '@/components/admin/product-picker';
import { SideDrawer } from '@/components/admin/side-drawer';
import { BTN_DANGER_OUTLINE, BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_SECONDARY, chipClass, Field, FIELD_CLASS, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { VnDateTimeInput } from '@/components/admin/vn-date-input';
import { ArticleAutopilotCard } from './article-autopilot-card';
import { ArticleBodyEditor } from './article-body-editor';
import { ArticleBriefForm, newBrief } from './article-brief-form';
import { ClaimsPanel } from './article-claims-panel';
import { ArticleCoverField } from './article-cover-field';
import { dropEmptyLists } from './article-insert';
import { ArticlePreview } from './article-preview';
import { ArticleQualityPanel } from './article-quality-panel';
import { ArticleLinkSuggestions } from './article-link-suggestions';
import { ALREADY_LIVE, ArticleScheduleCalendar, isoToLocal, localToIso } from './article-schedule-calendar';
import { ArticleTopicsCard } from './article-topics-card';
import { PlacesCard } from './places-card';
import { cleanFaq, cleanSources, FaqEditor, faqIncomplete, SourcesEditor, sourcesIncomplete } from './article-list-editors';
import {
  aiDraftArticle,
  aiSeoDraftArticle,
  ARTICLES_KEY,
  BYLINE_DEFAULT,
  checkArticleQuality,
  createArticle,
  getAdminArticle,
  getQualityGate,
  isScheduledArticle,
  listAdminArticles,
  listAdminTopics,
  listOfFaq,
  listOfSources,
  listPlacesBySlugs,
  mergeArticle,
  PLACES_KEY,
  publishArticle,
  submitArticle,
  TOPICS_KEY,
  unpublishArticle,
  updateArticle,
  type AdminArticle,
  type AdminPlace,
  type ArticleInput,
  type ArticleSeoDraft,
  type ArticleStatus,
} from './articles-api';

/** Google cắt mô tả quanh số ký tự này; dài hơn vẫn lưu được (tới ARTICLE_DESC_MAX). */
const DESC_SOFT_MAX = 155;
/** Khớp `ARTICLE_AI_PRODUCTS_MAX` của API: mỗi lượt soạn chỉ nhận 1–2 sản phẩm. */
const AI_PRODUCTS_MAX = 2;
const PUBLISH_DELAY = 'tối đa 10 phút';

/** Người soạn dừng gõ chừng này rồi mới gửi bài đi kiểm chất lượng. */
const QUALITY_DEBOUNCE_MS = 800;
const QUALITY_GATE_KEY = ['admin', 'article-quality-gate'];
const QUALITY_KEY = ['admin', 'article-quality'];

/** Bảng do hàng tab của trang Cẩm nang chọn. */
export type ArticleBoard = 'articles' | 'schedule' | 'topics' | 'places';
type Role = 'ADMIN' | 'STAFF';
type Step = 'save' | 'submit' | 'publish' | 'unpublish';
type Picked = { id: string; label: string; slug: string | null; onSale: boolean };

const EMPTY: ArticleInput = {
  slug: '',
  title: '',
  description: '',
  coverImage: null,
  coverAlt: null,
  bodyHtml: '',
  productIds: [],
  topicId: null,
  focusKeyword: null,
  faq: [],
  sources: [],
  bylineName: BYLINE_DEFAULT,
  expertName: null,
  expertTitle: null,
  noindex: false,
};

const STATUS_BADGE: Record<ArticleStatus, { tone: 'success' | 'info' | 'neutral'; label: string }> = {
  PUBLISHED: { tone: 'success', label: 'Đang đăng' },
  IN_REVIEW: { tone: 'info', label: 'Chờ duyệt' },
  DRAFT: { tone: 'neutral', label: 'Nháp' },
};

const badgeOf = (a: Pick<AdminArticle, 'status' | 'scheduledAt'>) => (isScheduledArticle(a) ? ({ tone: 'info', label: 'Hẹn giờ' } as const) : STATUS_BADGE[a.status]);

const lower = (s: string) => s.trim().toLowerCase();

/** Bản khách thấy của một địa điểm để xem trước bài; chưa kiểm lần nào thì khách không thấy nên trả null. */
const adminPlaceToPublic = ({ slug, name, area, kind, note, photoUrl, openingHours, checkedAt, status, mapsUrl }: AdminPlace): PublicPlace | null =>
  checkedAt ? { slug, name, area, kind, note, photoUrl, openingHours, checkedAt, stale: status !== 'fresh', mapsUrl } : null;

/** Máy chủ lặng lẽ bỏ thẻ không khớp để khách không thấy ngoặc nhọn, nên lỗi gõ phải hiện ngay ở màn soạn bài. */
function placeTokenWarning(body: { shown: readonly string[]; over: readonly string[]; misplaced: number }, rows: readonly AdminPlace[] | undefined): string | null {
  const found = new Map((rows ?? []).map((p) => [p.slug, p]));
  const missing = rows ? body.shown.filter((s) => !found.has(s)) : [];
  const unchecked = body.shown.filter((s) => found.get(s)?.status === 'unchecked');
  const lines = [
    missing.length > 0 ? `Không có địa điểm: ${missing.join(', ')}.` : '',
    unchecked.length > 0 ? `Chưa kiểm nên khách chưa thấy: ${unchecked.join(', ')}.` : '',
    body.misplaced > 0 ? `Có ${body.misplaced} thẻ địa điểm khách không thấy. Mỗi thẻ phải đứng riêng một dòng, đúng dạng <p>{{place:slug}}</p>.` : '',
    body.over.length > 0 ? `Mỗi bài hiện tối đa ${PLACES_PER_ARTICLE_MAX} địa điểm, bỏ: ${body.over.join(', ')}.` : '',
  ].filter(Boolean);
  return lines.length > 0 ? lines.join(' ') : null;
}

/** Lời 409 "bài vừa được người khác sửa" của máy chủ (`ARTICLE_STALE_MESSAGE`); 409 trùng slug là chuyện khác nên so thêm lời. */
const isStaleConflict = (e: unknown): boolean => e instanceof ApiError && e.status === 409 && e.message.includes('người khác sửa');

/**
 * Trang "Cẩm nang": các bảng "Bài viết", "Lịch đăng", "Chủ đề" và "Địa điểm" (khi cờ địa điểm bật). Nhân viên nhóm MARKETING soạn, lưu nháp và gửi duyệt; chỉ quản trị viên đăng, gỡ, sửa bài đang đăng
 * và thêm/sửa chủ đề (API chặn từng bước, form chỉ ẩn nút cho khỏi bấm nhầm). Máy chủ chạy bộ chặn tuyên bố 2 mức khi gửi duyệt, đăng và sửa bài đang đăng.
 */
export function ArticlesCard({
  role,
  board = 'articles',
  openId = null,
  initialReviewOnly = false,
  onDirtyChange,
}: {
  role: Role;
  board?: ArticleBoard;
  /** Mở từ thẻ "Bài Cẩm nang chờ duyệt" ở Hôm nay: danh sách lọc sẵn bài chờ duyệt. */
  initialReviewOnly?: boolean;
  /** Mở thẳng bài này trong màn soạn (từ tab Sức khoẻ hoặc tab Ý tưởng). */
  openId?: string | null;
  /** Báo cho trang chứa biết form có chữ chưa lưu, để trang hỏi trước khi gỡ thẻ này. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const placesOn = useArticlePlacesEnabled();
  const [editing, setEditing] = useState<string | null>(openId);
  const [notice, setNotice] = useState<AdminMsg | null>(null);
  const list = useQuery({ queryKey: ARTICLES_KEY, queryFn: listAdminArticles });
  const [reviewOnly, setReviewOnly] = useState(initialReviewOnly);
  const inReview = (list.data ?? []).filter((a) => a.status === 'IN_REVIEW');
  // Giờ hẹn đang chọn ở bài mới: lưu lần đầu xong form dựng lại theo mã bài, mất giờ này thì nút "Hẹn giờ đăng" thành "Đăng" và bài lên ngay.
  const [keptWhen, setKeptWhen] = useState('');
  const open = (id: string | null, msg: AdminMsg | null = null, when = '') => {
    setNotice(msg);
    setKeptWhen(when);
    setEditing(id);
  };

  if (editing)
    return (
      <ArticleEditor
        key={editing}
        id={editing === 'new' ? null : editing}
        role={role}
        notice={notice}
        initialWhen={keptWhen}
        onClose={() => open(null)}
        onCreated={(id, when) => open(id, null, when)}
        onAiDraft={(r, when) => open(r.article.id, { ok: true, text: seoDoneText(r) }, when)}
        onDirtyChange={onDirtyChange}
      />
    );

  return (
    <>
      {board === 'topics' ? (
        <ArticleTopicsCard role={role} />
      ) : board === 'schedule' && list.isSuccess ? (
        <>
          <ArticleAutopilotCard role={role} onOpen={open} />
          <ArticleScheduleCalendar rows={list.data} role={role} onOpen={open} />
        </>
      ) : board === 'places' && placesOn ? (
        <PlacesCard role={role} />
      ) : (
        <section aria-label="Danh sách bài" className="rounded-card border border-stone-200 bg-stone-0 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={BTN_PRIMARY} onClick={() => open('new')}>
              Viết bài mới
            </button>
            {list.isSuccess && (reviewOnly || inReview.length > 0) && (
              <button type="button" aria-pressed={reviewOnly} className={chipClass(reviewOnly)} onClick={() => setReviewOnly((v) => !v)}>
                Chờ duyệt ({inReview.length})
              </button>
            )}
          </div>
          <div className="mt-2">
            {list.isPending ? (
              <ListSkeleton label="Đang tải danh sách bài" />
            ) : list.isError ? (
              <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
            ) : list.data.length === 0 ? (
              <p className="text-sm text-stone-600">Chưa có bài nào. Bấm &quot;Viết bài mới&quot; để bắt đầu.</p>
            ) : reviewOnly && inReview.length === 0 ? (
              <p className="text-sm text-stone-600">Không còn bài nào chờ duyệt.</p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {(reviewOnly ? inReview : list.data).map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="break-words text-sm font-medium text-stone-900">{a.title}</p>
                      <p className="break-words text-xs text-stone-600">
                        /cam-nang/{a.slug}
                        {(isScheduledArticle(a)
                          ? [`hẹn đăng ${formatDateTime(a.scheduledAt)}`]
                          : [`sửa ${formatDateTime(a.contentUpdatedAt)}`, ...(a.publishedAt ? [`đăng ${formatDateTime(a.publishedAt)}`] : [])]
                        ).map((when) => (
                          <Fragment key={when}>
                            {' · '}
                            <span className="whitespace-nowrap">{when}</span>
                          </Fragment>
                        ))}
                      </p>
                    </div>
                    <ToneBadge tone={badgeOf(a).tone}>{badgeOf(a).label}</ToneBadge>
                    {a.noindex && <ToneBadge tone="neutral">Ẩn khỏi Google</ToneBadge>}
                    <button type="button" className={BTN_XS_SECONDARY} onClick={() => open(a.id)}>
                      Sửa
                    </button>
                    {a.status === 'PUBLISHED' && !isScheduledArticle(a) && (
                      <Link href={articlePath(a.slug)} target="_blank" rel="noopener" className={`${BTN_XS_SECONDARY} inline-flex items-center`}>
                        Xem trên web
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </>
  );
}

/** "Còn N chỗ [CẦN KIỂM]." hoặc chuỗi rỗng khi bài không còn dấu. */
const marksText = (block: readonly ArticleClaimProblem[]): string => {
  const n = block.filter((p) => p.reason === 'unverified').length;
  return n > 0 ? `Còn ${n} chỗ ${ARTICLE_UNVERIFIED_MARK}.` : '';
};
const sentences = (...parts: string[]): string => parts.filter(Boolean).join(' ');

const seoDoneText = (r: ArticleSeoDraft): string =>
  sentences(
    'AI đã soạn và lưu thành bản nháp, chưa đăng.',
    r.outline.length > 0 ? `Dàn ý: ${r.outline.join(' · ')}.` : '',
    marksText(r.claims.block),
    'Đọc lại, thêm ảnh bìa, sửa rồi gửi duyệt.',
  );

/**
 * Ngăn "Để AI soạn" của bài mới: từ khoá và phiếu (chủ đề tuỳ chọn). Máy chủ cho AI chọn hàng đang bán còn hàng, viết bài có thẻ sản phẩm và câu hỏi
 * thường gặp rồi lưu thành bản nháp; xong thì mở bài đó để sửa. Đang soạn thì chưa đóng được: đóng lúc đó thì lỗi không còn chỗ hiện, còn bài xong sẽ
 * thay mất form người dùng đang gõ.
 */
function SeoDraftDrawer({ onDone, onClose }: { onDone: (r: ArticleSeoDraft) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const topics = useQuery({ queryKey: TOPICS_KEY, queryFn: listAdminTopics });
  const [keyword, setKeyword] = useState('');
  const [topicId, setTopicId] = useState('');
  const [blank] = useState(() => newBrief());
  const [brief, setBrief] = useState<ArticleBrief>(blank);
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (b: ArticleBrief) => aiSeoDraftArticle({ focusKeyword: keyword.trim(), topicId: topicId || null, brief: b }),
    onSuccess: (r) => {
      qc.setQueryData([...ARTICLES_KEY, r.article.id], r.article);
      void qc.invalidateQueries({ queryKey: ARTICLES_KEY, exact: true });
      onDone(r);
    },
    onError: (e) => setError(actionErrorText(e)),
  });
  const activeTopics = (topics.data ?? []).filter((t) => t.isActive);

  const dirty = keyword.trim() !== '' || topicId !== '' || JSON.stringify(brief) !== JSON.stringify(blank);

  return (
    <SideDrawer
      title="Để AI soạn"
      dirty={dirty && !run.isPending}
      onClose={() => {
        if (!run.isPending) onClose();
      }}
    >
      <p className="text-xs text-stone-600">Gõ từ khoá và điền phiếu. AI viết từ phiếu và hàng đang bán, rồi lưu thành bản nháp (chưa đăng).</p>
      <div className="mt-2 grid gap-2">
        <Field label="Từ khoá chính">
          <input className={INPUT_CLASS} value={keyword} maxLength={120} disabled={run.isPending} onChange={(e) => setKeyword(e.target.value)} placeholder="vd: cách rửa bình sữa cho bé" />
        </Field>
        <Field label="Chủ đề (không bắt buộc)">
          <select className={INPUT_CLASS} value={topicId} disabled={run.isPending} onChange={(e) => setTopicId(e.target.value)}>
            <option value="">AI tự chọn</option>
            {activeTopics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ArticleBriefForm
        value={brief}
        onChange={setBrief}
        runLabel="AI soạn bài"
        running={run.isPending}
        blockedBy={keyword.trim() === '' ? 'Chưa có từ khoá chính' : null}
        onRun={(b) => {
          setError(null);
          run.mutate(b);
        }}
      />
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          {error}
        </p>
      )}
    </SideDrawer>
  );
}

const toInput = (a: AdminArticle): ArticleInput => ({
  slug: a.slug,
  title: a.title,
  description: a.description,
  coverImage: a.coverImage,
  coverAlt: a.coverAlt,
  bodyHtml: a.bodyHtml,
  productIds: a.productIds,
  topicId: a.topicId,
  focusKeyword: a.focusKeyword,
  faq: listOfFaq(a.faq),
  sources: listOfSources(a.sources),
  bylineName: a.bylineName,
  expertName: a.expertName,
  expertTitle: a.expertTitle,
  noindex: a.noindex === true,
});

/** Gộp bài đang mở vào một bài đang đăng. Đóng sẵn: việc hiếm, không chen vào luồng soạn bài. */
function MergePanel({ id, busy, onMerge }: { id: string; busy: boolean; onMerge: (target: { id: string; title: string }) => void }) {
  const list = useQuery({ queryKey: ARTICLES_KEY, queryFn: listAdminArticles });
  const [targetId, setTargetId] = useState('');
  const targets = (list.data ?? []).filter((a) => a.status === 'PUBLISHED' && !isScheduledArticle(a) && a.id !== id);
  const target = targets.find((a) => a.id === targetId);
  return (
    <details className="rounded-control border border-stone-200 px-3" data-testid="article-merge">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-stone-900">Gộp vào bài khác</summary>
      <div className="flex flex-wrap items-end gap-2 pb-3">
        <Field label="Bài giữ lại" className="min-w-0 flex-1" hint={list.isError ? loadErrorText(list.error) : 'Bài này về nháp, link cũ mở ra bài giữ lại.'}>
          <select className={INPUT_CLASS} value={targetId} disabled={busy} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">Chọn bài đang đăng</option>
            {targets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </Field>
        <button type="button" className={BTN_DANGER_OUTLINE} disabled={!target || busy} onClick={() => target && onMerge(target)}>
          Gộp bài
        </button>
      </div>
    </details>
  );
}

/** Nội dung gửi lên máy chủ. Cũng là thước đo "đã sửa gì chưa": so bản này với bản của lần nạp hoặc lần lưu gần nhất. */
const toPayload = (form: ArticleInput, productIds: string[]): ArticleInput => ({
  ...form,
  bodyHtml: dropEmptyLists(form.bodyHtml),
  productIds,
  coverImage: form.coverImage?.trim() || null,
  coverAlt: form.coverAlt?.trim() || null,
  focusKeyword: form.focusKeyword?.trim() || null,
  faq: cleanFaq(form.faq),
  sources: cleanSources(form.sources),
  bylineName: form.bylineName.trim() || BYLINE_DEFAULT,
  expertName: form.expertName?.trim() || null,
  expertTitle: form.expertTitle?.trim() || null,
});
const snapshot = (p: ArticleInput) => JSON.stringify(p);

function ArticleEditor({
  id,
  role,
  notice = null,
  initialWhen,
  onClose,
  onCreated,
  onAiDraft,
  onDirtyChange,
}: {
  id: string | null;
  role: Role;
  /** Lời báo mở sẵn khi vào form (vd "AI đã soạn và lưu bản nháp"). */
  notice?: AdminMsg | null;
  /** Giờ hẹn mang từ form bài mới sang (giá trị của ô "Hẹn giờ đăng"), rỗng nếu không có. */
  initialWhen: string;
  onClose: () => void;
  onCreated: (id: string, when: string) => void;
  /** AI đã soạn và lưu xong một bài nháp: mở bài đó thay cho form đang trống. */
  onAiDraft: (r: ArticleSeoDraft, when: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const qc = useQueryClient();
  const [aiOpen, setAiOpen] = useState(false);
  const { confirm, dialog } = useConfirm();
  const current = useQuery({ queryKey: [...ARTICLES_KEY, id], queryFn: () => getAdminArticle(id!), enabled: id !== null });
  const topics = useQuery({ queryKey: TOPICS_KEY, queryFn: listAdminTopics });
  const [form, setForm] = useState<ArticleInput>(EMPTY);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [ack, setAck] = useState<ReadonlySet<string>>(new Set());
  const [slugTouched, setSlugTouched] = useState(id !== null);
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  // null là chưa mở phiếu lần nào: lần mở đầu lấy sẵn nguồn bài đang có.
  const [brief, setBrief] = useState<ArticleBrief | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [msg, setMsg] = useState<AdminMsg | null>(notice);
  const shown = useToastedMessage(msg);
  // `updatedAt` bản mà form đang dựa vào: đặt lúc nạp bài và sau mỗi lần máy chủ trả bài về. Gửi kèm khi lưu và đăng để bài bị sửa ở nơi khác thì máy chủ báo 409.
  const [version, setVersion] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const loaded = current.data;
  const status: ArticleStatus = loaded?.status ?? 'DRAFT';
  const scheduled = !!loaded && isScheduledArticle(loaded);
  // Ô "Hẹn giờ đăng": rỗng là đăng ngay. `whenTyping`: ngày đang gõ dở, ô vẫn giữ giá trị cũ nên phải khoá nút kẻo đăng nhầm mốc.
  const [when, setWhen] = useState(initialWhen);
  const [whenTyping, setWhenTyping] = useState(false);
  const [timeOnly, setTimeOnly] = useState(false);
  const isAdmin = role === 'ADMIN';

  // Nạp bài vào form một lần mỗi id: bản lưu xong được ghi vào cache cùng khoá, không được đè lên chữ admin đang gõ tiếp. "Tải lại bài" (sau 409) nạp lại có chủ ý.
  const [seeded, setSeeded] = useState<string | null>(null);
  const [baseline, setBaseline] = useState(() => snapshot(toPayload(EMPTY, [])));
  const apply = useCallback((a: AdminArticle) => {
    setForm(toInput(a));
    setBaseline(snapshot(toPayload(toInput(a), a.products.map((p) => p.id))));
    setPicked(a.products.map((p) => ({ id: p.id, label: p.name, slug: p.slug, onSale: p.onSale })));
    setAck(new Set(a.warnAck.map(lower)));
    setSlugTouched(true);
    setSeeded(a.id);
    setVersion(a.updatedAt);
    setStale(false);
    // Bài chưa hẹn thì giữ giờ người duyệt đang chọn (vd bấm "Tải lại bài" sau 409): xoá đi là nút thành "Đăng" ngay dưới con trỏ.
    setWhen((cur) => (isScheduledArticle(a) ? isoToLocal(a.scheduledAt!) : cur));
  }, []);
  useEffect(() => {
    if (!loaded || seeded === loaded.id) return;
    apply(loaded);
  }, [loaded, seeded, apply]);

  const set = (patch: Partial<ArticleInput>) => setForm((f) => ({ ...f, ...patch }));
  const attach = (hit: AdminProductHit) =>
    setPicked((list) => (list.length >= ARTICLE_PRODUCTS_MAX || list.some((x) => x.id === hit.id) ? list : [...list, { id: hit.id, label: hit.name, slug: hit.slug, onSale: hit.isActive }]));
  const onTitle = (title: string) => set(slugTouched ? { title } : { title, slug: articleSlugFromTitle(title) });
  const toggleAck = (word: string, on: boolean) =>
    setAck((cur) => {
      const next = new Set(cur);
      if (on) next.add(lower(word));
      else next.delete(lower(word));
      return next;
    });

  const report = useMemo(
    () =>
      articleClaimReport({
        title: form.title,
        description: form.description,
        bodyHtml: form.bodyHtml,
        coverAlt: form.coverAlt,
        faq: form.faq,
        bylineName: form.bylineName,
        expertName: form.expertName,
        expertTitle: form.expertTitle,
        sources: form.sources,
      }),
    [form.title, form.description, form.bodyHtml, form.coverAlt, form.faq, form.bylineName, form.expertName, form.expertTitle, form.sources],
  );
  const overlap = useMemo(() => legacyKeywordOverlap(form.focusKeyword ?? ''), [form.focusKeyword]);

  const gate = useQuery({ queryKey: QUALITY_GATE_KEY, queryFn: getQualityGate, staleTime: 60_000 });
  const gateOn = gate.data?.enabled === true;
  const qualityInput = useMemo(
    () => ({
      ...(id ? { id } : {}),
      slug: form.slug,
      title: form.title,
      description: form.description,
      bodyHtml: form.bodyHtml,
      focusKeyword: form.focusKeyword?.trim() || null,
      faq: cleanFaq(form.faq),
      sources: cleanSources(form.sources),
    }),
    [id, form.slug, form.title, form.description, form.bodyHtml, form.focusKeyword, form.faq, form.sources],
  );
  const [checkedInput, setCheckedInput] = useState<typeof qualityInput | null>(null);
  useEffect(() => {
    if (!gateOn || qualityInput.bodyHtml.trim() === '') return;
    const t = setTimeout(() => setCheckedInput(qualityInput), QUALITY_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [gateOn, qualityInput]);
  const quality = useQuery({
    queryKey: [...QUALITY_KEY, checkedInput],
    queryFn: () => checkArticleQuality(checkedInput!),
    enabled: gateOn && checkedInput !== null,
    placeholderData: keepPreviousData,
    gcTime: 30_000,
  });
  // Báo cáo của bản chữ cũ không được mở nút Đăng cho bản đang gõ.
  const qualityFresh = checkedInput === qualityInput && !quality.isPlaceholderData && !quality.isPending;

  const payload = useMemo(() => toPayload(form, picked.map((p) => p.id)), [form, picked]);
  const changed = useMemo(() => snapshot(payload) !== baseline, [payload, baseline]);
  const dirty = changed || uploading;
  const { guard, dialog: discardDialog } = useDiscardGuard(dirty);
  useEffect(() => {
    if (!dirty) return;
    onDirtyChange?.(true);
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange]);

  // Lưu nội dung trước, rồi mới đổi trạng thái (máy chủ tách hai việc). Đổi không được thì nội dung vẫn đã lưu và lời báo của máy chủ hiện ra.
  const run = useMutation({
    mutationFn: async (step: Step): Promise<{ step: Step; article: AdminArticle; failed?: string; staleConflict?: boolean }> => {
      if (step === 'unpublish') return { step, article: await unpublishArticle(id!) };
      const ackedWords = report.warn.filter((w) => ack.has(lower(w)));
      // Bài đang đăng: ADMIN xác nhận từ cảnh báo ngay lúc lưu (máy chủ chỉ nhận warnAck ở bài đang đăng).
      const saved = id
        ? await updateArticle(id, payload, { ...(version ? { expectedUpdatedAt: version } : {}), ...(status === 'PUBLISHED' && isAdmin ? { warnAck: ackedWords } : {}) })
        : await createArticle(payload);
      // `payload` là bản lúc bấm lưu: chữ gõ thêm trong lúc chờ vẫn khác mốc này nên vẫn tính là chưa lưu.
      setBaseline(snapshot(payload));
      try {
        if (step === 'submit') return { step, article: await submitArticle(saved.id) };
        if (step === 'publish') {
          const ackedQuality = gateOn ? (quality.data?.warn ?? []).map((w) => w.code).filter((code) => ack.has(code)) : [];
          const acked = [...ackedWords, ...ackedQuality];
          return { step, article: when ? await publishArticle(saved.id, acked, saved.updatedAt, localToIso(when)) : await publishArticle(saved.id, acked, saved.updatedAt) };
        }
      } catch (e) {
        return { step, article: saved, failed: actionErrorText(e), staleConflict: isStaleConflict(e) };
      }
      return { step, article: saved };
    },
    onSuccess: ({ step, article: a, failed, staleConflict }) => {
      setVersion(a.updatedAt);
      if (failed) {
        setStale(staleConflict === true);
        // Máy chủ có thể từ chối vì cổng chất lượng vừa bật hoặc bài khác vừa đăng: hỏi lại để khối chất lượng có ô mà tích.
        void qc.invalidateQueries({ queryKey: QUALITY_GATE_KEY });
        void qc.invalidateQueries({ queryKey: QUALITY_KEY });
        setMsg({ ok: false, text: `Đã lưu nội dung nhưng chưa ${step === 'submit' ? 'gửi duyệt' : when ? 'hẹn giờ' : 'đăng'} được. ${failed}` });
      } else if (step === 'submit') {
        setMsg({ ok: true, text: 'Đã gửi duyệt. Quản trị viên sẽ đọc và đăng.' });
      } else if (step === 'publish') {
        setMsg({
          ok: true,
          text: isScheduledArticle(a) ? `Đã hẹn đăng lúc ${formatDateTime(a.scheduledAt)}. Bài hiện trên web sau giờ đó ${PUBLISH_DELAY}.` : `Đã đăng. Bài hiện trên web sau ${PUBLISH_DELAY}.`,
        });
      } else if (step === 'unpublish') {
        setWhen('');
        setMsg({ ok: true, text: scheduled ? 'Đã huỷ hẹn. Bài về nháp.' : `Đã gỡ về nháp. Bài ẩn khỏi web sau ${PUBLISH_DELAY}.` });
      } else if (scheduled && a.status === 'IN_REVIEW') {
        setMsg({ ok: true, text: 'Đã lưu. Bài về Chờ duyệt vì vừa được sửa: bấm "Hẹn giờ đăng" để duyệt lại, nếu không bài sẽ không tự đăng.' });
      } else if (isScheduledArticle(a)) {
        setMsg({ ok: true, text: `Đã lưu. Bài vẫn đăng lúc ${formatDateTime(a.scheduledAt)}.` });
      } else if (status === 'IN_REVIEW' && a.status === 'DRAFT') {
        setMsg({ ok: true, text: 'Đã lưu. Bài về lại bản nháp vì vừa được sửa: bấm "Gửi duyệt" khi sửa xong.' });
      } else {
        setMsg({ ok: true, text: a.status === 'PUBLISHED' ? `Đã lưu. Bài hiện trên web sau ${PUBLISH_DELAY}.` : a.status === 'IN_REVIEW' ? 'Đã lưu. Bài vẫn chờ duyệt.' : 'Đã lưu bản nháp.' });
      }
      qc.setQueryData([...ARTICLES_KEY, a.id], a);
      void qc.invalidateQueries({ queryKey: ARTICLES_KEY, exact: true });
      void qc.invalidateQueries({ queryKey: TOPICS_KEY });
      void invalidateInbox(qc);
      if (!id) onCreated(a.id, when);
    },
    onError: (e) => {
      setStale(isStaleConflict(e));
      setMsg({ ok: false, text: actionErrorText(e) });
    },
  });

  const merge = useMutation({
    mutationFn: (target: { id: string; title: string }) => mergeArticle(id!, target.id),
    onSuccess: (a, target) => {
      setVersion(a.updatedAt);
      setMsg({ ok: true, text: `Đã gộp vào "${target.title}". Link cũ chuyển sang bài đó sau ${PUBLISH_DELAY}.` });
      qc.setQueryData([...ARTICLES_KEY, a.id], a);
      void qc.invalidateQueries({ queryKey: ARTICLES_KEY, exact: true });
      void qc.invalidateQueries({ queryKey: TOPICS_KEY });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  // Sau 409: bỏ chữ đang soạn dở và nạp lại bản mới nhất của máy chủ để người duyệt đọc lại rồi mới làm tiếp.
  const reload = useMutation({
    mutationFn: async () => {
      const r = await current.refetch();
      if (!r.data) throw r.error ?? new Error('Không tải lại được bài.');
      return r.data;
    },
    onSuccess: (a) => {
      apply(a);
      setMsg({ ok: true, text: 'Đã tải bản mới của bài. Đọc lại rồi làm tiếp.' });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const ai = useMutation({
    mutationFn: (b: ArticleBrief) => aiDraftArticle({ focusKeyword: (form.focusKeyword ?? '').trim(), topicId: form.topicId ?? '', productIds: picked.map((p) => p.id), brief: b }),
    onSuccess: (d) => {
      setForm((f) => ({ ...f, title: d.title, description: d.description, bodyHtml: d.bodyHtml, faq: d.faq, sources: d.sources, ...(slugTouched ? {} : { slug: d.slug }) }));
      setPreview(false);
      setBriefOpen(false);
      setMsg({ ok: true, text: sentences('AI đã soạn xong.', marksText(d.claims.block), 'Đọc lại, sửa rồi bấm Lưu nháp. Chưa có gì được lưu.') });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  // Xem trước dựng thẻ món như trang thật: món có thẻ `{{product:<slug>}}` giữa bài và món gắn kèm ở cuối bài.
  const previewSlugs = useMemo(
    () => [...new Set([...productTokenSlugs(parseArticleHtml(form.bodyHtml)), ...picked.flatMap((p) => p.slug ?? [])])],
    [form.bodyHtml, picked],
  );
  const previewProducts = useQuery({
    queryKey: ['admin', 'article-preview-products', previewSlugs.join(',')],
    queryFn: () => fetchProductsBySlugs(coreHttp, previewSlugs),
    enabled: preview && previewSlugs.length > 0,
  });
  const placesOn = useArticlePlacesEnabled();
  const bodyPlaces = useMemo(() => {
    const nodes = parseArticleHtml(form.bodyHtml);
    const slugs = placeTokenSlugs(nodes);
    return { shown: slugs.slice(0, PLACES_PER_ARTICLE_MAX), over: slugs.slice(PLACES_PER_ARTICLE_MAX), misplaced: misplacedPlaceTokens(nodes) };
  }, [form.bodyHtml]);
  const placeRows = useQuery({
    queryKey: [...PLACES_KEY, 'by-slugs', bodyPlaces.shown.join(',')],
    queryFn: () => listPlacesBySlugs(bodyPlaces.shown),
    enabled: placesOn && bodyPlaces.shown.length > 0,
  });
  const previewPlaces = useMemo(() => (placeRows.data?.data ?? []).flatMap((p) => adminPlaceToPublic(p) ?? []), [placeRows.data]);
  const placeWarning = placesOn ? placeTokenWarning(bodyPlaces, placeRows.data?.data) : null;
  const previewMap = useMemo(() => new Map((previewProducts.data ?? []).map((p) => [p.slug, p])), [previewProducts.data]);

  if (id && current.isPending) return <ListSkeleton label="Đang tải bài" />;
  if (id && current.isError) return <LoadError message={loadErrorText(current.error)} onRetry={() => current.refetch()} retrying={current.isFetching} />;

  // `published`: bài đang hiện với khách. Bài hẹn giờ chưa tới thì chưa, nhưng cũng đã được duyệt nên nhân viên không sửa được.
  const published = status === 'PUBLISHED' && !scheduled;
  const readOnly = status === 'PUBLISHED' && !isAdmin;
  const whenPassed = when !== '' && Date.parse(localToIso(when)) <= Date.now();
  const whenOk = !whenTyping && !timeOnly && !whenPassed && !(scheduled && when === '');
  const busy = run.isPending || ai.isPending || merge.isPending;
  const slugOk = ARTICLE_SLUG_RE.test(form.slug);
  const unacked = report.warn.filter((w) => !ack.has(lower(w)));
  const hasBody = payload.bodyHtml.trim() !== '';
  const cover = form.coverImage?.trim() ?? '';
  // Bài đăng từ trước khi có luật này (41 bài nhập từ blog) chưa có chữ tả: vẫn sửa được phần khác, chỉ đòi khi đổi ảnh.
  const altExempt = status === 'PUBLISHED' && !loaded?.coverAlt?.trim() && cover === (loaded?.coverImage ?? '').trim();
  const altMissing = cover !== '' && !form.coverAlt?.trim() && !altExempt;
  const missing = [
    cover === '' && 'ảnh bìa',
    altMissing && 'chữ thay thế ảnh bìa',
    form.description.trim() === '' && 'mô tả',
    !form.topicId && 'chủ đề',
    picked.length === 0 && 'sản phẩm gắn kèm',
    !hasBody && 'nội dung',
  ].filter((m): m is string => typeof m === 'string');
  const listsOk = !faqIncomplete(form.faq) && !sourcesIncomplete(form.sources);
  // Bài đang đăng: máy chủ chỉ nhận bản không còn câu CHẶN và có đủ xác nhận cho mọi từ cảnh báo (ADMIN tích ngay ở form), nên khoá nút từ đầu cho khỏi bấm rồi mới thấy lỗi.
  const blockedPublished = published && (report.block.length > 0 || unacked.length > 0);
  const canSave = form.title.trim() !== '' && form.description.trim() !== '' && slugOk && listsOk && !busy && !uploading && !readOnly && !blockedPublished && !(status === 'PUBLISHED' && altMissing);
  const canSubmit = canSave && hasBody && report.block.length === 0 && !altMissing;
  // Không kiểm được thì vẫn cho bấm: máy chủ kiểm lại lúc đăng và nêu lý do.
  const qualityWhy =
    !gateOn || !hasBody || (qualityFresh && quality.isError)
      ? null
      : !qualityFresh
        ? 'Đang kiểm chất lượng bài.'
        : quality.data!.block.length > 0
          ? 'Còn mục chất lượng phải sửa.'
          : quality.data!.warn.some((w) => !ack.has(w.code))
            ? 'Còn mục chất lượng chưa tích xác nhận.'
            : null;
  const contentReady = canSave && missing.length === 0 && report.block.length === 0 && unacked.length === 0 && qualityWhy === null;
  const canPublish = contentReady && whenOk;
  const aiReady = (form.focusKeyword ?? '').trim() !== '' && !!form.topicId && picked.length >= 1 && picked.length <= AI_PRODUCTS_MAX;

  const blockedText = sentences(report.block.some((p) => p.reason !== 'unverified') ? 'Còn câu bị chặn (khung đỏ).' : '', marksText(report.block));
  const why: string[] = [];
  if (readOnly) why.push('Bài đã đăng, chỉ quản trị viên sửa được. Nhờ quản trị viên gỡ về nháp nếu cần sửa.');
  else if (published && report.block.length > 0) why.push(`${blockedText} Sửa hết rồi mới lưu được bài đang đăng.`);
  else if (published && unacked.length > 0) why.push('Bài đang đăng có từ cảnh báo chưa tích xác nhận. Tích từng từ rồi bấm "Lưu thay đổi".');
  else if (uploading) why.push('Đang tải ảnh bìa. Đợi xong rồi lưu.');
  else if (published && altMissing) why.push('Còn thiếu chữ thay thế ảnh bìa. Tả ngắn ảnh rồi bấm "Lưu thay đổi".');
  else if (!listsOk) why.push('Còn dòng câu hỏi hoặc nguồn bị thiếu chữ hay link. Điền đủ hoặc xoá dòng đó.');
  else if (isAdmin && !published && !canPublish && form.title.trim() !== '') {
    if (missing.length > 0) why.push(`Chưa đăng được, còn thiếu: ${missing.join(', ')}.`);
    if (report.block.length > 0) why.push(blockedText);
    if (unacked.length > 0) why.push('Còn từ cảnh báo chưa tích xác nhận.');
    if (qualityWhy) why.push(qualityWhy);
    if (timeOnly) why.push('Đã chọn giờ nhưng chưa có ngày. Chọn thêm ngày, hoặc đưa giờ về 00:00 để đăng ngay.');
    else if (whenPassed) why.push('Giờ hẹn đã qua. Chọn giờ khác, hoặc xoá ngày để đăng ngay.');
    else if (scheduled && when === '' && !whenTyping) why.push('Muốn đăng ngay thì bấm "Huỷ hẹn" trước.');
  } else if (!isAdmin && status === 'DRAFT' && report.block.length > 0) why.push(`${blockedText} Sửa hết trước khi gửi duyệt.`);
  else if (!isAdmin && status === 'DRAFT' && altMissing) why.push('Còn thiếu chữ thay thế ảnh bìa. Tả ngắn ảnh rồi gửi duyệt.');
  else if (!isAdmin && status === 'IN_REVIEW') why.push('Bài đang chờ quản trị viên duyệt. Bấm Lưu sẽ đưa bài về nháp, bạn cần gửi duyệt lại.');

  const toggleBrief = () => {
    setBrief((b) => b ?? newBrief(cleanSources(form.sources)));
    setBriefOpen((v) => !v);
  };
  const onAi = async (b: ArticleBrief) => {
    const losesSource = cleanSources(form.sources).some((s) => !b.sources.some((x) => x.url === s.url && x.label === s.label));
    if (
      (hasBody || losesSource) &&
      !(await confirm({
        title: 'Soạn lại bằng AI?',
        message: 'AI sẽ thay tiêu đề, mô tả, nội dung, câu hỏi thường gặp và nguồn tham khảo bằng bản mới. Chữ cũ mất nếu bạn chưa lưu.',
        confirmLabel: 'Soạn lại',
      }))
    )
      return;
    ai.mutate(b);
  };

  const onUnpublish = async () => {
    const ok = await confirm(scheduled ? { title: 'Huỷ hẹn giờ đăng?', message: 'Bài về nháp và không tự đăng nữa.', confirmLabel: 'Huỷ hẹn', tone: 'danger' } : {
      title: published ? 'Gỡ bài về nháp?' : 'Trả bài về nháp?',
      message: published ? `Khách sẽ không thấy bài nữa sau ${PUBLISH_DELAY}. Bài vẫn còn trong danh sách ở dạng nháp. Link cũ đang chuyển sang bài này (nếu có) cũng tạm không mở được.` : 'Bài quay về nháp để người soạn sửa tiếp.',
      confirmLabel: published ? 'Gỡ bài' : 'Trả về nháp',
      tone: published ? 'danger' : 'default',
    });
    if (!ok) return;
    if (scheduled && loaded && !isScheduledArticle(loaded)) return setMsg({ ok: false, text: ALREADY_LIVE });
    run.mutate('unpublish');
  };

  const onMerge = async (target: { id: string; title: string }) => {
    const ok = await confirm({
      title: 'Gộp bài?',
      message: `Bài này về nháp. Ai mở link cũ sẽ sang "${target.title}". Bình luận và số liệu của bài này vẫn được giữ. Nội dung đang sửa dở không được lưu.`,
      confirmLabel: 'Gộp bài',
      tone: 'danger',
    });
    if (ok) merge.mutate(target);
  };

  const topicRows = topics.data ?? [];

  const previewArticle = (): ArticleDetail => {
    const topic = topicRows.find((t) => t.id === form.topicId);
    const publishedAt = loaded?.publishedAt ?? (when && whenOk ? localToIso(when) : new Date().toISOString());
    return {
      slug: form.slug,
      title: form.title,
      description: form.description,
      coverImage: form.coverImage,
      coverAlt: form.coverAlt,
      publishedAt,
      updatedAt: published && loaded ? loaded.contentUpdatedAt : publishedAt,
      topic: topic ? { slug: topic.slug, name: topic.name } : null,
      bodyHtml: payload.bodyHtml,
      products: picked.flatMap((p) => (p.slug && previewMap.get(p.slug)) || []),
      related: [],
      faq: cleanFaq(form.faq),
      sources: cleanSources(form.sources),
      bylineName: form.bylineName.trim() || BYLINE_DEFAULT,
      expertName: form.expertName,
      expertTitle: form.expertTitle,
      reviewedAt: loaded?.reviewedAt ?? null,
      places: previewPlaces,
    };
  };

  return (
    <section aria-label={id ? 'Sửa bài' : 'Viết bài mới'} className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-stone-900">{id ? 'Sửa bài' : 'Viết bài mới'}</h2>
          {loaded && <ToneBadge tone={badgeOf(loaded).tone}>{badgeOf(loaded).label}</ToneBadge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Đã gõ dở thì ẩn: AI trả về một bài khác, chữ đang gõ sẽ mất. */}
          {id === null && !dirty && !busy && (
            <button type="button" className={BTN_SECONDARY} onClick={() => setAiOpen(true)}>
              Để AI soạn
            </button>
          )}
          <button type="button" className={BTN_SECONDARY} onClick={() => guard(onClose)}>
            ← Về danh sách
          </button>
        </div>
      </div>
      {aiOpen && <SeoDraftDrawer onDone={(r) => onAiDraft(r, when)} onClose={() => setAiOpen(false)} />}
      {loaded?.redirectTo && (
        <div className="mt-3" data-testid="article-redirect-to">
          <Notice tone={loaded.redirectTo.live ? 'info' : 'warning'} role="status">
            {loaded.redirectTo.live
              ? `Link bài này đang chuyển sang "${loaded.redirectTo.title}". Đăng lại bài này thì link thôi chuyển.`
              : `Bài đã gộp vào "${loaded.redirectTo.title}" nhưng bài đó đang bị gỡ, nên link cũ chưa mở được.`}
          </Notice>
        </div>
      )}

      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) run.mutate('save');
        }}
      >
        {/* Bài mới lưu xong thì form dựng lại theo id vừa có: khoá ô trong lúc chờ để không ai gõ vào bản sắp bị thay. */}
        <fieldset disabled={readOnly || (id === null && run.isPending)} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          <Field label="Tiêu đề" hint={`${form.title.length}/${ARTICLE_TITLE_MAX} ký tự. Là tiêu đề bài và tiêu đề trên Google.`}>
            <input className={INPUT_CLASS} value={form.title} maxLength={ARTICLE_TITLE_MAX} onChange={(e) => onTitle(e.target.value)} required />
          </Field>
          <Field label="Slug (đường dẫn)" hint={slugOk || form.slug === '' ? `tubutree.com/cam-nang/${form.slug || '…'}${loaded?.publishedAt && !scheduled && form.slug !== loaded.slug ? '. Link cũ tự chuyển sang link mới.' : ''}` : 'Chỉ chữ thường không dấu, số và dấu gạch nối.'}>
            <input
              className={INPUT_CLASS}
              value={form.slug}
              maxLength={ARTICLE_SLUG_MAX}
              onChange={(e) => {
                setSlugTouched(true);
                set({ slug: e.target.value.trim().toLowerCase() });
              }}
              aria-invalid={!slugOk && form.slug !== ''}
              required
            />
          </Field>
          <div className="grid gap-3 md:grid-cols-2">
            <Field
              label="Chủ đề (cần có mới đăng được)"
              hint={topics.isError ? loadErrorText(topics.error) : topics.isSuccess && topicRows.length === 0 ? 'Chưa có chủ đề. Tạo ở bảng "Chủ đề" trước.' : undefined}
            >
              <select className={INPUT_CLASS} value={form.topicId ?? ''} onChange={(e) => set({ topicId: e.target.value || null })}>
                <option value="">Chưa chọn</option>
                {topicRows.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isActive ? '' : ' (đang tắt)'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Từ khoá chính" hint="Cụm khách hay gõ lên Google, vd kem chống nắng cho bé. Mỗi bài một từ khoá.">
              <input className={INPUT_CLASS} value={form.focusKeyword ?? ''} maxLength={120} onChange={(e) => set({ focusKeyword: e.target.value })} />
            </Field>
          </div>
          {overlap.length > 0 && (
            <Notice tone="warning" role="status">
              Từ khoá này trùng bài blog cũ: {overlap.slice(0, 3).map((k) => `"${k}"`).join(', ')}. Hai trang cùng tranh một từ khoá thì Google khó chọn trang nào. Nên đổi sang từ khoá khác.
            </Notice>
          )}
          <Field label="Mô tả SEO" hint={`${form.description.length}/${DESC_SOFT_MAX} ký tự nên có (Google cắt phần dư). Cũng là mô tả ngắn ở thẻ bài trên trang Cẩm nang.`}>
            <textarea className={INPUT_CLASS} rows={3} value={form.description} maxLength={ARTICLE_DESC_MAX} onChange={(e) => set({ description: e.target.value })} required />
          </Field>
          <ArticleCoverField
            cover={form.coverImage ?? ''}
            alt={form.coverAlt ?? ''}
            saved={{ cover: loaded?.coverImage ?? '', alt: loaded?.coverAlt ?? '' }}
            disabled={readOnly || busy}
            onChange={set}
            onUploadingChange={setUploading}
          />

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-stone-700">Nội dung (HTML)</span>
              <div className="flex flex-wrap items-center gap-2">
                {!published && (
                  <button type="button" className={BTN_XS_SECONDARY} disabled={!aiReady || busy} aria-expanded={briefOpen} onClick={toggleBrief}>
                    AI soạn nháp
                  </button>
                )}
                {id && !readOnly && (
                  <button type="button" className={BTN_XS_SECONDARY} onClick={() => setShowLinks((v) => !v)} aria-expanded={showLinks}>
                    Gợi ý liên kết
                  </button>
                )}
                <button type="button" className={BTN_XS_SECONDARY} onClick={() => setPreview((v) => !v)} aria-pressed={preview}>
                  {preview ? 'Sửa HTML' : 'Xem trước'}
                </button>
              </div>
            </div>
            {!published && !aiReady && <p className="mt-0.5 text-[11px] text-stone-500">AI soạn nháp cần từ khoá chính, chủ đề và 1 đến {AI_PRODUCTS_MAX} sản phẩm gắn kèm.</p>}
            {!published && briefOpen && brief && (
              <ArticleBriefForm
                value={brief}
                onChange={setBrief}
                runLabel="Soạn theo phiếu"
                running={ai.isPending}
                blockedBy={aiReady ? null : `Cần từ khoá chính, chủ đề và 1 đến ${AI_PRODUCTS_MAX} sản phẩm`}
                onRun={(b) => void onAi(b)}
              />
            )}
            {preview ? (
              <ArticlePreview article={previewArticle()} slotProducts={previewMap} productsFailed={previewProducts.isError} />
            ) : (
              <ArticleBodyEditor value={form.bodyHtml} onChange={(bodyHtml) => set({ bodyHtml })} attached={picked} onAttach={attach} />
            )}
            {id && !readOnly && showLinks && <ArticleLinkSuggestions articleId={id} version={version} bodyHtml={form.bodyHtml} disabled={busy} onInsert={(bodyHtml) => set({ bodyHtml })} />}
            <p className="mt-0.5 text-[11px] text-stone-500">
              Dùng thẻ p, h2, h3, ul, ol, li, strong, em, a, img, figure, blockquote, table. Máy chủ bỏ thẻ và thuộc tính khác (class, style, script, iframe) khi lưu.
              {placesOn && ' Thẻ địa điểm: chép ở bảng Địa điểm rồi dán vào một dòng riêng.'}
            </p>
            {placeWarning && <Notice tone="warning">{placeWarning}</Notice>}
          </div>

          <div>
            <span className="text-xs font-medium text-stone-700">
              Sản phẩm gắn kèm ({picked.length}/{ARTICLE_PRODUCTS_MAX}), hiện ở khối &quot;Mua chính hãng tại Tubu Tree&quot; cuối bài. Cần ít nhất 1 mới đăng được.
            </span>
            {picked.length > 0 && (
              <ol className="mt-1 flex flex-col gap-1">
                {picked.map((p, i) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm text-stone-900">
                    <span className="min-w-0 flex-1 break-words">
                      {i + 1}. {p.label}
                      {p.slug && <span className="text-xs text-stone-600"> · {p.slug}</span>}
                      {!p.onSale && <span className="text-xs text-warning-fg"> · đang ẩn, khách không thấy</span>}
                    </span>
                    <button type="button" className={BTN_XS_DANGER} onClick={() => setPicked((list) => list.filter((x) => x.id !== p.id))}>
                      Bỏ
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {picked.length < ARTICLE_PRODUCTS_MAX && (
              <ProductPicker
                mode="product"
                label="Thêm sản phẩm"
                value={null}
                className="mt-1"
                onChange={() => undefined}
                onPickHit={(hit) => hit && attach(hit)}
              />
            )}
          </div>

          <FaqEditor items={form.faq} onChange={(faq) => set({ faq })} disabled={readOnly} />
          <SourcesEditor items={form.sources} onChange={(sources) => set({ sources })} disabled={readOnly} />

          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Người viết" hint={`Để trống thì hiện "${BYLINE_DEFAULT}".`}>
              <input className={INPUT_CLASS} value={form.bylineName} maxLength={80} onChange={(e) => set({ bylineName: e.target.value })} placeholder={BYLINE_DEFAULT} />
            </Field>
            <Field label="Chuyên gia duyệt (không bắt buộc)">
              <input className={INPUT_CLASS} value={form.expertName ?? ''} maxLength={80} onChange={(e) => set({ expertName: e.target.value })} />
            </Field>
            <Field label="Chức danh chuyên gia">
              <input className={INPUT_CLASS} value={form.expertTitle ?? ''} maxLength={120} onChange={(e) => set({ expertTitle: e.target.value })} />
            </Field>
          </div>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-900">
            <input type="checkbox" checked={form.noindex} onChange={(e) => set({ noindex: e.target.checked })} />
            Ẩn khỏi Google (khách có link vẫn đọc được)
          </label>
        </fieldset>

        <ClaimsPanel block={report.block} warn={report.warn} acked={ack} canAck={isAdmin && !readOnly} onToggle={toggleAck} verb={published ? 'lưu' : 'đăng'} />
        {gateOn && hasBody && (
          <ArticleQualityPanel report={quality.isError ? undefined : quality.data} failed={quality.isError} acked={ack} canAck={isAdmin && !readOnly} live={published} onToggle={toggleAck} onRetry={() => void quality.refetch()} />
        )}

        {shown && (
          <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
            {shown.text}
          </Notice>
        )}

        {isAdmin && !published && (
          <div className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-stone-700">Hẹn giờ đăng (không bắt buộc)</span>
            <VnDateTimeInput value={when} onChange={setWhen} onPendingChange={setWhenTyping} onTimeOnlyChange={setTimeOnly} ariaLabel="Hẹn giờ đăng" className={FIELD_CLASS} disabled={busy} />
            <span className="text-[11px] text-stone-500">Giờ Việt Nam. Để trống là đăng ngay.</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={BTN_SECONDARY} disabled={!canSave}>
            {run.isPending && run.variables === 'save' ? 'Đang lưu…' : status === 'PUBLISHED' ? 'Lưu thay đổi' : status === 'IN_REVIEW' ? 'Lưu' : 'Lưu nháp'}
          </button>
          {isAdmin && !published && (
            <button type="button" className={BTN_PRIMARY} disabled={!canPublish} onClick={() => run.mutate('publish')}>
              {run.isPending && run.variables === 'publish' ? (when ? 'Đang hẹn giờ…' : 'Đang đăng…') : when || scheduled ? 'Hẹn giờ đăng' : 'Đăng'}
            </button>
          )}
          {!isAdmin && status === 'DRAFT' && (
            <button type="button" className={BTN_PRIMARY} disabled={!canSubmit} onClick={() => run.mutate('submit')}>
              {run.isPending && run.variables === 'submit' ? 'Đang gửi…' : 'Gửi duyệt'}
            </button>
          )}
          {isAdmin && id && status !== 'DRAFT' && (
            <button type="button" className={BTN_DANGER_OUTLINE} disabled={busy} onClick={() => void onUnpublish()}>
              {scheduled ? 'Huỷ hẹn' : published ? 'Gỡ bài' : 'Trả về nháp'}
            </button>
          )}
          {stale && (
            <button type="button" className={BTN_SECONDARY} disabled={reload.isPending || uploading} onClick={() => reload.mutate()}>
              {reload.isPending ? 'Đang tải lại…' : 'Tải lại bài'}
            </button>
          )}
          {loaded && published && (
            <Link href={articlePath(loaded.slug)} target="_blank" rel="noopener" className="inline-flex min-h-[44px] items-center text-sm font-medium text-forest-700 underline">
              Xem trên web
            </Link>
          )}
        </div>
        {why.length > 0 && (
          <p className="text-xs text-stone-600" data-testid="article-why">
            {why.join(' ')}
          </p>
        )}
        {loaded?.reviewedAt && status === 'PUBLISHED' && <p className="text-xs text-stone-500">Đã duyệt lúc {formatDateTime(loaded.reviewedAt)}.</p>}
        {isAdmin && id && loaded?.publishedAt && !scheduled && <MergePanel id={id} busy={busy} onMerge={(target) => void onMerge(target)} />}
      </form>
      {dialog}
      {discardDialog}
    </section>
  );
}
