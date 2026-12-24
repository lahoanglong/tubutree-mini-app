'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnNumber as num } from '@tubutree/app-core/number-format';
import { FLOWER_OCCASIONS } from '@tubutree/shared-types';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_SECONDARY, chipClass, FIELD_CLASS, Notice, ToneBadge } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { NetworkError } from '@/lib/client-api';
import { formatDateTime } from '@/lib/format-date';
import {
  getListEditLines,
  getListEditRuns,
  postListEditApply,
  postListEditPreview,
  postListEditUndo,
  type ListEditIssue,
  type ListEditKind,
  type ListEditPlan,
  type ListEditRun,
} from './catalog-quality-api';

/** Cùng số với LIST_EDIT_TEXT_MAX của máy chủ. */
const TEXT_MAX = 3_000_000;
const PAGE = 100;

const OCCASIONS = FLOWER_OCCASIONS.map((o) => o.label).join(', ');
const KINDS: { key: ListEditKind; label: string; hint: string; example: string }[] = [
  { key: 'OCCASION_ADD', label: 'Gắn thẻ dịp', hint: `Giá trị là tên dịp: ${OCCASIONS}.`, example: 'bo-hoa-hong-do, Noel' },
  { key: 'OCCASION_REMOVE', label: 'Bỏ thẻ dịp', hint: `Giá trị là tên dịp cần bỏ: ${OCCASIONS}.`, example: 'bo-hoa-hong-do, Noel' },
  { key: 'VISIBILITY', label: 'Ẩn / hiện', hint: 'Giá trị là "ẩn" hoặc "hiện".', example: 'bo-hoa-hong-do, ẩn' },
  { key: 'CATEGORY', label: 'Danh mục', hint: 'Thay toàn bộ danh mục của món. Nhiều danh mục thì ngăn bằng dấu |, trùng tên thì ghi "Mục cha > Mục con".', example: 'nuoc-rua-chen, Nhà bếp | Refill' },
  { key: 'DESCRIPTION', label: 'Mô tả', hint: 'Thay toàn bộ mô tả của món. Chép thẳng hai cột từ bảng tính, ô có xuống dòng vẫn đọc đúng.', example: 'nuoc-rua-chen, Nước rửa chén từ bồ hòn…' },
];
const kindLabel = (k: string) => KINDS.find((x) => x.key === k)?.label ?? k;

type View = 'ERROR' | 'CHANGE' | 'SAME';
const STATE_LABEL: Record<string, string> = { APPLIED: 'Đã sửa', CONFLICT: 'Không ghi', UNDONE: 'Đã hoàn tác', UNDO_SKIPPED: 'Giữ nguyên' };

interface Row {
  line: number;
  title: string;
  before: string;
  after: string;
  reason: string | null;
  badge?: string;
}

/** Danh sách dòng dùng chung cho bản xem trước và sổ của một lượt; vẽ dần để vài nghìn dòng không làm đứng trang. */
function Rows({ rows }: { rows: Row[] }) {
  const [shown, setShown] = useState(PAGE);
  const more = Math.min(PAGE, rows.length - shown);
  return (
    <>
      <ul className="divide-y divide-stone-100 rounded-control border border-stone-200">
        {rows.slice(0, shown).map((r) => (
          <li key={r.line} className="px-2 py-1.5 text-sm">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xs text-stone-500">Dòng {r.line}</span>
              <span className="min-w-0 break-words font-medium text-stone-900">{r.title}</span>
              {r.badge && <ToneBadge tone="neutral">{r.badge}</ToneBadge>}
            </p>
            {(r.before || r.after) && (
              <p className="break-words text-xs text-stone-700">
                <span className="text-stone-500">{r.before}</span> → {r.after}
              </p>
            )}
            {r.reason && <p className="break-words text-xs text-warning-fg">{r.reason}</p>}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)} className={BTN_XS_SECONDARY}>
          Xem thêm {more} dòng
        </button>
      )}
    </>
  );
}

function RunLines({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['admin-list-edit-lines', id], queryFn: () => getListEditLines(id) });
  if (q.isLoading) return <p className="text-xs text-stone-500">Đang tải…</p>;
  if (!q.data) return <p className="text-xs text-warning-fg">Không tải được từng dòng của lượt này.</p>;
  return <Rows rows={q.data.map((l) => ({ line: l.line, title: l.productName, before: l.before, after: l.after, reason: l.reason, badge: STATE_LABEL[l.state] ?? l.state }))} />;
}

