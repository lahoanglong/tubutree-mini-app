import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { safeErrorText, describeRejection } from '../../common/prisma-log-safe';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { Env } from '../../config/env.validation';
import { CRON_TZ } from '../../common/cron-tz';
import { formatVnDateTime } from '../../common/vn-time';
import { notifyAdmins } from '../../common/notify-admins';
import { OPS_NOTICE_MAX, OPS_WHERE, opsAlertLine } from './ops-alert-line';
import { withQueueTimeout } from '../../jobs/queue-timeout';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { K_ACCESS as ZALO_OA_ACCESS_KEY, K_EXPIRES as ZALO_OA_EXPIRES_KEY } from '../integrations/zns/zalo-oa-token.service';
import { GomdonClient } from '../integrations/gomdon/gomdon.client';
import { hasGomdonCredentials } from '../integrations/gomdon/gomdon-config';
import { PANCAKE_EVENT_STATUS, pancakeEventRef } from '../integrations/pancake/pancake-webhook-dedupe';
import { PUSH_ERROR_KIND } from '../integrations/pancake/pancake-push-error';
import { PANCAKE_PUSH, PancakeOrderService, pushRetryGateDecision } from '../integrations/pancake/pancake-order.service';
import { bulkRetryRefusal } from '../integrations/pancake/pancake-bulk-retry';
import { GOMDON_EVENT_STATUS } from '../integrations/gomdon/gomdon-webhook.service';
import { GOMDON_STATE } from '../integrations/gomdon/gomdon-status';
import { MssHealthService, type MssOpsCard } from '../integrations/mss/mss-health.service';
import { pancakeUnsyncedWhere, recyclingAttentionWhere } from '../admin/admin-order-filter';
import {
  DELIVERED_EFFECTS_GRACE_MINUTES,
  DELIVERED_EFFECTS_WINDOW_DAYS,
  deliveredEffectsPendingWhere,
  deliveredEffectsStaleWhere,
} from '../orders/delivered-effects';
import {
  alertWebhookBody,
  decideAlert,
  OPS_THRESHOLD_KEYS,
  opsAlertSummary,
  opsProblems,
  problemsToReport,
  webhookRejectProblems,
  type AlertMemory,
  type AlertMessage,
  type CatalogRun,
  type OpsProblem,
  type OpsThresholds,
} from './ops-alerts';
import { WebhookRejectCounterService } from '../analytics/webhook-reject-counter.service';
import { normalizeWebhookRejectThreshold, WEBHOOK_REJECT_ALERT_DEFAULT, WEBHOOK_REJECT_ALERT_KEY } from '../analytics/webhook-reject-config';
import { CronRunService, type CronRunRow } from './cron-run.service';
import { DISABLED_EMAIL_STATE, OpsEmailService, type EmailAlertOutcome } from './ops-email.service';
import {
  CATALOG_STATE_KEY,
  recordCatalogRun,
  recordWebhookDelivery,
  WEBHOOK_STATE_KEY,
  type CatalogRunResult,
  type WebhookDeliveryResult,
  type WebhookFailureKind,
} from './ops-state';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { PAGE_FREEZE_ALERT_ENABLED_KEY, PAGE_FREEZE_ALERT_MAX_ROUTES, PAGE_FREEZE_ALERT_MIN, pageFreezes } from '../analytics/vitals/page-freeze';
import { AWAITING_ZALO_COD_WHERE } from '../orders/zalo-cod-hold';

/** Phần của BullMQ Queue mà màn sức khoẻ đọc — khai báo cấu trúc để test dựng hàng đợi giả. */
export interface OpsQueue {
  name: string;
  getJobCounts(...types: ('waiting' | 'active' | 'delayed' | 'failed')[]): Promise<Record<string, number>>;
  getFailed(start?: number, end?: number): Promise<{ finishedOn?: number }[]>;
}

export const OPS_QUEUES = Symbol('OPS_QUEUES');
export const OPS_FETCH = Symbol('OPS_FETCH');
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

const ALERT_STATE_KEY = 'alert';
const STUCK_LIST = 20;
/** Số mã đơn đưa vào lời báo động (phần còn lại xem ở màn Sức khoẻ hệ thống). */
const REFS_IN_ALERT = 5;
/** Webhook nhận rồi mà quá chừng này vẫn RECEIVED/PROCESSING = worker không chạy. */
const WEBHOOK_STUCK_MS = 10 * 60_000;
const DAY_MS = 24 * 3_600_000;
/** Job lỗi trong 1 giờ: chỉ xem chừng này job lỗi mới nhất (BullMQ giữ tối đa 1000 job lỗi mỗi hàng đợi). */
const FAILED_SCAN = 200;
const WEBHOOK_TIMEOUT_MS = 5000;
/** Token OA còn dưới chừng này mà chưa được làm mới: cron làm mới (ngưỡng 13 giờ, mỗi 6 giờ) đã lỡ ít nhất một lượt. */
const ZALO_TOKEN_WARN_MS = 3 * 3_600_000;
/** Chu kỳ cron làm mới token là 6 giờ; thêm 1 giờ đệm trước khi coi "chưa có mốc hạn" là cron không chạy. */
const ZALO_TOKEN_CRON_GRACE_MS = 7 * 3_600_000;
/** Tên job trong sổ cron_runs của ZaloOaTokenCron.refresh (không đặt name ở @Cron nên là Lớp.phươngThức). */
const ZALO_TOKEN_CRON_JOB = 'ZaloOaTokenCron.refresh';

const PANCAKE_STATUSES = Object.values(PANCAKE_EVENT_STATUS);
const GOMDON_STATUSES = Object.values(GOMDON_EVENT_STATUS);

/** Webhook cần người xem: lỗi (mọi tuổi) hoặc nhận rồi mà quá WEBHOOK_STUCK_MS chưa xử lý xong, chưa ai "Đã xử lý". */
export function pancakeOpenEventWhere(now: Date): Prisma.PancakeWebhookEventWhereInput {
  return {
    dismissedAt: null,
    OR: [
      { status: PANCAKE_EVENT_STATUS.FAILED },
      {
        status: { in: [PANCAKE_EVENT_STATUS.RECEIVED, PANCAKE_EVENT_STATUS.PROCESSING] },
        receivedAt: { lt: new Date(now.getTime() - WEBHOOK_STUCK_MS) },
      },
    ],
  };
}

