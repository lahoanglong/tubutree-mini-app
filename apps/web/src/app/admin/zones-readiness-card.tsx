'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { ZoneLight, ZonesReadinessDto } from '@tubutree/shared-types';
import { ListSkeleton, LoadError, NOTICE_CLASS, ToneBadge } from '@/components/admin/ui';
import { loadErrorText } from '@/lib/admin-error-text';
import { setConfig } from '@/lib/admin-client';
import { getZonesReadiness } from './zones-readiness-api';

const PREVIEW_KEY = 'zones.internal_preview_enabled';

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

/**
 * Công tắc "Chế độ thử nghiệm nội bộ": chỉ Admin và tài khoản test thấy, đặt thử khu Thực phẩm/Hoa. Không mở bán cho khách; bật khu công khai
 * vẫn đi qua cổng cấu hình. Dải vàng nói rõ khách thường CHƯA thấy để chủ không nhầm đây là nút mở bán.
 */
function PreviewToggle({ d }: { d: ZonesReadinessDto }) {
  const qc = useQueryClient();
  const on = d.flags.internalPreviewEnabled;
  const m = useMutation({
    mutationFn: (next: boolean) => setConfig(PREVIEW_KEY, next),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-zones-readiness'] }),
  });
  const publicOn = d.flags.zonesEnabled && (d.flags.foodEnabled || d.flags.flowerEnabled);
  return (
    <div data-zone-preview className="mt-3 rounded-card border border-stone-200 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="zone-preview-title" className="m-0 break-words text-sm font-semibold text-stone-900">
            Chế độ thử nghiệm nội bộ
          </h3>
          <p className="m-0 mt-0.5 break-words text-xs text-stone-600">
            Chỉ Admin và {d.internalPreviewUserCount} tài khoản test thấy và đặt thử hàng Thực phẩm, Hoa.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="zone-preview-title"
          disabled={m.isPending}
          onClick={() => m.mutate(!on)}
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors disabled:opacity-60 ${on ? 'border-success-700 bg-success-700' : 'border-stone-300 bg-stone-200'}`}
        >
          <span aria-hidden="true" className={`inline-block h-6 w-6 rounded-full bg-stone-0 shadow transition-transform ${on ? 'translate-x-7' : 'translate-x-1'}`} />
          <span className="sr-only">{on ? 'Đang bật' : 'Đang tắt'}</span>
        </button>
      </div>
      <p role="status" data-zone-preview-state={on ? 'on' : 'off'} className={`m-0 mt-2 rounded-control border px-2 py-1.5 text-xs ${NOTICE_CLASS.warning}`}>
        {publicOn ? 'Khu đã mở cho khách; công tắc này không còn đổi gì với khách.' : on ? 'Khách thường chưa thấy. Chỉ Admin và tài khoản test thấy khu Thực phẩm, Hoa.' : 'Đang tắt: chưa ai thấy khu Thực phẩm, Hoa. Bật để Admin và tài khoản test xem thử. Khách thường vẫn chưa thấy.'}
      </p>
      {on ? (
        <a href="/tai-khoan/thu-nghiem-noi-bo" className="mt-2 inline-block text-xs font-medium text-brand-700 underline">
          Mở trang thử nghiệm
        </a>
      ) : null}
      {m.isError ? (
        <p role="alert" className="m-0 mt-2 text-xs text-danger-700">
          {`Không đổi được công tắc. ${loadErrorText(m.error)}`}
        </p>
      ) : null}
    </div>
  );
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
      <PreviewToggle d={d} />
      <p className="m-0 mt-2 text-xs text-stone-500">Đèn chỉ xem. Bật khu đi qua cổng cấu hình (chặn khi danh sách phường chưa đủ hoặc gian hàng của khu chưa có chủ vào được Cổng người bán) hoặc lệnh verticals-launch-flags.</p>
    </div>
  );
}

/**
 * Thẻ chỉ đọc "Sẵn sàng mở bán Thực phẩm và Hoa" ở trang Tổng quan: năm đèn Đạt/Chưa đạt (danh sách phường loại trừ, gian hàng food và flower, chủ gian hàng vào được Cổng người bán, từ 10 SKU mỗi khu, checkout đóng an toàn)
 * để chủ duyệt bật trong vài giây. Công tắc duy nhất là thử nghiệm nội bộ (không mở cho khách).
 */
export function ZonesReadinessCard() {
  const q = useQuery({ queryKey: ['admin-zones-readiness'], queryFn: getZonesReadiness });
  return (
    <section aria-labelledby="zones-readiness-title" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card" aria-busy={q.isFetching || undefined}>
      <h2 id="zones-readiness-title" className="m-0 mb-2 font-display text-lg font-semibold text-stone-900">
        Sẵn sàng mở bán Thực phẩm và Hoa
      </h2>
      {q.isLoading ? (
        <ListSkeleton label="Đang tải điều kiện mở bán" rows={5} className="h-12" />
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
