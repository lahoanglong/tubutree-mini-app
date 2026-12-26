'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AiReadiness, CampaignPresetStatus, CampaignReadinessDto, PriceAnomalyReadiness } from '@tubutree/shared-types';
import { BTN_LINK, ListSkeleton, LoadError, ToneBadge } from '@/components/admin/ui';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import type { Tone } from '@/lib/recycling';
import { getCampaignReadiness } from './campaign-readiness-api';

export type ReadinessTarget = 'coupons' | 'bundles' | 'catalogQuality';

const STATUS: Record<CampaignPresetStatus, { label: string; tone: Tone }> = {
  missing: { label: 'Chưa tạo', tone: 'warning' },
  inactive: { label: 'Đang tắt', tone: 'neutral' },
  scheduled: { label: 'Đã bật, chờ tới giờ', tone: 'info' },
  active: { label: 'Đang bật', tone: 'success' },
  expired: { label: 'Đã hết hạn', tone: 'danger' },
};

function Section({ title, linkLabel, onOpen, children }: { title: string; linkLabel: string; onOpen: () => void; children: ReactNode }) {
  return (
    <div className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 min-w-0 text-sm font-semibold text-stone-800">{title}</h3>
        <button type="button" onClick={onOpen} className={`${BTN_LINK} shrink-0 text-xs`}>
          {linkLabel}
        </button>
      </div>
      {children}
    </div>
  );
}

function PresetRow({ name, hint, status }: { name: string; hint: string; status: CampaignPresetStatus }) {
  const s = STATUS[status];
  return (
    <li className="flex items-start justify-between gap-2 py-1.5 text-sm text-stone-800">
      <div className="min-w-0">
        <div className="break-words font-medium">{name}</div>
        <div className="break-words text-xs tabular-nums text-stone-500">{hint}</div>
      </div>
      <ToneBadge tone={s.tone}>{s.label}</ToneBadge>
    </li>
  );
}

function priceText(p: PriceAnomalyReadiness): string {
  const limit = formatVnd(p.thresholdVnd);
  if (p.flagged === 0 && p.publicProductsLowBasePrice === 0) return `Không có phân loại nào giá từ ${limit} trở xuống hay giảm giá sai (đã xét ${p.scanned} phân loại).`;
  const parts = [`${p.flagged} phân loại giá lỗi: ${p.lowPrice} giá từ ${limit} trở xuống, ${p.invalidDiscount} giảm giá sai`];
  if (p.customerFacing > 0) parts.push(`${p.customerFacing} nằm ở sản phẩm đang bán`);
  if (p.publicProductsLowBasePrice > 0) parts.push(`${p.publicProductsLowBasePrice} sản phẩm đang bán có giá dự phòng từ ${limit} trở xuống`);
  return `${parts.join('; ')}.`;
}

function aiBadge(ai: AiReadiness): { tone: Tone; label: string } {
  if (!ai.enabled) return { tone: 'warning', label: 'Đang tắt' };
  if (!ai.providerInUse) return { tone: 'warning', label: 'Chưa dùng được' };
  return { tone: 'success', label: 'Sẵn sàng' };
}

function aiText(ai: AiReadiness): string {
  if (!ai.enabled) return 'Công tắc AI tư vấn đang tắt: Mini App ẩn lối vào AI.';
  if (!ai.providerInUse) {
    return ai.selectedProvider ? `Đã chọn ${ai.selectedProvider} nhưng chưa đủ khoá nên không có AI trả lời.` : 'Chưa có khoá AI nào nên không có AI trả lời.';
  }
  return [
    `Đang dùng ${ai.providerInUse}${ai.model ? ` · model ${ai.model}` : ''}`,
    ai.selectedProvider ? 'chọn cứng trong cấu hình' : 'tự chọn theo khoá có sẵn',
    ai.keyConfigured ? 'khoá API đã có' : 'khoá API chưa có',
    ai.gatewayInUse ? 'đi qua gateway Antigravity' : 'không qua gateway Antigravity',
  ].join(' · ');
}

function Body({ d, onOpen }: { d: CampaignReadinessDto; onOpen: (t: ReadinessTarget) => void }) {
  const price = d.priceAnomalies;
  const badge = aiBadge(d.ai);
  return (
    <div className="divide-y divide-stone-100">
      <Section title="Mã mùa 12.12" linkLabel="Mở Mã giảm giá" onOpen={() => onOpen('coupons')}>
        <ul aria-label="Mã mùa 12.12" className="divide-y divide-stone-100">
          {d.coupons.map((c) => (
            <PresetRow
              key={c.code}
              name={c.code}
              hint={`${formatDate(c.startAt)} – ${formatDate(c.endAt)}${c.usedCount !== null ? ` · đã dùng ${c.usedCount}${c.usageLimit !== null ? `/${c.usageLimit}` : ''}` : ''}`}
              status={c.status}
            />
          ))}
        </ul>
      </Section>
      <Section title="Combo Tết" linkLabel="Mở Combo" onOpen={() => onOpen('bundles')}>
        <ul aria-label="Combo Tết" className="divide-y divide-stone-100">
          {d.combos.map((c) => (
            <PresetRow key={c.title} name={c.title} hint={`Giảm ${c.pct}% mỗi món`} status={c.status} />
          ))}
        </ul>
      </Section>
      <Section title="Giá lỗi" linkLabel="Mở Kiểm tra sản phẩm" onOpen={() => onOpen('catalogQuality')}>
        <p role="status" className="mt-1 flex flex-wrap items-start gap-2 text-sm text-stone-700">
          <ToneBadge tone={price.flagged > 0 ? 'danger' : 'success'}>{price.flagged > 0 ? `${price.flagged} lỗi` : 'Sạch'}</ToneBadge>
          <span className="min-w-0 flex-1 break-words">{priceText(price)}</span>
        </p>
      </Section>
      <div className="py-2 last:pb-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold text-stone-800">AI tư vấn khách</h3>
          <ToneBadge tone={badge.tone}>{badge.label}</ToneBadge>
        </div>
        <p className="mt-1 break-words text-sm text-stone-700">{aiText(d.ai)}</p>
      </div>
    </div>
  );
}

/**
 * Thẻ chỉ đọc "Sẵn sàng chiến dịch và AI" ở trang Tổng quan chỉ số (W89-01): bộ mã 12.12 và combo Tết còn tắt hay đã bật, số giá lỗi,
 * và AI tư vấn đang chạy provider nào. Việc bật/tắt làm ở tab Mã giảm giá, Combo; danh sách giá lỗi ở Kiểm tra sản phẩm; thẻ này chỉ dẫn tới đó.
 */
export function CampaignReadinessCard({ onOpen }: { onOpen: (t: ReadinessTarget) => void }) {
  const q = useQuery({ queryKey: ['admin-campaign-readiness'], queryFn: getCampaignReadiness });
  return (
    <section aria-labelledby="campaign-readiness-title" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card" aria-busy={q.isFetching || undefined}>
      <h2 id="campaign-readiness-title" className="m-0 mb-2 font-display text-lg font-semibold text-stone-900">
        Sẵn sàng chiến dịch và AI
      </h2>
      {q.isLoading ? (
        <ListSkeleton label="Đang tải trạng thái chiến dịch" rows={3} className="h-12" />
      ) : q.isError || !q.data ? (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {`Không tải được trạng thái chiến dịch. ${loadErrorText(q.error)}`}
        </LoadError>
      ) : (
        <Body d={q.data} onOpen={onOpen} />
      )}
    </section>
  );
}
