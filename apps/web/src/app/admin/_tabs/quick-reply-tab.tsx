'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { listQuickReplies, createQuickReply, updateQuickReply, deleteQuickReply, type AdminQuickReply } from '@/lib/admin-client';
import { BTN_LINK, BTN_LINK_DANGER, BTN_LINK_MUTED, BTN_PRIMARY, FIELD_CLASS, LoadError, Field, INPUT_CLASS, TOUCH_H, ToneBadge } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { CARD_CLASS, Empty, useDeleteConfirm } from './shared';

function parseKeywords(raw: string): string[] {
  return raw.split(',').map((k) => k.trim()).filter(Boolean);
}

export function QuickReplyTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-quick-replies'], queryFn: listQuickReplies });
  const [form, setForm] = useState({ category: '', keywords: '', title: '', content: '', isGreeting: false });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createQuickReply({
        category: form.category.trim() || undefined,
        keywords: parseKeywords(form.keywords),
        title: form.title.trim(),
        content: form.content.trim(),
        isGreeting: form.isGreeting,
      }),
    onSuccess: () => {
      setForm({ category: '', keywords: '', title: '', content: '', isGreeting: false });
      setMsg({ ok: true, text: 'Đã thêm mẫu tin nhanh!' });
      void qc.invalidateQueries({ queryKey: ['admin-quick-replies'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Thêm mẫu tin nhanh</h2>
        <p className="mb-2 text-xs text-stone-500">
          Dùng để tự trả lời khi khách nhắn vào Zalo của shop — so khớp từ khoá (cách nhau bằng dấu phẩy),
          hoặc bật &quot;Lời chào tự động&quot; để gửi cho tin nhắn đầu tiên của khách.
        </p>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input
                placeholder="Nhóm (vd Vận chuyển, Đổi trả)"
                maxLength={60}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className={`${field} w-56`}
              />
            </Field>
            <Field label="Tên nội bộ">
              <input
                placeholder="Tên nội bộ"
                maxLength={120}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className={`${field} w-56`}
              />
            </Field>
          </div>
          <Field label="Từ khoá kích hoạt">
            <input
              placeholder="Từ khoá kích hoạt, cách nhau bằng dấu phẩy (vd ship, phí vận chuyển)"
              value={form.keywords}
              onChange={(e) => setForm({ ...form, keywords: e.target.value })}
              disabled={form.isGreeting}
              className={`${INPUT_CLASS} ${TOUCH_H}`}
            />
          </Field>
          <Field label="Nội dung tin trả lời">
            <textarea
              placeholder="Nội dung tin trả lời"
              maxLength={2000}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              rows={3}
              className={INPUT_CLASS}
            />
          </Field>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-600 sm:min-h-0">
            <input
              type="checkbox"
              className="h-4 w-4 accent-forest-600"
              checked={form.isGreeting}
              onChange={(e) => setForm({ ...form, isGreeting: e.target.checked })}
            />
            Dùng làm lời chào tự động (tin nhắn đầu tiên của khách)
          </label>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!form.title.trim() || !form.content.trim() || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang thêm…' : 'Thêm mẫu tin'}
          </button>
        </div>
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className="space-y-2">
        {q.isError && <LoadError message="Không tải được danh sách mẫu tin nhanh." onRetry={() => q.refetch()} />}
        {q.data?.map((r) => <QuickReplyRow key={r.id} item={r} />)}
        {q.data?.length === 0 && <Empty>Chưa có mẫu tin nhanh nào. Thêm mẫu đầu tiên ở trên.</Empty>}
      </div>
    </div>
  );
}

function QuickReplyRow({ item }: { item: AdminQuickReply }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-quick-replies'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const toggleActive = useMutation({
    mutationFn: () => updateQuickReply(item.id, { isActive: !item.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteQuickReply(item.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({
    category: item.category ?? '',
    keywords: item.keywords.join(', '),
    title: item.title,
    content: item.content,
    isGreeting: item.isGreeting,
  });
  const save = useMutation({
    mutationFn: () =>
      updateQuickReply(item.id, {
        category: f.category.trim() || undefined,
        keywords: parseKeywords(f.keywords),
        title: f.title.trim(),
        content: f.content.trim(),
        isGreeting: f.isGreeting,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {item.category && <ToneBadge tone="neutral">{item.category}</ToneBadge>}
            {item.isGreeting && <ToneBadge tone="warning">Lời chào</ToneBadge>}
            <ToneBadge tone={item.isActive ? 'success' : 'neutral'}>{item.isActive ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
          </div>
          <div className="mt-1 break-words font-medium text-stone-900">{item.title}</div>
          {item.keywords.length > 0 && (
            <div className="mt-0.5 break-words text-xs text-stone-500">Từ khoá: {item.keywords.join(', ')}</div>
          )}
          <div className="mt-0.5 whitespace-pre-line break-words text-sm text-stone-600">{item.content}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-sm`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button onClick={() => toggleActive.mutate()} disabled={toggleActive.isPending} className={`${BTN_LINK_MUTED} text-xs`}>
            {item.isActive ? 'Tắt' : 'Bật'}
          </button>
          <button
            onClick={() => askDelete({ title: 'Xoá mẫu tin nhanh', message: `Xoá mẫu "${item.title}"? Nếu mẫu đang dùng cho tự động trả lời trên OA thì OA không còn gửi mẫu này. Không hoàn tác được.`, confirmLabel: 'Xoá mẫu' }, () => del.mutate())}
            disabled={del.isPending}
            className={`${BTN_LINK_DANGER} text-xs`}
          >Xoá</button>
        </div>
      </div>
      {rowErr && <p className="mt-1 text-xs text-danger-fg">{rowErr}</p>}

      {open && (
        <div className="mt-3 space-y-2 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input placeholder="Nhóm" maxLength={60} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${field} w-56`} />
            </Field>
            <Field label="Tên nội bộ">
              <input placeholder="Tên nội bộ" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${field} w-56`} />
            </Field>
          </div>
          <Field label="Từ khoá kích hoạt">
            <input
              placeholder="Từ khoá, cách nhau bằng dấu phẩy"
              value={f.keywords}
              onChange={(e) => setF({ ...f, keywords: e.target.value })}
              disabled={f.isGreeting}
              className={`${INPUT_CLASS} ${TOUCH_H}`}
            />
          </Field>
          <Field label="Nội dung tin trả lời">
            <textarea placeholder="Nội dung" maxLength={2000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} rows={3} className={INPUT_CLASS} />
          </Field>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-600 sm:min-h-0">
            <input type="checkbox" className="h-4 w-4 accent-forest-600" checked={f.isGreeting} onChange={(e) => setF({ ...f, isGreeting: e.target.checked })} />
            Dùng làm lời chào tự động
          </label>
          <button
            onClick={() => save.mutate()}
            disabled={!f.title.trim() || !f.content.trim() || save.isPending}
            className={BTN_PRIMARY}
          >
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {save.isError && <p className="text-sm text-danger-fg">{actionErrorText(save.error)}</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}
