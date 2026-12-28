'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ARTICLE_SLUG_RE, articleClaimTexts, articleSlugFromTitle } from '@tubutree/shared-types';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_SECONDARY, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { ClaimsPanel } from './article-claims-panel';
import { createTopic, listAdminTopics, TOPICS_KEY, updateTopic, type AdminArticleTopic, type ArticleTopicInput, type ArticleTopicSave } from './articles-api';

/** Trần khớp `dto/article-topic.dto.ts` của API (spec `input-limits.spec.ts` đối chiếu từng ô). */
const NAME_MAX = 80;
const SLUG_MAX = 80;
const INTRO_MAX = 600;

const EMPTY: ArticleTopicInput = { slug: '', name: '', intro: '', coverImage: null, sortOrder: 0, isActive: true };

const lower = (s: string) => s.trim().toLowerCase();

const toInput = (t: AdminArticleTopic): ArticleTopicInput => ({ slug: t.slug, name: t.name, intro: t.intro, coverImage: t.coverImage, sortOrder: t.sortOrder, isActive: t.isActive });

/**
 * Tab "Chủ đề" của Cẩm nang: mỗi chủ đề là một trang tổng hợp bài ở tubutree.com/cam-nang/chu-de/<slug>, và là ô bắt buộc của bài trước khi đăng.
 * Tắt chủ đề thì trang chủ đề ngừng hiện với khách; bài đã gắn chủ đề đó vẫn đọc được.
 * Tên và đoạn mở hiện công khai ngay (không qua bước duyệt như bài) nên chỉ quản trị viên thêm và sửa; nhân viên chỉ xem danh sách (API `admin/article-topics` chặn ghi).
 */
