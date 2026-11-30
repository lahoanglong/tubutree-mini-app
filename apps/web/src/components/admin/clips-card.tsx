'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { articleClaimTexts } from '@tubutree/shared-types';
import { formatClipDuration } from '@tubutree/app-core/api/clips';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { clipPath } from '@/lib/clips';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { ProductPicker } from '@/components/admin/product-picker';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, chipClass, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { clipFileProblem, probeVideo, putToStorage, uploadClip } from './clip-upload';
import { bulkScheduleClips, createClip, listAdminClips, presignClip, publishClip, submitClip, unpublishClip, updateClip, type AdminClip, type BulkScheduleResult, type ClipStatus } from './clips-api';

const LIST_KEY = ['admin', 'clips'] as const;
/** Khớp `CLIP_*_MAX` của API (`apps/api/src/modules/clips/dto/clip.dto.ts`). */
const TITLE_MAX = 120;
const CAPTION_MAX = 300;
const PRODUCTS_MAX = 3;

const FILTERS: readonly { value: ClipStatus | ''; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'DRAFT', label: 'Nháp' },
  { value: 'IN_REVIEW', label: 'Chờ duyệt' },
  { value: 'PUBLISHED', label: 'Đã đăng' },
];

const isScheduled = (c: Pick<AdminClip, 'status' | 'scheduledAt'>, now = Date.now()) => c.status === 'PUBLISHED' && !!c.scheduledAt && new Date(c.scheduledAt).getTime() > now;

function StatusBadge({ clip }: { clip: AdminClip }) {
  if (isScheduled(clip)) return <ToneBadge tone="info">Hẹn giờ {formatDateTime(clip.scheduledAt!)}</ToneBadge>;
  if (clip.status === 'PUBLISHED') return <ToneBadge tone="success">Đang đăng</ToneBadge>;
  return <ToneBadge tone="neutral">{clip.status === 'IN_REVIEW' ? 'Chờ duyệt' : clip.status === 'ARCHIVED' ? 'Lưu trữ' : 'Nháp'}</ToneBadge>;
}

/**
 * Thẻ "Video" của Cẩm nang: kéo thả nhiều tệp mp4 (tải thẳng lên kho video, tạo nháp), danh sách lọc theo trạng thái, sửa chữ và sản phẩm gắn kèm,
 * đăng, hẹn giờ hàng loạt. Video nháp khách không thấy; đăng thì máy chủ chạy bộ chặn tuyên bố cùng chuẩn bài viết.
 */
