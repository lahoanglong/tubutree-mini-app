'use client';

import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listAcademyCourses,
  createAcademyCourse,
  updateAcademyCourse,
  deleteAcademyCourse,
  addAcademyLesson,
  updateAcademyLesson,
  deleteAcademyLesson,
  type AdminCourse,
  type AdminLesson,
  type AcademyLessonContentType,
} from '@/lib/admin-client';
import { ImageUrlField } from '@/components/admin/image-url-field';
import { isDirectVideoUrl } from '@tubutree/app-core/video-url';
import {
  BTN_DANGER_OUTLINE,
  BTN_LINK,
  BTN_LINK_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  FIELD_CLASS,
  LoadError,
  Field,
  INPUT_CLASS,
  TOUCH_H,
  ToneBadge,
} from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { hasVisibleText } from '@/lib/admin-visible-text';
import { CARD_CLASS, CreateDrawer, Empty, ListHeader, tabLoading, useDeleteConfirm } from './shared';

// ── CTV Academy (khoá học/bài học đào tạo CTV) ──
/** Mini App chỉ phát được file video trực tiếp; link khác (YouTube, Facebook...) khách Mini App không xem được nên báo trước khi lưu, không chặn. */
function VideoUrlNote({ url }: { url: string }) {
  const v = url.trim();
  if (!v || isDirectVideoUrl(v)) return null;
  return (
    <p role="status" className="mt-1 text-xs text-warning-fg">
      Mini App chỉ phát file .mp4/.webm/.m4v. Link này chỉ xem được trên web.
    </p>
  );
}

export function AcademyTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-academy-courses'], queryFn: listAcademyCourses });
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="space-y-3">
      <ListHeader title="Khoá học" action="Tạo khoá học" onAction={() => { setMsg(null); setAdding(true); }} msg={msg} />
      {q.isLoading && tabLoading()}
      {q.isError && <LoadError message="Không tải được danh sách khoá học." onRetry={() => q.refetch()} />}
      {q.data?.map((c) => <CourseRow key={c.id} course={c} />)}
      {q.data?.length === 0 && <Empty>Chưa có khoá học nào. Bấm &quot;Tạo khoá học&quot; để tạo khoá đầu tiên.</Empty>}
      {adding && (
        <CourseCreateDrawer
          onClose={() => setAdding(false)}
          onCreated={() => {
            setMsg({ ok: true, text: 'Đã tạo khoá học!' });
            void qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
          }}
        />
      )}
    </div>
  );
}

const EMPTY_COURSE = { title: '', description: '', coverUrl: '', sortOrder: 0 };

function CourseCreateDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState(EMPTY_COURSE);
  const [uploading, setUploading] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      createAcademyCourse({
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        coverUrl: form.coverUrl.trim() || undefined,
        sortOrder: Number(form.sortOrder) || 0,
      }),
    onSuccess: onCreated,
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <CreateDrawer
      title="Tạo khoá học"
      dirty={uploading || JSON.stringify(form) !== JSON.stringify(EMPTY_COURSE)}
      canSubmit={hasVisibleText(form.title) && !uploading}
      pending={create.isPending}
      pendingLabel="Đang tạo…"
      error={create.error}
      // onSuccess của lần gọi (khác của useMutation) không chạy khi ngăn đã gỡ: lưu xong muộn không đóng nhầm ngăn vừa mở lại.
      onSubmit={() => create.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="grow basis-full sm:basis-48">
          <Field label="Tiêu đề khoá học">
            <input
              placeholder="Tiêu đề khoá học"
              maxLength={200}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className={`${field} w-full`}
            />
          </Field>
        </div>
        <Field label="Thứ tự">
          <input
            type="number"
            placeholder="Thứ tự"
            value={form.sortOrder}
            onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
            className={`${field} w-28`}
          />
        </Field>
      </div>
      {/* Ảnh về sau khi tải xong: ghép vào form mới nhất, không ghi đè chữ gõ trong lúc chờ. */}
      <ImageUrlField label="Ảnh bìa" value={form.coverUrl} onChange={(v) => setForm((cur) => ({ ...cur, coverUrl: v }))} onBusyChange={setUploading} />
      <Field label="Mô tả">
        <textarea
          placeholder="Mô tả"
          value={form.description}
          maxLength={5000}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          rows={4}
          className={INPUT_CLASS}
        />
      </Field>
    </CreateDrawer>
  );
}

