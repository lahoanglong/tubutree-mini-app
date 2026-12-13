'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_PRIMARY, BTN_XS_DANGER, BTN_XS_SECONDARY, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { copyText } from '@/lib/copy-text';
import { formatDateTime } from '@/lib/format-date';
import { downloadBlob, qrPngBlob, qrSvg, svgDataUrl } from '@/lib/insert-qr';
import { SITE_URL } from '@/lib/site';
import { SHORT_LINK_DEFAULT_TTL_DAYS, SHORT_LINK_MAX_TTL_DAYS, createShortLink, listShortLinks, revokeShortLink, targetProblem, type ShortLinkRow, type ShortLinkStatus } from './short-links-api';

const STATUS: Record<ShortLinkStatus, { label: string; tone: 'success' | 'neutral' | 'warning' }> = {
  active: { label: 'Đang dùng', tone: 'success' },
  expired: { label: 'Hết hạn', tone: 'neutral' },
  revoked: { label: 'Đã thu hồi', tone: 'warning' },
};
const TTL_OPTIONS = [7, 30, SHORT_LINK_MAX_TTL_DAYS] as const;
const QUERY_KEY = ['admin-short-links'];

export const shortUrl = (path: string): string => `${SITE_URL}${path}`;

/**
 * Tạo và quản lý link rút gọn `tubutree.com/t/<mã>` (chỉ ADMIN): dán địa chỉ, chọn hạn, sao chép link, tải mã QR, thu hồi. Đích chỉ nhận
 * tubutree.com, www và blog (máy chủ kiểm lại). Chỉ hiện link tạo tay; link hệ thống của đơn khách mang khoá xem đơn nên không ra màn này.
 */
export function ShortLinksDesk() {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [target, setTarget] = useState('');
  const [ttl, setTtl] = useState<number>(SHORT_LINK_DEFAULT_TTL_DAYS);
  const [touched, setTouched] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const q = useQuery({ queryKey: QUERY_KEY, queryFn: listShortLinks });
  const problem = targetProblem(target);

  const create = useMutation({
    mutationFn: () => createShortLink({ targetUrl: target.trim(), ttlDays: ttl }),
    onSuccess: async (r) => {
      setError(null);
      setTarget('');
      setTouched(false);
      const ok = await copyText(shortUrl(r.path));
      setMessage(ok ? `Đã tạo và sao chép ${shortUrl(r.path)}` : `Đã tạo ${shortUrl(r.path)}. Chưa sao chép tự động được, bấm "Sao chép" ở dòng mới nhất.`);
      setQrFor(r.id);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (e) => {
      setMessage(null);
      setError(actionErrorText(e));
    },
  });

  const submit = () => {
    setTouched(true);
    setMessage(null);
    if (problem || create.isPending) return;
    create.mutate();
  };

  return (
    <div className="space-y-4">
      {dialog}
      <form
        noValidate
        aria-label="Tạo link rút gọn"
        className="space-y-3 rounded-card border border-stone-200 bg-stone-0 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Địa chỉ trang cần rút gọn" hint="Chỉ trang của tubutree.com (kể cả www và blog). Có thể kèm ?utm_… để biết link mang khách từ đâu về.">
          <input
            type="url"
            inputMode="url"
            maxLength={2048}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://tubutree.com/…"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setMessage(null);
            }}
            aria-invalid={touched && !!problem}
            className={`${INPUT_CLASS} min-h-11`}
          />
        </Field>
        {touched && problem && (
          <p role="alert" className="text-xs text-danger-fg" data-short-link-problem>
            {problem}
          </p>
        )}
        <Field label="Hạn dùng">
          <select value={ttl} onChange={(e) => setTtl(Number(e.target.value))} className={`${INPUT_CLASS} min-h-11`}>
            {TTL_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d} ngày
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" disabled={create.isPending} className={`${BTN_PRIMARY} min-h-11 w-full sm:w-auto`}>
          {create.isPending ? 'Đang tạo…' : 'Tạo link'}
        </button>
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
        {message && (
          <p role="status" data-short-link-created className="break-all text-xs text-success-fg">
            {message}
          </p>
        )}
      </form>

      {q.isPending && <ListSkeleton label="Đang tải danh sách link" rows={3} />}
      {q.isError && <LoadError message="Không tải được danh sách link." onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {q.data && q.data.length === 0 && <p className="text-sm text-stone-600">Chưa có link nào. Tạo link đầu tiên ở trên.</p>}
      {q.data && q.data.length > 0 && (
        <ul className="space-y-2" aria-label="Link đã tạo">
          {q.data.map((row) => (
            <LinkRow key={row.id} row={row} showQr={qrFor === row.id} onToggleQr={() => setQrFor((cur) => (cur === row.id ? null : row.id))} confirm={confirm} />
          ))}
        </ul>
      )}
    </div>
  );
}

