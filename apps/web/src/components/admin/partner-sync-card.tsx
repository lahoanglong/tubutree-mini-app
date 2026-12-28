'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getPartnerSync, runPartnerSync, type PartnerSyncReport, type PartnerSyncRun, type PartnerSyncSource } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { BTN_XS_PRIMARY, Notice } from './ui';

export const PARTNER_SYNC_QUERY_KEY = ['admin', 'partner-sync'] as const;
const POLL_MS = 2000;
const SOURCES: readonly PartnerSyncSource[] = ['chodeli', 'lveb'];
const LABEL: Record<PartnerSyncSource, string> = { chodeli: 'Chợ Deli', lveb: 'Hoa La Vie Est Belle' };

/** "đổi giá 3 · tồn 5 · thêm 1 · ẩn 2"; bỏ mục bằng 0. */
export function partnerSyncChanges(r: PartnerSyncReport, which: 'planned' | 'written'): string {
  const n =
    which === 'planned'
      ? { price: r.planned.price, stock: r.planned.stockUp + r.planned.stockOut, create: r.planned.create, hide: r.planned.hide, unhide: r.planned.unhide }
      : { price: r.written.price, stock: r.written.stock, create: r.written.create, hide: r.written.hide, unhide: r.written.unhide };
  const parts = [
    n.price ? `đổi giá ${n.price}` : '',
    r[which].clearSale ? `bỏ khuyến mãi ${r[which].clearSale}` : '',
    n.stock ? `tồn ${n.stock}` : '',
    n.create ? `thêm ${n.create}` : '',
    n.hide ? `ẩn ${n.hide}` : '',
    n.unhide ? `hiện lại ${n.unhide}` : '',
    which === 'planned' && r.planned.photoClear ? `gỡ ảnh ${r.planned.photoClear}` : '',
    which === 'planned' && r.planned.photoFill ? `thêm ảnh ${r.planned.photoFill}` : '',
    which === 'written' && r.written.photo ? `đổi ảnh ${r.written.photo}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'không đổi gì';
}

const shortText = (s: { now: number; before: number }) => `nguồn chỉ còn ${s.now} món có giá, lượt trước ${s.before}`;

/** Chữ trong hộp xác nhận: số sẽ ghi, phần vượt mức an toàn cần đồng ý, dòng bị bỏ qua. */
export function partnerSyncConfirmText(r: PartnerSyncReport): string {
  const { short } = r.feed;
  const lines = short && r.priceOnly ? [] : [`Sẽ ${partnerSyncChanges(r, 'planned')}.`];
  if (short) {
    const sale = r.planned.clearSale ? ` và bỏ khuyến mãi ${r.planned.clearSale} món` : '';
    const accept = r.planned.priceBlocked > 0 || sale ? `đổi giá ${r.planned.priceBlocked} món${sale} theo nguồn này` : 'lấy số này làm mốc cho lượt sau';
    lines.push(`N${shortText(short).slice(1)}. Bấm Ghi là đồng ý ${accept}.`);
  }
  if (r.planned.create > 0) lines.push('Món mới vào danh sách chờ duyệt, khách chưa thấy.');
  if (r.halted.includes('TOO_MANY_HIDES')) lines.push(`Ẩn ${r.planned.hideBlocked} món ngừng bán: nhiều hơn mức an toàn. Bấm Ghi là đồng ý ẩn đúng số này.`);
  if (r.halted.includes('TOO_MANY_CREATES')) lines.push(`Thêm ${r.planned.createBlocked} món mới: nhiều hơn mức an toàn. Bấm Ghi là đồng ý thêm đúng số này.`);
  if (r.halted.includes('TOO_MANY_PRICES')) lines.push(`Đổi giá ${r.planned.priceBlocked} món cùng lúc: nhiều hơn mức an toàn. Bấm Ghi là đồng ý đổi giá đúng số này.`);
  if (r.halted.includes('EMPTY_FEED') || r.halted.includes('FEED_INCOMPLETE')) lines.push(r.priceOnly ? 'Nguồn đọc chưa trọn: có món chưa được khớp giá.' : 'Nguồn đọc chưa trọn nên lượt này không ẩn món nào.');
  if (r.priceOnly && r.planned.missing) lines.push(`${r.planned.missing} món đang bán không có giá ở nguồn: giữ nguyên.`);
  if (r.planned.reject > 0) lines.push(`${r.planned.reject} dòng bị bỏ qua (giá lệch quá 5 lần, đổi đơn vị, mã trùng…).`);
  return lines.join('\n');
}

const plannedTotal = (r: PartnerSyncReport) =>
  r.planned.price +
  (r.planned.clearSale ?? 0) +
  r.planned.stockUp +
  r.planned.stockOut +
  r.planned.create +
  r.planned.hide +
  r.planned.unhide +
  r.planned.adopt +
  r.planned.hideBlocked +
  r.planned.createBlocked +
  r.planned.priceBlocked +
  (r.planned.photoClear ?? 0) +
  (r.planned.photoFill ?? 0) +
  (r.planned.photoBlocked ?? 0);

const CONFIRMABLE_HALTS = ['SOURCE_SHORT', 'TOO_MANY_HIDES', 'TOO_MANY_CREATES', 'TOO_MANY_PRICES'] as const;

type Pending = { source: PartnerSyncSource; runId: string; apply: boolean };
type Note = { tone: 'info' | 'warning' | 'danger' | 'success'; text: string };

/**
 * Giá, tồn, món mới, món ngừng bán từ Chợ Deli (danh mục B2C của ERP) và Hoa La Vie Est Belle. "Đồng bộ ngay" luôn xem thử trước,
 * hiện số thay đổi trong hộp xác nhận rồi mới ghi; số món ẩn/thêm vượt mức an toàn được gửi kèm để máy chủ chỉ ghi đúng số đã xem.
 * Lượt chạy ở nền nên thẻ hỏi lại mỗi 2 giây tới khi lượt xong.
 */
export function PartnerSyncCard() {
  const { confirm, dialog } = useConfirm();
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  // Đang chờ một lượt thì hỏi đúng lượt đó theo mã: lượt khác (lịch tự chạy, admin khác) chen vào sau cũng không làm thẻ chờ mãi.
  const q = useQuery({
    queryKey: [...PARTNER_SYNC_QUERY_KEY, pending?.runId ?? null],
    queryFn: () => getPartnerSync(pending?.runId),
    placeholderData: (prev) => prev,
    refetchInterval: (query) => (pending || query.state.data?.sources.some((s) => s.latest?.status === 'RUNNING') ? POLL_MS : false),
  });
  const start = useMutation({
    mutationFn: (p: { source: PartnerSyncSource; apply: boolean; confirmRunId?: string; clearPhotos?: boolean }) => {
      const { source, ...body } = p;
      return runPartnerSync(source, body);
    },
    onSuccess: (res, p) => {
      setPending({ source: p.source, runId: res.runId, apply: p.apply });
    },
    onError: (err) => setNote({ tone: 'danger', text: actionErrorText(err) }),
  });

  const enabled = q.data?.enabled === true;
  const run = pending && q.data?.run?.id === pending.runId ? q.data.run : null;

  useEffect(() => {
    if (!pending || !run || run.id !== pending.runId || run.status === 'RUNNING') return;
    const { source, apply } = pending;
    const name = LABEL[source];
    setPending(null);
    const r = run.report;
    if (run.status === 'FAILED' || !r) {
      setNote({ tone: 'danger', text: `${name}: lượt đồng bộ lỗi${run.error ? ` (${run.error})` : ''}.` });
      return;
    }
    const { short } = r.feed;
    if (short && (apply || !enabled)) {
      const wrote = apply && partnerSyncChanges(r, 'written') !== 'không đổi gì' ? ` Đã ${partnerSyncChanges(r, 'written')}.` : '';
      setNote({ tone: 'warning', text: `${name}: ${shortText(short)}. Chưa ghi giá món nào.${wrote}` });
      return;
    }
    const total = apply ? Object.values(r.written).reduce((a, b) => a + b, 0) : plannedTotal(r);
    if (!short && total === 0 && r.priceOnly && (r.halted.includes('EMPTY_FEED') || r.halted.includes('FEED_INCOMPLETE'))) {
      setNote({ tone: 'warning', text: `${name}: nguồn không trả đủ giá, chưa đổi giá món nào.` });
      return;
    }
    if (apply) {
      const conflict = r.written.conflict > 0 ? ` ${r.written.conflict} món đang được sửa nên để lượt sau.` : '';
      setNote({ tone: 'success', text: `${name}: đã ${partnerSyncChanges(r, 'written')}.${conflict}` });
      return;
    }
    const missing = r.planned.missing ? ` ${r.planned.missing} món không có giá ở nguồn.` : '';
    if (!short && total === 0) {
      const rejected = r.planned.reject > 0 ? ` ${r.planned.reject} dòng bị bỏ qua.` : '';
      setNote(
        missing
          ? { tone: 'warning', text: `${name}:${missing} Các món còn lại không có gì để đổi.${rejected}` }
          : { tone: 'info', text: `${name}: đã khớp với nguồn, không có gì để đổi.${rejected}` },
      );
      return;
    }
    if (!enabled) {
      setNote({ tone: 'warning', text: `${name}: sẽ ${partnerSyncChanges(r, 'planned')}.${missing} Cờ "Đồng bộ đối tác" đang tắt nên chỉ xem thử.` });
      return;
    }
    void (async () => {
      const photos = r.planned.photoBlocked ?? 0;
      const others = Boolean(short) || total > photos;
      if (others && !(await confirm({ title: `Đồng bộ ${name}?`, message: partnerSyncConfirmText(r), confirmLabel: 'Ghi' }))) return;
      // Hỏi riêng: ERP gửi ảnh rỗng cả khi chưa ai kiểm ảnh, nên người chỉ muốn khớp giá không được vô tình gỡ luôn ảnh đúng.
      const clearPhotos =
        photos > 0 &&
        (await confirm({
          title: `Gỡ ảnh ${photos} món?`,
          message: `ERP không gửi ảnh cho các món này: ảnh bị đánh trượt, hoặc chưa ai kiểm nên có thể vẫn đúng. Gỡ rồi thì ô món hiện khung trống tới khi ERP có ảnh đạt.\n\n${(r.samples.photo ?? []).join('\n')}`,
          confirmLabel: 'Gỡ ảnh',
          cancelLabel: 'Giữ ảnh',
        }));
      if (!others && !clearPhotos) return;
      // Phần vượt ngưỡng chỉ ghi đúng các món lượt xem thử này đã liệt kê (máy chủ đối chiếu theo mã lượt); riêng nguồn hụt chỉ đối chiếu số món.
      const needsConfirm = clearPhotos || r.halted.some((h) => (CONFIRMABLE_HALTS as readonly string[]).includes(h));
      start.mutate({ source, apply: true, ...(needsConfirm ? { confirmRunId: run.id } : {}), ...(clearPhotos ? { clearPhotos } : {}) });
    })();
  }, [pending, run, enabled, confirm, start]);

  const busy = pending !== null || start.isPending;
  return (
    <section aria-labelledby="partner-sync-title" data-partner-sync className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <h2 id="partner-sync-title" className="font-display text-sm font-semibold text-stone-900">
        Đồng bộ đối tác
      </h2>
      <p className="mt-0.5 text-xs text-stone-600">{q.data?.priceOnly === true ? 'Chỉ khớp giá, không ẩn hay thêm món.' : 'Giá, tồn, món mới và món ngừng bán.'} Tự chạy mỗi ngày khi bật cờ &quot;Đồng bộ đối tác&quot;.</p>
      <ul className="mt-3 divide-y divide-stone-100">
        {SOURCES.map((s) => (
          <SourceRow
            key={s}
            source={s}
            entry={q.data?.sources.find((x) => x.source === s)}
            busy={busy}
            running={pending?.source === s}
            onRun={() => {
              setNote(null);
              start.mutate({ source: s, apply: false });
            }}
          />
        ))}
      </ul>
      {q.isError && (
        <div className="mt-3">
          <Notice tone="danger" role="alert">
            {actionErrorText(q.error)}
          </Notice>
        </div>
      )}
      {note && (
        <div className="mt-3" data-partner-sync-note>
          <Notice tone={note.tone} role={note.tone === 'danger' ? 'alert' : 'status'}>
            {note.text}
          </Notice>
        </div>
      )}
      {dialog}
    </section>
  );
}

function SourceRow({
  source,
  entry,
  busy,
  running,
  onRun,
}: {
  source: PartnerSyncSource;
  entry?: { missingEnv?: string[]; latest: PartnerSyncRun | null; lastApply: PartnerSyncRun | null };
  busy: boolean;
  running: boolean;
  onRun: () => void;
}) {
  const last = entry?.lastApply;
  const missingEnv = entry?.missingEnv ?? [];
  const failed = missingEnv.length === 0 && entry?.latest?.status === 'FAILED' ? entry.latest : null;
  // Lượt xem thử hay lượt ghi đều vừa đọc nguồn: lấy lượt đọc xong gần nhất.
  const read = (entry?.latest?.status === 'DONE' ? entry.latest.report : null) ?? last?.report;
  const firstError = read?.feed.errors?.[0];
  const moreErrors = (read?.feed.errorCount ?? 1) - 1;
  const line =
    running || entry?.latest?.status === 'RUNNING'
      ? 'Đang chạy…'
      : last?.report
        ? `Ghi lúc ${formatDateTime(last.finishedAt ?? last.startedAt)}: ${partnerSyncChanges(last.report, 'written')}`
        : 'Chưa ghi lần nào';
  return (
    <li className="flex items-center justify-between gap-3 py-2" data-partner-sync-source={source}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-stone-900">{LABEL[source]}</p>
        <p className="truncate text-xs text-stone-600" data-partner-sync-line>
          {line}
        </p>
        {read?.feed.short && (
          <p className="text-xs text-danger-fg" data-partner-sync-short>
            Chưa ghi giá: {shortText(read.feed.short)}
          </p>
        )}
        {read?.feed.complete === false && firstError && (
          <p className="break-words text-xs text-danger-fg" data-partner-sync-errors>
            Đọc chưa trọn:{' '}
            <a href={firstError.url} target="_blank" rel="noopener noreferrer" className="underline">
              {firstError.url.replace(/^https?:\/\/[^/]+/, '')}
            </a>{' '}
            ({firstError.reason}){moreErrors > 0 ? ` và ${moreErrors} trang khác` : ''}
          </p>
        )}
        {!!read?.planned.missing && (
          <p className="text-xs text-stone-600" data-partner-sync-missing>
            {read.planned.missing} món không có giá ở nguồn
          </p>
        )}
        {!!read?.planned.photoBlocked && (
          <p className="text-xs text-stone-600" data-partner-sync-photos>
            {read.planned.photoBlocked} món ERP không gửi ảnh, web còn giữ ảnh cũ
          </p>
        )}
        {missingEnv.length > 0 && (
          <p className="break-words text-xs text-danger-fg" data-partner-sync-missing-env>
            Máy chủ thiếu biến {missingEnv.join(', ')}. Nhờ kỹ thuật đặt rồi mới đồng bộ được.
          </p>
        )}
        {failed && !running && <p className="truncate text-xs text-danger-fg">Lượt gần nhất lỗi{failed.error ? `: ${failed.error}` : ''}</p>}
      </div>
      <button type="button" disabled={busy || missingEnv.length > 0} aria-busy={running} onClick={onRun} className={`${BTN_XS_PRIMARY} shrink-0`}>
        Đồng bộ ngay
      </button>
    </li>
  );
}
