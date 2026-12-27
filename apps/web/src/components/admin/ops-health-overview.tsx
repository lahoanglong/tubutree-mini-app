'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { getMssCatalog, getMssOrderEvents, getPartnerB2cFailedOrders, type OpsCronJob, type OpsHealth } from '@/lib/admin-client';
import { formatDateTime } from '@/lib/format-date';
import { healthLines, type HealthLine, type HealthTab } from './ops-health-lines';
import { webhookRejectAlerts } from './launch-watch-format';
import { redFraudAlerts, useLaunchWatch } from './use-launch-watch';
import { BTN_XS_SECONDARY } from './ui';

export const HEALTH_TABS: readonly { key: HealthTab; label: string; adminOnly?: boolean }[] = [
  { key: 'can-xem', label: 'Cần xem' },
  { key: 'ket-noi', label: 'Kết nối' },
  { key: 'viec-tu-chay', label: 'Việc tự chạy' },
  { key: 'don-dang-ket', label: 'Đơn cần xử lý' },
  { key: 'gian-lan', label: 'Gian lận', adminOnly: true },
  { key: 'toc-do', label: 'Tốc độ', adminOnly: true },
  { key: 'mo-ban', label: 'Mở bán', adminOnly: true },
];

function tabFromUrl(): HealthTab | null {
  if (typeof window === 'undefined') return null;
  const id = window.location.hash.replace(/^#/, '');
  return HEALTH_TABS.find((t) => t.key === id)?.key ?? null;
}

/** Tab đang mở nằm sau dấu # (`/admin?tab=opsHealth#mo-ban`) để gửi link và F5 không mất chỗ. */
export function useHealthTab(first: HealthTab | null, isAdmin: boolean): [HealthTab, (t: HealthTab) => void] {
  const [tab, setTab] = useState<HealthTab>(() => first ?? tabFromUrl() ?? 'can-xem');
  useEffect(() => {
    const onHash = () => {
      const id = tabFromUrl();
      if (id) setTab(id);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const select = (t: HealthTab) => {
    setTab(t);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${t === 'can-xem' ? '' : `#${t}`}`);
  };
  const allowed = isAdmin || !HEALTH_TABS.find((t) => t.key === tab)?.adminOnly;
  return [allowed ? tab : 'can-xem', select];
}

const GO_LABEL: Record<HealthTab, string> = {
  'can-xem': 'Xem',
  'ket-noi': 'Xem kết nối',
  'viec-tu-chay': 'Xem việc',
  'don-dang-ket': 'Xem đơn',
  'gian-lan': 'Xem gian lận',
  'toc-do': 'Xem tốc độ',
  'mo-ban': 'Xem mở bán',
};

/**
 * Những khối có truy vấn riêng (đơn ERP, tin đơn và nội dung MSS, chống gian lận): đọc hỏng cũng là một dòng, vì tab chứa nó đang đóng.
 * Dùng chung khoá truy vấn với các thẻ chi tiết nên không gọi API thêm.
 */
function useSideLines(isAdmin: boolean): { lines: HealthLine[]; pending: boolean } {
  const partner = useQuery({ queryKey: ['admin', 'partner-b2c-failed-orders'], queryFn: getPartnerB2cFailedOrders, refetchInterval: 60_000, enabled: isAdmin });
  const events = useQuery({ queryKey: ['admin-mss-order-events'], queryFn: getMssOrderEvents, refetchInterval: 60_000, enabled: isAdmin });
  const catalog = useQuery({ queryKey: ['admin-mss-catalog'], queryFn: getMssCatalog, refetchInterval: 60_000, enabled: isAdmin });
  // API này quét nhiều bảng nên hỏi thưa hơn; webhook bị từ chối đã có trong /admin/ops/health mỗi phút.
  const watch = useLaunchWatch({ refetchInterval: 5 * 60_000, enabled: isAdmin });
  const lines: HealthLine[] = [];
  const add = (id: string, text: string, go: HealthTab, detail?: string | null) => lines.push({ id, tone: 'warning', text, go, detail: detail ?? undefined });
  const rejected = partner.data?.orders?.length ?? 0;
  if (partner.isError) add('erp.read', 'Không đọc được đơn ERP bị từ chối', 'don-dang-ket');
  else if (rejected > 0) add('erp.rejected', `${rejected} đơn ERP bị từ chối`, 'don-dang-ket');
  const failed = events.data?.failed24h ?? 0;
  if (events.isError) add('mss.events.read', 'Không đọc được tin đơn qua MSS', 'ket-noi');
  else if (failed > 0) add('mss.events', `${failed} tin đơn qua MSS gửi hỏng trong 24 giờ`, 'ket-noi');
  if (catalog.isError) add('mss.catalog.read', 'Không đọc được nội dung từ MSS', 'ket-noi');
  else if (catalog.data?.enabled && (catalog.data.lastStatus === 'failed' || catalog.data.lastError)) add('mss.catalog', 'Kéo nội dung từ MSS lỗi', 'ket-noi', catalog.data.lastError);
  const push = catalog.data?.push;
  if (push && (catalog.data?.enabled || catalog.data?.stockSync?.enabled) && (push.status === 'failed' || push.error)) add('mss.push', 'MSS đẩy nội dung hoặc tồn kho lỗi', 'ket-noi', push.error);
  if (watch.isError) add('fraud.read', 'Không đọc được số chống gian lận và webhook bị từ chối', 'gian-lan');
  for (const a of webhookRejectAlerts(watch.data?.webhookRejects)) lines.push({ id: `webhook_rejected.${a.source}`, tone: 'danger', text: a.title, detail: a.counts, go: 'ket-noi' });
  for (const a of redFraudAlerts(watch.data)) lines.push({ id: `fraud.${a.metric}`, tone: 'danger', text: a.message, detail: 'Trong 72 giờ qua', go: 'gian-lan' });
  return { lines, pending: isAdmin && (partner.isPending || events.isPending || catalog.isPending || watch.isPending) };
}

/**
 * Trang đầu của Sức khoẻ hệ thống: chỉ dòng lệch kèm chỗ xử lý. Bình thường thì một câu và giờ kiểm. `stale`: lần kiểm mới nhất
 * không tải được nên số đang giữ không đủ để nói "bình thường".
 */
export function HealthOverview({
  h,
  isAdmin,
  stale,
  failingCrons,
  cronTitle,
  cronOutcome,
  onGo,
}: {
  h: OpsHealth | undefined;
  isAdmin: boolean;
  stale: boolean;
  failingCrons: OpsCronJob[];
  cronTitle: (job: string) => string;
  cronOutcome: (j: OpsCronJob) => string;
  onGo: (t: HealthTab) => void;
}) {
  const side = useSideLines(isAdmin);
  const cronLines: HealthLine[] = failingCrons.map((j) => ({
    id: `cron.${j.job}`,
    tone: 'warning',
    text: `Việc tự chạy lỗi: ${cronTitle(j.job)}`,
    detail: `${j.lastError ?? cronOutcome(j)} · ${formatDateTime(j.lastErrorAt ?? j.lastFinishedAt)} · lỗi liên tiếp ${j.consecutiveFailures}`,
    go: 'viec-tu-chay',
  }));
  // API nuốt lỗi đọc sổ việc tự chạy và trả mảng rỗng; shop đang chạy thì sổ không bao giờ trống.
  if (h?.cronJobs?.length === 0) cronLines.push({ id: 'cron.read', tone: 'warning', text: 'Sổ việc tự chạy trống hoặc không đọc được', go: 'viec-tu-chay' });
  // Webhook bị từ chối có ở cả hai API: giữ dòng đầu. Dòng đỏ đứng trước dòng vàng.
  const all = [...(h ? healthLines(h) : []), ...cronLines, ...side.lines];
  const unique = all.filter((l, i) => all.findIndex((x) => x.id === l.id) === i);
  const lines = [...unique.filter((l) => l.tone === 'danger'), ...unique.filter((l) => l.tone !== 'danger')];

  if (lines.length === 0) {
    if (!h || stale) return null;
    if (side.pending) return <p className="text-sm text-stone-500">Đang kiểm tra…</p>;
    return (
      <p className="flex items-center gap-2 rounded-card border border-success-fg bg-success-bg px-4 py-3 text-sm text-success-fg">
        <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
        Mọi thứ bình thường · kiểm lúc {formatDateTime(h.generatedAt)}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-stone-600">
        {lines.length} việc cần xem{h ? ` · kiểm lúc ${formatDateTime(h.generatedAt)}` : ''}
      </p>
      <div role="alert">
      <ul className="space-y-2">
        {lines.map((l) => (
          <li
            key={l.id}
            data-health-line={l.id}
            className={`flex items-center justify-between gap-3 rounded-card border-l-4 bg-stone-0 px-3 py-2 shadow-card ${l.tone === 'danger' ? 'border-danger-fg' : 'border-warning-fg'}`}
          >
            <span className="min-w-0">
              <span className="block break-words text-sm font-medium text-stone-900">{l.text}</span>
              {l.detail && <span className="block break-words text-xs text-stone-600">{l.detail}</span>}
            </span>
            <button type="button" onClick={() => onGo(l.go)} className={`${BTN_XS_SECONDARY} shrink-0`}>
              {GO_LABEL[l.go]}
            </button>
          </li>
        ))}
      </ul>
      </div>
    </div>
  );
}
