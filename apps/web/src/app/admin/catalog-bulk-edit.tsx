'use client';

import { formatDateTime } from '@/lib/format-date';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PICKER_MIN_CHARS, searchAdminProducts, type AdminProductHit } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { vnLocalToIso } from '@/lib/admin-campaign-form';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLASS, Notice, ToneBadge } from '@/components/admin/ui';
import { postBulkApply, postBulkPreview, type BulkKind, type BulkOp, type BulkPlan, type BulkApplyResult } from './catalog-quality-api';

/** Trần mỗi lượt, cùng số với PRODUCT_BULK_MAX_PRODUCTS của máy chủ. */
export const BULK_MAX_PRODUCTS = 100;

const KINDS: { key: BulkKind; label: string; hint: string }[] = [
  { key: 'VISIBILITY', label: 'Ẩn / hiện', hint: 'Ẩn hoặc hiện nhiều sản phẩm cùng lúc.' },
  { key: 'TAGS', label: 'Gắn / gỡ nhãn', hint: 'Ví dụ nhãn "12.12" để gom sản phẩm chiến dịch.' },
  { key: 'FLASH', label: 'Giá Giờ vàng theo khung giờ', hint: 'Tạo một đợt Giờ vàng cho các sản phẩm đã chọn. Không sửa giá gốc nên đồng bộ Pancake không ghi đè.' },
];

const splitTags = (raw: string): string[] => raw.split(/[,\n]/).map((t) => t.trim()).filter(Boolean);

/** `datetime-local` hiểu là giờ Việt Nam (không theo múi giờ máy admin, như mọi form khuyến mãi khác) → ISO UTC; rỗng hoặc sai → undefined. */
export function localToIso(value: string): string | undefined {
  return vnLocalToIso(value) ?? undefined;
}

/** Dựng lệnh gửi máy chủ từ biểu mẫu; thiếu thông tin thì trả lý do (null = đủ). */
export function buildOp(
  kind: BulkKind,
  ids: readonly string[],
  f: { isActive: boolean; add: string; remove: string; title: string; startAt: string; endAt: string; discountPct: string; quota: string },
): { op: BulkOp | null; problem: string | null } {
  if (ids.length === 0) return { op: null, problem: 'Chọn ít nhất một sản phẩm.' };
  if (kind === 'VISIBILITY') return { op: { kind, productIds: [...ids], isActive: f.isActive }, problem: null };
  if (kind === 'TAGS') {
    const add = splitTags(f.add);
    const remove = splitTags(f.remove);
    if (add.length === 0 && remove.length === 0) return { op: null, problem: 'Nhập nhãn cần gắn hoặc gỡ.' };
    return { op: { kind, productIds: [...ids], add, remove }, problem: null };
  }
  const startAt = localToIso(f.startAt);
  const endAt = localToIso(f.endAt);
  const pct = Number(f.discountPct);
  const quota = Number(f.quota);
  if (f.title.trim().length < 3) return { op: null, problem: 'Nhập tên đợt (ít nhất 3 ký tự).' };
  if (!startAt || !endAt) return { op: null, problem: 'Chọn giờ bắt đầu và giờ kết thúc.' };
  if (!Number.isInteger(pct) || pct < 1 || pct > 90) return { op: null, problem: 'Mức giảm là số nguyên từ 1 tới 90%.' };
  if (!Number.isInteger(quota) || quota < 1) return { op: null, problem: 'Số suất mỗi phân loại từ 1 trở lên.' };
  return { op: { kind, productIds: [...ids], title: f.title.trim(), startAt, endAt, discountPct: pct, quota }, problem: null };
}

/**
 * Sửa sản phẩm hàng loạt (chỉ quản trị viên): chọn sản phẩm, chọn thao tác, XEM TRƯỚC từng dòng (trước → sau, dòng nào bị bỏ qua và vì sao), rồi áp dụng
 * đúng kế hoạch đã xem. Đổi bất cứ thứ gì sau khi xem trước thì phải xem trước lại. Mỗi lần áp dụng được ghi vào sổ thao tác quản trị.
 */