export function ArticleTopicsCard({ role }: { role: 'ADMIN' | 'STAFF' }) {
  const isAdmin = role === 'ADMIN';
  const [editing, setEditing] = useState<string | null>(null);
  const list = useQuery({ queryKey: TOPICS_KEY, queryFn: listAdminTopics });

  if (editing) {
    const current = editing === 'new' ? null : (list.data?.find((t) => t.id === editing) ?? null);
    return <TopicEditor key={editing} topic={current} onClose={() => setEditing(null)} />;
  }

  return (
    <section aria-label="Danh sách chủ đề" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Chủ đề</h2>
        {isAdmin && (
          <button type="button" className={BTN_PRIMARY} onClick={() => setEditing('new')}>
            Thêm chủ đề
          </button>
        )}
      </div>
      {!isAdmin && <p className="mt-2 text-xs text-stone-600">Chỉ quản trị viên thêm và sửa chủ đề. Bạn xem danh sách để chọn chủ đề cho bài.</p>}
      <div className="mt-3">
        {list.isPending ? (
          <ListSkeleton label="Đang tải danh sách chủ đề" />
        ) : list.isError ? (
          <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
        ) : list.data.length === 0 ? (
          <p className="text-sm text-stone-600">
            {isAdmin ? 'Chưa có chủ đề nào. Bấm "Thêm chủ đề" để tạo. Bài viết cần có chủ đề mới đăng được.' : 'Chưa có chủ đề nào. Nhờ quản trị viên tạo chủ đề. Bài viết cần có chủ đề mới đăng được.'}
          </p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {list.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-stone-900">{t.name}</p>
                  <p className="break-words text-xs text-stone-600">
                    /cam-nang/chu-de/{t.slug} · {t.articleCount} bài đang đăng
                  </p>
                </div>
                <ToneBadge tone={t.isActive ? 'success' : 'neutral'}>{t.isActive ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
                {isAdmin && (
                  <button type="button" className={BTN_XS_SECONDARY} onClick={() => setEditing(t.id)}>
                    Sửa
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function TopicEditor({ topic, onClose }: { topic: AdminArticleTopic | null; onClose: () => void }) {
  const qc = useQueryClient();
  const id = topic?.id ?? null;
  const [form, setForm] = useState<ArticleTopicInput>(topic ? toInput(topic) : EMPTY);
  const [slugTouched, setSlugTouched] = useState(id !== null);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);
  const [ack, setAck] = useState<ReadonlySet<string>>(new Set());

  // Chủ đề mở từ danh sách đã có sẵn trong cache; nếu danh sách tải sau (mở thẳng từ cache trống) thì nạp một lần khi nó về.
  const [seeded, setSeeded] = useState(topic !== null);
  useEffect(() => {
    if (!topic || seeded) return;
    setForm(toInput(topic));
    setSeeded(true);
  }, [topic, seeded]);

  const set = (patch: Partial<ArticleTopicInput>) => setForm((f) => ({ ...f, ...patch }));
  const toggleAck = (word: string, on: boolean) =>
    setAck((cur) => {
      const next = new Set(cur);
      if (on) next.add(lower(word));
      else next.delete(lower(word));
      return next;
    });

  // Cùng bộ lọc 2 mức với máy chủ (tên + đoạn mở hiện công khai): câu CHẶN phải sửa, từ CẢNH BÁO phải tích. Chủ đề không lưu xác nhận, nên mỗi lần lưu xác nhận lại.
  const report = useMemo(
    () =>
      articleClaimTexts([
        { field: 'name', text: form.name },
        { field: 'intro', text: form.intro },
      ]),
    [form.name, form.intro],
  );
  const unacked = report.warn.filter((w) => !ack.has(lower(w)));

  const save = useMutation({
    mutationFn: (body: ArticleTopicSave) => (id ? updateTopic(id, body) : createTopic(body)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: TOPICS_KEY });
      onClose();
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const slugOk = ARTICLE_SLUG_RE.test(form.slug);
  const canSave = form.name.trim() !== '' && form.intro.trim() !== '' && slugOk && !save.isPending && report.block.length === 0 && unacked.length === 0;

  return (
    <section aria-label={id ? 'Sửa chủ đề' : 'Thêm chủ đề'} className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{id ? 'Sửa chủ đề' : 'Thêm chủ đề'}</h2>
        <button type="button" className={BTN_SECONDARY} onClick={onClose}>
          ← Về danh sách
        </button>
      </div>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) save.mutate({ ...form, coverImage: form.coverImage?.trim() || null, warnAck: report.warn.filter((w) => ack.has(lower(w))) });
        }}
      >
        <Field label="Tên chủ đề" hint={`${form.name.length}/${NAME_MAX} ký tự. Hiện ở ô chủ đề trang Cẩm nang và đầu trang chủ đề.`}>
          <input
            className={INPUT_CLASS}
            value={form.name}
            maxLength={NAME_MAX}
            onChange={(e) => {
              const name = e.target.value;
              set(slugTouched ? { name } : { name, slug: articleSlugFromTitle(name).slice(0, SLUG_MAX) });
            }}
            required
          />
        </Field>
        <Field label="Slug (đường dẫn)" hint={slugOk || form.slug === '' ? `tubutree.com/cam-nang/chu-de/${form.slug || '…'}` : 'Chỉ chữ thường không dấu, số và dấu gạch nối.'}>
          <input
            className={INPUT_CLASS}
            value={form.slug}
            maxLength={SLUG_MAX}
            onChange={(e) => {
              setSlugTouched(true);
              set({ slug: e.target.value.trim().toLowerCase() });
            }}
            aria-invalid={!slugOk && form.slug !== ''}
            required
          />
        </Field>
        <Field label="Đoạn mở đầu" hint={`${form.intro.length}/${INTRO_MAX} ký tự. Hiện dưới tiêu đề trang chủ đề và là mô tả trên Google.`}>
          <textarea className={INPUT_CLASS} rows={4} value={form.intro} maxLength={INTRO_MAX} onChange={(e) => set({ intro: e.target.value })} required />
        </Field>
        <Field label="Ảnh đại diện (link https, không bắt buộc)">
          <input className={INPUT_CLASS} type="url" inputMode="url" value={form.coverImage ?? ''} maxLength={2000} onChange={(e) => set({ coverImage: e.target.value })} placeholder="https://…" />
        </Field>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Field label="Thứ tự (số nhỏ hiện trước)" className="w-40">
            <input
              className={INPUT_CLASS}
              type="number"
              inputMode="numeric"
              min={0}
              max={1000}
              value={form.sortOrder}
              onChange={(e) => set({ sortOrder: Math.min(1000, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })}
            />
          </Field>
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-stone-900">
            <input type="checkbox" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
            Hiện cho khách
          </label>
        </div>
        <ClaimsPanel block={report.block} warn={report.warn} acked={ack} canAck onToggle={toggleAck} verb="lưu" />
        {shown && (
          <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
            {shown.text}
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={BTN_PRIMARY} disabled={!canSave}>
            {save.isPending ? 'Đang lưu…' : 'Lưu chủ đề'}
          </button>
        </div>
      </form>
    </section>
  );
}
