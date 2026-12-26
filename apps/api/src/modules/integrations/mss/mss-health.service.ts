import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, noteCronError, TrackCron } from '../../../common/cron-run/track-cron';
import { notifyAdmins } from '../../../common/notify-admins';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { OPS_NOTICE_MAX, OPS_WHERE, opsAlertLine } from '../../ops/ops-alert-line';
import { isMssConfigured, MSS_REQUIRED_ENV_KEYS, type MssEnvStatus } from './mss-config';
import { MSS_SHARED_STORE, type MssCircuitSnapshot, type MssSharedStore } from './mss-circuit';
import { MssFaultLedger } from './mss-fault-ledger';
import { MSS_FLAG_CAPABILITY, MSS_FLAG_KEYS, MSS_FLAGS, MssFlagsService, type MssCatalogSource, type MssFlag } from './mss-flags';
import { MssClient, MssRequestError } from './mss.client';
import { safeErrorText } from '../../../common/prisma-log-safe';

/** Đọc `/health` của MSS 5 phút một lần, chỉ khi có ít nhất một cờ MSS bật và đủ biến (cờ tắt: không gọi MSS, chỉ ghi lượt bỏ qua vào cron_runs như mọi cron). */
export const MSS_HEALTH_POLL_CRON = '0 */5 * * * *';
/** Kết quả dò cũ hơn chừng này (3 lượt dò liên tiếp không có) coi như chưa biết năng lực: mọi cờ coi như tắt. */
export const MSS_HEALTH_STALE_MS = 15 * 60_000;
/** Hỏi lại `/health` theo nhu cầu (khi chưa có kết quả) tối đa một lần mỗi chừng này. */
const ON_DEMAND_REFRESH_MS = 60_000;
const MSS_ALERT_TITLE = 'Kết nối MSS';

const HEALTH_KEY = 'tubu:mss:health';

export interface MssHealthState {
  checkedAt: string;
  ok: boolean;
  capabilities: string[];
  contract: string | Record<string, string> | null;
  /** Loại lỗi (`timeout`, `unauthorized`…) của lần dò hỏng; không chứa nội dung phản hồi. */
  error: string | null;
}

export interface MssOpsFlag {
  flag: MssFlag;
  key: string;
  /** Giá trị admin đặt. */
  enabled: boolean;
  capability: string;
  /** MSS có công bố năng lực này ở lần dò gần nhất còn hạn không (null: chưa có lần dò nào còn hạn). */
  capabilityPublished: boolean | null;
  /** Cờ có tác dụng thật: bật, đủ biến, MSS đã công bố năng lực. */
  effective: boolean;
}

export interface MssOpsCard {
  configured: boolean;
  env: MssEnvStatus;
  flags: MssOpsFlag[];
  orderEventsRolloutPct: number;
  orderConsentPrechecked: boolean;
  catalogSource: MssCatalogSource;
  /** Đang dò `/health` định kỳ (có cờ bật và đủ biến). */
  polling: boolean;
  health: MssHealthState | null;
  circuit: MssCircuitSnapshot;
}

function parseState(raw: string | null): MssHealthState | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as MssHealthState;
    return typeof s?.checkedAt === 'string' && typeof s.ok === 'boolean' && Array.isArray(s.capabilities) ? s : null;
  } catch {
    return null;
  }
}

@Injectable()
export class MssHealthService {
  private readonly logger = new Logger(MssHealthService.name);
  private storeWarnAt = 0;

  /** Kho chia sẻ giữa các replica lỗi thì dùng bản trong bộ nhớ, nhưng phải để lại dấu: tối đa một dòng mỗi phút (current() được màn admin gọi liên tục). */
  private warnStore(op: 'đọc' | 'ghi', err: unknown): void {
    const now = Date.now();
    if (now - this.storeWarnAt < 60_000) return;
    this.storeWarnAt = now;
    this.logger.warn(`Kho trạng thái dò MSS ${op} lỗi, dùng bản trong bộ nhớ: ${safeErrorText(err)}`);
  }
  private last: MssHealthState | null = null;
  private lastAttemptAt = 0;
  private inflight: Promise<MssHealthState> | null = null;
  private readonly faults: MssFaultLedger;

  constructor(
    private readonly flags: MssFlagsService,
    private readonly client: MssClient,
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @Inject(MSS_SHARED_STORE) private readonly store?: MssSharedStore,
  ) {
    this.faults = new MssFaultLedger(store, (err) => this.warnStore('ghi', err));
  }

