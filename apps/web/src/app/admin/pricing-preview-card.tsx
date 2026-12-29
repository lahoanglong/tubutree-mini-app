'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BTN_PRIMARY } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { getPricingChanges, getPricingPreview, type PreviewMember } from './pricing-preview-api';

const MEMBER_TEXT = (m: PreviewMember): string => {
  if (m.state === 'flag_off') return 'Cờ giá thành viên đang tắt: khách này không thấy giá thành viên.';
  if (m.state === 'not_eligible') return 'Khách này chưa đủ điều kiện giá thành viên (chưa có đơn đã thanh toán, bị khoá, hoặc không có mã giảm cho sản phẩm).';
  return `Giá thành viên ${formatVnd(m.price)} (giá bán ${formatVnd(m.retailPrice)})${m.voucherCode ? `, mã ${m.voucherCode}` : ''}.`;
};

/**
 * Xem trước giá một sản phẩm cho mọi trạng thái khách và nhật ký đổi luật giá. CHỈ XEM: dùng đúng hàm giá của máy chủ nên số ở đây là số khách thấy;
 * không ghi gì. Giúp bật giá thành viên an toàn: xem trước khi bật, và biết ai đổi luật lúc nào.
 */
export function PricingPreviewCard() {
  const [productId, setProductId] = useState('');
  const [userId, setUserId] = useState('');
  const preview = useMutation({ mutationFn: () => getPricingPreview(productId.trim(), userId.trim() || undefined) });
  const changes = useQuery({ queryKey: ['admin-pricing-changes'], queryFn: getPricingChanges });
  const data = preview.data;

  return (
    <section aria-labelledby="pricing-preview-title" className="mt-4 rounded-card border border-stone-200 bg-stone-0 p-3">
      <h2 id="pricing-preview-title" className="m-0 font-display text-lg font-semibold text-stone-900">
        Xem trước giá theo trạng thái khách
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-stone-600">
        Chỉ xem, không ghi gì. Nhập mã sản phẩm để xem giá khách chưa đăng nhập, đã đăng nhập, Giờ vàng và bậc số lượng. Nhập thêm mã một khách để xem giá thành viên của họ.
      </p>
      <form
        className="mt-2 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (productId.trim() !== '') preview.mutate();
        }}
      >
        <label className="text-sm text-stone-800">
          Mã sản phẩm
          <input name="productId" value={productId} onChange={(e) => setProductId(e.target.value)} className="mt-1 block w-56 rounded-control border border-stone-300 px-2 py-1.5 font-mono text-xs" autoComplete="off" />
        </label>
        <label className="text-sm text-stone-800">
          Mã khách (không bắt buộc)
          <input name="userId" value={userId} maxLength={64} onChange={(e) => setUserId(e.target.value)} className="mt-1 block w-56 rounded-control border border-stone-300 px-2 py-1.5 font-mono text-xs" autoComplete="off" />
        </label>
        <button type="submit" className={BTN_PRIMARY} disabled={productId.trim() === '' || preview.isPending}>
          {preview.isPending ? 'Đang xem…' : 'Xem giá'}
        </button>
      </form>

      {preview.isError && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {actionErrorText(preview.error)}
        </p>
      )}

      {data && (
        <div className="mt-3 space-y-2 text-sm">
          <p className="m-0 font-semibold text-stone-900">{data.name}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left">
              <thead>
                <tr className="text-xs text-stone-600">
                  <th className="py-1 pr-2 font-medium">Biến thể</th>
                  <th className="py-1 pr-2 text-right font-medium">Chưa đăng nhập</th>
                  <th className="py-1 pr-2 text-right font-medium">Đã đăng nhập</th>
                  <th className="py-1 font-medium">Giờ vàng</th>
                </tr>
              </thead>
              <tbody data-testid="preview-rows">
                {data.variations.map((v) => (
                  <tr key={v.variationId} className="border-t border-stone-100 align-top">
                    <td className="py-1 pr-2">
                      <span className="font-mono text-xs">{v.sku}</span>
                      {v.name ? ` ${v.name}` : ''}
                      <span className="block text-xs text-stone-600">Tồn {v.stock}</span>
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {formatVnd(v.guest.price)}
                      {v.guest.strike !== null && <span className="block text-xs text-stone-600 line-through">{formatVnd(v.guest.strike)}</span>}
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {formatVnd(v.loggedIn.price)}
                      {v.loggedIn.strike !== null && <span className="block text-xs text-stone-600 line-through">{formatVnd(v.loggedIn.strike)}</span>}
                    </td>
                    <td className="py-1">{v.flash ? `${formatVnd(v.flash.price)} (còn ${v.flash.left}, tới ${formatDateTime(v.flash.endAt)})` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="m-0 text-stone-700">{data.tiers.length > 0 ? `Bậc số lượng: ${data.tiers.map((t) => `Mua từ ${t.minQty} giảm ${t.discountPct}%`).join('; ')}.` : 'Không có bậc số lượng.'}</p>
          {data.member && (
            <p data-testid="preview-member" className="m-0 text-stone-800">
              {MEMBER_TEXT(data.member)}
            </p>
          )}
        </div>
      )}

      <h3 className="mb-1 mt-4 text-sm font-semibold text-stone-900">Nhật ký đổi luật giá</h3>
      {changes.isPending ? null : changes.isError ? (
        <p className="m-0 text-sm text-stone-600">Không đọc được nhật ký. Phần xem giá không bị ảnh hưởng.</p>
      ) : changes.data.length === 0 ? (
        <p className="m-0 text-sm text-stone-600">Chưa có lần đổi nào.</p>
      ) : (
        <ul aria-label="Nhật ký đổi luật giá" className="m-0 list-none space-y-1 p-0 text-sm">
          {changes.data.map((c) => (
            <li key={c.id} className="rounded-control border border-stone-100 px-2 py-1">
              <span className="font-mono text-xs">{c.key}</span> · {c.changedBy} · {formatDateTime(c.changedAt)}
              <span className="block break-words text-xs text-stone-600">
                {c.oldValue} → {c.newValue}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
