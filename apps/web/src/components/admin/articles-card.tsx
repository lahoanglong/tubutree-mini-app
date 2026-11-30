'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ARTICLE_BODY_MAX, ARTICLE_DESC_MAX, ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_MAX, ARTICLE_SLUG_RE, ARTICLE_TITLE_MAX, articleClaimProblems, articleSlugFromTitle } from '@tubutree/shared-types';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { articlePath } from '@/lib/articles';
import { ArticleBody } from '@/components/articles/article-body';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { ProductPicker } from '@/components/admin/product-picker';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_SECONDARY, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { createArticle, getAdminArticle, listAdminArticles, publishArticle, unpublishArticle, updateArticle, type AdminArticle, type ArticleInput } from './articles-api';

const LIST_KEY = ['admin', 'articles'] as const;
/** Google cắt mô tả quanh số ký tự này; dài hơn vẫn lưu được (tới ARTICLE_DESC_MAX). */
const DESC_SOFT_MAX = 155;

const FIELD_NAME = { title: 'Tiêu đề', description: 'Mô tả SEO', body: 'Nội dung', coverAlt: 'Chữ thay thế ảnh', faq: 'Câu hỏi thường gặp' } as const;

type Picked = { id: string; label: string; onSale: boolean };

const EMPTY: ArticleInput = { slug: '', title: '', description: '', coverImage: null, coverAlt: null, bodyHtml: '', productIds: [], status: 'DRAFT' };

/**
 * Thẻ "Cẩm nang": danh sách bài và form soạn. Bài nháp không hiện cho khách; chuyển sang "Đăng" thì máy chủ chạy bộ chặn tuyên bố (cùng chuẩn chữ
 * mô tả sản phẩm) và từ chối câu nêu công dụng y tế, chứng nhận, con số, "tốt nhất", "an toàn", "tự nhiên". Form báo trước các câu đó ngay khi gõ.
 */