function RunItem({ run, busy, onUndo }: { run: ListEditRun; busy: boolean; onUndo: () => void }) {
  const [open, setOpen] = useState(false);
  const stopped = !run.finishedAt || run.applied + run.conflicts < run.planned;
  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {kindLabel(run.kind)}
            {run.undoneAt ? <ToneBadge tone="neutral">Đã hoàn tác</ToneBadge> : stopped && <ToneBadge tone="warning">Chưa xong</ToneBadge>}
            {run.undoSkipped > 0 && <ToneBadge tone="warning">Hoàn tác còn {num(run.undoSkipped)} dòng</ToneBadge>}
          </p>
          <p className="text-xs text-stone-600">
            {formatDateTime(run.createdAt)} · {run.actorName ?? 'Quản trị viên'} · đã sửa {num(run.applied)}/{num(run.planned)} dòng
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={BTN_XS_SECONDARY}>
            {open ? 'Đóng' : 'Xem từng dòng'}
          </button>
          {!run.undoneAt && run.applied > 0 && (
            <button type="button" disabled={busy} onClick={onUndo} className={BTN_XS_DANGER}>
              {run.undoSkipped > 0 ? 'Hoàn tác tiếp' : 'Hoàn tác'}
            </button>
          )}
        </div>
      </div>
      {open && <RunLines id={run.id} />}
    </li>
  );
}

/**
 * Dán danh sách "mã món, giá trị" để sửa nhiều món một lượt, mỗi món một giá trị riêng (chỉ quản trị viên). Xem trước từng dòng rồi mới áp dụng đúng
 * bản đã xem; mỗi lượt có sổ và hoàn tác được cả lượt. Giá và tồn kho không sửa ở đây: đồng bộ sẽ ghi đè.
 */
