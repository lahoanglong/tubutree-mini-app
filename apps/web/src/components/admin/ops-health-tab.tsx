'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { HealthOverview, HEALTH_TABS, useHealthTab } from './ops-health-overview';
import type { HealthTab } from './ops-health-lines';
import { FraudSection, WebhookRejectNotices } from './launch-watch-blocks';
import { LAUNCH_WATCH_KEY } from './use-launch-watch';
import { isPancakeForbiddenError } from '@tubutree/shared-types';
import {
  dismissOpsWebhookEvent,
  getOpsHealth,
  recomputeSoldCounts,
  resolveGomdonAlert,
  retryOpsWebhookEvent,
  retryStuckPancakePushes,
  runPancakeSync,
  sendOpsTestEmail,
  getPartnerB2cFailedOrders,
  type OpsCronJob,
  type OpsEmailChannel,
  type OpsWebhookChannel,
  type OpsHealth,
  type OpsStuckOrder,
  type OpsWebhookEvent,
} from '@/lib/admin-client';
import { ApiError } from '@/lib/client-api';
import { formatDateTime } from '@/lib/format-date';
import { smtpErrorSummary } from '@/lib/ops-email-error';
import { useConfirm } from './confirm-dialog';
import { PANCAKE_FORBIDDEN_GUIDE, pancakeStaleGuideText } from './pancake-sync';
import { BTN_DANGER_OUTLINE, BTN_SECONDARY, BTN_XS_SECONDARY, Notice, ScrollRegion, LoadError, ToneBadge } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { failingCronJobs, recomputeSoldMessage } from './ops-health-crons';
import { PartnerB2cFailedOrdersCard } from './partner-b2c-failed-orders';
import { SoldExternalPanel } from './sold-external-panel';
import { ScreenViewsCard } from './admin-screen-views-card';
import {
  formatVital,
  getClientVitals,
  pivotClientVitals,
  thresholdText,
  viewportLabel,
  VITAL_COLUMNS,
  VITAL_LABELS,
  type ClientVitalsRow,
  type NavUnfinished,
  type PageFreeze,
} from '@/lib/vitals/vitals-admin';

export { failingCronJobs };

const MssConnectionCard = dynamic(() => import('@/app/admin/mss-connection-card').then((m) => m.MssConnectionCard));
const MssOrderEventsCard = dynamic(() => import('@/app/admin/mss-order-events-card').then((m) => m.MssOrderEventsCard));
const MssCatalogCard = dynamic(() => import('@/app/admin/mss-catalog-card').then((m) => m.MssCatalogCard));
const CockpitBoard = dynamic(() => import('@/app/admin/gio-g/cockpit-board').then((m) => m.CockpitBoard));
const PilotOrdersPanel = dynamic(() => import('@/app/admin/gio-g/pilot-orders-panel').then((m) => m.PilotOrdersPanel));

const PUSH_STATUS_LABELS: Record<string, string> = {
  PENDING: 'chờ đẩy',
  PUSHING: 'đang đẩy',
  FAILED: 'đẩy lỗi',
  STALE: 'quá hạn tự đẩy',
  NOT_CONFIGURED: 'chưa cấu hình',
  WAITING_PAYMENT: 'chờ thanh toán',
  WAITING_STOCK: 'chờ đủ hàng',
};

const QUEUE_LABELS: Record<string, string> = {
  'pancake-push': 'Đẩy đơn sang Pancake',
  'pancake-events': 'Webhook Pancake',
  'gomdon-push': 'Vận đơn Gomdon',
  'gomdon-events': 'Webhook Gomdon',
  notifications: 'Thông báo (ZNS / in-app)',
  'zalo-oa-events': 'Sự kiện Zalo OA',
  'support-chat-forward': 'Chuyển tin chat CSKH vào nhóm Zalo',
  'support-chat-notify': 'Chuông báo trả lời chat CSKH',
};

const VITAL_RATING_TEXT: Record<ClientVitalsRow['rating'], string> = {
  good: 'text-success-fg',
  'needs-improvement': 'text-warning-fg',
  poor: 'text-danger-fg',
};

const VITAL_RATING_LABEL: Record<ClientVitalsRow['rating'], string> = { good: 'tốt', 'needs-improvement': 'cần cải thiện', poor: 'kém' };

const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

function VitalCell({ row }: { row?: ClientVitalsRow }) {
  if (!row) return <td className="px-3 py-2 text-stone-400">—</td>;
  const split = `${pct(row.good, row.samples)}% tốt · ${pct(row.needsImprovement, row.samples)}% cần cải thiện · ${pct(row.poor, row.samples)}% kém`;
  return (
    <td className="whitespace-nowrap px-3 py-2 align-top">
      {row.enoughSamples ? (
        <b className={`block font-semibold tabular-nums ${VITAL_RATING_TEXT[row.rating]}`}>
          {formatVital(row.name, row.p75)} <span className="font-normal">({VITAL_RATING_LABEL[row.rating]})</span>
        </b>
      ) : (
        <span className="block tabular-nums text-stone-500">
          {formatVital(row.name, row.p75)} <span className="text-xs">(chưa đủ mẫu)</span>
        </span>
      )}
      <span className="block text-[11px] tabular-nums text-stone-500" title={split}>
        {row.samples} mẫu · {pct(row.good, row.samples)}% tốt
      </span>
    </td>
  );
}

