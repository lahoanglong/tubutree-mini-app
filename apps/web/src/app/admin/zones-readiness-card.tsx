'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { ZoneLight, ZonesReadinessDto } from '@tubutree/shared-types';
import { ListSkeleton, LoadError, ToneBadge } from '@/components/admin/ui';
import { loadErrorText } from '@/lib/admin-error-text';
import { getZonesReadiness } from './zones-readiness-api';

function LightRow({ l }: { l: ZoneLight }) {
  const Icon = l.ok ? CheckCircle2 : XCircle;
  return (
    <li data-zone-light={l.key} data-ok={l.ok} className="flex items-start gap-3 py-2.5">
      {/* Đèn có CẢ biểu tượng lẫn chữ Đạt/Chưa đạt: không chỉ dựa vào màu. */}
      <Icon aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 ${l.ok ? 'text-success-700' : 'text-danger-700'}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 min-w-0 break-words text-sm font-semibold text-stone-900">{l.label}</h3>
          <ToneBadge tone={l.ok ? 'success' : 'danger'}>{l.ok ? 'Đạt' : 'Chưa đạt'}</ToneBadge>
        </div>
        <p className="m-0 mt-0.5 break-words text-xs text-stone-600">{l.detail}</p>
      </div>
    </li>
  );
}

function flagText(d: ZonesReadinessDto): string {
  const f = d.flags;
  const on = [f.foodEnabled ? 'Thực phẩm' : null, f.flowerEnabled ? 'Hoa' : null].filter(Boolean);
  if (on.length === 0) return 'Hiện chưa bật khu nào cho khách.';
  return `Đang bật: ${on.join(' và ')}${f.zonesEnabled ? '' : ' (nhưng công tắc chung zones.enabled đang tắt)'}.`;
}

function Body({ d }: { d: ZonesReadinessDto }) {
  const redCount = d.lights.filter((l) => !l.ok).length;
  return (
    <div>
      <p role="status" className="m-0 flex flex-wrap items-center gap-2 text-sm text-stone-800">
        <ToneBadge tone={d.ready ? 'success' : 'warning'}>{d.ready ? 'Đủ điều kiện mở bán' : `Còn ${redCount} điều kiện chưa đạt`}</ToneBadge>
        <span className="min-w-0 flex-1 break-words text-xs text-stone-600">{flagText(d)}</span>
      </p>
      <ul aria-label="Điều kiện mở bán Thực phẩm và Hoa" className="m-0 mt-2 list-none divide-y divide-stone-100 p-0">
        {d.lights.map((l) => (
          <LightRow key={l.key} l={l} />
        ))}
      </ul>
      <p className="m-0 mt-2 text-xs text-stone-500">Chỉ xem. Bật khu đi qua cổng cấu hình (chặn khi danh sách phường chưa đủ) hoặc lệnh verticals-launch-flags.</p>
    </div>
  );
}

/**
 * Thẻ chỉ đọc "Sẵn sàng mở bán Thực phẩm và Hoa" ở trang Tổng quan: bốn đèn Đạt/Chưa đạt (danh sách phường loại trừ, gian hàng food và flower, từ 10 SKU mỗi khu, checkout đóng an toàn)
 * để chủ duyệt bật trong vài giây. Không có nút bật.
 */
export function ZonesReadinessCard() {
  const q = useQuery({ queryKey: ['admin-zones-readiness'], queryFn: getZonesReadiness });
  return (
    <section aria-labelledby="zones-readiness-title" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card" aria-busy={q.isFetching || undefined}>
      <h2 id="zones-readiness-title" className="m-0 mb-2 font-display text-lg font-semibold text-stone-900">
        Sẵn sàng mở bán Thực phẩm và Hoa
      </h2>
      {q.isLoading ? (
        <ListSkeleton label="Đang tải điều kiện mở bán" rows={4} className="h-12" />
      ) : q.isError || !q.data ? (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {`Không tải được điều kiện mở bán. ${loadErrorText(q.error)}`}
        </LoadError>
      ) : (
        <Body d={q.data} />
      )}
    </section>
  );
}