export const GOMDON_OPEN_EVENT_WHERE: Prisma.GomdonWebhookEventWhereInput = { status: GOMDON_EVENT_STATUS.FAILED, dismissedAt: null };

/**
 * Đơn thu gom đã được phép đặt bưu tá (COD, hoặc đã nhận tiền) mà quá `minutes` vẫn chưa có vận đơn Gomdon và chưa
 * rơi vào nhánh tạo tay — Gomdon lỗi/chập kéo dài. Mốc tính từ lúc đặt (COD) hoặc lúc nhận tiền (trả trước).
 */
export function gomdonBacklogWhere(now: Date, minutes: number): Prisma.OrderWhereInput {
  const cutoff = new Date(now.getTime() - minutes * 60_000);
  return {
    hasRecyclingPickup: true,
    status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'] },
    gomdonOrderId: null,
    gomdonPartnerCode: null,
    NOT: AWAITING_ZALO_COD_WHERE,
    AND: [
      {
        OR: [
          { gomdonStatus: null },
          { gomdonStatus: GOMDON_STATE.CREATING },
          { gomdonStatus: GOMDON_STATE.AWAITING_PAYMENT, paymentStatus: 'PAID' },
        ],
      },
      {
        OR: [
          { paymentMethod: 'COD', createdAt: { lt: cutoff } },
          { paymentStatus: 'PAID', paidAt: { lt: cutoff } },
        ],
      },
    ],
  };
}

function refs<T>(rows: T[], ref: (r: T) => string | null): string[] {
  return rows
    .map(ref)
    .filter((r): r is string => Boolean(r))
    .slice(0, REFS_IN_ALERT);
}

function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((k) => b.includes(k));
}

/** 4xx là lỗi của chính yêu cầu/hook (hook bị thu hồi 404/410, thân bị từ chối 400, hết quyền 401/403): gửi lại y hệt không bao giờ khá hơn. 408/429 là tạm thời. */
function isPermanentWebhookStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** Trạng thái kênh webhook trong ảnh chụp sức khoẻ vận hành, cùng dạng với kênh email (không bao giờ kèm URL hay token). */
export interface WebhookChannelState {
  state: 'DISABLED' | 'READY';
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** Loại lỗi gần nhất (null = chưa có lỗi). PERMANENT: hook bị từ chối hẳn, không tự gửi lại liên tục. */
  lastErrorKind: WebhookFailureKind | null;
  lastErrorHint: string | null;
}

export const DISABLED_WEBHOOK_STATE: WebhookChannelState = {
  state: 'DISABLED',
  lastOkAt: null,
  lastErrorAt: null,
  lastError: null,
  lastErrorKind: null,
  lastErrorHint: null,
};

/** Token Zalo OA chỉ cấp lại được ở developers.zalo.me (tài khoản của kỹ thuật); cách làm nằm ở log "Zalo OA refresh". */
const ZALO_TOKEN_WHERE = `${OPS_WHERE.tech} cấp lại token`;

const WEBHOOK_PERMANENT_HINT =
  'Hook báo động bị từ chối hẳn (hook có thể đã bị thu hồi hoặc URL sai) — kiểm tra OPS_ALERT_WEBHOOK_URL. Hệ thống không tự gửi lại liên tục: sửa URL rồi chờ sự cố kế tiếp để thử lại.';

/** Lỗi mạng đôi khi nhắc nguyên URL (kèm token của Slack/Zalo): che trước khi lưu cho màn admin. */
function scrubWebhookUrl(message: string, url: string): string {
  const line = message.split(url).join('[webhook]').replace(/\s+/g, ' ').trim();
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}

export type QueueHealth =
  | { ok: true; items: { name: string; waiting: number; active: number; delayed: number; failed: number; failedLastHour: number }[] }
  | { ok: false; error: string };

/**
 * Sức khoẻ vận hành (PLATFORM-5): Pancake (đẩy đơn, webhook, danh mục), Gomdon (webhook, đăng nhập, báo động), các
 * hàng đợi BullMQ và đơn kẹt. Cron 5 phút so với ngưỡng `ops.*` rồi báo admin in-app (thêm webhook ngoài nếu đặt
 * OPS_ALERT_WEBHOOK_URL, thêm email nếu đặt OPS_ALERT_EMAIL_TO + SMTP_*); @Cron chỉ chạy trên instance giữ khoá leader (CronLeaderService).
 */
export interface PushErrorTally {
  transient: number;
  data: number;
  rejected: number;
  config: number;
  /** CONFIG_RECHECK: khoá vừa đẩy được đơn khác, đang chờ cron thử lại. Không cộng vào `config` nên không kích báo động `pancake.config`. */
  configRecheck: number;
  unclassified: number;
}

/** Đếm đơn chưa lên Pancake theo `pancakeErrorKind` (null hoặc giá trị lạ = unclassified). */
export function tallyPushErrors(groups: { pancakeErrorKind: string | null; _count: { _all: number } }[]): PushErrorTally {
  const out: PushErrorTally = { transient: 0, data: 0, rejected: 0, config: 0, configRecheck: 0, unclassified: 0 };
  const keyOf: Record<string, keyof PushErrorTally> = {
    [PUSH_ERROR_KIND.TRANSIENT]: 'transient',
    [PUSH_ERROR_KIND.DATA]: 'data',
    [PUSH_ERROR_KIND.REJECTED]: 'rejected',
    [PUSH_ERROR_KIND.CONFIG]: 'config',
    [PUSH_ERROR_KIND.CONFIG_RECHECK]: 'configRecheck',
  };
  for (const g of groups) out[keyOf[g.pancakeErrorKind ?? ''] ?? 'unclassified'] += g._count._all;
  return out;
}