  @Cron(MSS_HEALTH_POLL_CRON, { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async poll(): Promise<void> {
    try {
      if (!(await this.flags.anyRequested())) {
        markCronSkipped('NOT_CONFIGURED');
        await this.settleFaults(null);
        return;
      }
      const state = await this.refresh();
      await this.settleFaults(state);
      if (!state.ok) noteCronError(`MSS /health không đạt: ${state.error ?? 'không rõ'}`);
    } catch (err) {
      const msg = `Dò sức khoẻ MSS lỗi: ${safeErrorText(err)}`;
      noteCronError(msg);
      this.logger.error(msg);
    }
  }

  /** Gọi `/health` một lần (các lời gọi đồng thời dùng chung), lưu vào bộ nhớ và Redis. Không ném. */
  refresh(): Promise<MssHealthState> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<MssHealthState> {
    this.lastAttemptAt = Date.now();
    let state: MssHealthState;
    try {
      const doc = await this.client.health();
      state = { checkedAt: new Date(Date.now()).toISOString(), ok: true, capabilities: doc.capabilities, contract: doc.contract, error: null };
    } catch (err) {
      const kind = err instanceof MssRequestError ? err.kind : 'internal';
      state = { checkedAt: new Date(Date.now()).toISOString(), ok: false, capabilities: [], contract: null, error: kind };
    }
    this.last = state;
    if (this.store) {
      await this.store.set(HEALTH_KEY, JSON.stringify(state), MSS_HEALTH_STALE_MS).catch((err: unknown) => this.warnStore('ghi', err));
    }
    return state;
  }

  /** Lần dò gần nhất còn hạn (bộ nhớ của tiến trình này hoặc của replica giữ cron qua Redis); null khi chưa có. */
  async current(now = Date.now()): Promise<MssHealthState | null> {
    let best = this.last;
    if (this.store) {
      const shared = parseState(await this.store.get(HEALTH_KEY).catch((err: unknown) => (this.warnStore('đọc', err), null)));
      if (shared && (!best || Date.parse(shared.checkedAt) > Date.parse(best.checkedAt))) best = shared;
    }
    if (!best || now - Date.parse(best.checkedAt) > MSS_HEALTH_STALE_MS) return null;
    return best;
  }

  /**
   * Cờ có hiệu lực cho đường chạy thật: bật, đủ biến VÀ MSS đã công bố năng lực tương ứng. Bật mà MSS chưa công bố (hoặc MSS không
   * trả lời) thì coi như tắt và báo Ops (nhịp báo: MssFaultLedger). Cờ tắt thì trả false ngay, không gọi MSS.
   */
  async assertCapability(flag: MssFlag): Promise<boolean> {
    if (!(await this.flags.isEnabled(flag))) {
      await this.warnIfEnvMissing(flag);
      return false;
    }
    let health = await this.current();
    // Đang có lượt dò (cờ khác vừa hỏi) thì chờ chung kết quả, không kết luận "chưa dò được" rồi báo nhầm.
    if (!health && (this.inflight || Date.now() - this.lastAttemptAt >= ON_DEMAND_REFRESH_MS)) health = await this.refresh();
    const capability = MSS_FLAG_CAPABILITY[flag];
    if (health?.ok && health.capabilities.includes(capability)) return true;
    const why = !health ? 'chưa dò được trạng thái MSS' : !health.ok ? `MSS trả lời lỗi (${health.error ?? 'không rõ'})` : `MSS chưa có năng lực "${capability}"`;
    await this.warnMissingCapability(flag, 'capability', why);
    return false;
  }

  /**
   * Admin bật cờ mà thiếu hoặc sai biến `MSS_*` bắt buộc: `isEnabled` trả false nên cờ lặng lẽ coi như tắt. Báo Ops tên biến hỏng (không bao
   * giờ in giá trị), cùng nhịp với thiếu năng lực. Cờ tắt hoặc đủ biến thì không làm gì. Không ném.
   */
  private async warnIfEnvMissing(flag: MssFlag): Promise<void> {
    const env = this.flags.env();
    if (isMssConfigured(env)) return;
    try {
      if (!(await this.flags.requested(flag))) return;
    } catch {
      return;
    }
    const missing = MSS_REQUIRED_ENV_KEYS.filter((k) => env.status[k] === 'missing');
    const invalid = MSS_REQUIRED_ENV_KEYS.filter((k) => env.status[k] === 'invalid');
    const why = [missing.length ? `thiếu biến ${missing.join(', ')}` : '', invalid.length ? `biến sai định dạng ${invalid.join(', ')}` : ''].filter(Boolean).join('; ');
    await this.warnMissingCapability(flag, 'env', why);
  }

  private async warnMissingCapability(flag: MssFlag, kind: 'capability' | 'env', why: string): Promise<void> {
    try {
      const delivered = await this.faults.claim(flag, why);
      if (!delivered) return;
      this.logger.warn(`Cờ ${MSS_FLAG_KEYS[flag]} đang bật nhưng ${why}. Tubu coi cờ này như tắt và đi đường cũ.`);
      const summary = opsAlertLine({
        name: 'Cờ MSS bật mà chưa dùng được',
        detail: `${MSS_FLAG_KEYS[flag]}: ${why}, Tubu tạm đi đường cũ`,
        where: OPS_WHERE.mss,
        max: OPS_NOTICE_MAX - MSS_ALERT_TITLE.length - 2,
      });
      const reached = await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: 'OPS_HEALTH_ALERT',
          subject: `cờ MSS ${MSS_FLAG_KEYS[flag]} ${kind === 'env' ? 'thiếu biến môi trường' : 'thiếu năng lực'}`,
          data: () => ({ title: MSS_ALERT_TITLE, summary }),
        },
      );
      if (reached > 0) await delivered();
    } catch (err) {
      this.logger.warn(`Không báo được Ops về cờ MSS ${MSS_FLAG_KEYS[flag]}: ${safeErrorText(err)}`);
    }
  }

