import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, noteCronError, TrackCron } from '../../../common/cron-run/track-cron';
import { notifyAdmins } from '../../../common/notify-admins';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { OPS_NOTICE_MAX, OPS_WHERE, opsAlertLine, type OpsAlertTone } from '../../ops/ops-alert-line';
import { isMssConfigured, MSS_REQUIRED_ENV_KEYS, type MssEnvStatus } from './mss-config';
import { MSS_SHARED_STORE, type MssCircuitSnapshot, type MssSharedStore } from './mss-circuit';
import { MssFaultLedger, type MssNoticeDelivered } from './mss-fault-ledger';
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

/** `mss.order_bill_enabled` → `order_bill`: tin giới hạn 200 ký tự, khoá đầy đủ không kê nổi vài cờ. */
function shortNames(keys: string[]): string {
  return keys.map((k) => k.replace(/^mss\.|_enabled$/g, '')).join(', ');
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
  private reporting: Promise<void> | null = null;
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
      if (await this.envBroken(flag)) await this.reportFaults(null);
      return false;
    }
    let health = await this.current();
    // Đang có lượt dò (cờ khác vừa hỏi) thì chờ chung kết quả, không kết luận "chưa dò được" rồi báo nhầm.
    if (!health && (this.inflight || Date.now() - this.lastAttemptAt >= ON_DEMAND_REFRESH_MS)) health = await this.refresh();
    if (health?.ok && health.capabilities.includes(MSS_FLAG_CAPABILITY[flag])) return true;
    await this.reportFaults(health);
    return false;
  }

  /** Cờ bật mà thiếu hoặc sai biến `MSS_*`: `isEnabled` trả false nên cờ lặng lẽ coi như tắt, phải báo. Không ném. */
  private async envBroken(flag: MssFlag): Promise<boolean> {
    if (isMssConfigured(this.flags.env())) return false;
    try {
      return await this.flags.requested(flag);
    } catch {
      return false;
    }
  }

  /** Lý do cờ đang bật chưa dùng được; null khi dùng được. Biến hỏng: nêu tên biến, không bao giờ in giá trị. */
  private faultReason(flag: MssFlag, health: MssHealthState | null): string | null {
    const env = this.flags.env();
    if (!isMssConfigured(env)) {
      const missing = MSS_REQUIRED_ENV_KEYS.filter((k) => env.status[k] === 'missing');
      const invalid = MSS_REQUIRED_ENV_KEYS.filter((k) => env.status[k] === 'invalid');
      return [missing.length ? `thiếu biến ${missing.join(', ')}` : '', invalid.length ? `biến sai định dạng ${invalid.join(', ')}` : ''].filter(Boolean).join('; ');
    }
    if (!health) return 'chưa dò được trạng thái MSS';
    if (!health.ok) return `MSS trả lời lỗi (${health.error ?? 'không rõ'})`;
    const capability = MSS_FLAG_CAPABILITY[flag];
    return health.capabilities.includes(capability) ? null : `MSS chưa có năng lực "${capability}"`;
  }

  /**
   * Một lần MSS lỗi một tin: xét mọi cờ đang bật theo cùng một kết quả dò, không riêng cờ vừa hỏi, rồi kê các cờ chưa được báo vào
   * chung một tin. Nhịp báo vẫn tính theo từng cờ (MssFaultLedger). Không ném.
   */
  private reportFaults(health: MssHealthState | null): Promise<void> {
    this.reporting ??= this.doReportFaults(health)
      .catch((err: unknown) => this.logger.warn(`Không báo được Ops về cờ MSS: ${safeErrorText(err)}`))
      .finally(() => {
        this.reporting = null;
      });
    return this.reporting;
  }

  private async doReportFaults(health: MssHealthState | null): Promise<void> {
    const lock = await this.faults.lockReport();
    if (!lock) return;
    try {
      const claimed: { key: string; why: string; delivered: MssNoticeDelivered }[] = [];
      // Lần lượt: Redis khựng mà giành song song thì đủ số lần quá hạn để mở cầu dao chung.
      for (const flag of MSS_FLAGS) {
        if (!(await this.flags.requested(flag))) continue;
        const why = this.faultReason(flag, health);
        if (!why) continue;
        const delivered = await this.faults.claim(flag, why, lock);
        if (delivered) claimed.push({ key: MSS_FLAG_KEYS[flag], why, delivered });
      }
      const [first] = claimed;
      if (!first) return;
      // Chỉ lý do thiếu năng lực mới khác nhau giữa các cờ trong cùng một lượt.
      const why = claimed.every((c) => c.why === first.why) ? first.why : 'MSS chưa có năng lực';
      const keys = claimed.map((c) => c.key);
      this.logger.warn(`Cờ ${keys.join(', ')} đang bật nhưng ${why}. Tubu coi như tắt và đi đường cũ.`);
      await this.tellAdmins(
        keys.length === 1
          ? { name: 'Cờ MSS bật mà chưa dùng được', detail: `${first.key}: ${why}, Tubu tạm đi đường cũ` }
          : { name: 'Cờ MSS chưa dùng được', detail: `${keys.length} cờ, ${why}, đi đường cũ: ${shortNames(keys)}` },
        `cờ MSS ${keys.join(', ')} chưa dùng được`,
        claimed.map((c) => c.delivered),
      );
    } finally {
      await lock.release();
    }
  }

  private async tellAdmins(line: { tone?: OpsAlertTone; name: string; detail: string }, subject: string, delivered: MssNoticeDelivered[]): Promise<void> {
    const summary = opsAlertLine({ ...line, where: OPS_WHERE.mss, max: OPS_NOTICE_MAX - MSS_ALERT_TITLE.length - 2 });
    const reached = await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      { template: 'OPS_HEALTH_ALERT', subject, data: () => ({ title: MSS_ALERT_TITLE, summary }) },
    );
    // Lần lượt, cùng lý do với vòng giành quyền: một nhịp Redis khựng chỉ được tính một lần quá hạn.
    if (reached > 0) for (const done of delivered) await done();
  }

  /** Sau mỗi lượt dò: cờ đã báo lỗi mà nay dùng được ổn định thì báo "đã ổn" một lần; cờ đã tắt thì quên đợt lỗi. `health` null: không dò. Không ném. */
  private async settleFaults(health: MssHealthState | null): Promise<void> {
    // Song song: Redis treo thì mỗi lệnh chờ hết hạn 1 giây, xét lần lượt từng cờ sẽ cộng dồn.
    // Một mốc giờ cho cả lượt: các cờ cùng hết lỗi phải cùng đủ thời gian ổn định, không tách thành hai tin.
    const now = Date.now();
    const recovered = (await Promise.all(MSS_FLAGS.map((flag) => this.settleFault(flag, health, now)))).filter((r) => r !== null);
    const [first] = recovered;
    if (!first) return;
    const keys = recovered.map((r) => r.key);
    try {
      await this.tellAdmins(
        { tone: 'OK', name: 'Cờ MSS đã dùng được', detail: keys.length === 1 ? first.key : `${keys.length} cờ: ${shortNames(keys)}` },
        `cờ MSS ${keys.join(', ')} đã dùng được`,
        recovered.map((r) => r.delivered),
      );
    } catch (err) {
      this.logger.warn(`Không báo được Ops cờ MSS ${keys.join(', ')} đã ổn: ${safeErrorText(err)}`);
    }
  }

  private async settleFault(flag: MssFlag, health: MssHealthState | null, now: number): Promise<{ key: string; delivered: MssNoticeDelivered } | null> {
    try {
      const requested = await this.flags.requested(flag);
      if (requested && !health) return null;
      const usable = health?.ok === true && health.capabilities.includes(MSS_FLAG_CAPABILITY[flag]);
      const delivered = await this.faults.observe(flag, !requested ? 'off' : usable ? 'usable' : 'faulty', now);
      return delivered ? { key: MSS_FLAG_KEYS[flag], delivered } : null;
    } catch (err) {
      this.logger.warn(`Không xét được cờ MSS ${MSS_FLAG_KEYS[flag]} đã ổn chưa: ${safeErrorText(err)}`);
      return null;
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