@Injectable()
export class OpsHealthService {
  private readonly logger = new Logger(OpsHealthService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(OPS_QUEUES) private readonly queues: OpsQueue[],
    @Optional() private readonly sysConfig?: SystemConfigService,
    @Optional() private readonly gomdon?: GomdonClient,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @Inject(OPS_FETCH) private readonly fetchImpl?: FetchLike,
    @Optional() private readonly email?: OpsEmailService,
    @Optional() private readonly cronRuns?: CronRunService,
    @Optional() private readonly mss?: MssHealthService,
    @Optional() private readonly rejects?: WebhookRejectCounterService,
  ) {}

  /** Thẻ "Kết nối MSS". Chỉ để hiển thị: lỗi đọc không được làm hỏng cả màn sức khoẻ. */
  async mssCard(): Promise<MssOpsCard | null> {
    try {
      return (await this.mss?.opsCard()) ?? null;
    } catch (err) {
      this.logger.warn(`Không đọc được trạng thái kết nối MSS: ${safeErrorText(err)}`);
      return null;
    }
  }

  async thresholds(): Promise<OpsThresholds> {
    const entries = await Promise.all(
      (Object.keys(OPS_THRESHOLD_KEYS) as (keyof OpsThresholds)[]).map(async (k) => {
        const { key, fallback } = OPS_THRESHOLD_KEYS[k];
        const v = (await this.sysConfig?.get<number>(key, fallback)) ?? fallback;
        return [k, typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback] as const;
      }),
    );
    return Object.fromEntries(entries) as unknown as OpsThresholds;
  }

  /** Chỉ để hiển thị: lỗi đọc không được làm hỏng cả màn sức khoẻ. */
  async cronJobs(): Promise<CronRunRow[]> {
    try {
      return (await this.cronRuns?.list()) ?? [];
    } catch (err) {
      this.logger.warn(`Không đọc được sổ tác vụ nền: ${safeErrorText(err)}`);
      return [];
    }
  }

  async snapshot(now = new Date()) {
    const t = await this.thresholds();
    const [pancake, gomdon, queues, emailChannel, orders, webhookChannel, cronJobs, zaloProblems, zns, mss, freezeProblems] = await Promise.all([
      this.pancakeHealth(now, t),
      this.gomdonHealth(now, t),
      this.queueHealth(now),
      this.email?.state() ?? DISABLED_EMAIL_STATE,
      this.orderHealth(now),
      this.webhookChannel(),
      this.cronJobs(),
      this.zaloTokenProblems(now),
      this.znsHealth(now),
      this.mssCard(),
      this.pageFreezeProblems(now),
    ]);
    const rejected = await this.webhookRejectProblems(now, { pancake: pancake.lastWebhookAt, gomdon: gomdon.lastWebhookAt });
    const problems = opsProblems(
      {
        pancake: {
          ...pancake,
          stuckRefs: refs(pancake.stuckOrders, (o) => o.code),
          webhookRefs: refs(pancake.failedEvents, (e) => (e.orderRef ? `${e.orderRef} (${e.eventType})` : null)),
          attentionRefs: refs(pancake.attentionOrders, (o) => o.code),
          configBlocked: pancake.pushErrors.config,
          configRefs: refs(pancake.configOrders, (o) => o.code),
        },
        gomdon: {
          ...gomdon,
          webhookRefs: refs(gomdon.failedEvents, (e) => e.orderRef),
          backlogRefs: refs(gomdon.backlogOrders, (o) => o.code),
          attentionRefs: refs(gomdon.attentionOrders, (o) => o.code),
        },
        queues,
        zns,
        orders: {
          deliveredEffectsPending: orders.deliveredEffectsPending,
          deliveredEffectsRefs: refs(orders.deliveredEffectsOrders, (o) => o.code),
          deliveredEffectsStale: orders.deliveredEffectsStale,
          graceMinutes: DELIVERED_EFFECTS_GRACE_MINUTES,
          windowDays: DELIVERED_EFFECTS_WINDOW_DAYS,
        },
      },
      t,
    ).concat(zaloProblems, rejected, freezeProblems);
    return { generatedAt: now.toISOString(), thresholds: t, pancake, gomdon, queues, orders, alertChannels: { email: emailChannel, webhook: webhookChannel }, cronJobs, zns, mss, problems };
  }

  private lastRejectProblems: OpsProblem[] = [];

  /**
   * Webhook bị từ chối 401 quá ngưỡng. Lỗi đọc bộ đếm không được làm hỏng cả màn sức khoẻ, và cũng không có nghĩa là đã hết: dùng lại kết
   * quả đọc được gần nhất, nếu không một lần DB chập chờn gửi "đã ổn" rồi im tới hôm sau.
   */
  async webhookRejectProblems(now: Date, lastAccepted: { pancake: string | null; gomdon: string | null }): Promise<OpsProblem[]> {
    if (!this.rejects) return [];
    try {
      const threshold = normalizeWebhookRejectThreshold(await this.sysConfig?.get<unknown>(WEBHOOK_REJECT_ALERT_KEY, WEBHOOK_REJECT_ALERT_DEFAULT));
      this.lastRejectProblems = webhookRejectProblems(await this.rejects.summary(now, threshold), threshold, lastAccepted);
    } catch (e) {
      this.logger.warn(`Không đọc được số webhook bị từ chối: ${safeErrorText(e)}`);
    }
    return this.lastRejectProblems;
  }

  /**
   * Trang của khách có từ PAGE_FREEZE_ALERT_MIN lượt xem bị khoá quá 2 giây trong 24 giờ, mỗi trang một sự cố. Bỏ trang quản trị và trang đối tác. Cờ tắt thì
   * không truy vấn. Lỗi đọc DB không được làm hỏng cả màn sức khoẻ.
   */
  async pageFreezeProblems(now: Date): Promise<OpsProblem[]> {
    try {
      if ((await this.sysConfig?.get<unknown>(PAGE_FREEZE_ALERT_ENABLED_KEY, false)) !== true) return [];
      const rows = await pageFreezes(this.prisma, {
        since: new Date(now.getTime() - DAY_MS),
        until: now,
        min: PAGE_FREEZE_ALERT_MIN,
        limit: PAGE_FREEZE_ALERT_MAX_ROUTES,
        customerPagesOnly: true,
      });
      return rows.map((r) => ({
        key: `web.freeze:${r.route}`,
        message: opsAlertLine({
          name: `Web đứng ở trang ${r.route}`,
          detail: `${r.frozen} lượt quá 2 giây trong 24 giờ, ${r.frozenSignedIn} đã đăng nhập, lâu nhất ${Math.round(r.worstMs / 1000)} giây`,
          where: OPS_WHERE.health,
        }),
      }));
    } catch (e) {
      this.logger.warn(`Không đọc được số lượt trang đứng trên máy khách: ${safeErrorText(e)}`);
      return [];
    }
  }