function LinkRow({ row, showQr, onToggleQr, confirm }: { row: ShortLinkRow; showQr: boolean; onToggleQr: () => void; confirm: ReturnType<typeof useConfirm>['confirm'] }) {
  const qc = useQueryClient();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const url = shortUrl(row.path);
  const st = STATUS[row.status];
  const revoke = useMutation({
    mutationFn: () => revokeShortLink(row.id),
    onError: (e) => setFailure(actionErrorText(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
  const askRevoke = async () => {
    const ok = await confirm({
      title: 'Thu hồi link này?',
      message: `${url}\nAi mở link sẽ thấy "đã hết hạn". Không khôi phục được, muốn dùng lại phải tạo link mới.`,
      confirmLabel: 'Thu hồi',
      tone: 'danger',
    });
    if (ok) revoke.mutate();
  };
  const copy = async () => setCopied((await copyText(url)) ? 'ok' : 'fail');
  const download = async () => {
    setFailure(null);
    try {
      downloadBlob(await qrPngBlob(url), `qr-link-${row.code}.png`);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Không tải được ảnh mã QR.');
    }
  };
  return (
    <li data-short-link={row.code} className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all text-sm font-semibold text-stone-900">{url}</span>
        <ToneBadge tone={st.tone}>{st.label}</ToneBadge>
      </div>
      <p className="mt-1 break-all text-xs text-stone-600">Tới: {row.targetUrl}</p>
      <p className="mt-1 text-xs text-stone-600">
        {row.clickCount} lượt mở · hạn {formatDateTime(row.expiresAt)}
        {row.lastClickAt ? ` · mở gần nhất ${formatDateTime(row.lastClickAt)}` : ''}
      </p>
      {row.status === 'active' && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => void copy()} className={`${BTN_XS_SECONDARY} min-h-11`}>
            {copied === 'ok' ? 'Đã sao chép' : 'Sao chép'}
          </button>
          <button type="button" onClick={onToggleQr} aria-expanded={showQr} className={`${BTN_XS_SECONDARY} min-h-11`}>
            {showQr ? 'Ẩn mã QR' : 'Mã QR'}
          </button>
          <button type="button" onClick={() => void askRevoke()} disabled={revoke.isPending} className={`${BTN_XS_DANGER} min-h-11`}>
            Thu hồi
          </button>
        </div>
      )}
      {copied === 'fail' && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          Chưa sao chép được. Chọn và chép tay: {url}
        </p>
      )}
      {showQr && row.status === 'active' && (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-short-link-qr>
          {/* eslint-disable-next-line @next/next/no-img-element -- ảnh SVG dựng tại chỗ từ chính link */}
          <img src={svgDataUrl(qrSvg(url))} alt={`Mã QR của ${url}`} width={160} height={160} className="rounded-control border border-stone-200 bg-white" />
          <button type="button" onClick={() => void download()} className={`${BTN_XS_SECONDARY} min-h-11`}>
            Tải ảnh PNG
          </button>
        </div>
      )}
      {failure && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          {failure}
        </p>
      )}
    </li>
  );
}
