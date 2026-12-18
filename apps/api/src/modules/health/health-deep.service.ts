import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_PANCAKE_PUSH } from '../../jobs/queues';
import { safeErrorText } from '../../common/prisma-log-safe';
import { maskPhoneLikeRuns } from '../../common/mask-pii';
import { readChodeliPartnerOrderEnv } from '../integrations/chodeli/chodeli-partner-order.config';
import {
  readMssIntegrationOrgIds,
  readMssIntegrationSecret,
} from '../integrations/mss/mss-integration.guard';
import { MssReadGate } from '../integrations/mss/mss-read-gate';

export const HEALTH_DEEP_TOKEN_ENV = 'HEALTH_DEEP_TOKEN';
export const HEALTH_DEEP_TOKEN_MIN_LENGTH = 32;
/** Mỗi phép kiểm có hạn riêng: một phần treo không kéo cả báo cáo treo theo. */
export const HEALTH_DEEP_CHECK_TIMEOUT_MS = 1_500;
/** Giữ kết quả chừng này: máy giám sát gọi dồn cũng chỉ chạm DB một lần mỗi chu kỳ. */
export const HEALTH_DEEP_CACHE_MS = 5_000;
/** Đơn đã thử gửi sang đối tác mà quá mốc này vẫn chưa rõ kết quả thì tính là kẹt (cùng mốc "báo Admin sau 30 phút" của hợp đồng mục A). */
export const PARTNER_PUSH_STUCK_MS = 30 * 60_000;
/** Bộ quét chỉ theo đuổi đơn trong 7 ngày; dòng cũ hơn không còn ai xử lý nên không giữ báo cáo ở `degraded` mãi. */
export const PARTNER_PUSH_LOOKBACK_MS = 7 * 24 * 60 * 60_000;

/** Các khoá ký phải khác nhau từng đôi: dùng chung thì lộ một cầu là lộ cả cầu kia. Chỉ báo TÊN biến trùng, không bao giờ báo giá trị. */
const SIGNING_SECRET_ENVS = [
  'MSS_INTEGRATION_SECRET',
  'MSS_INBOUND_SECRET',
  'PARTNER_B2C_ORDER_WEBHOOK_SECRET',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'THROTTLE_BYPASS_TOKEN',
  HEALTH_DEEP_TOKEN_ENV,
] as const;

export type DeepStatus = 'ok' | 'degraded' | 'error';
type Probe = { status: 'up' | 'down'; ms: number };

export interface HealthDeepReport {
  status: DeepStatus;
  ts: string;
  checks: {
    db: Probe;
    redis: Probe;
    migrations: {
      status: 'ok' | 'failed' | 'unknown';
      applied: number | null;
      failed: number | null;
    };
    mss_read_bridge: {
      configured: boolean;
      orgs: number;
      circuit: 'closed' | 'open' | 'half_open' | 'unknown';
      rate_limited: number;
    };
    partner_b2c: {
      enabled: boolean;
      url: string;
      secret: string;
      stuck_unknown: number | null;
      cancel_pending: number | null;
    };
    secrets: { status: 'ok' | 'shared'; shared: string[] };
  };
}

type RedisPing = { ping(): Promise<string> };

export function readHealthDeepToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = env[HEALTH_DEEP_TOKEN_ENV]?.trim() ?? '';
  return v.length >= HEALTH_DEEP_TOKEN_MIN_LENGTH ? v : null;
}

/** Tên các biến khoá đang mang cùng một giá trị với biến khác (biến trống bỏ qua). */
export function sharedSecretEnvs(env: NodeJS.ProcessEnv = process.env): string[] {
  const byValue = new Map<string, string[]>();
  for (const name of SIGNING_SECRET_ENVS) {
    const v = env[name]?.trim();
    if (v) byValue.set(v, [...(byValue.get(v) ?? []), name]);
  }
  return [...byValue.values()].filter((names) => names.length > 1).flat();
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`quá ${ms}ms`)), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Báo cáo sức khoẻ sâu cho máy giám sát: DB, Redis, migration, hai cầu hệ sinh thái (MSS đọc đơn, đẩy đơn sang đối tác) và việc tách khoá.
 * Chỉ trả trạng thái và số đếm: không khoá, không URL, không mã tổ chức, không dữ liệu khách.
 * `error` (HTTP 503) khi DB/Redis không dùng được hoặc có migration hỏng; `degraded` (HTTP 200) khi API vẫn bán hàng được nhưng một cầu cần người xem.
 */
