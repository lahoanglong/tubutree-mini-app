'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getSoldSources, importSoldExternal, type HeldSoldChange, type ImportSoldExternalResult, type SoldShop } from '@/lib/admin-client';
import { formatDateTime } from '@/lib/format-date';
import { vnDateKey } from '@/lib/week';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { actionErrorText } from '@/lib/admin-error-text';
import { BTN_SECONDARY, Notice } from './ui';
import { useConfirm } from './confirm-dialog';
import { newShopConfirm } from './external-review-import-logic';

const nf = (n: number) => formatVnNumber(n);

/** Câu báo kết quả nhập: nói rõ đã ghi bao nhiêu, bao nhiêu không đổi. */
export function soldImportMessage(r: ImportSoldExternalResult): string {
  const same = r.unchanged ? `, ${r.unchanged} sản phẩm không đổi số` : '';
  const unknown = r.unknownSkus?.length ? `, ${r.unknownSkus.length} SKU không khớp` : '';
  const stale = r.staleSkus?.length ? `, ${r.staleSkus.length} SKU đã có số mới hơn nên giữ nguyên` : '';
  return `Đã cập nhật số đã bán từ sàn cho ${r.updated} sản phẩm${same}${unknown}${stale}.`;
}

/**
 * Nguồn số "đã bán" và nhập số từ sàn ngoài. Số nhập tay không ai đối chiếu, nên dòng nhảy vọt so với số đang lưu bị giữ lại
 * (chưa ghi dòng nào) cho tới khi admin xem danh sách và bấm "Đã xem, vẫn nhập".
 */