export function CatalogListEdit() {
  const { confirm, dialog } = useConfirm();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ListEditKind>('OCCASION_ADD');
  const [text, setText] = useState('');
  const [plan, setPlan] = useState<ListEditPlan | null>(null);
  const [view, setView] = useState<View>('CHANGE');
  const [busy, setBusy] = useState<'preview' | 'apply' | 'undo' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; issues?: ListEditIssue[] } | null>(null);
  const lock = useRef(false);
  // Lời đáp xem trước của chữ cũ (đã sửa ô dán trong lúc chờ) bị bỏ, không thành bản xem trước của chữ mới.
  const seq = useRef(0);
  const runs = useQuery({ queryKey: ['admin-list-edit-runs'], queryFn: getListEditRuns, enabled: open });

  const current = KINDS.find((k) => k.key === kind)!;
  const full = text.length >= TEXT_MAX;
  const reset = () => {
    seq.current += 1;
    setPlan(null);
    setMsg(null);
  };
  const run = async (name: 'preview' | 'apply' | 'undo', job: () => Promise<void>, onError: (e: unknown) => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    try {
      await job();
    } catch (e) {
      onError(e);
    } finally {
      lock.current = false;
      setBusy(null);
    }
  };
  const writeError = (e: unknown) => {
    setMsg({ ok: false, text: e instanceof NetworkError ? 'Mất kết nối, máy chủ có thể vẫn đang ghi. Xem "Các lượt gần đây" trước khi dán lại.' : actionErrorText(e) });
    void runs.refetch();
  };

  const doPreview = () => {
    reset();
    const mine = seq.current;
    return run(
      'preview',
      async () => {
        const res = await postListEditPreview(kind, text);
        if (seq.current !== mine) return;
        setPlan(res);
        setView(res.counts.error > 0 ? 'ERROR' : 'CHANGE');
      },
      (e) => seq.current === mine && setMsg({ ok: false, text: actionErrorText(e) }),
    );
  };

  const doApply = async () => {
    if (!plan) return;
    const { change, error } = plan.counts;
    const ok = await confirm({
      title: `${current.label}: áp dụng ${num(change)} dòng`,
      message: `${error > 0 ? `${num(error)} dòng lỗi sẽ được bỏ qua. ` : ''}Khách thấy thay đổi ngay. Hoàn tác được cả lượt ở "Các lượt gần đây".`,
      confirmLabel: `Áp dụng ${num(change)} dòng`,
      cancelLabel: 'Xem lại',
    });
    if (!ok) return;
    await run(
      'apply',
      async () => {
        const res = await postListEditApply(kind, text, plan.planHash);
        setPlan(null);
        setMsg({ ok: true, text: `Đã sửa ${num(res.applied)} dòng${res.conflicts.length > 0 ? `, ${num(res.conflicts.length)} dòng không ghi` : ''}.`, issues: res.conflicts });
        void runs.refetch();
      },
      (e) => {
        setPlan(null);
        writeError(e);
      },
    );
  };

  const doUndo = async (r: ListEditRun) => {
    const ok = await confirm({
      title: 'Hoàn tác cả lượt',
      message: `Trả ${num(r.undoSkipped || r.applied)} dòng "${kindLabel(r.kind)}" lúc ${formatDateTime(r.createdAt)} về giá trị cũ? Món đã được sửa tiếp sau đó thì giữ bản mới.`,
      confirmLabel: 'Hoàn tác',
      cancelLabel: 'Thôi',
      tone: 'danger',
    });
    if (!ok) return;
    reset();
    await run(
      'undo',
      async () => {
        const res = await postListEditUndo(r.id);
        setMsg({ ok: true, text: `Đã hoàn tác ${num(res.undone)} dòng${res.skipped.length > 0 ? `, giữ nguyên ${num(res.skipped.length)} dòng` : ''}.`, issues: res.skipped });
        void runs.refetch();
        void client.invalidateQueries({ queryKey: ['admin-list-edit-lines', r.id] });
      },
      writeError,
    );
  };

  const views: { key: View; label: string; n: number }[] = plan
    ? [
        { key: 'ERROR', label: 'Có lỗi', n: plan.counts.error },
        { key: 'CHANGE', label: 'Sẽ đổi', n: plan.counts.change },
        { key: 'SAME', label: 'Đã đúng sẵn', n: plan.counts.same },
      ]
    : [];

  return (
    <div role="group" aria-label="Dán danh sách sửa món" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-[44px] text-left text-sm font-semibold text-forest-700 underline">
        {open ? 'Ẩn dán danh sách sửa món' : 'Dán danh sách sửa món (thẻ dịp, ẩn/hiện, danh mục, mô tả)'}
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div role="radiogroup" aria-label="Sửa gì" className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button
                key={k.key}
                type="button"
                role="radio"
                aria-checked={kind === k.key}
                disabled={busy !== null}
                onClick={() => {
                  setKind(k.key);
                  reset();
                }}
                className={`min-h-[44px] rounded-control border px-3 text-sm ${kind === k.key ? 'border-forest-600 bg-forest-50 font-semibold text-forest-800' : 'border-stone-300 text-stone-700'}`}
              >
                {k.label}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="list-edit-text" className="block text-sm font-medium text-stone-800">
              Mỗi dòng một món: mã món, giá trị
            </label>
            <p id="list-edit-hint" className="text-xs text-stone-600">
              Mã món là đường dẫn (slug), SKU, mã Pancake hoặc link trang sản phẩm. {current.hint}
            </p>
            <textarea
              id="list-edit-text"
              aria-describedby="list-edit-hint"
              rows={6}
              maxLength={TEXT_MAX}
              value={text}
              disabled={busy === 'apply'}
              onChange={(e) => {
                setText(e.target.value);
                reset();
              }}
              placeholder={current.example}
              spellCheck={false}
              className={`${FIELD_CLASS} mt-1 w-full font-mono`}
            />
            {full && <p className="text-xs text-warning-fg">Danh sách quá dài nên phần cuối đã bị cắt. Chia làm nhiều lượt.</p>}
          </div>
          <button type="button" onClick={() => void doPreview()} disabled={text.trim() === '' || full || busy !== null} className={BTN_SECONDARY}>
            {busy === 'preview' ? 'Đang kiểm tra…' : 'Xem trước'}
          </button>

          {msg && (
            <Notice tone={msg.ok ? 'success' : 'warning'} role={msg.ok ? 'status' : 'alert'}>
              {msg.text}
            </Notice>
          )}
          {msg?.issues && msg.issues.length > 0 && (
            <ul className="max-h-60 list-disc overflow-auto pl-5 text-xs text-warning-fg">
              {msg.issues.map((i) => (
                <li key={i.line}>
                  Dòng {i.line}, {i.productName}: {i.reason}
                </li>
              ))}
            </ul>
          )}

          {plan && (
            <div className="space-y-2" data-testid="list-edit-plan">
              <div role="group" aria-label="Lọc dòng xem trước" className="flex flex-wrap gap-2">
                {views.map((v) => (
                  <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)} className={chipClass(view === v.key)}>
                    {v.label} ({num(v.n)})
                  </button>
                ))}
              </div>
              <Rows key={view} rows={plan.lines.filter((l) => l.status === view).map((l) => ({ line: l.line, title: l.productName ?? l.code, before: l.before, after: l.status === 'SAME' ? l.before : l.after, reason: l.reason }))} />
              <button type="button" onClick={() => void doApply()} disabled={plan.counts.change === 0 || busy !== null} className={BTN_PRIMARY}>
                {busy === 'apply' ? 'Đang ghi…' : `Áp dụng ${num(plan.counts.change)} dòng`}
              </button>
            </div>
          )}

          {runs.data && runs.data.length > 0 && (
            <section aria-label="Các lượt gần đây">
              <h4 className="text-sm font-semibold text-stone-900">Các lượt gần đây</h4>
              <ul className="divide-y divide-stone-100">
                {runs.data.map((r) => (
                  <RunItem key={r.id} run={r} busy={busy !== null} onUndo={() => void doUndo(r)} />
                ))}
              </ul>
            </section>
          )}
          {runs.isError && <p className="text-xs text-warning-fg">Không tải được các lượt gần đây.</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}
