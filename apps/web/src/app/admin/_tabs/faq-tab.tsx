'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { listFaqs, createFaq, updateFaq, deleteFaq, type AdminFaq } from '@/lib/admin-client';
import { BTN_LINK, BTN_LINK_DANGER, BTN_LINK_MUTED, BTN_PRIMARY, FIELD_CLASS, LoadError, Field, INPUT_CLASS, TOUCH_H, ToneBadge } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { CARD_CLASS, CreateDrawer, Empty, ListHeader, tabLoading, useDeleteConfirm } from './shared';

// ── FAQ / câu trả lời nhanh (CSKH + nạp vào AI tư vấn) ──
export function FaqTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-faqs'], queryFn: listFaqs });
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="space-y-3">
      <ListHeader title="Câu hỏi thường gặp" action="Thêm câu hỏi" onAction={() => { setMsg(null); setAdding(true); }} msg={msg} />
      <div className="space-y-2">
        {q.isLoading && tabLoading()}
        {q.isError && <LoadError message="Không tải được danh sách câu hỏi thường gặp." onRetry={() => q.refetch()} />}
        {q.data?.map((f) => <FaqRow key={f.id} faq={f} />)}
        {q.data?.length === 0 && <Empty>Chưa có câu hỏi thường gặp nào. Bấm &quot;Thêm câu hỏi&quot; để thêm câu đầu tiên.</Empty>}
      </div>
      {adding && (
        <FaqCreateDrawer
          onClose={() => setAdding(false)}
          onCreated={() => {
            setMsg({ ok: true, text: 'Đã thêm câu hỏi thường gặp!' });
            void qc.invalidateQueries({ queryKey: ['admin-faqs'] });
          }}
        />
      )}
    </div>
  );
}

const EMPTY_FAQ = { category: '', question: '', answer: '', sortOrder: 0 };

function FaqCreateDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState(EMPTY_FAQ);
  const create = useMutation({
    mutationFn: () =>
      createFaq({
        category: form.category.trim() || undefined,
        question: form.question.trim(),
        answer: form.answer.trim(),
        sortOrder: Number(form.sortOrder) || 0,
      }),
    onSuccess: onCreated,
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <CreateDrawer
      title="Thêm câu hỏi"
      dirty={JSON.stringify(form) !== JSON.stringify(EMPTY_FAQ)}
      canSubmit={!!form.question.trim() && !!form.answer.trim()}
      pending={create.isPending}
      pendingLabel="Đang thêm…"
      error={create.error}
      // onSuccess của lần gọi (khác của useMutation) không chạy khi ngăn đã gỡ: lưu xong muộn không đóng nhầm ngăn vừa mở lại.
      onSubmit={() => create.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    >
      <p className="text-xs text-stone-500">Nội dung này cũng được nạp vào ngữ cảnh của AI tư vấn để trả lời nhất quán.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Nhóm">
          <input
            placeholder="Nhóm (vd Vận chuyển, Đổi trả)"
            maxLength={100}
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className={`${field} w-56`}
          />
        </Field>
        <Field label="Thứ tự hiển thị">
          <input
            type="number"
            placeholder="Thứ tự hiển thị"
            value={form.sortOrder}
            onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
            className={`${field} w-32`}
          />
        </Field>
      </div>
      <Field label="Câu hỏi">
        <input
          placeholder="Câu hỏi"
          maxLength={500}
          value={form.question}
          onChange={(e) => setForm({ ...form, question: e.target.value })}
          className={`${INPUT_CLASS} ${TOUCH_H}`}
        />
      </Field>
      <Field label="Câu trả lời">
        <textarea
          placeholder="Câu trả lời"
          maxLength={4000}
          value={form.answer}
          onChange={(e) => setForm({ ...form, answer: e.target.value })}
          rows={5}
          className={INPUT_CLASS}
        />
      </Field>
    </CreateDrawer>
  );
}

function FaqRow({ faq }: { faq: AdminFaq }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-faqs'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const toggleActive = useMutation({
    mutationFn: () => updateFaq(faq.id, { isActive: !faq.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteFaq(faq.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({ category: faq.category ?? '', question: faq.question, answer: faq.answer, sortOrder: faq.sortOrder });
  const save = useMutation({
    mutationFn: () =>
      updateFaq(faq.id, {
        category: f.category.trim() || undefined,
        question: f.question.trim(),
        answer: f.answer.trim(),
        sortOrder: Number(f.sortOrder) || 0,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {faq.category && <ToneBadge tone="neutral">{faq.category}</ToneBadge>}
            <ToneBadge tone={faq.isActive ? 'success' : 'neutral'}>{faq.isActive ? 'Đang hiện' : 'Đang ẩn'}</ToneBadge>
            <span className="text-xs text-stone-500">thứ tự {faq.sortOrder}</span>
          </div>
          <div className="mt-1 break-words font-medium text-stone-900">{faq.question}</div>
          <div className="mt-0.5 whitespace-pre-line break-words text-sm text-stone-600">{faq.answer}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-sm`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button onClick={() => toggleActive.mutate()} disabled={toggleActive.isPending} className={`${BTN_LINK_MUTED} text-xs`}>
            {faq.isActive ? 'Ẩn' : 'Hiện'}
          </button>
          <button
            onClick={() => askDelete({ title: 'Xoá câu hỏi thường gặp', message: `Xoá câu hỏi "${faq.question}"? Câu trả lời này cũng không còn được nạp cho AI tư vấn. Không hoàn tác được.`, confirmLabel: 'Xoá câu hỏi' }, () => del.mutate())}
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
              <input placeholder="Nhóm" maxLength={100} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${field} w-56`} />
            </Field>
            <Field label="Thứ tự hiển thị">
              <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={`${field} w-32`} />
            </Field>
          </div>
          <Field label="Câu hỏi">
            <input placeholder="Câu hỏi" maxLength={500} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} className={`${INPUT_CLASS} ${TOUCH_H}`} />
          </Field>
          <Field label="Câu trả lời">
            <textarea placeholder="Câu trả lời" maxLength={4000} value={f.answer} onChange={(e) => setF({ ...f, answer: e.target.value })} rows={3} className={INPUT_CLASS} />
          </Field>
          <button
            onClick={() => save.mutate()}
            disabled={!f.question.trim() || !f.answer.trim() || save.isPending}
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