export function SoldExternalPanel() {
  const [term, setTerm] = useState('');
  const [csv, setCsv] = useState('');
  const [held, setHeld] = useState<{ csv: string; rows: HeldSoldChange[]; newShopOk: boolean } | null>(null);
  const { confirm, dialog } = useConfirm();
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [shopName, setShopName] = useState('');
  const [source, setSource] = useState<SoldShop['source']>('SHOPEE');
  const [takenAt, setTakenAt] = useState(() => vnDateKey(new Date()));
  const shop = (): SoldShop | undefined => (shopName.trim() ? { source, shopName: shopName.trim(), takenAt } : undefined);
  const q = term.trim();
  const sources = useQuery({ queryKey: ['admin-sold-sources', q], queryFn: () => getSoldSources(q), enabled: q.length >= 2 });

  const run = useMutation({
    // null = admin không xác nhận gian mới, chưa ghi dòng nào.
    mutationFn: async ({ text, reviewed, newShopOk = false }: { text: string; reviewed?: HeldSoldChange[]; newShopOk?: boolean }) => {
      const sent = shop();
      const r = await importSoldExternal(text, reviewed, sent, newShopOk);
      if (!r.newShops?.length) return { ...r, newShopOk };
      if (!(await confirm(newShopConfirm(r.newShops)))) return null;
      return { ...(await importSoldExternal(text, reviewed, sent, true)), newShopOk: true };
    },
    onMutate: () => {
      setError(null);
      setDone(null);
      setUnknown([]);
    },
    onSuccess: (r, v) => {
      if (!r) return setError('Chưa ghi dòng nào: gian mới chưa được xác nhận.');
      if (r.held && r.held.length > 0) {
        setHeld({ csv: v.text, rows: r.held, newShopOk: r.newShopOk });
        return;
      }
      setHeld(null);
      setCsv('');
      setDone(soldImportMessage(r));
      setUnknown(r.unknownSkus ?? []);
      void sources.refetch();
    },
    onError: (e) => setError(actionErrorText(e) || 'Không nhập được. Chưa ghi dòng nào.'),
  });
  const busy = run.isPending;

  return (
    <section aria-label="Số đã bán" data-testid="sold-external-panel" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h3 className="font-display text-sm font-semibold text-stone-900">Số đã bán: nguồn và nhập từ sàn</h3>
      <Notice>
        Số đã bán khách thấy = đơn trong app (tự tính lúc 03:00) + số nhập tay từ sàn. Số nhập tay không ai đối chiếu, nên dòng đổi quá lớn sẽ được giữ lại để bạn xem.
      </Notice>

      <label className="mt-3 block text-sm text-stone-700">
        Xem nguồn số đã bán (tên hoặc SKU)
        <input value={term} onChange={(e) => setTerm(e.target.value)} className="mt-1 min-h-[44px] w-full rounded-control border border-stone-300 p-2 text-sm" placeholder="Ví dụ: nước giặt" />
      </label>
      {q.length >= 2 && sources.data && sources.data.length === 0 && <p className="mt-2 text-sm text-stone-600">Không có sản phẩm khớp.</p>}
      {sources.isError && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          Không tải được nguồn số đã bán.
        </p>
      )}
      {sources.data && sources.data.length > 0 && (
        <ul data-testid="sold-sources" className="mt-2 space-y-2">
          {sources.data.map((r) => (
            <li key={r.productId} className="rounded-control border border-stone-200 bg-stone-50 p-2 text-sm text-stone-800">
              <p className="font-medium text-stone-900">{r.name}</p>
              <p>
                Tổng {nf(r.total)} = đơn trong app {nf(r.soldApp)} + nhập từ sàn {nf(r.soldExternal)}
              </p>
              <p className="text-xs text-stone-600">
                {r.lastExternalChange
                  ? `Số sàn sửa lần cuối ${formatDateTime(r.lastExternalChange.at)} bởi ${r.lastExternalChange.by ?? 'không rõ'} (${nf(r.lastExternalChange.from)} → ${nf(r.lastExternalChange.to)})`
                  : 'Số sàn chưa từng sửa qua màn này'}
              </p>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <label className="block text-sm text-stone-700">
          Tên gian trên sàn
          <input
            value={shopName}
            onChange={(e) => {
              setShopName(e.target.value);
              setHeld(null);
            }}
            maxLength={120}
            className="mt-1 min-h-[44px] w-full rounded-control border border-stone-300 p-2 text-sm"
          />
        </label>
        <label className="block text-sm text-stone-700">
          Sàn
          <select value={source} onChange={(e) => { setSource(e.target.value as SoldShop['source']); setHeld(null); }} className="mt-1 min-h-[44px] w-full rounded-control border border-stone-300 bg-stone-0 p-2 text-sm">
            <option value="SHOPEE">Shopee</option>
            <option value="LAZADA">Lazada</option>
            <option value="TIKTOK">TikTok Shop</option>
            <option value="TIKI">Tiki</option>
          </select>
        </label>
        <label className="block text-sm text-stone-700">
          Ngày lấy số
          <input type="date" value={takenAt} onChange={(e) => { setTakenAt(e.target.value); setHeld(null); }} className="mt-1 min-h-[44px] w-full rounded-control border border-stone-300 p-2 text-sm" />
        </label>
      </div>
      <p className="mt-1 text-xs text-stone-600">Có tên gian: số được lưu riêng cho gian đó rồi cộng với các gian khác; nhập lại cùng gian là thay. Bỏ trống: số là tổng mọi sàn.</p>

      <label className="mt-3 block text-sm text-stone-700">
        Nhập số đã bán từ sàn (mỗi dòng &quot;SKU,số&quot;)
        <textarea
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            // Danh sách đã xem chỉ đúng với đúng đoạn chữ đã gửi: sửa chữ thì phải nhập lại để xem lại.
            setHeld(null);
          }} rows={4} className="mt-1 min-h-[44px] w-full rounded-control border border-stone-300 p-2 font-mono text-xs" placeholder={'SKU001,1250\nSKU002,300'} />
      </label>
      <button
        type="button"
        disabled={busy || csv.trim() === ''}
        onClick={() => run.mutate({ text: csv })}
        className={`${BTN_SECONDARY} mt-2`}
      >
        {busy && !held ? 'Đang nhập…' : 'Nhập số đã bán'}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {error}
        </p>
      )}
      {done && (
        <Notice tone="success" role="status">
          {done}
        </Notice>
      )}
      {unknown.length > 0 && (
        <p role="alert" data-testid="sold-unknown" className="mt-2 text-sm text-danger-fg">
          {unknown.length} SKU không khớp sản phẩm nào nên chưa được ghi: {unknown.slice(0, 10).join(', ')}
          {unknown.length > 10 ? '…' : ''}. Kiểm lại chính tả SKU.
        </p>
      )}
      {held && (
        <div data-testid="sold-held" role="alert" className="mt-3 rounded-control border border-warning-fg bg-warning-bg p-3 text-sm text-stone-900">
          <p className="font-medium">Chưa ghi dòng nào: {held.rows.length} sản phẩm đổi rất nhiều so với số đang lưu.</p>
          <ul className="mt-1 space-y-1">
            {held.rows.map((h) => (
              <li key={h.productId}>
                {h.name} ({h.skus.join(', ')}): {nf(h.from)} → {nf(h.to)} {h.jump === 'UP' ? '(tăng mạnh)' : '(giảm mạnh)'}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => run.mutate({ text: held.csv, reviewed: held.rows, newShopOk: held.newShopOk })} className={BTN_SECONDARY}>
              {busy ? 'Đang nhập…' : 'Đã xem, vẫn nhập'}
            </button>
            <button type="button" disabled={busy} onClick={() => setHeld(null)} className={BTN_SECONDARY}>
              Huỷ, sửa lại
            </button>
          </div>
        </div>
      )}
      {dialog}
    </section>
  );
}