  /**
   * Hạn access token Zalo OA (SystemConfig, do ZaloOaTokenCron ghi): còn dưới 3 giờ hoặc đã quá hạn khi ZNS đã có token
   * thì khách sắp (hoặc đang) không nhận được tin ZNS. Chưa cấu hình thì không báo; có token mà chưa có mốc hạn hợp lệ (chưa từng làm mới được) thì báo luôn. Lỗi đọc DB không được làm hỏng cả màn sức khoẻ.
   */
  async zaloTokenProblems(now: Date): Promise<OpsProblem[]> {
    try {
      const [access, expires] = await Promise.all([
        this.prisma.systemConfig.findUnique({ where: { key: ZALO_OA_ACCESS_KEY } }),
        this.prisma.systemConfig.findUnique({ where: { key: ZALO_OA_EXPIRES_KEY } }),
      ]);
      const hasToken = (typeof access?.value === 'string' && access.value !== '') || Boolean(this.config.get('ZALO_OA_ACCESS_TOKEN', { infer: true }));
      const expiresAt = typeof expires?.value === 'string' ? Date.parse(expires.value) : NaN;
      if (!hasToken) return [];
      if (Number.isNaN(expiresAt)) {
        // Vừa cấu hình/khởi động thì mốc hạn chỉ có sau lượt làm mới đầu của cron (tới 6 giờ): trong ngần ấy thời gian chỉ báo khi lượt gần nhất
        // đã lỗi. Quá hạn đó mà vẫn chưa có mốc thì cron không chạy được (tắt, mất lease), im lặng nữa là token hết hạn mà không ai biết.
        // Mốc tính: lúc token được nhập vào SystemConfig (updatedAt, bền qua deploy); token chỉ nằm trong env thì có từ lần khởi động.
        const configuredAt = access?.updatedAt instanceof Date && typeof access.value === 'string' && access.value !== '' ? access.updatedAt.getTime() : null;
        const waitedMs = configuredAt !== null ? now.getTime() - configuredAt : process.uptime() * 1000;
        if (this.cronRuns && waitedMs < ZALO_TOKEN_CRON_GRACE_MS && !(await this.zaloTokenCronFailed())) return [];
        return [
          {
            key: 'zalo.oa_token',
            message: opsAlertLine({ name: 'Token Zalo OA chưa được làm mới', detail: 'tin ZNS sẽ ngừng sau khoảng 25 giờ', where: ZALO_TOKEN_WHERE }),
          },
        ];
      }
      const left = expiresAt - now.getTime();
      if (left >= ZALO_TOKEN_WARN_MS) return [];
      const message =
        left <= 0
          ? opsAlertLine({ name: 'Token Zalo OA đã hết hạn', detail: `từ ${formatVnDateTime(new Date(expiresAt))}, tin ZNS không gửi được`, where: ZALO_TOKEN_WHERE })
          : opsAlertLine({
              name: 'Token Zalo OA sắp hết hạn',
              detail: `còn ${Math.floor(left / 3_600_000)} giờ ${Math.floor((left % 3_600_000) / 60_000)} phút, chưa được làm mới`,
              where: ZALO_TOKEN_WHERE,
            });
      return [{ key: 'zalo.oa_token', message }];
    } catch (e) {
      this.logger.warn(`Không đọc được hạn token Zalo OA: ${safeErrorText(e)}`);
      return [];
    }
  }

  private async zaloTokenCronFailed(): Promise<boolean> {
    const job = (await this.cronJobs()).find((j) => j.job === ZALO_TOKEN_CRON_JOB);
    return job?.lastOutcome === 'ERRORS' || job?.lastOutcome === 'THREW';
  }

  private webhookUrl(): string {
    return String(this.config.get('OPS_ALERT_WEBHOOK_URL', { infer: true }) ?? '').trim();
  }

  private async webhookChannel(): Promise<WebhookChannelState> {
    if (!this.webhookUrl()) return DISABLED_WEBHOOK_STATE;
    try {
      const row = await this.prisma.opsHealthState.findUnique({ where: { key: WEBHOOK_STATE_KEY } });
      const kind = (row?.detail as { kind?: unknown } | null)?.kind;
      const recovered = !!row?.lastOkAt && !!row.lastErrorAt && row.lastOkAt >= row.lastErrorAt;
      const lastErrorKind = !recovered && (kind === 'PERMANENT' || kind === 'TRANSIENT') ? kind : null;
      return {
        state: 'READY',
        lastOkAt: row?.lastOkAt?.toISOString() ?? null,
        lastErrorAt: row?.lastErrorAt?.toISOString() ?? null,
        lastError: row?.lastError ?? null,
        lastErrorKind,
        lastErrorHint: lastErrorKind === 'PERMANENT' ? WEBHOOK_PERMANENT_HINT : null,
      };
    } catch (e) {
      this.logger.warn(`Không đọc được trạng thái gửi webhook báo động: ${safeErrorText(e)}`);
      return { ...DISABLED_WEBHOOK_STATE, state: 'READY' };
    }
  }

  private async recordWebhook(res: WebhookDeliveryResult, now: Date): Promise<void> {
    try {
      await recordWebhookDelivery(this.prisma, res, now);
    } catch (e) {
      this.logger.warn(`Không ghi được trạng thái gửi webhook báo động: ${safeErrorText(e)}`);
    }
  }

  private pancakeConfigured(): boolean {
    return Boolean(this.config.get('PANCAKE_API_KEY', { infer: true }) && this.config.get('PANCAKE_SHOP_ID', { infer: true }));
  }

