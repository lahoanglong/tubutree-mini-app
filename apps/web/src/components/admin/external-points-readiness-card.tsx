'use client';

import { useQuery } from '@tanstack/react-query';
import { getExternalPointsReadiness, type ExternalPointsReadiness, type ExternalPointsReadinessCheck } from '@/lib/admin-client';
import { groupThousands } from '@/lib/external-claims';
import { formatDateTime } from '@/lib/format-date';
import { LoadError, ToneBadge } from './ui';

type CheckKey = ExternalPointsReadinessCheck['key'];

/** Chữ của từng dòng kiểm: nhãn và câu khi chưa đạt. */
export function readinessCheckText(key: CheckKey, r: ExternalPointsReadiness): { label: string; value: string; fix: string } {
  const n = groupThousands;
  switch (key) {
    case 'pancake_sync':
      return { label: 'Đơn sàn từ Pancake', value: `${n(r.marketplaceOrders)} đơn`, fix: 'Chưa có đơn Shopee/Lazada/TikTok nào: kiểm webhook Pancake và ánh xạ nguồn đơn.' };
    case 'sync_fresh':
      return {
        label: 'Đồng bộ gần nhất',
        value: r.lastSyncedAt ? formatDateTime(r.lastSyncedAt) : 'chưa có',
        fix: 'Quá 48 giờ không có đơn sàn mới: webhook hoặc kéo dự phòng Pancake có thể đã ngừng.',
      };
    case 'earn_pct':
      return {
        label: 'Tỉ lệ tích (loyalty.marketplace_earn_pct)',
        value: `${String(r.earnPct).replace('.', ',')}%`,
        fix: 'Chưa đặt tỉ lệ trong Cấu hình (đang dùng mặc định trong mã) hoặc tỉ lệ ngoài 0–20%.',
      };
    case 'staff_map':
      return {
        label: 'Nhân viên Pancake (pancake.staff_map)',
        value: `${n(r.staffMapCount)} người`,
        fix: 'Chưa khai báo nhân viên Pancake: người tạo đơn có thể tự duyệt điểm cho đơn của mình.',
      };
    case 'review_backlog':
      return { label: 'Yêu cầu chờ duyệt', value: `${n(r.reviewCount)} yêu cầu`, fix: 'Nên duyệt hết trước khi mở rộng cho khách.' };
  }
}

function Row({ label, value, tone, note }: { label: string; value: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; note?: string }) {
  const mark = tone === 'success' ? 'Đạt' : tone === 'danger' ? 'Chưa đạt' : tone === 'warning' ? 'Lưu ý' : 'Thông tin';
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 py-1.5">
      <span className="min-w-0 flex-1 text-sm text-stone-800">
        {label}: <span className="font-semibold tabular-nums">{value}</span>
        {note && <span className="block text-xs text-stone-600">{note}</span>}
      </span>
      <ToneBadge tone={tone}>{mark}</ToneBadge>
    </li>
  );
}

/**
 * Khối kiểm Go-Live ở đầu tab Tích điểm đơn sàn: một dòng kết luận (đủ điều kiện bật hay chưa) rồi từng điều kiện. Chỉ số và cấu hình, không
 * dữ liệu khách. Cờ khách (`loyalty.marketplace_claim_enabled`) chính là công tắc Go-Live nên chỉ báo trạng thái, không tính vào "đủ điều kiện".
 */
export function ExternalPointsReadinessCard() {
  const q = useQuery({ queryKey: ['admin-external-points-readiness'], queryFn: getExternalPointsReadiness, staleTime: 60_000 });
  const r = q.data;
  return (
    <section aria-labelledby="external-readiness-title" data-external-readiness className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="external-readiness-title" className="font-display text-sm font-semibold text-stone-900">
          Sẵn sàng triển khai tích điểm sàn
        </h3>
        {r && (
          <span data-readiness-verdict={r.ready ? 'ready' : 'not-ready'}>
            <ToneBadge tone={r.ready ? 'success' : 'danger'}>{r.ready ? 'Đủ điều kiện bật' : 'Chưa đủ điều kiện'}</ToneBadge>
          </span>
        )}
      </div>
      {q.isError ? (
        <div className="mt-3">
          <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
            Không tải được trạng thái sẵn sàng.
          </LoadError>
        </div>
      ) : !r ? (
        <p role="status" className="mt-3 text-xs text-stone-500">
          Đang tải…
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-stone-100">
          <Row
            label="Tích điểm đơn sàn với khách"
            value={r.claimEnabled ? 'đang bật' : 'đang tắt'}
            tone={r.claimEnabled ? 'success' : 'neutral'}
            note={r.claimEnabled ? undefined : r.ready ? 'Đã đủ điều kiện: bật ở Bật/tắt tính năng khi sẵn sàng.' : undefined}
          />
          <Row label="Thời gian giữ điểm (loyalty.external_pending_days)" value={`${r.pendingDays} ngày sau khi giao`} tone="neutral" />
          {r.checks.map((c) => {
            const t = readinessCheckText(c.key, r);
            return <Row key={c.key} label={t.label} value={t.value} tone={c.ok ? 'success' : c.blocking ? 'danger' : 'warning'} note={c.ok ? undefined : t.fix} />;
          })}
          <Row
            label="Nhắn Zalo qua MSS (mss.external_points_zalo_enabled)"
            value={r.mssZaloEnabled ? 'đang bật' : 'đang tắt'}
            tone={r.mssZaloEnabled && !r.mssConfigured ? 'warning' : 'neutral'}
            note={r.mssZaloEnabled && !r.mssConfigured ? 'Cờ bật nhưng máy chủ thiếu biến MSS: chưa có tin Zalo nào được gửi.' : 'Không bắt buộc: tắt thì khách vẫn nhận tin trong app.'}
          />
        </ul>
      )}
    </section>
  );
}