function PageFreezes({ rows, days, measured }: { rows: PageFreeze[]; days: number; measured: boolean }) {
  return (
    <div className="mt-3 border-t border-stone-100 pt-3 text-sm">
      <h4 className="font-semibold text-stone-900">Trang bị khoá quá 2 giây</h4>
      {rows.length === 0 ? (
        <p className="mt-1 text-stone-600">
          {measured ? `Không có lượt nào bị khoá quá 2 giây trong ${days} ngày qua.` : `Chưa có lượt nào được đo lần khoá trong ${days} ngày qua.`}
        </p>
      ) : (
        <ul aria-label="Trang bị khoá quá 2 giây" className="mt-1 space-y-1 tabular-nums text-stone-600">
          {rows.map((r) => (
            <li key={r.route}>
              <span className="break-all font-mono text-xs text-stone-900">{r.route}</span> · <b className="font-semibold text-danger-fg">{r.frozen}</b> trên {r.samples} lượt ·{' '}
              {r.frozenSignedIn} lượt đã đăng nhập · lâu nhất {formatVital('BLOCK', r.worstMs)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NavUnfinishedList({ rows, days, measured }: { rows: NavUnfinished[]; days: number; measured: boolean }) {
  return (
    <div className="mt-3 border-t border-stone-100 pt-3 text-sm">
      <h4 className="font-semibold text-stone-900">Chuyển trang không xong</h4>
      <p className="mt-1 text-xs text-stone-500">Khách chạm vào link mà trang mới hỏng, không hiện trong 15 giây, phải tải lại cả trang, hoặc khách đóng trang khi còn chờ. Ngay sau khi lên bản mới, tải lại cả trang là bình thường và trang vẫn mở được. Khách chuyển sang ứng dụng khác khi còn chờ thì không đo được. Các lượt này không tính vào cột {VITAL_LABELS.NAV}.</p>
      {rows.length === 0 ? (
        <p className="mt-1 text-stone-600">
          {measured ? `Lượt nào cũng tới được trang mới trong ${days} ngày qua.` : `Chưa có lượt chuyển trang nào được đo trong ${days} ngày qua.`}
        </p>
      ) : (
        <ul aria-label="Chuyển trang không xong" className="mt-1 space-y-1 tabular-nums text-stone-600">
          {rows.map((r) => (
            <li key={`${r.route}|${r.viewport}`}>
              <span className="break-all font-mono text-xs text-stone-900">{r.route}</span> · {viewportLabel(r.viewport)} · <b className="font-semibold text-danger-fg">{r.unfinished}</b> trên {r.samples} lượt
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Tốc độ trên máy khách thật (cờ `perf.rum_enabled`): p75 theo mẫu route và nhóm khung nhìn trong 7 hoặc 28 ngày, tô màu theo ngưỡng Core
 * Web Vitals. Dưới `minSamples` mẫu thì không tô màu và ghi "chưa đủ mẫu": vài lượt xem không đủ nói trang nhanh hay chậm.
 */
function ClientVitalsCard() {
  const [days, setDays] = useState<7 | 28>(7);
  const q = useQuery({ queryKey: ['admin', 'perf-vitals', days], queryFn: () => getClientVitals(days), staleTime: 5 * 60_000 });
  const lines = q.data ? pivotClientVitals(q.data.rows) : [];
  const columns = VITAL_COLUMNS.filter((name) => lines.some((l) => l.cells[name]));
  return (
    <section aria-label="Tốc độ trên máy khách" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-stone-900">Tốc độ trên máy khách</h3>
        <div role="group" aria-label="Khoảng thời gian" className="inline-flex gap-1">
          {([7, 28] as const).map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`${BTN_XS_SECONDARY} ${days === d ? 'border-stone-900 font-semibold text-stone-900' : ''}`}>
              {d} ngày
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        Giá trị p75 (3/4 lượt xem nhanh hơn số này) đo trên máy khách thật, theo mẫu route và bề rộng màn hình. Dưới {q.data?.minSamples ?? 50} mẫu thì chưa đủ để kết luận.
      </p>
      {q.isLoading && <p className="mt-2 text-sm text-stone-500">Đang tải số đo…</p>}
      {/* Không dùng LoadError (role="alert"): thẻ này chỉ để xem, lỗi tải nó không phải sự cố vận hành. */}
      {q.isError && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-600">
          Không tải được số đo tốc độ.
          <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()} className={BTN_XS_SECONDARY}>
            Thử lại
          </button>
        </p>
      )}
      {q.data && lines.length === 0 && !q.data.navs?.length && (
        <p className="mt-2 text-sm text-stone-600">Chưa có số đo trong {days} ngày qua. Số đo chỉ được gửi khi cờ perf.rum_enabled đang bật.</p>
      )}
      {lines.length > 0 && (
        <>
          <ScrollRegion label="Bảng tốc độ trên máy khách" className="mt-2">
            <table className="w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Nơi đo</th>
                  {columns.map((name) => (
                    <th key={name} className="whitespace-nowrap px-3 py-2 font-medium">
                      {VITAL_LABELS[name]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key} className="border-t border-stone-100">
                    <td className="px-3 py-2 align-top">
                      <span className="block font-medium text-stone-900">
                        {l.platform === 'web' ? 'Web' : 'Mini App'} · {l.route === '*' ? 'Mọi trang' : <span className="break-all font-mono text-xs">{l.route}</span>}
                      </span>
                      <span className="block text-xs text-stone-500">{viewportLabel(l.viewport)}</span>
                    </td>
                    {columns.map((name) => (
                      <VitalCell key={name} row={l.cells[name]} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
          <p className="mt-2 text-[11px] text-stone-500">{columns.map(thresholdText).join(' · ')}</p>
          {q.data?.freezes && <PageFreezes rows={q.data.freezes} days={days} measured={columns.includes('BLOCK')} />}
        </>
      )}
      {q.data?.navs && (lines.length > 0 || q.data.navs.length > 0) && <NavUnfinishedList rows={q.data.navs} days={days} measured={columns.includes('NAV')} />}
    </section>
  );
}

function cronOutcomeLabel(j: OpsCronJob): string {
  if (j.lastOutcome === 'THREW') return 'Ném lỗi';
  if (j.lastOutcome === 'ERRORS') return `Lỗi ${j.lastErrorCount} lần ghi log`;
  if (j.lastOutcome === 'SKIPPED') return 'Bỏ qua';
  return 'OK';
}

/** Tên dễ đọc của việc nền; chưa có trong bảng thì giữ tên kỹ thuật. */
const cronTitle = (job: string) => CRON_JOB_LABELS[job] ?? job;

const OPS_HEALTH_KEY = ['admin-ops-health'] as const;

const ago = (iso: string | null) => (iso ? formatDateTime(iso) : 'chưa có');
const newer = (a: string | null | undefined, b: string | null | undefined) => !!a && (!b || a > b);

/** Gợi ý theo loại lỗi đẩy ở danh sách đơn kẹt (cùng nghĩa với PancakeSyncPanel ở chi tiết đơn). */
const STUCK_KIND_HINT: Record<string, string> = {
  DATA: 'Thiếu dữ liệu đơn: sửa thông tin người nhận rồi bấm "Đẩy lại Pancake".',
  REJECTED: 'Pancake từ chối dữ liệu đơn: sửa theo lỗi rồi bấm "Đẩy lại Pancake".',
  CONFIG: 'Khoá API Pancake sai hoặc hết hạn: báo kỹ thuật, đừng đẩy lại từng đơn.',
  CONFIG_RECHECK: 'Khoá API đã đẩy được đơn khác: hệ thống tự thử lại đơn này; lại bị từ chối thì là lỗi riêng của đơn.',
  TRANSIENT: 'Pancake tạm lỗi: hệ thống tự thử lại.',
};

function stuckHint(o: OpsStuckOrder): string | undefined {
  if (o.pancakePushStatus === 'STALE') return pancakeStaleGuideText(o);
  if (o.pancakeErrorKind === 'REJECTED' && isPancakeForbiddenError(o.pancakeSyncError)) return PANCAKE_FORBIDDEN_GUIDE;
  return o.pancakeErrorKind ? STUCK_KIND_HINT[o.pancakeErrorKind] : undefined;
}

/** Số tồn tuyệt đối đã cũ: chạy lại sẽ đè tồn kho mới hơn (hồi sinh hàng đã bán) — API cũng từ chối. */
const isStaleStockEvent = (e: OpsWebhookEvent) => e.source === 'pancake' && e.eventType === 'variation.stock_changed';

const OPEN_ORDER_BTN = 'min-h-[44px] text-xs font-medium text-forest-700 hover:underline sm:min-h-0';

type Act = (run: () => Promise<{ message?: string } | unknown>, ok: string) => void;

function Card({ title, children, after }: { title: string; children: ReactNode; after?: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h3 className="font-display text-sm font-semibold text-stone-900">{title}</h3>
      <dl className="mt-2 space-y-1 text-sm">{children}</dl>
      {after}
    </section>
  );
}

function Row({ label, value, warn }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-stone-600">{label}</dt>
      <dd className={`font-medium ${warn ? 'text-danger-fg' : 'text-stone-900'}`}>{value}</dd>
    </div>
  );
}

/**
 * Sức khoẻ vận hành (PLATFORM-5): Pancake, Gomdon, hàng đợi, đơn kẹt — cùng ngưỡng mà cron báo động dùng — kèm các nút
 * vận hành trước đây chỉ gọi được bằng API tay (đồng bộ danh mục Pancake, tính lại số đã bán).
 */
/**
 * Tên thường cho việc nền, khoá theo đúng tên API ghi vào cron_runs: tên đặt trong `@Cron({ name })` nếu có, không thì `Lớp.hàm`.
 * Việc chưa có tên ở đây hiện đúng tên kỹ thuật để người cài đặt đối chiếu; cron-job-labels.spec.ts đối chiếu bảng này với mã API.
 */
export const CRON_JOB_LABELS: Record<string, string> = {
  'AffiliateService.approveDueCommissions': 'Duyệt hoa hồng cộng tác viên khi hết thời gian giữ',
  'AffiliateService.dailyWalletTransfer': 'Chuyển hoa hồng vào Ví (8:00)',
  'AnalyticsAggregationService.runNightly': 'Tính số liệu giữ chân khách mỗi đêm',
  'CashbackService.settleConfirmed': 'Chuyển hoàn tiền sàn ngoài đã xác nhận vào Ví khi hết thời gian giữ',
  'CashbackService.reconcile': 'Kéo giao dịch hoàn tiền sàn ngoài về đối chiếu (bắt tin báo bị rớt)',
  'CatalogService.recomputeSoldCron': 'Tính lại số đã bán của sản phẩm',
  'article-autopilot.weekly': 'Soạn bài Cẩm nang nháp chờ duyệt (6:40, đủ 2 bài mỗi tuần thì nghỉ, cờ articles.auto_draft_enabled, mặc định tắt)',
  'review-summary.refresh': 'Soạn tóm tắt đánh giá bằng AI cho món có đánh giá mới (mỗi giờ, cờ reviews.ai_summary_enabled, mặc định tắt)',
  'content-events.prune': 'Dọn sự kiện xem bài và video Cẩm nang quá 180 ngày',
  'catalog-hygiene.scan': 'Quét dữ liệu toàn bộ sản phẩm (ảnh vỡ, giá 0đ, thiếu phân loại, mô tả ngắn)',
  'game-action-keys.prune': 'Dọn khoá chống gửi trùng của game (quay thưởng, vé giữ lửa) quá 30 ngày',
  'coupons.cleanup-personal-expired': 'Dọn mã giảm giá cá nhân đã hết hạn lâu và chưa dùng',
  'data-retention.cleanup': 'Dọn nhật ký và dữ liệu cũ quá thời hạn lưu',
  'DealerBackorderService.reconcile': 'Lấp hàng cho đơn đại lý đặt chờ khi có tồn kho',
  'DealerCron.payoutQuarterly': 'Trả thưởng đại lý cho quý vừa kết thúc (ngày 10 đầu quý)',
  'DealerCron.topUpQuarterly': 'Trả bù thưởng quý cho đại lý',
  'chodeli.food-sync': 'Đồng bộ thực đơn Chợ Deli vào khu thực phẩm (19:40, cần cờ food.sync.schedule_enabled và food.sync.enabled, mặc định tắt)',
  'partner-sync.chodeli': 'Khớp giá theo bảng giá ngày Chợ Deli (19:50, cờ catalog.partner_sync.enabled, mặc định tắt)',
  'partner-sync.lveb': 'Khớp giá theo web Hoa La Vie Est Belle (5:30, cờ catalog.partner_sync.enabled, mặc định tắt)',
  'ChodeliPartnerOrderSweeper.sweep': 'Đẩy đơn Thực phẩm và Mua hộ sang ERP Chợ Deli: mỗi phút (chỉ chạy khi cờ bật)',
  'event-wheel.gift-shortage': 'Báo admin quà vòng quay khách đã trúng mà kho không đủ (mỗi giờ từ 8:25 đến 21:25, mỗi món một tin một ngày)',
  'external-claims.daily-reminder': 'Nhắc admin và CSKH việc tích điểm đơn sàn đang chờ duyệt (9:00, cờ ops.external_claims_daily_reminder_enabled, mặc định bật)',
  'ExternalClaimCron.everyThirtyMinutes': 'Ghép mã tích điểm đơn ngoài app (kể cả đơn gửi qua chat) và cộng điểm đến hạn',
  'ExternalClaimCron.pollFallback': 'Kéo dự phòng đơn ngoài app từ Pancake',
  'FlashSaleService.notifyStartedFlashSales': 'Báo khách đã nhắc khi giờ vàng bắt đầu',
  'FlashSaleService.notifyHiddenFlashItems': 'Báo admin suất giờ vàng bị ẩn vì giá đổi',
  'FlashSaleService.notifyWishlistOfStartedSales': 'Báo khách đã thả tim sản phẩm khi sản phẩm vào giờ vàng',
  'RestockGuestCron.sweep': 'Chuyển số khách để lại ở món hết hàng sang tài khoản đã xác minh, xoá số quá 90 ngày',
  'CartShareCron.purge': 'Xoá link "Gửi giỏ này" quá 14 ngày',
  'RestockAlertsDispatcher.dispatchRestocked': 'Báo khách đã bấm "Báo tôi khi có hàng" khi hàng về',
  'GameReminderService.sendDailyReminders': 'Nhắc khách điểm danh và tưới cây mỗi ngày',
  'BadgesService.grantNightly': 'Trao huy hiệu khách đã đạt (cờ engagement.badges_enabled, không gửi tin)',
  'GroupBuyCron.sweep': 'Đánh dấu nhóm mua chung hết hạn là không thành',
  'GomdonReconcileService.reconcile': 'Đối chiếu Gomdon: chạy lại tin báo, tạo và huỷ vận đơn bị kẹt',
  'GomdonWasteReconcileService.reconcile': 'Đối chiếu vận đơn thu gom rác tận nhà: xếp lại việc tạo vận đơn bị kẹt',
  'pancake.events-reconcile': 'Cứu tin báo từ Pancake bị kẹt',
  'PancakePushReconcileService.reconcile': 'Đẩy lại đơn chưa sang được Pancake',
  'PancakeSyncService.scheduledSync': 'Đồng bộ danh mục Pancake (15 phút một lần)',
  'PancakeSyncService.nightlyFullSync': 'Quét toàn bộ danh mục Pancake mỗi đêm',
  'payments.zalopay-reconcile': 'Đối chiếu thanh toán ZaloPay',
  'payments.zalo-checkout-reconcile': 'Đối chiếu thanh toán Checkout Zalo',
  'payments.zalo-cod-notify': 'Khớp xác nhận đơn COD từ Checkout Zalo',
  'payments.zalo-order-status': 'Báo kết quả đơn COD cho Checkout Zalo',
  'ZaloOaTokenCron.refresh': 'Làm mới khoá kết nối Zalo OA khi sắp hết hạn',
  'zalo-oa.events-reconcile': 'Cứu tin khách nhắn vào Zalo OA bị kẹt',
  'LifecycleService.sendReorderReminders': 'Nhắc khách mua lại',
  'ReorderCycleReminderService.sendDue': 'Nhắc khách mua lại theo chu kỳ từng nhóm hàng (cờ retention.reorder_cycle_enabled)',
  'RefillReminderService.sendDue': 'Nhắc khách đổi sang gói Refill 21 ngày sau khi nhận chai (cờ retention.refill_21d_reminder_enabled)',
  'RefillSwapRewardService.rewardDue': 'Thưởng Điểm Xanh cho khách châm lại bằng gói Refill (cờ loyalty.refill_swap_points_enabled)',
  'RemarketingService.sendCartAbandonReminders': 'Nhắc khách có giỏ hàng bỏ quên',
  'CartRecoveryService.runCartRecovery': 'Hàng đợi nhắc giỏ bỏ quên (chế độ an toàn)',
  'RemarketingService.sendVoucherExpiryReminders': 'Nhắc khách mã giảm giá sắp hết hạn',
  'CouponClaimExpiryService.sendClaimExpiryNotices': 'Nhắc mã đã lưu sắp hết hạn (chỉ trong app)',
  'ViewedPriceNoticeService.sendNotices': 'Báo giá món khách chỉ xem, đang giảm giá (chỉ trong app)',
  'BrandFollowDigestService.sendDigests': 'Bản tin nhãn khách theo dõi: món mới, đang giảm giá (chỉ trong app)',
  'ReviewHelpfulService.reconcile': 'Đối soát số lượt "Hữu ích" của đánh giá (Chủ nhật 03:30; sửa số lệch)',
  'ReviewInviteService.sendReviewInvites': 'Mời khách đánh giá (10 giờ và 19 giờ)',
  'LoyaltyExpiryService.expirePoints': 'Thu hồi điểm đã hết hạn',
  'LoyaltyExpiryService.remindExpiringPoints': 'Nhắc khách điểm sắp hết hạn',
  'LoyaltyCron.recalcTiers': 'Tính lại hạng thành viên',
  'TierDropNoticeService.runDaily': 'Báo trước khi hạ hạng',
  'CampaignAlertService.check': 'Cảnh báo 12.12 vào thông báo admin (cờ admin.campaign_alert_enabled, mặc định tắt)',
  'MssHealthService.poll': 'Dò sức khoẻ MSS (chỉ khi có cờ MSS bật)',
  'MssOrderEventReconcileService.sweep': 'Gửi bù tin đơn MSS bị sót và chạy đường lui ZNS',
  'MssOrderEventReconcileService.reconcile': 'Hỏi MSS kết quả tin đơn đã nhận quá 15 phút',
  'MssOrderMirrorSender.tick': 'Gửi bản sao đơn Tubu sang MSS (cờ mss.order_mirror_enabled, mỗi phút)',
  'MssOrderMirrorReconciler.tick': 'Quét bù bản sao đơn MSS: đơn đổi lúc cờ tắt hoặc mất lần ghi (cờ mss.order_mirror_enabled, 5 phút)',
  'MssCartEventSender.tick': 'Gửi giỏ bỏ quên sang MSS nhắc qua Zalo (cờ mss.cart_abandoned_zalo_enabled), dọn dòng quá 30 ngày',
  'MssCatalogCron.incremental': 'Kéo nội dung MSS theo mốc, 30 phút (chỉ khi cờ bật)',
  'MssCatalogCron.full': 'Kéo toàn bộ nội dung MSS lúc 02:40 (chỉ khi cờ bật)',
  'merchant.sla-reminder': 'Nhắc đối tác các đơn tự giao quá hạn (có báo khách và quản trị)',
  'ops.daily-digest': 'Gửi email bản tin sáng cho chủ shop (8:00, gửi bù tới 10:30 nếu lỗi)',
  'ops.health-alert': 'Kiểm tra sức khoẻ hệ thống và báo động',
  'ops.ledger-drift': 'Đối soát số dư Điểm Xanh và Ví Tubu với sổ cái mỗi đêm (chỉ báo lệch, không tự sửa)',
  'orders.staff-notice-resync': 'Gửi bù tin đơn mới cho quản trị và kho khi đơn chưa có tin (5 phút)',
  'mss.staff-signin-revoke': 'Thu hồi quyền vào MSS của người không còn là quản trị viên (mỗi phút, lỗi thì thử lại)',
  'orders.staff-zalo-notice': 'Báo đơn mới và đơn khách tự huỷ qua Zalo cho người phụ trách (mỗi phút, chỉ khi cờ bật)',
  'orders.waybill-reminder': 'Nhắc quản trị và kho đơn đã xác nhận mà chưa có vận đơn (từ 9:10, mỗi ngày kho mở một tin)',
  'orders.delivered-effects-resync': 'Chạy lại việc sau giao (cộng điểm, khoá hoa hồng, thưởng giới thiệu) cho đơn bị sót',
  'orders.pending-payment-expiry': 'Huỷ đơn quá hạn thanh toán',
  'orders.flash-hold-expiry': 'Huỷ đơn Giờ vàng quá hạn giữ hàng',
  'orders.reversal-effects-resync': 'Chạy lại phần đảo sau huỷ hoặc trả đơn (đảo điểm, thu hồi hoa hồng, lệnh huỷ Pancake) cho đơn bị sót',
  'AttendanceJob.sweep': 'Đóng ca chấm công đã quá giờ hết ca',
  'PayrollJob.nightly': 'Tính lại lương tháng hiện tại lúc 0 giờ 30 mỗi đêm (cả tháng trước trong 3 ngày đầu tháng)',
  'StorefrontReminderService.remindTrendingProducts': 'Nhắc cộng tác viên thêm sản phẩm nổi bật vào gian hàng (9 giờ thứ Hai)',
  'SubscriptionsService.processDue': 'Tạo đơn kỳ cho gói định kỳ đến hạn',
  'SubscriptionBoxesService.processDueBoxes': 'Tạo MỘT đơn nhiều món cho mỗi hộp định kỳ đến hạn (3 giờ sáng; cờ subscriptions.box_enabled)',
  'SubscriptionUpcomingService.nudgeUpcoming': 'Nhắc khách hôm trước kỳ giao gói định kỳ',
  'BridgeHealthCron.everyMinute': 'Kiểm tra cầu nối chat Zalo, báo khi mất kết nối, gửi lại tin chưa chuyển',
  'VouchersService.welcomeVouchers': 'Tặng mã chào mừng cho khách mới chưa có đơn',
  'VouchersService.birthdayVouchers': 'Tặng mã sinh nhật',
  'VouchersService.winbackVouchers': 'Tặng mã cho khách hơn 60 ngày chưa đặt đơn',
  'VouchersService.milestoneVouchers': 'Tặng mã tri ân khi chi tiêu trong tháng đạt mốc',
  'VouchersService.secondOrderVouchers': 'Tặng mã khuyến khích đơn thứ hai',
  'referral.hold-release': 'Cộng thưởng mời bạn đang chờ người mời xác nhận số điện thoại',
  'wallet.referral-notice-reconcile': 'Gửi bù tin báo thưởng giới thiệu bị sót',
  'waste.expiry': 'Đóng yêu cầu đổi rác quá hạn giữ chỗ hoặc lỡ hẹn thu gom',
  'waste.fee-unpaid': 'Đóng phiếu lấy rác tận nhà quá hạn chuyển khoản phí',
  'waste.gift-expiry': 'Huỷ quà đổi rác quá hạn nhận, hoàn điểm và báo khách',
  'waste.pickup-sweep': 'Quét bù yêu cầu thu gom rác còn mở khi đơn đã giao, huỷ hoặc trả',
  'ZnsStuckLogCron.sweepStuckZnsLogs': 'Đóng tin ZNS kẹt chờ gửi hoặc chờ gửi lại quá 1 giờ: ghi nốt tin đã gửi, đánh dấu ca chưa rõ cần đối soát tay',
  'ZnsStuckLogCron.expireStaleRetryingZnsLogs': 'Đóng tin ZNS chờ gửi lại quá 24 giờ thành thất bại, ca đang chờ đối soát tay thì báo Sentry',
};

/** `partnerFailedFirst`: mở từ thẻ "Đơn đối tác đẩy lỗi" ở Hôm nay, danh sách đó đứng đầu để phần sức khoẻ tải sau không đẩy nó khỏi màn hình. */
export function OpsHealthTab({ onOpenOrder, isAdmin = true, partnerFailedFirst = false }: { onOpenOrder?: (code: string) => void; isAdmin?: boolean; partnerFailedFirst?: boolean }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const q = useQuery({ queryKey: OPS_HEALTH_KEY, queryFn: getOpsHealth, refetchInterval: 60_000 });
  const [tab, setTab] = useHealthTab(partnerFailedFirst ? 'don-dang-ket' : null, isAdmin);
  // Ba tab này vẽ từ số liệu sức khoẻ; hai tab còn lại tự tải phần của mình.
  const healthTab = tab === 'ket-noi' || tab === 'viec-tu-chay' || tab === 'don-dang-ket' ? tab : null;
  const refresh = () => {
    void q.refetch();
    for (const queryKey of [['admin', 'partner-b2c-failed-orders'], ['admin-mss-order-events'], ['admin-mss-catalog'], LAUNCH_WATCH_KEY]) {
      void qc.invalidateQueries({ queryKey });
    }
  };
  const done = (text: string) => {
    setMsg({ tone: 'success', text });
    void qc.invalidateQueries({ queryKey: OPS_HEALTH_KEY });
  };
  const fail = (e: unknown) => setMsg({ tone: 'danger', text: actionErrorText(e) });
  const [busy, setBusy] = useState(false);
  const msgRef = useRef<HTMLDivElement>(null);
  // Nút thao tác nằm ở các danh sách phía dưới, thông báo kết quả ở đầu trang: kéo thông báo vào tầm nhìn.
  useEffect(() => {
    if (msg) msgRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [msg]);
  const act: Act = (run, ok) => {
    setBusy(true);
    setMsg(null);
    run()
      .then((r) => done((r as { message?: string } | null)?.message ?? ok))
      .catch(fail)
      .finally(() => setBusy(false));
  };
  /** "Đẩy lại đơn tạm lỗi": một đơn thì đẩy ngay (một chạm), nhiều đơn thì hỏi trước. API tự chặn đơn không đủ điều kiện và nói lý do. */
  const askRetryPush = async (orders: OpsStuckOrder[]) => {
    if (orders.length === 0) return;
    if (orders.length > 1) {
      const ok = await confirm({
        title: `Đẩy lại ${orders.length} đơn tạm lỗi?`,
        message:
          'Chỉ đơn Pancake tạm lỗi, chưa quá hạn tự đẩy. Hệ thống tra mã đơn trên Pancake trước khi tạo nên không tạo trùng đơn kho; đơn không đủ điều kiện được bỏ qua kèm lý do.',
        confirmLabel: 'Đẩy lại',
      });
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    retryStuckPancakePushes(orders.map((o) => o.id))
      .then((r) => {
        // Có đơn bị từ chối thì không báo xanh: vàng khi còn đơn được xếp lệnh, đỏ khi không đơn nào.
        setMsg({ tone: r.skipped === 0 ? 'success' : r.queued > 0 ? 'warning' : 'danger', text: r.message });
        void qc.invalidateQueries({ queryKey: OPS_HEALTH_KEY });
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const askDismiss = async (e: OpsWebhookEvent) => {
    const ok = await confirm({
      title: 'Đánh dấu tin báo đã xử lý?',
      message: isStaleStockEvent(e)
        ? 'Chỉ bấm sau khi đã chạy Đồng bộ danh mục Pancake để tồn kho lấy số mới. Sự kiện sẽ không còn tính vào báo động và không được chạy lại tự động.'
        : `Chỉ bấm khi đã sửa tay đơn ${e.orderRef ?? 'liên quan'} cho đúng trạng thái. Sự kiện sẽ không còn tính vào báo động và không được chạy lại tự động.`,
      confirmLabel: 'Đã xử lý',
    });
    if (ok) act(() => dismissOpsWebhookEvent(e.source, e.id), 'Đã đánh dấu đã xử lý.');
  };
  const askCloseAlert = async (id: string, orderCode: string) => {
    const ok = await confirm({
      title: 'Đóng báo động Gomdon?',
      message: `Đơn ${orderCode} sẽ rời hàng đợi "Cần xử lý thu gom" nếu không còn báo động nào khác. Chỉ đóng khi đã xử lý xong.`,
      confirmLabel: 'Đóng báo động',
    });
    if (ok) act(() => resolveGomdonAlert(id), 'Đã đóng báo động.');
  };
  const sync = useMutation({
    mutationFn: (withStock: boolean) => runPancakeSync(withStock),
    onSuccess: (r) => done(`Đã đồng bộ ${r.synced} sản phẩm từ Pancake${r.stockOverwritten ? ' (đã ghi đè tồn kho)' : ''}.`),
    onError: fail,
  });
  const recompute = useMutation({
    mutationFn: recomputeSoldCounts,
    onSuccess: (r) => done(recomputeSoldMessage(r)),
    onError: fail,
  });

  const askSync = async (withStock: boolean) => {
    const ok = await confirm(
      withStock
        ? {
            title: 'Đồng bộ và ghi đè tồn kho?',
            message:
              'Tồn kho mọi sản phẩm sẽ lấy đúng số của Pancake và xoá phần đang giữ chỗ cho đơn chưa lên kho. Chỉ dùng khi tồn kho trên Tubu đã lệch thật.',
            confirmLabel: 'Ghi đè tồn kho',
            tone: 'danger',
          }
        : {
            title: 'Đồng bộ danh mục Pancake ngay?',
            message: 'Lấy lại toàn bộ sản phẩm từ Pancake (tên, giá, biến thể). Tồn kho cập nhật theo chênh lệch như lượt tự động.',
            confirmLabel: 'Đồng bộ',
          },
    );
    if (ok) sync.mutate(withStock);
  };
  const askRecompute = async () => {
    if (await confirm({ title: 'Tính lại số đã bán?', message: 'Đếm lại "đã bán" của mọi sản phẩm từ đơn đã giao.', confirmLabel: 'Tính lại' })) {
      recompute.mutate();
    }
  };

  return (
    <div className="space-y-4">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-stone-900">Sức khoẻ hệ thống</h2>
        <button type="button" onClick={refresh} className={`${BTN_SECONDARY} inline-flex items-center gap-1.5`}>
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Làm mới
        </button>
      </div>
      <div data-health-tabs>
        <SegmentedTabs
          items={HEALTH_TABS.filter((t) => isAdmin || !t.adminOnly).map(({ key, label }) => ({ key, label }))}
          value={tab}
          onChange={(key) => setTab(key as HealthTab)}
          scroll
          label="Mục Sức khoẻ hệ thống"
        />
      </div>
      {(tab === 'can-xem' || healthTab) && (
        <>
          {q.isLoading && <p className="text-sm text-stone-500">Đang kiểm tra…</p>}
          {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được tình trạng hệ thống.</LoadError>}
        </>
      )}
      {msg && (
        <div ref={msgRef}>
          <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>
            {msg.text}
          </Notice>
        </div>
      )}
      {tab === 'can-xem' && (
        <HealthOverview
          h={q.data}
          isAdmin={isAdmin}
          stale={q.isError}
          failingCrons={q.data ? failingCronJobs(q.data) : []}
          cronTitle={cronTitle}
          cronOutcome={cronOutcomeLabel}
          onGo={setTab}
        />
      )}
      {tab === 'gian-lan' && <FraudSection />}
      {tab === 'ket-noi' && isAdmin && <WebhookRejectNotices />}
      {tab === 'don-dang-ket' && isAdmin && <PartnerB2cFailedOrdersCard focus={partnerFailedFirst} />}
      {q.data && healthTab && (
        <HealthBody
          section={healthTab}
          h={q.data}
          onOpenOrder={onOpenOrder}
          canTestEmail={isAdmin}
          busy={busy}
          onRetry={(e) => act(() => retryOpsWebhookEvent(e.source, e.id), 'Đã đưa sự kiện vào hàng đợi xử lý lại.')}
          onDismiss={(e) => void askDismiss(e)}
          onCloseAlert={(id, code) => void askCloseAlert(id, code)}
          onRetryPush={(orders) => void askRetryPush(orders)}
        />
      )}

      {tab === 'ket-noi' && (
        <>
          <MssConnectionCard />
          {isAdmin && <MssOrderEventsCard />}
          {isAdmin && <MssCatalogCard />}
          <section aria-label="Công cụ vận hành" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
            <h3 className="font-display text-sm font-semibold text-stone-900">Công cụ vận hành</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={sync.isPending} onClick={() => void askSync(false)} className={BTN_SECONDARY}>
                {sync.isPending ? 'Đang đồng bộ…' : 'Đồng bộ danh mục Pancake'}
              </button>
              <button type="button" disabled={sync.isPending} onClick={() => void askSync(true)} className={BTN_DANGER_OUTLINE}>
                Đồng bộ + ghi đè tồn kho
              </button>
              <button type="button" disabled={recompute.isPending} onClick={() => void askRecompute()} className={BTN_SECONDARY}>
                {recompute.isPending ? 'Đang tính…' : 'Tính lại số đã bán'}
              </button>
            </div>
          </section>
          {isAdmin && <SoldExternalPanel />}
        </>
      )}

      {tab === 'toc-do' && (
        <>
          <ClientVitalsCard />
          <ScreenViewsCard />
        </>
      )}

      {tab === 'mo-ban' && (
        <>
          <CockpitBoard />
          <PilotOrdersPanel />
        </>
      )}
    </div>
  );
}

const EMAIL_STATE_LABELS = { DISABLED: 'Chưa bật', READY: 'Đang bật', MISCONFIGURED: 'Cấu hình chưa đủ' } as const;

const TEST_EMAIL_THROTTLED = 'Đã bấm gửi thử quá nhiều lần. Chờ khoảng một phút rồi thử lại.';
const TEST_EMAIL_FAILED = 'Gửi email thử không thành công';

type TestOutcome = { ok: boolean; text: string; smtpCause?: string };

/**
 * API trả lỗi SMTP của lần gửi thử dạng "Gửi email thử lỗi — <lời chỉ> Chi tiết: <lỗi gốc>" hoặc "Gửi email thử lỗi: <lỗi gốc>".
 * Cả lời chỉ lẫn lỗi gốc đã nằm trên thẻ (từ trạng thái vừa ghi), nên thông báo không chép lại; chỉ giữ nguyên nhân đã dịch
 * để dùng khi thẻ không tải lại được.
 */
function describeTestFailure(e: unknown): TestOutcome {
  if (e instanceof ApiError && e.status === 429) return { ok: false, text: TEST_EMAIL_THROTTLED };
  if (!(e instanceof Error)) return { ok: false, text: 'Gửi email thử lỗi.' };
  const withHint = /^Gửi email thử lỗi — (.+?) Chi tiết: (.+)$/s.exec(e.message);
  const plain = /^Gửi email thử lỗi: (.+)$/s.exec(e.message);
  if (withHint) return { ok: false, text: TEST_EMAIL_FAILED, smtpCause: smtpErrorSummary({ hint: withHint[1], raw: withHint[2] }) };
  if (plain) return { ok: false, text: TEST_EMAIL_FAILED, smtpCause: smtpErrorSummary({ raw: plain[1] }) };
  return { ok: false, text: actionErrorText(e) };
}

/**
 * Email là kênh thứ hai của báo động vận hành; lỗi SMTP không thành "sự cố" mới nên chỉ lộ ra ở thẻ này. Nút "Gửi email thử"
 * (ADMIN, như endpoint) chỉ có khi kênh đang bật: chưa bật hay cấu hình dở dang thì chưa có gì để thử, thẻ đã nêu cần đặt gì.
 * Lỗi hiện đúng một lần ở thẻ (câu tiếng Việt + chi tiết kỹ thuật thu gọn); sau mỗi lần gửi thử thẻ tải lại trạng thái trước khi
 * hiện thông báo, nên không còn lời chỉ của lỗi cũ nằm cạnh kết quả mới.
 */
function EmailChannelCard({ email, canTest }: { email: OpsEmailChannel; canTest: boolean }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const failing = newer(email.lastErrorAt, email.lastOkAt);

  /** Tải lại sức khoẻ; trả kênh email mới, hoặc null nếu không tải được (thẻ còn giữ dữ liệu cũ). */
  const reload = async (): Promise<OpsEmailChannel | null> => {
    try {
      await qc.refetchQueries({ queryKey: OPS_HEALTH_KEY }, { throwOnError: true });
      return qc.getQueryData<OpsHealth>(OPS_HEALTH_KEY)?.alertChannels?.email ?? null;
    } catch {
      return null;
    }
  };

  const askTest = async () => {
    if (sendingRef.current) return;
    const ok = await confirm({
      title: 'Gửi email thử?',
      message: `Hệ thống sẽ gửi một email thử tới ${email.recipients} địa chỉ nhận báo động. Không ảnh hưởng báo động thật. Sau khi gửi, kiểm tra hộp thư (cả thư rác).`,
      confirmLabel: 'Gửi email thử',
    });
    if (!ok || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setResult(null);
    let outcome: TestOutcome;
    try {
      const r = await sendOpsTestEmail();
      outcome = { ok: true, text: r.message || 'Đã gửi email thử.' };
    } catch (e) {
      outcome = describeTestFailure(e);
    }
    const fresh = await reload();
    const shownOnCard = !!fresh && newer(fresh.lastErrorAt, fresh.lastOkAt);
    sendingRef.current = false;
    setSending(false);
    if (outcome.smtpCause) {
      setResult({ ok: false, text: shownOnCard ? `${outcome.text}. Nguyên nhân ở dòng lỗi phía trên.` : `${outcome.text}: ${outcome.smtpCause}` });
    } else {
      setResult({ ok: outcome.ok, text: outcome.text });
    }
  };

  return (
    <Card
      title="Báo động qua email"
      after={
        <div className="mt-1 space-y-1">
          {email.state === 'DISABLED' && (
            <p className="text-xs text-stone-500">Muốn nhận báo động qua email, nhờ người quản trị máy chủ đặt OPS_ALERT_EMAIL_TO, SMTP_HOST và SMTP_FROM.</p>
          )}
          {email.issues.map((issue) => (
            <p key={issue} className="break-words text-xs text-danger-fg">
              {issue}
            </p>
          ))}
          {failing && (
            <div className="space-y-0.5">
              <p className="break-words text-xs font-medium text-danger-fg">
                {smtpErrorSummary({ kind: email.lastErrorKind, hint: email.lastErrorHint, raw: email.lastError })}
              </p>
              {email.lastError && (
                <details className="text-xs text-stone-600">
                  <summary className="flex min-h-[44px] cursor-pointer items-center hover:underline sm:min-h-0">Chi tiết kỹ thuật</summary>
                  <p className="break-words pb-1 font-mono text-stone-600">{email.lastError}</p>
                </details>
              )}
            </div>
          )}
          {canTest && email.state === 'READY' && (
            <div className="pt-1">
              <button type="button" disabled={sending} aria-busy={sending} onClick={() => void askTest()} className={BTN_XS_SECONDARY}>
                {sending ? 'Đang gửi…' : 'Gửi email thử'}
              </button>
            </div>
          )}
          {result && (
            <Notice tone={result.ok ? 'success' : 'danger'} role={result.ok ? 'status' : 'alert'}>
              {result.text}
            </Notice>
          )}
          {dialog}
        </div>
      }
    >
      <Row label="Trạng thái" value={EMAIL_STATE_LABELS[email.state]} warn={email.state === 'MISCONFIGURED'} />
      {email.state === 'READY' && <Row label="Người nhận" value={`${email.recipients} địa chỉ`} />}
      {email.state === 'READY' && (
        <Row
          label="Lần gửi gần nhất"
          value={failing ? `Lỗi ${ago(email.lastErrorAt)}` : email.lastOkAt ? `OK ${ago(email.lastOkAt)}` : 'chưa gửi'}
          warn={failing}
        />
      )}
    </Card>
  );
}

const WEBHOOK_STATE_LABELS = { DISABLED: 'Chưa bật', READY: 'Đang bật' } as const;

/** Câu tiếng Việt cho lần gửi webhook lỗi gần nhất; chuỗi gốc (HTTP 410, lỗi mạng) chỉ nằm ở "Chi tiết kỹ thuật". */
function webhookErrorSummary(w: OpsWebhookChannel): string {
  const hint = w.lastErrorHint?.trim();
  if (hint) return hint;
  if (w.lastErrorKind === 'PERMANENT') return 'Hook báo động bị từ chối hẳn. Kiểm tra OPS_ALERT_WEBHOOK_URL.';
  return 'Hook báo động tạm thời chưa nhận được. Hệ thống tự gửi lại ở lượt kiểm sau (5 phút).';
}

/**
 * Webhook là kênh báo động ngoài thứ hai (Slack/Zalo): hook bị thu hồi (410) chỉ ghi log máy chủ nên thẻ này là chỗ duy nhất admin
 * biết báo động bên ngoài đã mất. Cùng luật "lỗi mới hơn lần gửi được" như thẻ email.
 */
function WebhookChannelCard({ webhook }: { webhook: OpsWebhookChannel }) {
  const failing = newer(webhook.lastErrorAt, webhook.lastOkAt);
  return (
    <Card
      title="Báo động tự động"
      after={
        <div className="mt-1 space-y-1">
          {webhook.state === 'DISABLED' && (
            <p className="text-xs text-stone-500">Chưa nối kênh nhận báo động (Slack hoặc Zalo). Nhờ người cài đặt hệ thống nối giúp để nhận báo khi hệ thống gặp sự cố.</p>
          )}
          {failing && (
            <div className="space-y-0.5">
              <p className="break-words text-xs font-medium text-danger-fg">{webhookErrorSummary(webhook)}</p>
              {webhook.lastError && (
                <details className="text-xs text-stone-600">
                  <summary className="flex min-h-[44px] cursor-pointer items-center hover:underline sm:min-h-0">Chi tiết kỹ thuật</summary>
                  <p className="break-words pb-1 font-mono text-stone-600">{webhook.lastError}</p>
                </details>
              )}
            </div>
          )}
        </div>
      }
    >
      <Row label="Trạng thái" value={WEBHOOK_STATE_LABELS[webhook.state]} />
      {webhook.state === 'READY' && (
        <Row
          label="Lần gửi gần nhất"
          value={failing ? `Lỗi ${ago(webhook.lastErrorAt)}` : webhook.lastOkAt ? `OK ${ago(webhook.lastOkAt)}` : 'chưa gửi'}
          warn={failing}
        />
      )}
    </Card>
  );
}

function ListSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h3 className="font-display text-sm font-semibold text-stone-900">{title}</h3>
      <ul className="mt-2 divide-y divide-stone-100 text-sm">{children}</ul>
    </section>
  );
}

function HealthBody({
  section,
  h,
  onOpenOrder,
  canTestEmail,
  busy,
  onRetry,
  onDismiss,
  onCloseAlert,
  onRetryPush,
}: {
  section: 'ket-noi' | 'viec-tu-chay' | 'don-dang-ket';
  h: OpsHealth;
  onOpenOrder?: (code: string) => void;
  canTestEmail: boolean;
  busy: boolean;
  onRetry: (e: OpsWebhookEvent) => void;
  onDismiss: (e: OpsWebhookEvent) => void;
  onCloseAlert: (id: string, orderCode: string) => void;
  onRetryPush: (orders: OpsStuckOrder[]) => void;
}) {
  const t = h.thresholds;
  const events = [...h.pancake.failedEvents, ...h.gomdon.failedEvents];
  const eventsTotal = h.pancake.webhookFailedOpen + h.pancake.webhookStuck + h.gomdon.webhookFailedOpen;
  const openOrder = (code: string) =>
    onOpenOrder ? (
      <button type="button" onClick={() => onOpenOrder(code)} className={OPEN_ORDER_BTN}>
        Mở đơn →
      </button>
    ) : null;
  const gomdonLoginError = newer(h.gomdon.connection?.lastErrorAt, h.gomdon.connection?.lastOkAt);
  const znsProblem = h.problems.some((p) => p.key === 'zns.failed');
  const retryable = h.pancake.stuckOrders.filter((o) => o.bulkRetry === true);
  const staleShown = h.orders?.deliveredEffectsOrders.filter((o) => o.stale === true).length ?? 0;
  const noOrderWork =
    events.length === 0 &&
    h.pancake.attentionOrders.length === 0 &&
    h.gomdon.alerts.length === 0 &&
    h.gomdon.backlogOrders.length === 0 &&
    (h.orders?.deliveredEffectsOrders.length ?? 0) === 0 &&
    h.pancake.stuckOrders.length === 0;
  const needFix = (h.pancake.pushErrors?.data ?? 0) + (h.pancake.pushErrors?.rejected ?? 0);
  const erp = useQuery({ queryKey: ['admin', 'partner-b2c-failed-orders'], queryFn: getPartnerB2cFailedOrders, enabled: section === 'don-dang-ket' });
  const erpRejected = erp.data?.orders?.length ?? 0;
  return (
    <>
      {section === 'don-dang-ket' && needFix > 0 && (
        <p className="text-sm text-stone-700">
          {needFix} đơn cần sửa mới đẩy được lên Pancake.{' '}
          <a href="/admin?tab=orders&pancake=unsynced" className="inline-flex min-h-[44px] items-center font-medium underline">
            Mở đơn chưa lên Pancake
          </a>
        </p>
      )}
      {section === 'don-dang-ket' && noOrderWork && needFix === 0 && erp.isSuccess && erpRejected === 0 && <p className="text-sm text-stone-600">Không có đơn hay tin báo nào đang kẹt.</p>}
      {section === 'ket-noi' && (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card
          title="Pancake"
          after={h.pancake.catalog.lastError && <p className="mt-1 break-words text-xs text-stone-500">Lỗi gần nhất: {h.pancake.catalog.lastError}</p>}
        >
          <Row label="Cấu hình" value={h.pancake.configured ? 'Đã cấu hình' : 'Chưa cấu hình'} warn={!h.pancake.configured} />
          <Row label="Đẩy đơn thành công gần nhất" value={ago(h.pancake.lastPushOkAt)} />
          <Row label="Nhận tin báo gần nhất" value={ago(h.pancake.lastWebhookAt)} />
          <Row label="Xử lý tin báo gần nhất" value={ago(h.pancake.lastWebhookProcessedAt)} />
          <Row label="Tin báo lỗi chưa xử lý" value={h.pancake.webhookFailedOpen} warn={h.pancake.webhookFailedOpen > 0} />
          <Row label="Tin báo kẹt chưa xử lý" value={h.pancake.webhookStuck} warn={h.pancake.webhookStuck > 0} />
          <Row label="Đơn chưa lên Pancake" value={h.pancake.unsynced} />
          {h.pancake.pushErrors && (
            <>
              <Row label="Chờ đẩy, Pancake tạm lỗi (tự thử lại)" value={h.pancake.pushErrors.transient} />
              <Row label="Lỗi vĩnh viễn: thiếu dữ liệu hoặc Pancake từ chối (cần sửa đơn)" value={h.pancake.pushErrors.data + h.pancake.pushErrors.rejected} warn={h.pancake.pushErrors.data + h.pancake.pushErrors.rejected > 0} />
              <Row label="Lỗi khoá API Pancake (báo kỹ thuật)" value={h.pancake.pushErrors.config} warn={h.pancake.pushErrors.config > 0} />
              <Row label="Chờ thử lại sau khi khoá đã đẩy được đơn khác" value={h.pancake.pushErrors.configRecheck ?? 0} />
            </>
          )}
          <Row label={`Đơn kẹt quá ${t.unsyncedMinutes} phút`} value={h.pancake.stuck} warn={h.pancake.stuck >= t.stuckOrders} />
          <Row label="Đơn cần xử lý theo Pancake" value={h.pancake.attention} warn={h.pancake.attention > 0} />
          <Row
            label="Đồng bộ danh mục"
            value={
              h.pancake.catalog.lastErrorAt && (!h.pancake.catalog.lastOkAt || h.pancake.catalog.lastErrorAt > h.pancake.catalog.lastOkAt)
                ? `Lỗi ${ago(h.pancake.catalog.lastErrorAt)}`
                : `OK ${ago(h.pancake.catalog.lastOkAt)}${h.pancake.catalog.detail?.count !== undefined ? ` · ${h.pancake.catalog.detail.count} SP` : ''}`
            }
            warn={!!h.pancake.catalog.lastErrorAt && (!h.pancake.catalog.lastOkAt || h.pancake.catalog.lastErrorAt > h.pancake.catalog.lastOkAt)}
          />
        </Card>
        <Card
          title="Gomdon (thu kèm rác)"
          after={h.gomdon.connection?.lastError && <p className="mt-1 break-words text-xs text-stone-500">Lỗi gần nhất: {h.gomdon.connection.lastError}</p>}
        >
          <Row label="Cấu hình" value={h.gomdon.configured ? 'Đã cấu hình' : 'Chưa cấu hình'} />
          <Row
            label="Kết nối Gomdon"
            value={
              h.gomdon.credentialsRejected
                ? 'Bị từ chối đăng nhập'
                : gomdonLoginError
                  ? `Lỗi ${ago(h.gomdon.connection?.lastErrorAt ?? null)}`
                  : h.gomdon.connection?.lastOkAt
                    ? `OK ${ago(h.gomdon.connection.lastOkAt)}`
                    : 'chưa gọi'
            }
            warn={h.gomdon.credentialsRejected || gomdonLoginError}
          />
          <Row label="Nhận tin báo gần nhất" value={ago(h.gomdon.lastWebhookAt)} />
          <Row label="Tin báo lỗi chưa xử lý" value={h.gomdon.webhookFailedOpen} warn={h.gomdon.webhookFailedOpen > 0} />
          <Row label={`Đơn thu gom chờ vận đơn quá ${t.gomdonBacklogMinutes} phút`} value={h.gomdon.backlog} warn={h.gomdon.backlog > 0} />
          <Row label="Báo động chưa đóng" value={h.gomdon.openAlerts} warn={h.gomdon.openAlerts > 0} />
          <Row label="Đơn cần xử lý thu gom" value={h.gomdon.attention} warn={h.gomdon.attention > 0} />
        </Card>
        {h.zns && (
          <Card
            title="Tin ZNS"
            after={h.zns.topError && <p className="mt-1 break-words text-xs text-stone-500">Lỗi gặp nhiều nhất: {h.zns.topError}</p>}
          >
            <Row label="Tin gửi hỏng trong 24 giờ" value={h.zns.failed24h} warn={znsProblem} />
          </Card>
        )}
        {h.alertChannels?.email && <EmailChannelCard email={h.alertChannels.email} canTest={canTestEmail} />}
        {h.alertChannels?.webhook && <WebhookChannelCard webhook={h.alertChannels.webhook} />}
      </div>
      )}

      {section === 'viec-tu-chay' && (
      <>
      <section aria-label="Hàng đợi" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
        <h3 className="font-display text-sm font-semibold text-stone-900">Hàng đợi xử lý nền</h3>
        {!h.queues.ok ? (
          <p className="mt-2 text-sm text-danger-fg">Không đọc được hàng đợi: {h.queues.error}</p>
        ) : (
          <ScrollRegion label="Bảng hàng đợi" className="mt-2">
            <table className="w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Hàng đợi</th>
                  <th className="px-3 py-2 font-medium">Chờ</th>
                  <th className="px-3 py-2 font-medium">Đang chạy</th>
                  <th className="px-3 py-2 font-medium">Hẹn lại</th>
                  <th className="px-3 py-2 font-medium">Lỗi 1 giờ</th>
                  <th className="px-3 py-2 font-medium">Lỗi đang giữ</th>
                </tr>
              </thead>
              <tbody>
                {h.queues.items.map((r) => (
                  <tr key={r.name} className="border-t border-stone-100">
                    <td className="px-3 py-2">{QUEUE_LABELS[r.name] ?? r.name}</td>
                    <td className="px-3 py-2">{r.waiting}</td>
                    <td className="px-3 py-2">{r.active}</td>
                    <td className="px-3 py-2">{r.delayed}</td>
                    <td className={`px-3 py-2 ${r.failedLastHour >= t.queueFailed1h ? 'font-semibold text-danger-fg' : ''}`}>{r.failedLastHour}</td>
                    <td className="px-3 py-2 text-stone-500">{r.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {h.cronJobs && h.cronJobs.length > 0 && (
        <section aria-label="Tác vụ nền" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <h3 className="font-display text-sm font-semibold text-stone-900">Việc tự chạy nền</h3>
          <ul aria-label="Việc tự chạy nền (khổ hẹp)" data-testid="cron-cards" className="mt-2 divide-y divide-stone-100 text-sm sm:hidden">
            {[...h.cronJobs]
              .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures || a.job.localeCompare(b.job))
              .map((j) => (
                <li key={j.job} className="py-2">
                  <b className="block text-stone-900">{cronTitle(j.job)}</b>
                  <span className={`block text-xs ${j.lastOutcome === 'ERRORS' || j.lastOutcome === 'THREW' ? 'text-danger-fg' : 'text-stone-600'}`}>{cronOutcomeLabel(j)}</span>
                  {j.lastError && (
                    <span className={`block break-words text-xs ${j.consecutiveFailures > 0 ? 'text-danger-fg' : 'text-stone-500'}`}>
                      {formatDateTime(j.lastErrorAt ?? j.lastFinishedAt)} · {j.lastError}
                    </span>
                  )}
                </li>
              ))}
          </ul>
          <ScrollRegion label="Bảng tác vụ nền" className="mt-2 max-sm:hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Tác vụ</th>
                  <th className="px-3 py-2 font-medium">Kết quả gần nhất</th>
                  <th className="px-3 py-2 font-medium">Lần chạy gần nhất</th>
                  <th className="px-3 py-2 font-medium">Thành công gần nhất</th>
                  <th className="px-3 py-2 font-medium">Lỗi gần nhất</th>
                  <th className="px-3 py-2 font-medium">Lỗi liên tiếp</th>
                </tr>
              </thead>
              <tbody>
                {[...h.cronJobs]
                  .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures || a.job.localeCompare(b.job))
                  .map((j) => (
                    <tr key={j.job} className="border-t border-stone-100 align-top">
                      <td className="px-3 py-2 font-medium text-stone-900">
                        {CRON_JOB_LABELS[j.job] ? (
                          <>
                            {CRON_JOB_LABELS[j.job]}
                            <span className="block break-all font-mono text-[11px] font-normal text-stone-500">{j.job}</span>
                          </>
                        ) : (
                          <span className="break-all">{j.job}</span>
                        )}
                      </td>
                      <td className={`px-3 py-2 ${j.lastOutcome === 'ERRORS' || j.lastOutcome === 'THREW' ? 'text-danger-fg' : 'text-stone-600'}`}>{cronOutcomeLabel(j)}</td>
                      <td className="px-3 py-2 text-xs text-stone-500">
                        {j.lastOutcome === 'SKIPPED' ? (
                          <span className="block">Bỏ qua lúc {formatDateTime(j.lastFinishedAt)}</span>
                        ) : (
                          <>
                            <span className="block">Bắt đầu {formatDateTime(j.lastStartedAt)}</span>
                            <span className="block">Xong {formatDateTime(j.lastFinishedAt)}</span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2">{ago(j.lastSuccessAt)}</td>
                      <td className="px-3 py-2">
                        {j.lastError ? (
                          <>
                            <span className="block text-xs text-stone-500">{formatDateTime(j.lastErrorAt ?? j.lastFinishedAt)}</span>
                            <span className={`block break-words text-xs ${j.consecutiveFailures > 0 ? 'text-danger-fg' : 'text-stone-500'}`}>{j.lastError}</span>
                          </>
                        ) : (
                          <span className="text-stone-500">chưa có</span>
                        )}
                      </td>
                      <td className={`px-3 py-2 ${j.consecutiveFailures > 0 ? 'font-semibold text-danger-fg' : 'text-stone-500'}`}>{j.consecutiveFailures}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </ScrollRegion>
        </section>
      )}
      </>
      )}

      {section === 'don-dang-ket' && (
      <>
      {events.length > 0 && (
        <ListSection title="Tin báo lỗi cần xử lý">
          {events.map((e) => (
            <li key={`${e.source}-${e.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="text-xs font-medium text-stone-500">{e.source === 'pancake' ? 'Pancake' : 'Gomdon'} · </span>
                <b className="text-stone-900">{e.orderRef ?? 'Không rõ đơn'}</b>
                <span className="text-xs text-stone-500">
                  {' '}
                  · {e.eventType} · {e.status === 'FAILED' ? 'lỗi' : 'kẹt chưa xử lý'} · {e.attempts} lần thử · nhận {formatDateTime(e.receivedAt)}
                </span>
                {e.error && <span className="block break-words text-xs text-danger-fg">{e.error}</span>}
                {isStaleStockEvent(e) && (
                  <span className="block text-xs text-stone-500">
                    Tồn kho cũ không chạy lại được — chạy Đồng bộ danh mục Pancake rồi bấm Đã xử lý.
                  </span>
                )}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {!isStaleStockEvent(e) && (
                  <button type="button" disabled={busy} onClick={() => onRetry(e)} className={BTN_XS_SECONDARY}>
                    Chạy lại
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => onDismiss(e)} className={BTN_XS_SECONDARY}>
                  Đã xử lý
                </button>
                {e.orderRef && !e.orderRef.startsWith('#') && openOrder(e.orderRef)}
              </span>
            </li>
          ))}
          <li className="py-2 text-xs text-stone-500">
            Tổng {eventsTotal} sự kiện. Chạy lại khi đã sửa nguyên nhân; Đã xử lý khi đã chỉnh tay đơn cho đúng trạng thái.
          </li>
        </ListSection>
      )}

      {h.pancake.attentionOrders.length > 0 && (
        <ListSection title="Đơn cần xử lý tay trên Pancake">
          {h.pancake.attentionOrders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <b className="text-stone-900">{o.code}</b>
                {o.pancakeAttentionAt && <span className="text-xs text-stone-500"> · từ {formatDateTime(o.pancakeAttentionAt)}</span>}
                {o.pancakeAttention && <span className="block break-words text-xs text-danger-fg">{o.pancakeAttention}</span>}
              </span>
              {openOrder(o.code)}
            </li>
          ))}
          {h.pancake.attention > h.pancake.attentionOrders.length && (
            <li className="py-2 text-xs text-stone-500">Còn {h.pancake.attention - h.pancake.attentionOrders.length} đơn khác ở bộ lọc “Cần xử lý Pancake”.</li>
          )}
        </ListSection>
      )}

      {h.gomdon.alerts.length > 0 && (
        <ListSection title="Báo động Gomdon chưa đóng">
          {h.gomdon.alerts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <b className="text-stone-900">{a.orderCode}</b>
                <span className="text-xs text-stone-500"> · {formatDateTime(a.createdAt)}</span>
                <span className="block break-words text-xs text-danger-fg">{a.message}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy} onClick={() => onCloseAlert(a.id, a.orderCode)} className={BTN_XS_SECONDARY}>
                  Đóng báo động
                </button>
                {openOrder(a.orderCode)}
              </span>
            </li>
          ))}
        </ListSection>
      )}

      {h.gomdon.backlogOrders.length > 0 && (
        <ListSection title="Đơn thu gom chờ vận đơn Gomdon">
          {h.gomdon.backlogOrders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <b className="text-stone-900">{o.code}</b>
                <span className="text-xs text-stone-500">
                  {' '}
                  · đặt {formatDateTime(o.createdAt)} · {o.gomdonStatus === 'CREATING' ? 'đang tạo vận đơn' : 'chưa tạo được vận đơn'}
                </span>
              </span>
              {openOrder(o.code)}
            </li>
          ))}
          <li className="py-2 text-xs text-stone-500">
            Hệ thống tự thử lại; quá 60 phút đơn được đẩy sang kho kèm ghi chú tạo vận đơn tay. Kiểm kết nối Gomdon ở tab Kết nối.
          </li>
        </ListSection>
      )}

      {h.orders && h.orders.deliveredEffectsOrders.length > 0 && (
        <ListSection title={`Đơn đã giao chưa xong việc sau giao (${h.orders.deliveredEffectsPending})`}>
          {h.orders.deliveredEffectsOrders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-delivered-effects={o.code} data-stale={o.stale ? 'true' : undefined}>
              <span className="min-w-0">
                <b className="text-stone-900">{o.code}</b>
                {o.deliveredAt && <span className="text-xs text-stone-500"> · giao {formatDateTime(o.deliveredAt)}</span>}
                {o.stale && (
                  <span className="ml-1.5 inline-block align-middle">
                    <ToneBadge tone="warning">Không tự chạy lại</ToneBadge>
                  </span>
                )}
              </span>
              {openOrder(o.code)}
            </li>
          ))}
          <li className="py-2 text-xs text-stone-500" data-delivered-effects-hint>
            Mở đơn rồi bấm “Chạy lại việc sau giao” (chỉ ADMIN).
            {h.orders.deliveredEffectsStale > 0
              ? ` ${h.orders.deliveredEffectsStale} đơn giao quá cửa sổ cron không tự chạy lại${h.orders.deliveredEffectsStale > staleShown ? ` (hiện ${staleShown} cũ nhất)` : ''}: mở từng đơn có nhãn “Không tự chạy lại”.`
              : ' Đơn còn trong cửa sổ cron được hệ thống tự chạy lại.'}
          </li>
        </ListSection>
      )}

      {h.pancake.stuckOrders.length > 0 && (
        <section aria-label="Đơn kẹt" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-stone-900">
              Đơn kẹt chưa lên Pancake ({h.pancake.stuck}
              {h.pancake.stuck > h.pancake.stuckOrders.length ? `, hiện ${h.pancake.stuckOrders.length} cũ nhất` : ''})
            </h3>
            {retryable.length > 1 && (
              <button type="button" disabled={busy} onClick={() => onRetryPush(retryable)} className={`${BTN_XS_SECONDARY} inline-flex items-center gap-1`} data-retry-all>
                <RefreshCw aria-hidden="true" className="h-3 w-3" />
                Đẩy lại {retryable.length} đơn tạm lỗi
              </button>
            )}
          </div>
          <ul className="mt-2 divide-y divide-stone-100 text-sm">
            {h.pancake.stuckOrders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <b className="text-stone-900">{o.code}</b>
                  <span className="text-xs text-stone-500"> · đặt {formatDateTime(o.createdAt)} · {PUSH_STATUS_LABELS[o.pancakePushStatus ?? ''] ?? o.pancakePushStatus ?? 'chưa đẩy'} · {o.pancakePushAttempts} lần thử</span>
                  {stuckHint(o) && <span className="block text-xs font-medium text-stone-700">{stuckHint(o)}</span>}
                  {o.pancakeSyncError && <span className="block break-words text-xs text-danger-fg">{o.pancakeSyncError}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  {o.bulkRetry === true && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRetryPush([o])}
                      className={BTN_XS_SECONDARY}
                      aria-label={`Đẩy lại đơn ${o.code} sang Pancake`}
                      data-retry-one={o.code}
                    >
                      Đẩy lại
                    </button>
                  )}
                  {openOrder(o.code)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      </>
      )}
    </>
  );
}
