'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BTN_PRIMARY } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatVnd } from '@/lib/format-vnd';
import { postPriceSheetPreview, type PriceFixKind } from './catalog-quality-api';

/** Khớp PRICE_SHEET_PREVIEW_MAX_CHARS ở apps/api (price-sheet-preview.service.ts). */
const CSV_MAX = 400000;

const KIND_LABEL: Record<PriceFixKind, string> = {
  sql: 'Đủ điều kiện sửa (sau khi chủ duyệt)',
  pancake: 'Sửa trong Pancake (đồng bộ ghi đè giá mỗi ~15 phút)',
  not_tubu: 'Gian hàng đối tác tự giao, không sửa ở đây',
  bad_price: 'Giá bất thường (≤ 1.000đ hoặc quá lớn), cần chủ xác nhận',
  sale_break: 'Giá đang bán ≥ giá gốc mới, chủ quyết cả hai giá',
  big_change: 'Đổi giá quá 3 lần, cần chủ xác nhận',
  unsafe_key: 'Mã có ký tự lạ, xử lý tay',
};

/**
 * Catalog Ops: dán bảng giá của chủ (CSV có cột SKU và giá bán lẻ), xem giá nào lệch so với hệ thống. CHỈ XEM: không ghi gì vào hệ thống hay Pancake;
 * việc sửa giá làm ở Pancake hoặc bằng công cụ dòng lệnh sau khi chủ duyệt. Mọi cột khác của bảng bị bỏ qua.
 */
export function CatalogPriceSheet() {
  const [csv, setCsv] = useState('');
  const preview = useMutation({ mutationFn: postPriceSheetPreview });
  const data = preview.data;

  return (
    <section aria-labelledby="price-sheet-title" className="mt-4 rounded-card border border-stone-200 bg-stone-0 p-3">
      <h2 id="price-sheet-title" className="m-0 font-display text-lg font-semibold text-stone-900">
        So bảng giá của chủ
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-stone-600">
        Chỉ xem, không ghi gì vào hệ thống. Dán bảng giá dạng CSV có cột SKU và giá bán lẻ; các cột khác được bỏ qua. Sửa giá làm ở Pancake sau khi chủ duyệt.
      </p>
      <label htmlFor="price-sheet-csv" className="mt-2 block text-sm font-medium text-stone-800">
        Bảng giá (CSV)
      </label>
      <textarea
        id="price-sheet-csv"
        rows={6}
        maxLength={CSV_MAX}
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
        className="mt-1 w-full rounded-control border border-stone-300 p-2 font-mono text-xs"
        spellCheck={false}
      />
      <div className="mt-2">
        <button type="button" className={BTN_PRIMARY} disabled={csv.trim() === '' || preview.isPending} onClick={() => preview.mutate(csv)}>
          {preview.isPending ? 'Đang so…' : 'Xem trước'}
        </button>
      </div>

      {preview.isError && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {actionErrorText(preview.error)}
        </p>
      )}

      {data && (
        <div className="mt-3 space-y-3 text-sm" data-testid="price-sheet-result">
          <p className="m-0 font-semibold text-stone-900">
            Khớp {data.matched} · Lệch {data.mismatchedTotal} · Thiếu trên hệ thống {data.missingInDb.length} · Không có trong bảng {data.notInSheet}
          </p>
          {data.truncated && (
            <p role="status" className="m-0 text-stone-600">
              Có {data.mismatchedTotal} dòng lệch, chỉ hiện {data.mismatched.length} dòng đầu.
            </p>
          )}
          {data.mismatched.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[32rem] text-left">
                <thead>
                  <tr className="text-xs text-stone-600">
                    <th className="py-1 pr-2 font-medium">SKU</th>
                    <th className="py-1 pr-2 text-right font-medium">Giá bảng</th>
                    <th className="py-1 pr-2 text-right font-medium">Giá hệ thống</th>
                    <th className="py-1 font-medium">Cách xử lý</th>
                  </tr>
                </thead>
                <tbody>
                  {data.mismatched.map((m) => (
                    <tr key={m.id} className="border-t border-stone-100 align-top">
                      <td className="py-1 pr-2 font-mono text-xs">{m.sku}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatVnd(m.sheetPrice)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatVnd(m.dbPrice)}</td>
                      <td className="py-1">{KIND_LABEL[m.kind]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.missingInDb.length > 0 && (
            <p className="m-0">
              <span className="font-medium">SKU có trong bảng nhưng chưa có trên hệ thống:</span> {data.missingInDb.join(', ')}
            </p>
          )}
          {data.conflictingSkus.length > 0 && (
            <p className="m-0">
              <span className="font-medium">SKU trùng nhưng giá khác nhau (chủ phải chốt):</span> {data.conflictingSkus.join(', ')}
            </p>
          )}
          {data.rejectedLines.length > 0 && (
            <p className="m-0 text-stone-600">Dòng bị bỏ vì thiếu SKU hoặc giá không đọc được: {data.rejectedLines.join(', ')}.</p>
          )}
        </div>
      )}
    </section>
  );
}