  private async pancakeHealth(now: Date, t: OpsThresholds) {
    const since = new Date(now.getTime() - DAY_MS);
    const stuckWhere: Prisma.OrderWhereInput = {
      AND: [pancakeUnsyncedWhere(now), { createdAt: { lt: new Date(now.getTime() - t.unsyncedMinutes * 60_000) } }],
    };
    const [
      lastPush,
      lastByStatus,
      lastProcessed,
      webhookFailed24h,
      webhookFailedOpen,
      webhookStuck,
      failedEvents,
      unsynced,
      stuck,
      stuckRows,
      attention,
      attentionOrders,
      catalog,
      pushErrorGroups,
      configOrders,
    ] = await Promise.all([
        this.prisma.$queryRaw<{ at: Date | null }[]>`
          SELECT max("pancakeLastAttemptAt") AS "at" FROM "orders"
           WHERE "pancakePushStatus" = 'SYNCED' AND "createdAt" >= ${new Date(now.getTime() - 30 * DAY_MS)}`,
        Promise.all(
          PANCAKE_STATUSES.map((status) =>
            this.prisma.pancakeWebhookEvent.findFirst({ where: { status }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } }),
          ),
        ),
        this.prisma.pancakeWebhookEvent.findFirst({
          where: { status: PANCAKE_EVENT_STATUS.PROCESSED },
          orderBy: { receivedAt: 'desc' },
          select: { processedAt: true, receivedAt: true },
        }),
        this.prisma.pancakeWebhookEvent.count({ where: { status: PANCAKE_EVENT_STATUS.FAILED, receivedAt: { gte: since } } }),
        this.prisma.pancakeWebhookEvent.count({ where: { status: PANCAKE_EVENT_STATUS.FAILED, dismissedAt: null } }),
        this.prisma.pancakeWebhookEvent.count({
          where: {
            dismissedAt: null,
            status: { in: [PANCAKE_EVENT_STATUS.RECEIVED, PANCAKE_EVENT_STATUS.PROCESSING] },
            receivedAt: { lt: new Date(now.getTime() - WEBHOOK_STUCK_MS) },
          },
        }),
        this.prisma.pancakeWebhookEvent.findMany({
          where: pancakeOpenEventWhere(now),
          orderBy: { receivedAt: 'asc' },
          take: STUCK_LIST,
          select: { id: true, eventType: true, status: true, attempts: true, error: true, receivedAt: true },
        }),
        this.prisma.order.count({ where: pancakeUnsyncedWhere(now) }),
        this.prisma.order.count({ where: stuckWhere }),
        this.prisma.order.findMany({
          where: stuckWhere,
          orderBy: { createdAt: 'asc' },
          take: STUCK_LIST,
          select: {
            id: true,
            code: true,
            status: true,
            createdAt: true,
            pancakePushStatus: true,
            pancakePushAttempts: true,
            pancakeLastAttemptAt: true,
            pancakeSyncError: true,
            pancakeErrorKind: true,
            // Chỉ để tính cờ "Đẩy lại Pancake" (pushRetryGateDecision cần đủ cột của cổng đẩy; dấu gửi cho cửa sổ chờ lệnh tạo); không trả ra ngoài.
            pancakePushClaimedAt: true,
            type: true,
            fulfiller: true,
            paymentMethod: true,
            paymentStatus: true,
            hasRecyclingPickup: true,
            gomdonOrderId: true,
            gomdonPartnerCode: true,
            gomdonStatus: true,
            items: { select: { backorderedQty: true } },
          },
        }),
        this.prisma.order.count({ where: { pancakeAttentionAt: { not: null } } }),
        this.prisma.order.findMany({
          where: { pancakeAttentionAt: { not: null } },
          orderBy: { pancakeAttentionAt: 'asc' },
          take: STUCK_LIST,
          select: { id: true, code: true, pancakeAttention: true, pancakeAttentionAt: true },
        }),
        this.prisma.opsHealthState.findUnique({ where: { key: CATALOG_STATE_KEY } }),
        this.prisma.order.groupBy({ by: ['pancakeErrorKind'], where: pancakeUnsyncedWhere(now), _count: { _all: true } }),
        this.prisma.order.findMany({
          where: { AND: [pancakeUnsyncedWhere(now), { pancakeErrorKind: PUSH_ERROR_KIND.CONFIG }] },
          orderBy: { createdAt: 'asc' },
          take: STUCK_LIST,
          select: { code: true },
        }),
      ]);
    // Cùng vị từ với retryPushByAdmin và danh sách đơn của admin: web chọn câu hướng dẫn STALE theo cờ, không tự suy lại từ cột.
    // `bulkRetry`: nút "Đẩy lại đơn tạm lỗi" nhận đơn này (cổng đẩy NOW + lỗi tạm + chưa quá hạn tự đẩy, cùng `retryPushByAdmin(…, { bulk })`).
    const configured = this.pancakeConfigured();
    const nowMs = now.getTime();
    const stuckOrders = stuckRows.map(
      ({ type, fulfiller, paymentMethod, paymentStatus, hasRecyclingPickup, gomdonOrderId, gomdonPartnerCode, gomdonStatus, items, pancakePushClaimedAt, ...shown }) => {
        const retry = pushRetryGateDecision({ ...shown, pancakeOrderId: null, type, fulfiller, paymentMethod, paymentStatus, hasRecyclingPickup, gomdonOrderId, gomdonPartnerCode, gomdonStatus, items });
        // Cùng hai điều kiện môi trường `retryPushByAdmin` xét: lượt đẩy còn giữ quyền, hoặc lệnh tạo vừa gửi còn trong cửa sổ chờ → nút bấm chỉ nhận 409.
        const inFlight =
          shown.pancakePushStatus === PANCAKE_PUSH.PUSHING && shown.pancakeLastAttemptAt != null && nowMs - shown.pancakeLastAttemptAt.getTime() < PancakeOrderService.PUSH_LEASE_MS;
        const settling = pancakePushClaimedAt != null && nowMs - pancakePushClaimedAt.getTime() <= PancakeOrderService.SEND_SETTLE_MS;
        return {
          ...shown,
          pancakeRetry: retry.kind,
          pancakeRetryWaitingFor: retry.kind === 'WAIT' ? retry.waitingFor : null,
          bulkRetry: configured && retry.kind === 'NOW' && !inFlight && !settling && bulkRetryRefusal(shown) === null,
        };
      },
    );
    const pushErrors = tallyPushErrors(pushErrorGroups);
    const lastWebhook = lastByStatus.reduce<Date | null>((m, r) => (r && (!m || r.receivedAt > m) ? r.receivedAt : m), null);
    const failedRefs = await this.pancakeEventRefs(failedEvents.map((e) => e.id));
    const catalogRun: CatalogRun & { detail: unknown } = {
      lastOkAt: catalog?.lastOkAt?.toISOString() ?? null,
      lastErrorAt: catalog?.lastErrorAt?.toISOString() ?? null,
      lastError: catalog?.lastError ?? null,
      detail: catalog?.detail ?? null,
    };
    return {
      configured,
      lastPushOkAt: lastPush[0]?.at?.toISOString() ?? null,
      lastWebhookAt: lastWebhook?.toISOString() ?? null,
      lastWebhookProcessedAt: (lastProcessed?.processedAt ?? lastProcessed?.receivedAt)?.toISOString() ?? null,
      webhookFailed24h,
      webhookFailedOpen,
      webhookStuck,
      failedEvents: failedEvents.map(({ error, ...e }) => ({
        ...e,
        source: 'pancake' as const,
        orderRef: failedRefs.get(e.id) ?? null,
        error: error?.slice(0, 300) ?? null,
      })),
      unsynced,
      stuck,
      stuckOrders,
      attention,
      attentionOrders,
      /** Đơn chưa lên Pancake theo loại lỗi đẩy gần nhất (unclassified = chưa có lỗi hay đơn cũ trước cột loại lỗi). */
      pushErrors,
      configOrders,
      catalog: catalogRun,
    };
  }

  /**
   * rawPayload là nguyên đơn Pancake (có thể vài trăm KB mỗi dòng); trang sức khoẻ chỉ cần nhãn đơn,
   * nên chỉ kéo đúng các trường pancakeEventRef đọc, cùng quy tắc chọn data/top-level như pancakeEventData.
   */
  private async pancakeEventRefs(ids: string[]): Promise<Map<string, string | null>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: string; slim: unknown }[]>`
      SELECT id, jsonb_build_object(
        'extension', jsonb_build_object('external_order_id', d->'extension'->'external_order_id'),
        'note', d->'note',
        'id', d->'id',
        'order_id', d->'order_id'
      ) AS slim
      FROM (
        SELECT id,
          CASE WHEN jsonb_typeof("rawPayload"->'data') = 'object' THEN "rawPayload"->'data' ELSE "rawPayload" END AS d
        FROM "pancake_webhook_events"
        WHERE id IN (${Prisma.join(ids)})
      ) t`;
    return new Map(rows.map((r) => [r.id, pancakeEventRef(r.slim)]));
  }

  private async gomdonHealth(now: Date, t: OpsThresholds) {
    const since = new Date(now.getTime() - DAY_MS);
    const backlogWhere = gomdonBacklogWhere(now, t.gomdonBacklogMinutes);
    const [
      cfg,
      lastByStatus,
      webhookFailed24h,
      webhookFailedOpen,
      failedEvents,
      openAlerts,
      alerts,
      attention,
      attentionOrders,
      backlog,
      backlogOrders,
    ] = await Promise.all([
      this.gomdon?.getConfig().catch(() => null) ?? Promise.resolve(null),
      Promise.all(
        GOMDON_STATUSES.map((status) =>
          this.prisma.gomdonWebhookEvent.findFirst({ where: { status }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } }),
        ),
      ),
      this.prisma.gomdonWebhookEvent.count({ where: { status: GOMDON_EVENT_STATUS.FAILED, receivedAt: { gte: since } } }),
      this.prisma.gomdonWebhookEvent.count({ where: GOMDON_OPEN_EVENT_WHERE }),
      this.prisma.gomdonWebhookEvent.findMany({
        where: GOMDON_OPEN_EVENT_WHERE,
        orderBy: { receivedAt: 'asc' },
        take: STUCK_LIST,
        select: { id: true, gomdonStatus: true, orderCode: true, status: true, attempts: true, error: true, receivedAt: true },
      }),
      this.prisma.gomdonAlert.count({ where: { resolvedAt: null, order: { deletedAt: null } } }),
      this.prisma.gomdonAlert.findMany({
        where: { resolvedAt: null, order: { deletedAt: null } },
        orderBy: { createdAt: 'asc' },
        take: STUCK_LIST,
        select: { id: true, message: true, createdAt: true, order: { select: { code: true } } },
      }),
      this.prisma.order.count({ where: recyclingAttentionWhere() }),
      this.prisma.order.findMany({
        where: recyclingAttentionWhere(),
        orderBy: { createdAt: 'asc' },
        take: STUCK_LIST,
        select: { id: true, code: true, gomdonStatus: true, gomdonCancelStatus: true },
      }),
      this.prisma.order.count({ where: backlogWhere }),
      this.prisma.order.findMany({
        where: backlogWhere,
        orderBy: { createdAt: 'asc' },
        take: STUCK_LIST,
        select: { id: true, code: true, createdAt: true, gomdonStatus: true, paymentMethod: true },
      }),
    ]);
    const connection = (await this.gomdon?.getHealth()) ?? null;
    const lastWebhook = lastByStatus.reduce<Date | null>((m, r) => (r && (!m || r.receivedAt > m) ? r.receivedAt : m), null);
    return {
      configured: cfg ? hasGomdonCredentials(cfg) : false,
      connection,
      credentialsRejected: connection?.credentialsRejected ?? false,
      lastWebhookAt: lastWebhook?.toISOString() ?? null,
      webhookFailed24h,
      webhookFailedOpen,
      failedEvents: failedEvents.map(({ gomdonStatus, orderCode, error, ...e }) => ({
        ...e,
        source: 'gomdon' as const,
        eventType: gomdonStatus == null ? 'không rõ trạng thái' : `trạng thái ${gomdonStatus}`,
        orderRef: orderCode,
        error: error?.slice(0, 300) ?? null,
      })),
      openAlerts,
      alerts: alerts.map(({ order, ...a }) => ({ ...a, orderCode: order.code })),
      attention,
      attentionOrders,
      backlog,
      backlogOrders,
    };
  }

  /** Tin ZNS FAILED 24 giờ qua. Lỗi đọc DB không được làm hỏng cả màn sức khoẻ. */
  private async znsHealth(now: Date): Promise<{ failed24h: number; topError: string | null }> {
    const where = { channel: 'ZNS', status: 'FAILED', sentAt: { gte: new Date(now.getTime() - DAY_MS) } };
    try {
      const [failed24h, top] = await Promise.all([
        this.prisma.notificationLog.count({ where }),
        this.prisma.notificationLog.groupBy({ by: ['error'], where, _count: { _all: true }, orderBy: { _count: { error: 'desc' } }, take: 1 }),
      ]);
      return { failed24h, topError: top[0]?.error ? top[0].error.slice(0, 160) : null };
    } catch (e) {
      this.logger.warn(`Không đọc được số tin ZNS hỏng: ${safeErrorText(e)}`);
      return { failed24h: 0, topError: null };
    }
  }

  private async orderHealth(now: Date) {
    const where = deliveredEffectsPendingWhere(now);
    const [deliveredEffectsPending, deliveredEffectsStale, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.count({ where: deliveredEffectsStaleWhere(now) }),
      this.prisma.order.findMany({
        where,
        orderBy: { deliveredAt: 'asc' },
        take: STUCK_LIST,
        select: { id: true, code: true, deliveredAt: true },
      }),
    ]);
    // `stale`: giao quá cửa sổ cron (cùng mốc với deliveredEffectsStaleWhere) nên không bao giờ tự chạy lại; web gắn nhãn để mở đúng đơn chạy tay.
    // Danh sách xếp giao cũ nhất trước, nên các đơn quá cửa sổ luôn đứng đầu.
    const staleBefore = now.getTime() - DELIVERED_EFFECTS_WINDOW_DAYS * 86_400_000;
    const deliveredEffectsOrders = rows.map((o) => ({ ...o, stale: o.deliveredAt !== null && o.deliveredAt.getTime() < staleBefore }));
    return { deliveredEffectsPending, deliveredEffectsStale, deliveredEffectsOrders };
  }

  private async queueHealth(now: Date): Promise<QueueHealth> {
    const hourAgo = now.getTime() - 3_600_000;
    try {
      const items = await withQueueTimeout(
        Promise.all(
          this.queues.map(async (q) => {
            const [counts, failedJobs] = await Promise.all([
              q.getJobCounts('waiting', 'active', 'delayed', 'failed'),
              q.getFailed(0, FAILED_SCAN - 1),
            ]);
            return {
              name: q.name,
              waiting: counts.waiting ?? 0,
              active: counts.active ?? 0,
              delayed: counts.delayed ?? 0,
              failed: counts.failed ?? 0,
              failedLastHour: failedJobs.filter((j) => (j.finishedOn ?? 0) >= hourAgo).length,
            };
          }),
        ),
        'ops health queues',
        undefined,
        { breaker: false },
      );
      return { ok: true, items };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  recordCatalogRun(run: CatalogRunResult, now = new Date()) {
    return recordCatalogRun(this.prisma, run, now);
  }

  @Cron('0 */5 * * * *', { name: 'ops.health-alert', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async handleCron(): Promise<void> {
    if (this.running) { markCronSkipped('RUNNING'); return; }
    this.running = true;
    try {
      const res = await this.checkAndAlert();
      if (res.sent) this.logger.warn(`Sức khoẻ vận hành: ${res.sent} — ${res.problems.map((p) => p.key).join(', ') || 'hết sự cố'}.`);
    } catch (err) {
      this.logger.error(`Cron sức khoẻ vận hành lỗi: ${describeRejection(err)}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Báo in-app một lần cho mỗi quyết định ALERT/RECOVERED; webhook ngoài và email gửi đúng quyết định đó. Mỗi kênh ngoài
   * gửi không được (lỗi mạng, HTTP/SMTP lỗi) thì nhớ `webhookPending` / `emailPending` và lượt cron sau (5 phút) chỉ kênh
   * đó gửi lại với tình trạng mới nhất, không chờ tới giờ nhắc lại — kênh đã gửi được không bị gửi lại, nên email không
   * bao giờ nhiều hơn webhook. Hai kênh chạy song song và không kênh nào ném lỗi ra ngoài.
   *
   * Riêng email có lỗi vĩnh viễn (sai tài khoản/mật khẩu SMTP, máy chủ từ chối hẳn): nhớ `emailBlocked` thay vì
   * `emailPending`, KHÔNG gửi lại mỗi 5 phút (đập vào Gmail/Workspace có thể khoá tài khoản gửi). Chỉ thử lại khi cấu hình đổi,
   * admin gửi email thử thành công, hoặc bộ sự cố đổi (quyết định ALERT có loại sự cố mới, hay RECOVERED) — đúng một lần mỗi
   * lần đổi; hàng việc tăng thêm và nhắc lại sau `repeatHours` không thử lại email trong lúc bị chặn.
   */
  async checkAndAlert(now = new Date()): Promise<{ sent: 'ALERT' | 'RECOVERED' | null; problems: OpsProblem[] }> {
    const snap = await this.snapshot(now);
    const row = await this.prisma.opsHealthState.findUnique({ where: { key: ALERT_STATE_KEY } });
    const detail = (row?.detail ?? null) as {
      keys?: string[];
      tracked?: AlertMemory['tracked'];
      daily?: AlertMemory['daily'];
      webhookPending?: boolean;
      emailPending?: boolean;
      emailBlocked?: boolean;
    } | null;
    const prev: AlertMemory | null = row
      ? { keys: (detail?.keys ?? []).slice(), alertSince: row.alertSince, alertedAt: row.alertedAt, tracked: detail?.tracked, daily: detail?.daily }
      : null;
    const { send, next } = decideAlert(prev, snap.problems, now, snap.thresholds.repeatHours);
    const reported = problemsToReport(next, snap.problems);
    if (send) await this.notifyInApp(send, reported, prev?.alertSince ?? null, now);
    // Còn sự cố nhưng không cái nào thuộc tin đang chờ gửi lại (chỉ còn sự cố ngày đã báo ở tin trước): không có gì để gửi lại.
    const retryKind = reported.length > 0 ? 'ALERT' : snap.problems.length > 0 ? null : 'RECOVERED';
    const since = send ? (prev?.alertSince ?? null) : null;
    const webhookKind = send ?? (detail?.webhookPending ? retryKind : null);
    let emailKind = send ?? (detail?.emailPending ? retryKind : null);
    if (detail?.emailBlocked) {
      if (await this.emailBlockLifted()) emailKind ??= retryKind;
      // Hàng việc tăng thêm / nhắc lại cũng là quyết định ALERT nhưng không phải tình huống mới: chỉ bộ sự cố đổi (có loại
      // sự cố mới, hoặc hết sự cố) mới đáng một lần thử lại với thông tin đăng nhập đã biết là sai.
      else if (!sameKeys(prev?.keys ?? [], next.keys)) emailKind = send;
      else emailKind = null;
    }
    const [webhookOk, emailOutcome] = await Promise.all([
      webhookKind ? this.sendWebhook(webhookKind, reported, since, now) : true,
      emailKind ? this.sendEmail(emailKind, reported, since, now) : null,
    ]);
    const emailBlocked = emailOutcome === 'BLOCKED' || (emailOutcome === null && detail?.emailBlocked === true);
    const data = {
      detail: {
        keys: next.keys,
        ...(next.tracked ? { tracked: next.tracked } : {}),
        ...(next.daily ? { daily: next.daily } : {}),
        ...(webhookOk ? {} : { webhookPending: true }),
        ...(emailOutcome === 'RETRY' ? { emailPending: true } : {}),
        ...(emailBlocked ? { emailBlocked: true } : {}),
      },
      alertSince: next.alertSince,
      alertedAt: next.alertedAt,
    };
    await this.prisma.opsHealthState.upsert({ where: { key: ALERT_STATE_KEY }, create: { key: ALERT_STATE_KEY, ...data }, update: data });
    return { sent: send, problems: snap.problems };
  }

  private message(kind: 'ALERT' | 'RECOVERED', problems: OpsProblem[], since: Date | null, now: Date): AlertMessage {
    const title = kind === 'ALERT' ? '⚠️ Sự cố vận hành' : '✅ Vận hành đã ổn trở lại';
    const summary =
      kind === 'ALERT'
        ? opsAlertSummary(problems, OPS_NOTICE_MAX - title.length - 2)
        : opsAlertLine({
            tone: 'OK',
            name: 'Hết sự cố vận hành',
            detail: `${since ? `bắt đầu lúc ${formatVnDateTime(since)}, ` : ''}kiểm lúc ${formatVnDateTime(now)}`,
            where: OPS_WHERE.health,
          });
    return { status: kind, title, summary, problems, generatedAt: now.toISOString() };
  }

  private async notifyInApp(kind: 'ALERT' | 'RECOVERED', problems: OpsProblem[], since: Date | null, now: Date) {
    const { title, summary } = this.message(kind, problems, since, now);
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      { template: 'OPS_HEALTH_ALERT', subject: `sức khoẻ vận hành (${kind})`, data: () => ({ title, summary }) },
    ).catch((e: unknown) => this.logger.warn(`Báo admin sức khoẻ vận hành lỗi: ${safeErrorText(e)}`));
  }

  /** true = đã gửi được, không cần gửi (chưa đặt URL), hoặc bị từ chối vĩnh viễn (4xx trừ 408/429) nên không có gì để gửi lại. */
  private async sendWebhook(kind: 'ALERT' | 'RECOVERED', problems: OpsProblem[], since: Date | null, now: Date): Promise<boolean> {
    const url = this.webhookUrl();
    const send = this.fetchImpl ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!url || !send) return true;
    try {
      const res = await send(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(alertWebhookBody(url, this.message(kind, problems, since, now))),
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      if (res.ok) {
        await this.recordWebhook({ ok: true }, now);
        return true;
      }
      if (isPermanentWebhookStatus(res.status)) {
        await this.recordWebhook({ ok: false, error: `HTTP ${res.status}`, kind: 'PERMANENT' }, now);
        this.logger.warn(`Webhook báo động vận hành bị từ chối HTTP ${res.status} (lỗi vĩnh viễn) — không gửi lại; kiểm tra OPS_ALERT_WEBHOOK_URL.`);
        return true;
      }
      await this.recordWebhook({ ok: false, error: `HTTP ${res.status}`, kind: 'TRANSIENT' }, now);
      this.logger.warn(`Webhook báo động vận hành trả HTTP ${res.status} — gửi lại ở lượt kiểm sau.`);
    } catch (e) {
      await this.recordWebhook({ ok: false, error: scrubWebhookUrl(e instanceof Error ? e.message : String(e), url), kind: 'TRANSIENT' }, now);
      this.logger.warn(`Webhook báo động vận hành lỗi: ${safeErrorText(e)} — gửi lại ở lượt kiểm sau.`);
    }
    return false;
  }

  /** DONE = đã gửi được hoặc không cần gửi (chưa cấu hình email). OpsEmailService không ném; bắt thêm để cron không bao giờ đổ vì email. */
  private async sendEmail(kind: 'ALERT' | 'RECOVERED', problems: OpsProblem[], since: Date | null, now: Date): Promise<EmailAlertOutcome> {
    if (!this.email) return 'DONE';
    try {
      return await this.email.sendAlert(this.message(kind, problems, since, now));
    } catch (e) {
      this.logger.warn(`Email báo động vận hành lỗi: ${safeErrorText(e)} — gửi lại ở lượt kiểm sau.`);
      return 'RETRY';
    }
  }

  private async emailBlockLifted(): Promise<boolean> {
    if (!this.email) return true;
    try {
      return await this.email.blockLifted();
    } catch {
      return false;
    }
  }
}