  /** Sau mỗi lượt dò: cờ đã báo lỗi mà nay dùng được ổn định thì báo "đã ổn" một lần; cờ đã tắt thì quên đợt lỗi. `health` null: không dò. Không ném. */
  private async settleFaults(health: MssHealthState | null): Promise<void> {
    // Song song: Redis treo thì mỗi lệnh chờ hết hạn 1 giây, xét lần lượt từng cờ sẽ cộng dồn.
    await Promise.all(MSS_FLAGS.map((flag) => this.settleFault(flag, health)));
  }

  private async settleFault(flag: MssFlag, health: MssHealthState | null): Promise<void> {
    try {
      const requested = await this.flags.requested(flag);
      if (requested && !health) return;
      const usable = health?.ok === true && health.capabilities.includes(MSS_FLAG_CAPABILITY[flag]);
      const delivered = await this.faults.observe(flag, !requested ? 'off' : usable ? 'usable' : 'faulty');
      if (!delivered) return;
      const summary = opsAlertLine({
        tone: 'OK',
        name: 'Cờ MSS đã dùng được',
        detail: MSS_FLAG_KEYS[flag],
        where: OPS_WHERE.mss,
        max: OPS_NOTICE_MAX - MSS_ALERT_TITLE.length - 2,
      });
      const reached = await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: `cờ MSS ${MSS_FLAG_KEYS[flag]} đã dùng được`, data: () => ({ title: MSS_ALERT_TITLE, summary }) },
      );
      if (reached > 0) await delivered();
    } catch (err) {
      this.logger.warn(`Không báo được Ops cờ MSS ${MSS_FLAG_KEYS[flag]} đã ổn: ${safeErrorText(err)}`);
    }
  }

  /** Dữ liệu thẻ "Kết nối MSS" ở màn Sức khoẻ hệ thống. Chỉ đọc trạng thái đã có: không gọi MSS, không in giá trị biến. */
  async opsCard(): Promise<MssOpsCard> {
    const env = this.flags.env();
    const configured = isMssConfigured(env);
    const [snap, health] = await Promise.all([this.flags.snapshot(), this.current()]);
    const flags = MSS_FLAGS.map((flag): MssOpsFlag => {
      const capability = MSS_FLAG_CAPABILITY[flag];
      const capabilityPublished = health ? health.ok && health.capabilities.includes(capability) : null;
      return {
        flag,
        key: MSS_FLAG_KEYS[flag],
        enabled: snap.raw[flag],
        capability,
        capabilityPublished,
        effective: configured && snap.raw[flag] && capabilityPublished === true,
      };
    });
    return {
      configured,
      env: env.status,
      flags,
      orderEventsRolloutPct: snap.orderEventsRolloutPct,
      orderConsentPrechecked: snap.orderConsentPrechecked,
      catalogSource: snap.catalogSource,
      polling: configured && (flags.some((f) => f.enabled) || snap.catalogSource === 'mss'),
      health,
      circuit: this.client.circuit.snapshot(),
    };
  }
}