export function ClipsCard() {
  const [filter, setFilter] = useState<ClipStatus | ''>('');
  const [editing, setEditing] = useState<AdminClip | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const list = useQuery({ queryKey: [...LIST_KEY, filter], queryFn: () => listAdminClips(filter || undefined) });

  if (editing) return <ClipEditor key={editing.id} initial={editing} onClose={() => setEditing(null)} />;

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section aria-label="Danh sách video" className="flex flex-col gap-4 rounded-card border border-stone-200 bg-stone-0 p-4">
      <ClipUploader />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Video</h2>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo trạng thái">
          {FILTERS.map((f) => (
            <button key={f.value || 'all'} type="button" aria-pressed={filter === f.value} className={chipClass(filter === f.value)} onClick={() => setFilter(f.value)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {picked.size > 0 && <BulkSchedule ids={[...picked]} onDone={() => setPicked(new Set())} />}
      {list.isPending ? (
        <ListSkeleton label="Đang tải danh sách video" />
      ) : list.isError ? (
        <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
      ) : list.data.length === 0 ? (
        <p className="text-sm text-stone-600">Chưa có video nào ở mục này. Kéo tệp mp4 vào ô phía trên để bắt đầu.</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {list.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              {(c.status === 'DRAFT' || c.status === 'IN_REVIEW') && (
                <input type="checkbox" aria-label={`Chọn để hẹn giờ: ${c.title || c.id}`} className="h-5 w-5" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              )}
              {/* eslint-disable-next-line @next/next/no-img-element -- ảnh bìa trên kho video ngoài, hình xem trước của admin */}
              <img src={c.posterUrl} alt="" onError={hideBrokenImage} className="h-16 w-9 flex-none rounded-control border border-stone-200 object-cover" />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium text-stone-900">{c.title || <span className="text-stone-500">(chưa có tiêu đề)</span>}</p>
                <p className="break-words text-xs text-stone-600">
                  {formatClipDuration(c.durationSec)} · sửa {formatDateTime(c.updatedAt)}
                  {c.products.length > 0 ? ` · ${c.products.map((p) => p.name).join(', ')}` : ' · chưa gắn sản phẩm'}
                  {c.status === 'PUBLISHED' && !c.indexable ? ' · chưa đủ chữ để Google lập chỉ mục' : ''}
                </p>
              </div>
              <StatusBadge clip={c} />
              <button type="button" className={BTN_XS_SECONDARY} onClick={() => setEditing(c)}>
                Sửa
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type UploadRow = { name: string; state: 'wait' | 'run' | 'ok' | 'fail'; error?: string };

/** Ô kéo thả: nhiều tệp một lúc, tải lần lượt từng tệp (một đường truyền đủ, lỗi một tệp không dừng cả lô). Ô cũng là nút chọn tệp cho bàn phím. */
function ClipUploader() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const busy = rows.some((r) => r.state === 'wait' || r.state === 'run');

  const run = async (files: File[]) => {
    const start = rows.length;
    setRows((r) => [...r, ...files.map((f): UploadRow => ({ name: f.name, state: clipFileProblem(f) ? 'fail' : 'wait', error: clipFileProblem(f) ?? undefined }))]);
    const mark = (i: number, patch: Partial<UploadRow>) => setRows((r) => r.map((x, j) => (j === start + i ? { ...x, ...patch } : x)));
    for (const [i, f] of files.entries()) {
      if (clipFileProblem(f)) continue;
      mark(i, { state: 'run' });
      try {
        await uploadClip(f, { probe: probeVideo, presign: presignClip, put: putToStorage, create: createClip });
        mark(i, { state: 'ok' });
      } catch (e) {
        mark(i, { state: 'fail', error: actionErrorText(e) });
      }
    }
    void qc.invalidateQueries({ queryKey: LIST_KEY });
  };
  const pick = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length > 0 && !busy) void run(files);
  };

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center gap-2 rounded-card border-2 border-dashed p-4 text-center text-sm ${over ? 'border-forest-600 bg-forest-50' : 'border-stone-300 bg-stone-50'}`}
      >
        <p className="text-stone-700">Kéo nhiều tệp mp4 vào đây (mỗi tệp tối đa 100 MB, dài tối đa 90 giây). Video tải lên ở dạng nháp.</p>
        <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => input.current?.click()}>
          Chọn tệp video
        </button>
        <input
          ref={input}
          type="file"
          accept="video/mp4"
          multiple
          className="sr-only"
          aria-label="Chọn tệp video"
          tabIndex={-1}
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {rows.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-sm" aria-live="polite">
          {rows.map((r, i) => (
            <li key={i} className={r.state === 'fail' ? 'text-danger-fg' : 'text-stone-700'}>
              {r.name}: {r.state === 'wait' ? 'chờ' : r.state === 'run' ? 'đang tải…' : r.state === 'ok' ? 'xong, đã tạo bản nháp' : r.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const todayVn = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

/** Hẹn giờ đăng nhiều video đã chọn: mỗi ngày 1, 2 hoặc 3 video theo giờ Việt Nam. Video không đủ điều kiện đăng được báo lý do, không chiếm mốc. */
function BulkSchedule({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [startDate, setStartDate] = useState(todayVn);
  const [perDay, setPerDay] = useState<1 | 2 | 3>(1);
  const [result, setResult] = useState<BulkScheduleResult | null>(null);
  const run = useMutation({
    mutationFn: () => bulkScheduleClips(ids, startDate, perDay),
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
  return (
    <div className="rounded-card border border-stone-200 bg-stone-50 p-3" role="group" aria-label="Hẹn giờ đăng hàng loạt">
      <p className="text-sm font-medium text-stone-900">Hẹn giờ đăng {ids.length} video đã chọn</p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <Field label="Bắt đầu từ ngày">
          <input type="date" className={INPUT_CLASS} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label="Video mỗi ngày">
          <select className={INPUT_CLASS} value={perDay} onChange={(e) => setPerDay(Number(e.target.value) as 1 | 2 | 3)}>
            <option value={1}>1 (19:00)</option>
            <option value={2}>2 (07:00, 19:00)</option>
            <option value={3}>3 (07:00, 12:00, 19:00)</option>
          </select>
        </Field>
        <button type="button" className={BTN_PRIMARY} disabled={run.isPending || !startDate} onClick={() => run.mutate()}>
          {run.isPending ? 'Đang hẹn giờ…' : 'Hẹn giờ đăng'}
        </button>
        <button type="button" className={BTN_SECONDARY} onClick={onDone}>
          Bỏ chọn
        </button>
      </div>
      {run.isError && (
        <Notice tone="danger" role="alert">
          {actionErrorText(run.error)}
        </Notice>
      )}
      {result && (
        <Notice tone={result.failed.length > 0 ? 'warning' : 'success'} role="status">
          <p>Đã hẹn giờ {result.scheduled.length} video.</p>
          {result.failed.length > 0 && (
            <ul className="mt-1 list-disc pl-4">
              {result.failed.map((f) => (
                <li key={f.id}>
                  {f.id}: {f.reason}
                </li>
              ))}
            </ul>
          )}
        </Notice>
      )}
    </div>
  );
}

const FIELD_NAME = { title: 'Tiêu đề', caption: 'Chú thích' } as const;
const localToIso = (v: string): string | undefined => (v ? new Date(v).toISOString() : undefined);

function ClipEditor({ initial, onClose }: { initial: AdminClip; onClose: () => void }) {
  const qc = useQueryClient();
  const [clip, setClip] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [caption, setCaption] = useState(initial.caption);
  const [picked, setPicked] = useState(() => initial.products.map((p) => ({ id: p.id, label: p.name, onSale: p.onSale })));
  const [ack, setAck] = useState(false);
  const [when, setWhen] = useState('');
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);

  const report = articleClaimTexts([
    { field: 'title' as const, text: title },
    { field: 'caption' as const, text: caption },
  ]);
  const blocked = report.block.length > 0;
  const needsAck = report.warn.length > 0;
  const dirty = title !== clip.title || caption !== clip.caption || picked.map((p) => p.id).join() !== clip.productIds.join();

  const done = (next: AdminClip, text: string) => {
    setClip(next);
    setMsg({ ok: true, text });
    void qc.invalidateQueries({ queryKey: LIST_KEY });
  };
  const fields = () => ({ title: title.trim(), caption: caption.trim(), productIds: picked.map((p) => p.id) });
  const save = useMutation({ mutationFn: () => updateClip(clip.id, fields()), onSuccess: (c) => done(c, 'Đã lưu.'), onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }) });
  const submit = useMutation({
    mutationFn: async () => {
      if (dirty) await updateClip(clip.id, fields());
      return submitClip(clip.id);
    },
    onSuccess: (c) => done(c, 'Đã gửi duyệt.'),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  // Lưu chữ trước, rồi mới đăng: đăng không được thì chữ đã lưu vẫn còn và lời báo của máy chủ hiện ra.
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await updateClip(clip.id, fields());
      return publishClip(clip.id, { warnAck: ack ? report.warn : [], scheduledAt: localToIso(when) });
    },
    onSuccess: (c) => done(c, isScheduled(c) ? `Đã hẹn giờ đăng ${formatDateTime(c.scheduledAt!)}.` : 'Đã đăng. Hiện trên web và Mini App sau vài phút (tối đa khoảng 10 phút).'),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const unpublish = useMutation({ mutationFn: () => unpublishClip(clip.id), onSuccess: (c) => done(c, 'Đã gỡ về nháp.'), onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }) });
  const busy = save.isPending || submit.isPending || publish.isPending || unpublish.isPending;

  // Đổi chữ cảnh báo thì phải xác nhận lại.
  useEffect(() => setAck(false), [report.warn.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section aria-label="Sửa video" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Sửa video</h2>
        <button type="button" className={BTN_SECONDARY} onClick={onClose}>
          ← Về danh sách
        </button>
      </div>
      <div className="mt-3 flex flex-col gap-3 md:flex-row">
        <video controls preload="metadata" poster={clip.posterUrl} src={clip.mp4Url} playsInline className="mx-auto max-h-80 w-auto self-start rounded-control border border-stone-200" aria-label="Xem trước video" />
        <form
          className="flex min-w-0 flex-1 flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && dirty) save.mutate();
          }}
        >
          <p className="flex flex-wrap items-center gap-2 text-sm text-stone-700">
            <StatusBadge clip={clip} />
            {formatClipDuration(clip.durationSec)}
            {clip.status === 'PUBLISHED' && !isScheduled(clip) && (
              <Link href={clipPath(clip.id)} target="_blank" rel="noopener" className="inline-flex min-h-[44px] items-center font-medium text-forest-700 underline">
                Xem trên web
              </Link>
            )}
          </p>
          <Field label="Tiêu đề" hint={`${title.length}/${TITLE_MAX} ký tự. Từ 20 ký tự và chú thích từ 80 ký tự thì video có trang riêng cho Google.`}>
            <input className={INPUT_CLASS} value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Chú thích" hint={`${caption.length}/${CAPTION_MAX} ký tự. Hiện dưới video ở Mini App và web.`}>
            <textarea className={INPUT_CLASS} rows={4} value={caption} maxLength={CAPTION_MAX} onChange={(e) => setCaption(e.target.value)} />
          </Field>

          <div>
            <span className="text-xs font-medium text-stone-700">
              Sản phẩm gắn kèm ({picked.length}/{PRODUCTS_MAX}). Video cần gắn ít nhất một sản phẩm mới đăng được.
            </span>
            {picked.length > 0 && (
              <ol className="mt-1 flex flex-col gap-1">
                {picked.map((p, i) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm text-stone-900">
                    <span className="min-w-0 flex-1 break-words">
                      {i + 1}. {p.label}
                      {!p.onSale && <span className="text-xs text-warning-fg"> · đang ẩn, khách không thấy</span>}
                    </span>
                    <button type="button" className={BTN_XS_DANGER} onClick={() => setPicked((l) => l.filter((x) => x.id !== p.id))}>
                      Bỏ
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {picked.length < PRODUCTS_MAX && (
              <ProductPicker
                mode="product"
                label="Thêm sản phẩm"
                value={null}
                className="mt-1"
                onChange={(p) => p && setPicked((l) => (l.some((x) => x.id === p.id) ? l : [...l, { id: p.id, label: p.label, onSale: true }]))}
              />
            )}
          </div>

          {blocked && (
            <Notice tone="danger" role="status">
              <p className="font-semibold">Chưa đăng được. Các câu dưới nêu công dụng y tế, diệt khuẩn hoặc lời hứa tuyệt đối (&quot;chữa&quot;, &quot;tốt nhất&quot;, &quot;cam kết&quot;...):</p>
              <ul className="mt-1 list-disc pl-4">
                {report.block.slice(0, 8).map((p, i) => (
                  <li key={i}>
                    {FIELD_NAME[p.field]}: &quot;{p.sentence}&quot;
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {!blocked && needsAck && (
            <Notice tone="warning" role="status">
              <label className="flex min-h-[44px] items-start gap-2">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>Tôi đã xem các chữ cần cẩn thận này và đồng ý đăng: {report.warn.join(', ')}</span>
              </label>
            </Notice>
          )}
          {shown && (
            <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
              {shown.text}
            </Notice>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={busy || !dirty}>
              {save.isPending ? 'Đang lưu…' : 'Lưu'}
            </button>
            {clip.status === 'DRAFT' && (
              <button type="button" className={BTN_SECONDARY} disabled={busy || blocked} onClick={() => submit.mutate()}>
                Gửi duyệt
              </button>
            )}
            {clip.status !== 'ARCHIVED' && (
              <>
                <Field label="Hẹn giờ (để trống là đăng ngay)">
                  <input type="datetime-local" className={INPUT_CLASS} value={when} onChange={(e) => setWhen(e.target.value)} />
                </Field>
                <button type="button" className={BTN_XS_PRIMARY} disabled={busy || blocked || (needsAck && !ack) || picked.length === 0} onClick={() => publish.mutate()}>
                  {publish.isPending ? 'Đang đăng…' : when ? 'Hẹn giờ đăng' : clip.status === 'PUBLISHED' ? 'Đăng lại' : 'Đăng'}
                </button>
              </>
            )}
            {clip.status !== 'DRAFT' && (
              <button type="button" className={BTN_XS_DANGER} disabled={busy} onClick={() => unpublish.mutate()}>
                Gỡ về nháp
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