@Injectable()
export class HealthDeepService {
  private readonly logger = new Logger(HealthDeepService.name);
  private cached: { at: number; report: HealthDeepReport } | null = null;
  private inFlight: Promise<HealthDeepReport> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly queue: Queue,
    @Optional() private readonly mssGate?: MssReadGate,
  ) {}

  async report(now: number = Date.now()): Promise<HealthDeepReport> {
    if (this.cached && now - this.cached.at < HEALTH_DEEP_CACHE_MS) return this.cached.report;
    // Các lượt gọi tới cùng lúc dùng chung một lượt đo.
    this.inFlight ??= this.build(now).finally(() => {
      this.inFlight = null;
    });
    const report = await this.inFlight;
    this.cached = { at: now, report };
    return report;
  }

  private async build(now: number): Promise<HealthDeepReport> {
    const [db, redis, migrations, partner] = await Promise.all([
      this.probe('db', () => this.prisma.$queryRaw`SELECT 1`),
      this.probe('redis', () => this.queue.client.then((c) => (c as unknown as RedisPing).ping())),
      this.migrations(),
      this.partnerBacklog(now),
    ]);
    const partnerEnv = readChodeliPartnerOrderEnv();
    const gate = this.mssGate?.snapshot(now);
    const shared = sharedSecretEnvs();
    const checks: HealthDeepReport['checks'] = {
      db,
      redis,
      migrations,
      mss_read_bridge: {
        configured: readMssIntegrationSecret() !== null,
        orgs: readMssIntegrationOrgIds().length,
        circuit: gate?.state ?? 'unknown',
        rate_limited: gate?.rateLimited ?? 0,
      },
      partner_b2c: {
        enabled: partnerEnv.flagOn,
        url: partnerEnv.status.URL,
        secret: partnerEnv.status.SECRET,
        ...partner,
      },
      secrets: { status: shared.length ? 'shared' : 'ok', shared },
    };
    return { status: statusOf(checks), ts: new Date(now).toISOString(), checks };
  }

  private async probe(label: string, run: () => Promise<unknown>): Promise<Probe> {
    const startedAt = Date.now();
    try {
      await withTimeout(run(), HEALTH_DEEP_CHECK_TIMEOUT_MS);
      return { status: 'up', ms: Date.now() - startedAt };
    } catch (err) {
      this.logger.error(
        `Health deep: ${label} không phản hồi (${maskPhoneLikeRuns(safeErrorText(err)).slice(0, 160)}).`,
      );
      return { status: 'down', ms: Date.now() - startedAt };
    }
  }

  /** Migration chưa xong mà mới bắt đầu dưới 30 phút là đang chạy (CREATE INDEX CONCURRENTLY trên bảng lớn mất vài phút), không tính là hỏng. */
  private async migrations(): Promise<HealthDeepReport['checks']['migrations']> {
    try {
      const rows = await withTimeout(
        this.prisma.$queryRaw<{ applied: bigint; failed: bigint }[]>`
          SELECT count(*) FILTER (WHERE finished_at IS NOT NULL) AS applied,
                 count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL AND started_at < now() - interval '30 minutes') AS failed
          FROM _prisma_migrations`,
        HEALTH_DEEP_CHECK_TIMEOUT_MS,
      );
      const applied = Number(rows[0]?.applied ?? 0);
      const failed = Number(rows[0]?.failed ?? 0);
      return { status: failed > 0 ? 'failed' : 'ok', applied, failed };
    } catch {
      return { status: 'unknown', applied: null, failed: null };
    }
  }

  private async partnerBacklog(
    now: number,
  ): Promise<{ stuck_unknown: number | null; cancel_pending: number | null }> {
    const before = new Date(now - PARTNER_PUSH_STUCK_MS);
    const oldest = new Date(now - PARTNER_PUSH_LOOKBACK_MS);
    try {
      const [stuck, cancelPending] = await withTimeout(
        Promise.all([
          this.prisma.partnerOrderPush.count({
            where: { pushState: 'UNKNOWN', cancelRequestedAt: null, updatedAt: { lt: before, gte: oldest } },
          }),
          // Lệnh huỷ ERP đã từ chối dứt khoát (too_late, rejected) đã báo Admin và chờ xử lý tay: không tính, kẻo che sự cố mới.
          this.prisma.partnerOrderPush.count({
            where: { cancelRequestedAt: { lt: before, gte: oldest }, cancelConfirmedAt: null, cancelResult: null },
          }),
        ]),
        HEALTH_DEEP_CHECK_TIMEOUT_MS,
      );
      return { stuck_unknown: stuck, cancel_pending: cancelPending };
    } catch {
      return { stuck_unknown: null, cancel_pending: null };
    }
  }
}

export function statusOf(c: HealthDeepReport['checks']): DeepStatus {
  if (c.db.status === 'down' || c.redis.status === 'down' || c.migrations.status === 'failed')
    return 'error';
  const partnerMisconfigured =
    c.partner_b2c.enabled && (c.partner_b2c.url !== 'ok' || c.partner_b2c.secret !== 'ok');
  const partnerBacklog =
    (c.partner_b2c.stuck_unknown ?? 0) > 0 || (c.partner_b2c.cancel_pending ?? 0) > 0;
  const degraded =
    c.migrations.status === 'unknown' ||
    c.mss_read_bridge.circuit === 'open' ||
    partnerMisconfigured ||
    partnerBacklog ||
    c.partner_b2c.stuck_unknown === null ||
    c.secrets.status === 'shared';
  return degraded ? 'degraded' : 'ok';
}