export function ArticlesCard() {
  const [editing, setEditing] = useState<string | null>(null);
  const list = useQuery({ queryKey: LIST_KEY, queryFn: listAdminArticles });

  if (editing) return <ArticleEditor key={editing} id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onCreated={(id) => setEditing(id)} />;

  return (
    <section aria-label="Danh sách bài" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Bài viết</h2>
        <button type="button" className={BTN_PRIMARY} onClick={() => setEditing('new')}>
          Viết bài mới
        </button>
      </div>
      <div className="mt-3">
        {list.isPending ? (
          <ListSkeleton label="Đang tải danh sách bài" />
        ) : list.isError ? (
          <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
        ) : list.data.length === 0 ? (
          <p className="text-sm text-stone-600">Chưa có bài nào. Bấm &quot;Viết bài mới&quot; để bắt đầu.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {list.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-stone-900">{a.title}</p>
                  <p className="break-all text-xs text-stone-600">
                    /cam-nang/{a.slug} · sửa {formatDateTime(a.contentUpdatedAt)}
                    {a.publishedAt ? ` · đăng ${formatDateTime(a.publishedAt)}` : ''}
                  </p>
                </div>
                <ToneBadge tone={a.status === 'PUBLISHED' ? 'success' : 'neutral'}>{a.status === 'PUBLISHED' ? 'Đang đăng' : a.status === 'IN_REVIEW' ? 'Chờ duyệt' : 'Nháp'}</ToneBadge>
                <button type="button" className={BTN_XS_SECONDARY} onClick={() => setEditing(a.id)}>
                  Sửa
                </button>
                {a.status === 'PUBLISHED' && (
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
  status: a.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
});

function ArticleEditor({ id, onClose, onCreated }: { id: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const current = useQuery({ queryKey: [...LIST_KEY, id], queryFn: () => getAdminArticle(id!), enabled: id !== null });
  const [form, setForm] = useState<ArticleInput>(EMPTY);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [slugTouched, setSlugTouched] = useState(id !== null);
  const [preview, setPreview] = useState(false);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);
  const loaded = current.data;

  // Nạp bài vào form một lần mỗi id: bản lưu xong được ghi vào cache cùng khoá, không được đè lên chữ admin đang gõ tiếp.
  const [seeded, setSeeded] = useState<string | null>(null);
  useEffect(() => {
    if (!loaded || seeded === loaded.id) return;
    setForm(toInput(loaded));
    setPicked(loaded.products.map((p) => ({ id: p.id, label: p.name, onSale: p.onSale })));
    setSlugTouched(true);
    setSeeded(loaded.id);
  }, [loaded, seeded]);

  const set = (patch: Partial<ArticleInput>) => setForm((f) => ({ ...f, ...patch }));
  const onTitle = (title: string) => set(slugTouched ? { title } : { title, slug: articleSlugFromTitle(title) });

  // Lưu nội dung trước, rồi mới đổi trạng thái (máy chủ tách hai việc). Đăng không được thì bài vẫn nằm đó ở dạng nháp và lời báo của máy chủ hiện ra.
  const save = useMutation({
    mutationFn: async (body: ArticleInput): Promise<{ article: AdminArticle; notPublished?: string }> => {
      const saved = id ? await updateArticle(id, body) : await createArticle(body);
      try {
        if (body.status === 'PUBLISHED' && saved.status !== 'PUBLISHED') return { article: await publishArticle(saved.id) };
        if (body.status === 'DRAFT' && saved.status === 'PUBLISHED') return { article: await unpublishArticle(saved.id) };
      } catch (e) {
        return { article: saved, notPublished: actionErrorText(e) };
      }
      return { article: saved };
    },
    onSuccess: ({ article: a, notPublished }) => {
      setMsg(
        notPublished
          ? { ok: false, text: `Đã lưu nội dung nhưng chưa đổi trạng thái được. ${notPublished}` }
          : { ok: true, text: a.status === 'PUBLISHED' ? 'Đã lưu. Bài hiện trên web sau tối đa 10 phút.' : 'Đã lưu bản nháp.' },
      );
      qc.setQueryData([...LIST_KEY, a.id], a);
      void qc.invalidateQueries({ queryKey: LIST_KEY, exact: true });
      if (!id) onCreated(a.id);
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  if (id && current.isPending) return <ListSkeleton label="Đang tải bài" />;
  if (id && current.isError) return <LoadError message={loadErrorText(current.error)} onRetry={() => current.refetch()} retrying={current.isFetching} />;

  const problems = articleClaimProblems({ title: form.title, description: form.description, bodyHtml: form.bodyHtml, coverAlt: form.coverAlt });
  const slugOk = ARTICLE_SLUG_RE.test(form.slug);
  const blocked = form.status === 'PUBLISHED' && problems.length > 0;
  const canSave = form.title.trim() !== '' && form.description.trim() !== '' && slugOk && !save.isPending && !blocked;
  const submit = () => save.mutate({ ...form, productIds: picked.map((p) => p.id), coverImage: form.coverImage?.trim() || null, coverAlt: form.coverAlt?.trim() || null });

  return (
    <section aria-label={id ? 'Sửa bài' : 'Viết bài mới'} className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{id ? 'Sửa bài' : 'Viết bài mới'}</h2>
        <button type="button" className={BTN_SECONDARY} onClick={onClose}>
          ← Về danh sách
        </button>
      </div>

      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) submit();
        }}
      >
        <Field label="Tiêu đề" hint={`${form.title.length}/${ARTICLE_TITLE_MAX} ký tự. Là tiêu đề bài và tiêu đề trên Google.`}>
          <input className={INPUT_CLASS} value={form.title} maxLength={ARTICLE_TITLE_MAX} onChange={(e) => onTitle(e.target.value)} required />
        </Field>
        <Field label="Slug (đường dẫn)" hint={slugOk || form.slug === '' ? `tubutree.com/cam-nang/${form.slug || '…'}` : 'Chỉ chữ thường không dấu, số và dấu gạch nối.'}>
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
        <Field label="Mô tả SEO" hint={`${form.description.length}/${DESC_SOFT_MAX} ký tự nên có (Google cắt phần dư). Cũng là mô tả ngắn ở thẻ bài trên trang Cẩm nang.`}>
          <textarea className={INPUT_CLASS} rows={3} value={form.description} maxLength={ARTICLE_DESC_MAX} onChange={(e) => set({ description: e.target.value })} required />
        </Field>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Ảnh đại diện (link https)" hint="Dùng cho thẻ bài, đầu bài và ảnh khi chia sẻ link.">
            <input className={INPUT_CLASS} type="url" inputMode="url" value={form.coverImage ?? ''} maxLength={2000} onChange={(e) => set({ coverImage: e.target.value })} placeholder="https://…" />
          </Field>
          <Field label="Chữ thay thế ảnh" hint="Tả ngắn ảnh cho người dùng trình đọc màn hình.">
            <input className={INPUT_CLASS} value={form.coverAlt ?? ''} maxLength={200} onChange={(e) => set({ coverAlt: e.target.value })} />
          </Field>
        </div>
        {form.coverImage?.startsWith('https://') && (
          // eslint-disable-next-line @next/next/no-img-element -- xem trước ảnh admin dán, nguồn ngoài
          <img src={form.coverImage} alt="" onError={hideBrokenImage} className="max-h-48 w-auto self-start rounded-control border border-stone-200" />
        )}

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-stone-700">Nội dung (HTML)</span>
            <button type="button" className={BTN_XS_SECONDARY} onClick={() => setPreview((v) => !v)} aria-pressed={preview}>
              {preview ? 'Sửa HTML' : 'Xem trước'}
            </button>
          </div>
          {preview ? (
            <div className="mt-1 max-h-[32rem] overflow-y-auto rounded-control border border-stone-200 p-3">
              <ArticleBody html={form.bodyHtml} />
            </div>
          ) : (
            <textarea
              aria-label="Nội dung (HTML)"
              className={`${INPUT_CLASS} mt-1 font-mono`}
              rows={18}
              value={form.bodyHtml}
              maxLength={ARTICLE_BODY_MAX}
              onChange={(e) => set({ bodyHtml: e.target.value })}
              placeholder={'<p>Đoạn mở đầu…</p>\n<h2>Mục 1</h2>\n<p>…</p>'}
            />
          )}
          <p className="mt-0.5 text-[11px] text-stone-500">
            Dùng thẻ p, h2, h3, ul, ol, li, strong, em, a, img, figure, blockquote, table. Máy chủ bỏ thẻ và thuộc tính khác (class, style, script, iframe) khi lưu. Link tới
            sản phẩm nên dùng đường dẫn gọn, vd /san-pham/ten-san-pham.
          </p>
        </div>

        <div>
          <span className="text-xs font-medium text-stone-700">
            Sản phẩm gắn kèm ({picked.length}/{ARTICLE_PRODUCTS_MAX}), hiện ở khối &quot;Mua chính hãng tại Tubu Tree&quot; cuối bài
          </span>
          {picked.length > 0 && (
            <ol className="mt-1 flex flex-col gap-1">
              {picked.map((p, i) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm text-stone-900">
                  <span className="min-w-0 flex-1 break-words">
                    {i + 1}. {p.label}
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
              onChange={(p) => p && setPicked((list) => (list.some((x) => x.id === p.id) ? list : [...list, { id: p.id, label: p.label, onSale: true }]))}
            />
          )}
        </div>

        <fieldset className="flex flex-wrap gap-4">
          <legend className="text-xs font-medium text-stone-700">Trạng thái</legend>
          {(
            [
              ['DRAFT', 'Nháp (khách không thấy)'],
              ['PUBLISHED', 'Đăng lên web'],
            ] as const
          ).map(([v, label]) => (
            <label key={v} className="inline-flex min-h-[44px] items-center gap-2 text-sm text-stone-900">
              <input type="radio" name="article-status" value={v} checked={form.status === v} onChange={() => set({ status: v })} />
              {label}
            </label>
          ))}
        </fieldset>

        {problems.length > 0 && (
          <Notice tone={blocked ? 'danger' : 'warning'} role="status">
            <p className="font-semibold">
              {blocked ? 'Chưa đăng được. ' : 'Lưu nháp được, nhưng cần sửa trước khi đăng. '}
              Các câu dưới nêu công dụng y tế, chứng nhận, con số hoặc lời hứa (&quot;tốt nhất&quot;, &quot;an toàn&quot;, &quot;tự nhiên&quot;):
            </p>
            <ul className="mt-1 list-disc pl-4">
              {problems.slice(0, 10).map((p, i) => (
                <li key={i}>
                  {FIELD_NAME[p.field]}: &quot;{p.sentence}&quot;
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {shown && (
          <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
            {shown.text}
          </Notice>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={BTN_PRIMARY} disabled={!canSave}>
            {save.isPending ? 'Đang lưu…' : form.status === 'PUBLISHED' ? 'Lưu và đăng' : 'Lưu nháp'}
          </button>
          {id && loaded?.status === 'PUBLISHED' && (
            <Link href={articlePath(loaded.slug)} target="_blank" rel="noopener" className="inline-flex min-h-[44px] items-center text-sm font-medium text-forest-700 underline">
              Xem trên web
            </Link>
          )}
        </div>
      </form>
    </section>
  );
}