function CourseRow({ course }: { course: AdminCourse }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const togglePublish = useMutation({
    mutationFn: () => updateAcademyCourse(course.id, { isPublished: !course.isPublished }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteAcademyCourse(course.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({
    title: course.title,
    description: course.description ?? '',
    coverUrl: course.coverUrl ?? '',
    sortOrder: course.sortOrder,
  });
  // Mô tả và ảnh bìa chỉ gửi khi admin đã đổi so với lúc mở (xoá trắng thì gửi ''): form giữ bản chụp lúc mount, nên gửi cả khi không đổi
  // sẽ ghi đè giá trị người khác vừa thêm. Lưu xong thì bản chụp là giá trị vừa lưu, để lần xoá kế tiếp vẫn được gửi.
  const baseline = useRef({ description: (course.description ?? '').trim(), coverUrl: (course.coverUrl ?? '').trim() });
  const save = useMutation({
    mutationFn: (v: { title: string; description: string; coverUrl: string; sortOrder: number }) =>
      updateAcademyCourse(course.id, {
        title: v.title,
        ...(v.description !== baseline.current.description ? { description: v.description } : {}),
        ...(v.coverUrl !== baseline.current.coverUrl ? { coverUrl: v.coverUrl } : {}),
        sortOrder: v.sortOrder,
      }),
    onSuccess: (_result, v) => {
      baseline.current = { description: v.description, coverUrl: v.coverUrl };
      refresh();
    },
  });

  const [lesson, setLesson] = useState<{
    title: string;
    contentType: AcademyLessonContentType;
    videoUrl: string;
    body: string;
    sortOrder: number;
  }>({ title: '', contentType: 'ARTICLE', videoUrl: '', body: '', sortOrder: 0 });
  const addLesson = useMutation({
    mutationFn: () =>
      addAcademyLesson(course.id, {
        title: lesson.title.trim(),
        contentType: lesson.contentType,
        videoUrl: lesson.contentType === 'VIDEO' ? lesson.videoUrl.trim() || undefined : undefined,
        body: lesson.contentType === 'ARTICLE' ? lesson.body.trim() || undefined : undefined,
        sortOrder: Number(lesson.sortOrder) || 0,
      }),
    onSuccess: () => {
      setLesson({ title: '', contentType: 'ARTICLE', videoUrl: '', body: '', sortOrder: 0 });
      refresh();
    },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;
  const input = `${INPUT_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {course.title}
            <ToneBadge tone={course.isPublished ? 'success' : 'neutral'}>{course.isPublished ? 'Đã đăng' : 'Nháp'}</ToneBadge>
          </div>
          <div className="text-xs text-stone-500">{course.lessons.length} bài học · thứ tự {course.sortOrder}</div>
        </div>
        <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} shrink-0 text-sm`}>{open ? 'Thu gọn' : 'Quản lý'}</button>
      </div>

      {open && (
        <div className="mt-3 space-y-4 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => togglePublish.mutate()} disabled={togglePublish.isPending} className={BTN_SECONDARY}>
              {course.isPublished ? 'Chuyển về nháp' : 'Đăng'}
            </button>
            <button
              onClick={() => askDelete({
                title: 'Xoá khoá học',
                message: `Xoá khoá học "${course.title}" cùng ${course.lessons.length} bài học? Tiến độ học của học viên trong khoá này cũng mất. Không hoàn tác được.`,
                confirmLabel: 'Xoá khoá học',
              }, () => del.mutate())}
              disabled={del.isPending}
              className={BTN_DANGER_OUTLINE}
            >
              Xoá khoá học
            </button>
          </div>
          {rowErr && <p className="text-xs text-danger-fg">{rowErr}</p>}

          <div className="rounded-card border border-stone-200 bg-stone-50 p-3">
            <div className="mb-2 font-display text-sm font-medium text-stone-900">Thông tin khoá học</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Tiêu đề khoá học">
                <input placeholder="Tiêu đề" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={input} />
              </Field>
              <Field label="Thứ tự">
                <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={input} />
              </Field>
              <div className="sm:col-span-2">
                <ImageUrlField label="Ảnh bìa" value={f.coverUrl} onChange={(v) => setF({ ...f, coverUrl: v })} />
              </div>
            </div>
            <div className="mt-2">
              <Field label="Mô tả">
                <textarea placeholder="Mô tả" value={f.description} maxLength={5000} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} className={INPUT_CLASS} />
              </Field>
            </div>
            <button
              onClick={() => save.mutate({ title: f.title.trim(), description: f.description.trim(), coverUrl: f.coverUrl.trim(), sortOrder: Number(f.sortOrder) || 0 })}
              disabled={!hasVisibleText(f.title) || save.isPending}
              className={`${BTN_PRIMARY} mt-2`}
            >
              {save.isPending ? 'Đang lưu…' : 'Lưu thông tin'}
            </button>
            {save.isSuccess && <span className="ml-2 inline-flex items-center gap-1 text-sm text-success-fg">Đã lưu <Check className="h-4 w-4" aria-hidden /></span>}
            {save.isError && <span className="ml-2 text-sm text-danger-fg">{actionErrorText(save.error)}</span>}
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-stone-900">Bài học ({course.lessons.length})</div>
            <div className="space-y-1">
              {course.lessons.map((l) => <LessonRow key={l.id} lesson={l} />)}
              {course.lessons.length === 0 && <p className="text-xs text-stone-500">Chưa có bài học nào.</p>}
            </div>

            <div className="mt-2 space-y-2 rounded-control border border-stone-200 p-2">
              <div className="flex flex-wrap items-end gap-2">
                <div className="grow basis-full sm:basis-40">
                  <Field label="Tiêu đề bài học">
                    <input
                      placeholder="Tiêu đề bài học"
                      maxLength={200}
                      value={lesson.title}
                      onChange={(e) => setLesson({ ...lesson, title: e.target.value })}
                      className={`${field} w-full`}
                    />
                  </Field>
                </div>
                <Field label="Loại bài học">
                  <select
                    aria-label="Loại bài học"
                    value={lesson.contentType}
                    onChange={(e) => setLesson({ ...lesson, contentType: e.target.value as AcademyLessonContentType })}
                    className={field}
                  >
                    <option value="ARTICLE">Bài viết</option>
                    <option value="VIDEO">Video</option>
                  </select>
                </Field>
                <Field label="Thứ tự">
                  <input
                    type="number"
                    placeholder="Thứ tự"
                    value={lesson.sortOrder}
                    onChange={(e) => setLesson({ ...lesson, sortOrder: Number(e.target.value) })}
                    className={`${field} w-24`}
                  />
                </Field>
              </div>
              {lesson.contentType === 'VIDEO' ? (
                <Field label="Link video">
                  <input
                    placeholder="Video URL"
                    value={lesson.videoUrl}
                    maxLength={500}
                    onChange={(e) => setLesson({ ...lesson, videoUrl: e.target.value })}
                    className={input}
                  />
                  <VideoUrlNote url={lesson.videoUrl} />
                </Field>
              ) : (
                <Field label="Nội dung bài viết">
                  <textarea
                    placeholder="Nội dung bài viết"
                    value={lesson.body}
                    maxLength={50000}
                    onChange={(e) => setLesson({ ...lesson, body: e.target.value })}
                    rows={3}
                    className={INPUT_CLASS}
                  />
                </Field>
              )}
              <button
                onClick={() => addLesson.mutate()}
                disabled={!hasVisibleText(lesson.title) || addLesson.isPending}
                className={BTN_PRIMARY}
              >
                Thêm bài học
              </button>
              {addLesson.isError && <p className="text-xs text-danger-fg">{actionErrorText(addLesson.error)}</p>}
            </div>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

function LessonRow({ lesson }: { lesson: AdminLesson }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
  const del = useMutation({
    mutationFn: () => deleteAcademyLesson(lesson.id),
    onSuccess: refresh,
  });
  const [f, setF] = useState({
    title: lesson.title,
    contentType: lesson.contentType,
    videoUrl: lesson.videoUrl ?? '',
    body: lesson.body ?? '',
    sortOrder: lesson.sortOrder,
  });
  const save = useMutation({
    mutationFn: () =>
      updateAcademyLesson(lesson.id, {
        title: f.title.trim(),
        contentType: f.contentType,
        videoUrl: f.contentType === 'VIDEO' ? f.videoUrl.trim() : undefined,
        body: f.contentType === 'ARTICLE' ? f.body.trim() : undefined,
        sortOrder: Number(f.sortOrder) || 0,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="rounded-control border border-stone-200 px-2 py-1 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words">
          [{lesson.contentType === 'VIDEO' ? 'Video' : 'Bài viết'}] {lesson.title} · thứ tự {lesson.sortOrder}
        </span>
        <div className="flex shrink-0 gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-xs`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button
            onClick={() => askDelete({ title: 'Xoá bài học', message: `Xoá bài học "${lesson.title}"? Không hoàn tác được.`, confirmLabel: 'Xoá bài học' }, () => del.mutate())}
            disabled={del.isPending}
            className={`${BTN_LINK_DANGER} text-xs`}
          >Xoá</button>
        </div>
      </div>
      {del.isError && <p className="mt-1 text-xs text-danger-fg">{actionErrorText(del.error)}</p>}
      {open && (
        <div className="mt-2 space-y-2 border-t border-stone-200 pt-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grow basis-full sm:basis-40">
              <Field label="Tiêu đề bài học">
                <input placeholder="Tiêu đề" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <Field label="Loại bài học">
              <select
                aria-label="Loại bài học"
                value={f.contentType}
                onChange={(e) => setF({ ...f, contentType: e.target.value as AcademyLessonContentType })}
                className={field}
              >
                <option value="ARTICLE">Bài viết</option>
                <option value="VIDEO">Video</option>
              </select>
            </Field>
            <Field label="Thứ tự">
              <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={`${field} w-24`} />
            </Field>
          </div>
          {f.contentType === 'VIDEO' ? (
            <Field label="Link video">
              <input placeholder="Video URL" value={f.videoUrl} maxLength={500} onChange={(e) => setF({ ...f, videoUrl: e.target.value })} className={`${INPUT_CLASS} ${TOUCH_H}`} />
              <VideoUrlNote url={f.videoUrl} />
            </Field>
          ) : (
            <Field label="Nội dung bài viết">
              <textarea placeholder="Nội dung bài viết" value={f.body} maxLength={50000} onChange={(e) => setF({ ...f, body: e.target.value })} rows={3} className={INPUT_CLASS} />
            </Field>
          )}
          <button onClick={() => save.mutate()} disabled={!hasVisibleText(f.title) || save.isPending} className={BTN_PRIMARY}>
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {save.isError && <p className="text-xs text-danger-fg">{actionErrorText(save.error)}</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}