export function CatalogBulkEdit() {
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<BulkKind>('VISIBILITY');
  const [picked, setPicked] = useState<AdminProductHit[]>([]);
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ isActive: false, add: '', remove: '', title: '', startAt: '', endAt: '', discountPct: '10', quota: '10' });
  const [plan, setPlan] = useState<{ plan: BulkPlan; op: BulkOp } | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [result, setResult] = useState<BulkApplyResult | null>(null);
  const lock = useRef(false);
  // Số lượt xem trước: lời đáp của lượt cũ (admin đã sửa ô nhập trong lúc chờ) bị bỏ, không thành bảng xem trước của ô nhập mới.
  const seq = useRef(0);

  const search = useQuery({ queryKey: ['admin-bulk-product-search', q.trim()], queryFn: () => searchAdminProducts(q), enabled: open && q.trim().length >= PICKER_MIN_CHARS });
  const reset = () => {
    seq.current += 1;
    setPlan(null);
    setMsg(null);
    setResult(null);
  };
  const setField = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    reset();
  };
  const add = (p: AdminProductHit) => {
    if (picked.length >= BULK_MAX_PRODUCTS || picked.some((x) => x.id === p.id)) return;
    setPicked((l) => [...l, p]);
    reset();
  };
  const remove = (id: string) => {
    setPicked((l) => l.filter((x) => x.id !== id));
    reset();
  };

  const built = buildOp(kind, picked.map((p) => p.id), form);

  const doPreview = async () => {
    if (lock.current || !built.op) return;
    lock.current = true;
    setBusy('preview');
    reset();
    const mine = seq.current;
    try {
      const res = await postBulkPreview(built.op);
      if (seq.current === mine) setPlan({ plan: res, op: built.op });
    } catch (e) {
      if (seq.current === mine) setMsg({ ok: false, text: actionErrorText(e) || 'Không xem trước được.' });
    } finally {
      lock.current = false;
      setBusy(null);
    }
  };

  const doApply = async () => {
    if (lock.current || !plan) return;
    const { counts } = plan.plan;
    const o = plan.op;
    const when = (iso?: string) => (iso ? formatDateTime(iso) : '?');
    const what = plan.plan.kind === 'FLASH' ? `Tạo đợt Giờ vàng "${o.title}" từ ${when(o.startAt)} đến ${when(o.endAt)}: giảm ${o.discountPct}% (giá kẹp theo luật đợt Giờ vàng, xem "giảm thật" trong bảng), tối đa ${o.quota} suất mỗi phân loại, ${counts.apply} dòng giá` : plan.plan.kind === 'TAGS' ? `Đổi nhãn của ${counts.apply} sản phẩm` : `Đổi trạng thái ẩn/hiện của ${counts.apply} sản phẩm`;
    const ok = await confirm({ title: 'Áp dụng sửa hàng loạt', message: `${what}?\n\n${counts.skipped > 0 ? `${counts.skipped} dòng bị bỏ qua (xem lý do trong bảng).\n` : ''}Việc này được ghi vào sổ thao tác quản trị.`, confirmLabel: `Áp dụng ${counts.apply} dòng`, cancelLabel: 'Xem lại', tone: plan.plan.kind === 'FLASH' ? 'danger' : 'default' });
    if (!ok || lock.current) return;
    lock.current = true;
    setBusy('apply');
    try {
      const res = await postBulkApply(plan.op, plan.plan.planHash);
      setResult(res);
      setPlan(null);
      setMsg({ ok: true, text: res.kind === 'FLASH' ? `Đã tạo đợt Giờ vàng: ${res.applied} dòng giá${res.failed?.length ? `, ${res.failed.length} dòng lỗi` : ''}.` : `Đã áp dụng cho ${res.applied} sản phẩm.` });
    } catch (e) {
      // 409: dữ liệu đã đổi từ lúc xem trước. Bỏ kế hoạch cũ để không bấm lại cùng một chữ ký.
      setPlan(null);
      setMsg({ ok: false, text: actionErrorText(e) || 'Không áp dụng được.' });
    } finally {
      lock.current = false;
      setBusy(null);
    }
  };

  return (
    <div role="group" aria-label="Sửa sản phẩm hàng loạt" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-[44px] text-sm font-semibold text-forest-700 underline">
        {open ? 'Ẩn sửa sản phẩm hàng loạt' : 'Sửa sản phẩm hàng loạt (ẩn/hiện, nhãn 12.12, giá Giờ vàng)'}
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div role="radiogroup" aria-label="Thao tác" className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button key={k.key} type="button" role="radio" aria-checked={kind === k.key} onClick={() => { setKind(k.key); reset(); }} className={`min-h-[44px] rounded-control border px-3 text-sm ${kind === k.key ? 'border-forest-600 bg-forest-50 font-semibold text-forest-800' : 'border-stone-300 text-stone-700'}`}>
                {k.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-stone-600">{KINDS.find((k) => k.key === kind)!.hint}</p>

          <div>
            <label htmlFor="bulk-search" className="block text-xs font-medium text-stone-700">Thêm sản phẩm (gõ tên, tối đa {BULK_MAX_PRODUCTS})</label>
            <input id="bulk-search" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên sản phẩm" className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
            {search.data && search.data.length > 0 && (
              <ul className="mt-1 max-h-48 overflow-auto rounded-control border border-stone-200">
                {search.data.slice(0, 20).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 border-b border-stone-100 px-2 py-1 text-sm last:border-0">
                    <span className="min-w-0 truncate">{p.name}{!p.isActive && <span className="text-stone-500"> (đang ẩn)</span>}</span>
                    <button type="button" onClick={() => add(p)} disabled={picked.some((x) => x.id === p.id) || picked.length >= BULK_MAX_PRODUCTS} aria-label={`Thêm ${p.name}`} className="min-h-[44px] shrink-0 rounded-control border border-forest-600 px-3 text-xs font-medium text-forest-700 disabled:opacity-50">
                      {picked.some((x) => x.id === p.id) ? 'Đã chọn' : 'Thêm'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {search.data && search.data.length === 0 && <p className="mt-1 text-xs text-stone-500">Không tìm thấy sản phẩm nào.</p>}
          </div>

          {picked.length > 0 && (
            <ul aria-label="Sản phẩm đã chọn" className="flex flex-wrap gap-1.5">
              {picked.map((p) => (
                <li key={p.id} className="flex items-center gap-1 rounded-full border border-stone-300 bg-stone-50 pl-2.5 text-xs">
                  <span className="max-w-[12rem] truncate">{p.name}</span>
                  <button type="button" onClick={() => remove(p.id)} aria-label={`Bỏ ${p.name}`} className="min-h-[44px] min-w-[44px] text-stone-600">×</button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-stone-600">Đã chọn {picked.length} / {BULK_MAX_PRODUCTS} sản phẩm.</p>

          {kind === 'VISIBILITY' && (
            <div role="radiogroup" aria-label="Ẩn hay hiện" className="flex gap-2">
              {[{ v: false, l: 'Ẩn' }, { v: true, l: 'Hiện' }].map((o) => (
                <button key={String(o.v)} type="button" role="radio" aria-checked={form.isActive === o.v} onClick={() => setField('isActive', o.v)} className={`min-h-[44px] rounded-control border px-4 text-sm ${form.isActive === o.v ? 'border-forest-600 bg-forest-50 font-semibold' : 'border-stone-300'}`}>
                  {o.l}
                </button>
              ))}
            </div>
          )}
          {kind === 'TAGS' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="bulk-add" className="block text-xs font-medium text-stone-700">Nhãn cần gắn (cách nhau bằng dấu phẩy)</label>
                <input id="bulk-add" maxLength={200} value={form.add} onChange={(e) => setField('add', e.target.value)} placeholder="12.12" className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
              <div>
                <label htmlFor="bulk-remove" className="block text-xs font-medium text-stone-700">Nhãn cần gỡ</label>
                <input id="bulk-remove" maxLength={200} value={form.remove} onChange={(e) => setField('remove', e.target.value)} className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
            </div>
          )}
          {kind === 'FLASH' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="bulk-title" className="block text-xs font-medium text-stone-700">Tên đợt</label>
                <input id="bulk-title" maxLength={120} value={form.title} onChange={(e) => setField('title', e.target.value)} placeholder="Mừng 12.12" className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
              <div>
                <label htmlFor="bulk-start" className="block text-xs font-medium text-stone-700">Bắt đầu</label>
                <input id="bulk-start" type="datetime-local" value={form.startAt} onChange={(e) => setField('startAt', e.target.value)} className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
              <div>
                <label htmlFor="bulk-end" className="block text-xs font-medium text-stone-700">Kết thúc</label>
                <input id="bulk-end" type="datetime-local" value={form.endAt} onChange={(e) => setField('endAt', e.target.value)} className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
              <div>
                <label htmlFor="bulk-pct" className="block text-xs font-medium text-stone-700">Giảm (%)</label>
                <input id="bulk-pct" inputMode="numeric" maxLength={3} value={form.discountPct} onChange={(e) => setField('discountPct', e.target.value)} className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
              <div>
                <label htmlFor="bulk-quota" className="block text-xs font-medium text-stone-700">Số suất mỗi phân loại</label>
                <input id="bulk-quota" inputMode="numeric" maxLength={6} value={form.quota} onChange={(e) => setField('quota', e.target.value)} className={`${INPUT_CLASS} mt-1 min-h-[44px]`} />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void doPreview()} disabled={!built.op || busy !== null} className={BTN_SECONDARY}>
              {busy === 'preview' ? 'Đang dựng…' : 'Xem trước'}
            </button>
            {built.problem && picked.length > 0 && <span className="text-xs text-stone-600">{built.problem}</span>}
          </div>

          {msg && (
            <Notice tone={msg.ok ? 'success' : 'warning'} role={msg.ok ? 'status' : 'alert'}>
              {msg.text}
            </Notice>
          )}
          {result?.failed && result.failed.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-warning-fg">
              {result.failed.map((f) => (
                <li key={f.variationId}>
                  {f.name ? `${f.name}: ` : ''}
                  {f.message}
                </li>
              ))}
            </ul>
          )}

          {plan && (
            <div className="space-y-2" data-testid="bulk-plan">
              <p className="text-sm font-medium text-stone-900">
                Xem trước: {plan.plan.counts.apply} dòng sẽ đổi, {plan.plan.counts.skipped} dòng bỏ qua
              </p>
              <ul className="space-y-1">
                {plan.plan.lines.map((l) => (
                  <li key={`${l.productId}:${l.variationId ?? ''}`} className="rounded-control border border-stone-200 px-2 py-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{joinVariationLine(l.productName, variationLabel(l.variationName, 1, l.productName))}</span>
                      {l.skip ? <ToneBadge tone="neutral">Bỏ qua</ToneBadge> : <ToneBadge tone="success">Sẽ đổi</ToneBadge>}
                    </div>
                    {(l.before || l.after) && <p className="text-xs text-stone-700">{l.before} → {l.after}</p>}
                    {l.skip && <p className="text-xs text-warning-fg">{l.skip}</p>}
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => void doApply()} disabled={plan.plan.counts.apply === 0 || busy !== null} className={BTN_PRIMARY}>
                {busy === 'apply' ? 'Đang áp dụng…' : `Áp dụng ${plan.plan.counts.apply} dòng`}
              </button>
            </div>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}
