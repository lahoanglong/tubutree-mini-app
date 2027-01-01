'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { importExternalReviews, type ExternalReviewImportItem } from '@/lib/admin-client';
import { downloadCsvFile, generateSkippedReviewsCsv } from '@/lib/export-csv';
import { actionErrorText } from '@/lib/admin-error-text';
import { useConfirm } from './confirm-dialog';
import { Notice } from './ui';
import { QUALITY_MIN_COMMENT, newShopConfirm, parseImportItems, skippedRows, type SkippedRow } from './external-review-import-logic';

const NOT_CONFIRMED = 'Chưa ghi dòng nào: gian mới chưa được xác nhận.';

interface Totals {
  created: number;
  updated: number;
  verified: number;
}

const BTN = 'min-h-[44px] rounded-control border px-3 text-sm font-medium disabled:opacity-50 sm:min-h-[32px]';

/**
 * Nhập đánh giá từ gian hàng sàn (dán JSON). Dòng bị chặn vì ảnh có thể không phải của sản phẩm hiện kèm lý do; admin xem ảnh rồi mới
 * bấm "Đã đối chiếu ảnh, nhập lại" (gửi `confirmProductMatch` cho đúng dòng đó, không bao giờ cho cả lô).
 */
export function ExternalReviewImport({ onDirty }: { /** Còn dữ liệu chưa nhập xong (chữ đã dán, lệnh đang chạy, dòng bị bỏ qua chưa xử lý): nơi chứa hỏi trước khi đóng. */ onDirty?: (dirty: boolean) => void } = {}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [text, setText] = useState('');
  const [importedText, setImportedText] = useState('');
  const [qualityOnly, setQualityOnly] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [rows, setRows] = useState<SkippedRow[]>([]);
  const inFlight = useRef(false);

  const run = useMutation({
    // null = admin không xác nhận gian mới, chưa ghi dòng nào.
    mutationFn: async (items: ExternalReviewImportItem[]) => {
      const min = qualityOnly ? QUALITY_MIN_COMMENT : undefined;
      const res = await importExternalReviews(items, min);
      if (!res.newShops?.length) return res;
      return (await confirm(newShopConfirm(res.newShops))) ? importExternalReviews(items, min, true) : null;
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const busy = run.isPending;
  const dirty = busy || rows.length > 0 || (text.trim() !== '' && text !== importedText);
  useEffect(() => onDirty?.(dirty), [onDirty, dirty]);

  const submit = () => {
    if (inFlight.current) return;
    const parsed = parseImportItems(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    inFlight.current = true;
    run.mutate(parsed.items, {
      onSuccess: (res) => {
        if (!res) return setError(NOT_CONFIRMED);
        setImportedText(text);
        setTotals({ created: res.created, updated: res.updated, verified: res.verifiedBuyers ?? 0 });
        setRows(skippedRows(parsed.items, res.skipped));
        void qc.invalidateQueries({ queryKey: ['admin-reviews'] });
      },
      onError: (e) => setError(actionErrorText(e) || 'Không nhập được. Thử lại sau.'),
    });
  };

  const confirmAndRetry = async (row: SkippedRow) => {
    if (inFlight.current) return;
    const name = row.item.productSlug ?? row.item.sku ?? 'sản phẩm này';
    const ok = await confirm({
      title: 'Đã đối chiếu ảnh?',
      message: `Chỉ nhập khi bạn đã xem ảnh và thấy đúng là ảnh của “${name}”.\n\nLý do bị chặn: ${row.reason}`,
      confirmLabel: 'Đã đối chiếu, nhập',
      cancelLabel: 'Chưa',
    });
    if (!ok || inFlight.current) return;
    setError(null);
    inFlight.current = true;
    run.mutate([{ ...row.item, confirmProductMatch: true }], {
      onSuccess: (res) => {
        if (!res) return setError(NOT_CONFIRMED);
        const still = res.skipped[0];
        if (still) {
          setRows((cur) => cur.map((r) => (r.index === row.index ? { ...r, reason: still.reason, canConfirm: false } : r)));
          return;
        }
        setTotals((t) => ({ created: (t?.created ?? 0) + res.created, updated: (t?.updated ?? 0) + res.updated, verified: (t?.verified ?? 0) + (res.verifiedBuyers ?? 0) }));
        setRows((cur) => cur.filter((r) => r.index !== row.index));
        void qc.invalidateQueries({ queryKey: ['admin-reviews'] });
      },
      onError: (e) => setError(actionErrorText(e) || 'Không nhập được dòng này. Thử lại sau.'),
    });
  };

  return (
    <div data-testid="external-review-import">
      <div className="space-y-2">
        <p className="text-sm text-stone-700">Chỉ nhập đánh giá thật từ gian chính hãng.</p>
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-700 sm:min-h-[32px]">
          <input type="checkbox" checked={qualityOnly} onChange={(e) => setQualityOnly(e.target.checked)} />
          Chỉ nhận đánh giá có tâm (bình luận từ {QUALITY_MIN_COMMENT} ký tự)
        </label>
        <label className="block text-sm text-stone-700">
          Danh sách đánh giá (JSON hoặc CSV)
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            className="mt-1 min-h-11 w-full rounded-control border border-stone-300 p-2 font-mono text-xs"
            placeholder='[{"productSlug":"…","source":"SHOPEE","sourceShopName":"…","externalReviewId":"…","externalAuthorName":"…","rating":5,"comment":"…"}]'
          />
        </label>
        <button type="button" onClick={submit} disabled={busy} className={`${BTN} border-forest-600 bg-forest-600 text-stone-0 hover:bg-forest-700`}>
          {busy ? 'Đang nhập…' : 'Nhập đánh giá'}
        </button>
        {error && (
          <p role="alert" className="text-sm text-danger-fg">
            {error}
          </p>
        )}
        {totals && (
          <Notice tone="success" role="status">
            Đã tạo {totals.created} đánh giá, cập nhật {totals.updated}, có nhãn &quot;Đã mua&quot; {totals.verified}. {rows.length > 0 ? `${rows.length} dòng bị bỏ qua (xem bên dưới).` : 'Không có dòng nào bị bỏ qua.'}
          </Notice>
        )}
        {rows.length > 0 && (
          <div data-testid="import-skipped" className="space-y-2">
            <button
              type="button"
              onClick={() => downloadCsvFile(generateSkippedReviewsCsv(rows), 'danh-gia-san-bi-bo-qua.csv')}
              className={`${BTN} border-stone-300 text-stone-800 hover:bg-stone-50`}
            >
              Tải CSV dòng bỏ qua
            </button>
            <ul className="space-y-2">
              {rows.map((r) => (
                <li key={r.index} className="rounded-control border border-stone-200 bg-stone-50 p-2 text-xs text-stone-700">
                  <p className="font-medium text-stone-900">
                    Dòng {r.index + 1} · {r.item.productSlug ?? r.item.sku ?? '(thiếu sản phẩm)'} · {r.item.rating} sao
                  </p>
                  <p className="mt-1">{r.reason}</p>
                  {r.canConfirm && (
                    <button
                      type="button"
                      onClick={() => void confirmAndRetry(r)}
                      disabled={busy}
                      aria-label={`Đã đối chiếu ảnh, nhập lại dòng ${r.index + 1}`}
                      className={`${BTN} mt-2 border-forest-600 text-forest-700 hover:bg-forest-50`}
                    >
                      Đã đối chiếu ảnh, nhập lại
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
