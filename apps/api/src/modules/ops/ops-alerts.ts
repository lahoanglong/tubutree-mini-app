import type { LaunchWatchWebhookReject } from '@tubutree/shared-types';
import { clipText, OPS_ALERT_LINE_MAX, OPS_WHERE, opsAlertLine, opsText } from './ops-alert-line';

/** Ngưỡng báo động sức khoẻ vận hành — SystemConfig `ops.*` (PLATFORM-5). */
export interface OpsThresholds {
  /** Đơn còn ở kho quá số phút này mà chưa lên Pancake = đơn kẹt. */
  unsyncedMinutes: number;
  stuckOrders: number;
  webhookFailed: number;
  queueFailed1h: number;
  repeatHours: number;
  /** Đơn thu gom đã thanh toán được mà quá số phút này chưa có vận đơn Gomdon = tạo vận đơn đang lỗi kéo dài. */
  gomdonBacklogMinutes: number;
}

export const OPS_THRESHOLD_KEYS: Record<keyof OpsThresholds, { key: string; fallback: number }> = {
  unsyncedMinutes: { key: 'ops.alert_unsynced_minutes', fallback: 30 },
  stuckOrders: { key: 'ops.alert_stuck_orders', fallback: 1 },
  webhookFailed: { key: 'ops.alert_webhook_failed', fallback: 1 },
  queueFailed1h: { key: 'ops.alert_queue_failed_1h', fallback: 5 },
  repeatHours: { key: 'ops.alert_repeat_hours', fallback: 6 },
  gomdonBacklogMinutes: { key: 'ops.alert_gomdon_backlog_minutes', fallback: 15 },
};

/**
 * Số tin ZNS FAILED trong 24 giờ để báo. Lỗi lẻ (số điện thoại sai, khách chặn OA) có hằng ngày nên không thể là 1; từ 5 tin
 * trở lên thường là một nguyên nhân chung (token hết hạn, mẫu bị gỡ, hết hạn mức). Hằng số, không phải khoá `ops.*`, để
 * không thêm khoá cấu hình mới; đổi ở đây nếu số khách thực tế khiến 5 là quá nhạy.
 */
export const ZNS_FAILED_24H_ALERT = 5;

export interface CatalogRun {
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}

/** Phần của ảnh chụp sức khoẻ mà luật báo động cần. `*Refs` = mã đơn (hoặc #id Pancake) của vài việc cũ nhất. */
export interface ProblemInput {
  pancake: {
    configured: boolean;
    stuck: number;
    stuckRefs: string[];
    /** Webhook lỗi CHƯA ai xử lý, không giới hạn tuổi: quá 24 giờ cron thôi chạy lại nhưng đơn vẫn sai trạng thái. */
    webhookFailedOpen: number;
    /** Webhook nhận rồi mà quá 10 phút vẫn chưa xử lý xong (worker không chạy, Redis mất...). */
    webhookStuck: number;
    webhookRefs: string[];
    /** Đơn trong hàng đợi "Cần xử lý Pancake" (huỷ chưa tới Pancake, nguy cơ thu COD lần nữa...). */
    attention: number;
    attentionRefs: string[];
    /** Đơn chưa lên Pancake vì Pancake từ chối khoá API (401/403): cả nhóm cùng một nguyên nhân, báo MỘT lần thay vì từng đơn. */
    configBlocked?: number;
    configRefs?: string[];
    catalog: CatalogRun;
  };
  gomdon: {
    configured: boolean;
    webhookFailedOpen: number;
    webhookRefs: string[];
    credentialsRejected: boolean;
    backlog: number;
    backlogRefs: string[];
    /** Hàng đợi "Cần xử lý thu gom": NEEDS_MANUAL_CHECK/FAILED, Gomdon hoàn/huỷ, huỷ vận đơn lỗi, báo động Gomdon chưa đóng. */
    attention: number;
    attentionRefs: string[];
  };
  queues: { ok: true; items: { name: string; failedLastHour: number }[] } | { ok: false; error: string };
  /** Tin ZNS ghi FAILED trong 24 giờ qua (hết lượt thử hoặc lỗi vĩnh viễn) và lỗi gặp nhiều nhất. */
  zns?: { failed24h: number; topError: string | null };
  orders: {
    /** Đơn đã giao quá thời gian chờ mà việc sau giao (cộng điểm, khoá hoa hồng, thưởng giới thiệu) chưa xong. */
    deliveredEffectsPending: number;
    deliveredEffectsRefs: string[];
    /** Phần trong số trên giao quá `windowDays` ngày: cron không tự chạy lại nữa, phải chạy lại tay. */
    deliveredEffectsStale: number;
    graceMinutes: number;
    windowDays: number;
  };
}

/** Việc cho người trong một sự cố: số việc + mã đơn của vài việc cũ nhất — để biết lúc nào có việc MỚI. */
export type OpsWorkItems = {
  count: number;
  refs: string[];
};

export interface OpsProblem {
  key: string;
  message: string;
  /**
   * Chỉ có ở hàng việc cho người (cần xử lý Pancake / thu gom): mỗi việc mới là một đơn phải có người làm, nên được báo ngay
   * thay vì gộp vào lần nhắc lại sau `repeatHours`. Sự cố hạ tầng (đơn kẹt, webhook, hàng đợi) không có — số tăng dần trong
   * lúc sự cố là chuyện đương nhiên, báo lại mỗi lượt chỉ là spam.
   */
  items?: OpsWorkItems;
  /** Nhắc tối đa một lần mỗi 24 giờ, kể cả khi sự cố hết rồi tái phát trong ngày; không theo `repeatHours`. */
  daily?: true;
}

const REJECT_SOURCE_LABEL: Record<LaunchWatchWebhookReject['source'], string> = { pancake: 'Pancake', gomdon: 'Gomdon' };

/**
 * Webhook bị từ chối 401 không để lại sự kiện nào trong DB nên các số "webhook lỗi" khác không thấy được; nguồn duy nhất là bộ đếm.
 * Giờ gần nhất dưới ngưỡng chưa chứng minh đã ổn (ban đêm ít tin): sự cố chỉ hết khi có tin hợp lệ nhận sau lần từ chối cuối, hoặc cả
 * 24 giờ không giờ nào chạm ngưỡng.
 */
export function webhookRejectProblems(
  sources: readonly LaunchWatchWebhookReject[],
  threshold: number,
  lastAccepted: Record<LaunchWatchWebhookReject['source'], string | null>,
): OpsProblem[] {
  return sources
    .filter((s) => {
      if (s.lastHour >= threshold) return true;
      if (s.peakPerHour < threshold) return false;
      const accepted = lastAccepted[s.source];
      return !accepted || !s.lastAt || Date.parse(accepted) <= Date.parse(s.lastAt);
    })
    .map((s) => {
      const label = REJECT_SOURCE_LABEL[s.source];
      return {
        key: `webhook_rejected.${s.source}`,
        message: opsAlertLine({
          name: `${label} gửi tin bị từ chối`,
          detail: `${s.last24h} lần trong 24 giờ, đơn không tự cập nhật`,
          where: `${OPS_WHERE.tech} kiểm mã webhook ${label}`,
        }),
        daily: true,
      };
    });
}

/** Số mã đơn nêu trong một dòng báo động: đủ để tra việc cũ nhất, mà dòng vẫn dưới OPS_ALERT_LINE_MAX ký tự. */
const REFS_SHOWN = 3;

/** ": TUBU1, TUBU2, TUBU3 và 3 việc khác" — rỗng khi không có mã nào. */
export function refList(refs: string[], total: number): string {
  const shown = refs.slice(0, REFS_SHOWN);
  if (shown.length === 0) return '';
  const more = Math.max(total, refs.length) - shown.length;
  return `: ${shown.join(', ')}${more > 0 ? ` và ${more} việc khác` : ''}`;
}

/**
 * Danh sách sự cố đang có, theo thứ tự cố định để so được giữa hai lượt. Mỗi `message` là một dòng `opsAlertLine` (tên ngắn · số lượng và
 * mã đơn · chỗ xử lý), đã che bí mật trong lỗi tự do: kênh nào (in-app, webhook, email) cũng gửi đúng dòng này.
 */
export function opsProblems(s: ProblemInput, t: OpsThresholds): OpsProblem[] {
  const out: OpsProblem[] = [];
  if (s.pancake.configured) {
    if (s.pancake.stuck >= t.stuckOrders) {
      out.push({
        key: 'pancake.stuck',
        message: opsAlertLine({
          name: 'Đơn chưa lên Pancake',
          detail: `${s.pancake.stuck} đơn quá ${t.unsyncedMinutes} phút${refList(s.pancake.stuckRefs, s.pancake.stuck)}`,
          where: OPS_WHERE.health,
        }),
      });
    }
    const blocked = s.pancake.configBlocked ?? 0;
    if (blocked > 0) {
      out.push({
        key: 'pancake.config',
        message: opsAlertLine({
          name: 'Pancake từ chối khoá API',
          detail: `${blocked} đơn không đẩy được${refList(s.pancake.configRefs ?? [], blocked)}`,
          where: `${OPS_WHERE.tech} kiểm khoá Pancake`,
        }),
      });
    }
    const hooks = s.pancake.webhookFailedOpen + s.pancake.webhookStuck;
    if (hooks >= t.webhookFailed) {
      out.push({
        key: 'pancake.webhook',
        message: opsAlertLine({
          name: 'Webhook Pancake lỗi',
          detail: `${hooks} chưa xử lý${refList(s.pancake.webhookRefs, hooks)}`,
          where: OPS_WHERE.health,
        }),
      });
    }
    if (s.pancake.attention > 0) {
      out.push({
        key: 'pancake.attention',
        message: opsAlertLine({
          name: 'Đơn cần xử lý tay trên Pancake',
          detail: `${s.pancake.attention} đơn${refList(s.pancake.attentionRefs, s.pancake.attention)}`,
          where: OPS_WHERE.pancakeQueue,
        }),
        items: { count: s.pancake.attention, refs: s.pancake.attentionRefs },
      });
    }
    const c = s.pancake.catalog;
    if (c.lastErrorAt && (!c.lastOkAt || c.lastErrorAt > c.lastOkAt)) {
      out.push({
        key: 'pancake.catalog',
        message: opsAlertLine({ name: 'Đồng bộ danh mục Pancake lỗi', detail: c.lastError ?? 'không rõ lỗi', where: OPS_WHERE.health }),
      });
    }
  }
  if (s.gomdon.configured) {
    if (s.gomdon.webhookFailedOpen >= t.webhookFailed) {
      out.push({
        key: 'gomdon.webhook',
        message: opsAlertLine({
          name: 'Webhook Gomdon lỗi',
          detail: `${s.gomdon.webhookFailedOpen} chưa xử lý${refList(s.gomdon.webhookRefs, s.gomdon.webhookFailedOpen)}`,
          where: OPS_WHERE.health,
        }),
      });
    }
    if (s.gomdon.credentialsRejected) {
      out.push({
        key: 'gomdon.credentials',
        message: opsAlertLine({ name: 'Gomdon từ chối đăng nhập', detail: 'khách không chọn được thu gom', where: OPS_WHERE.tech }),
      });
    }
    if (s.gomdon.backlog > 0) {
      out.push({
        key: 'gomdon.backlog',
        message: opsAlertLine({
          name: 'Thu gom chưa có vận đơn Gomdon',
          detail: `${s.gomdon.backlog} đơn quá ${t.gomdonBacklogMinutes} phút${refList(s.gomdon.backlogRefs, s.gomdon.backlog)}`,
          where: OPS_WHERE.gomdonQueue,
        }),
      });
    }
    if (s.gomdon.attention > 0) {
      out.push({
        key: 'gomdon.attention',
        message: opsAlertLine({
          name: 'Đơn thu gom cần xử lý tay',
          detail: `${s.gomdon.attention} đơn${refList(s.gomdon.attentionRefs, s.gomdon.attention)}`,
          where: OPS_WHERE.gomdonQueue,
        }),
        items: { count: s.gomdon.attention, refs: s.gomdon.attentionRefs },
      });
    }
  }
  const o = s.orders;
  if (o.deliveredEffectsPending > 0) {
    // Đơn giao quá `windowDays` ngày cron không chạy lại nữa: người phải bấm "Chạy lại việc sau giao" ở chi tiết đơn.
    const how = o.deliveredEffectsStale > 0 ? `, ${o.deliveredEffectsStale} đơn quá ${o.windowDays} ngày cần chạy lại tay` : ', hệ thống tự chạy lại';
    out.push({
      key: 'orders.delivered_effects',
      message: opsAlertLine({
        name: 'Việc sau giao chưa xong (điểm, hoa hồng)',
        detail: `${o.deliveredEffectsPending} đơn quá ${o.graceMinutes} phút${how}${refList(o.deliveredEffectsRefs, o.deliveredEffectsPending)}`,
        where: o.deliveredEffectsStale > 0 ? OPS_WHERE.resync : OPS_WHERE.health,
      }),
      items: { count: o.deliveredEffectsPending, refs: o.deliveredEffectsRefs },
    });
  }
  if (s.zns && s.zns.failed24h >= ZNS_FAILED_24H_ALERT) {
    out.push({
      key: 'zns.failed',
      message: opsAlertLine({
        name: 'Tin ZNS gửi hỏng',
        detail: `${s.zns.failed24h} tin trong 24 giờ${s.zns.topError ? `, lỗi chính: ${s.zns.topError}` : ''}`,
        where: OPS_WHERE.health,
      }),
      // Số đếm trên cửa sổ 24 giờ: cùng một đợt hỏng nằm trong đó cả ngày, nhắc theo `repeatHours` là lặp lại tin cũ.
      daily: true,
    });
  }
  if (!s.queues.ok) {
    out.push({ key: 'queues.down', message: opsAlertLine({ name: 'Hàng đợi không phản hồi', detail: s.queues.error, where: OPS_WHERE.tech }) });
  } else {
    for (const q of s.queues.items) {
      if (q.failedLastHour >= t.queueFailed1h) {
        out.push({
          key: `queue.${q.name}`,
          message: opsAlertLine({ name: `Hàng đợi ${q.name} lỗi`, detail: `${q.failedLastHour} job lỗi trong 1 giờ`, where: OPS_WHERE.health }),
        });
      }
    }
  }
  return out;
}

export interface AlertMemory {
  keys: string[];
  alertSince: Date | null;
  alertedAt: Date | null;
  /** Số việc + mã đơn đã biết của từng hàng việc cho người (OpsProblem.items) ở lượt trước. */
  tracked?: Record<string, OpsWorkItems>;
  /** Lần báo gần nhất (ISO) của từng sự cố `daily`; giữ cả khi sự cố đã hết để tái phát trong ngày không báo lại. */
  daily?: Record<string, string>;
}

const DAILY_REPEAT_MS = 24 * 3_600_000;

/** Hàng việc có việc mới so với lượt trước: thêm việc, hoặc số giữ nguyên mà có mã đơn chưa từng thấy (một xong, một mới). */
function hasNewWork(p: OpsProblem, prev: OpsWorkItems | undefined): boolean {
  if (!p.items || !prev) return false;
  if (p.items.count > prev.count) return true;
  return p.items.count >= prev.count && p.items.refs.some((r) => !prev.refs.includes(r));
}

/**
 * Báo khi có sự cố mới, nhắc lại sau `repeatHours` nếu chưa hết, báo "đã ổn" một lần khi hết hẳn. Danh sách luôn được
 * ghi nhớ lại (kể cả khi không báo) để một sự cố đã hết rồi quay lại được coi là mới.
 */
export function decideAlert(
  prev: AlertMemory | null,
  problems: OpsProblem[],
  now: Date,
  repeatHours: number,
): { send: 'ALERT' | 'RECOVERED' | null; next: AlertMemory } {
  const keys = problems.map((p) => p.key);
  const prevKeys = prev?.keys ?? [];
  const known = prev?.daily ?? {};
  const recent = Object.fromEntries(Object.entries(known).filter(([, at]) => now.getTime() - Date.parse(at) < DAILY_REPEAT_MS));
  const remember = (daily: Record<string, string>) => (Object.keys(daily).length > 0 ? { daily } : {});
  if (keys.length === 0) {
    // Đợt chỉ có sự cố ngày tái phát trong ngày thì chưa gửi tin nào (alertedAt trống): "đã ổn" là tin về một việc người trực chưa từng nghe.
    const announced = prevKeys.length > 0 && prev?.alertedAt != null;
    return { send: announced ? 'RECOVERED' : null, next: { keys: [], alertSince: null, alertedAt: null, ...remember(recent) } };
  }
  const alertSince = prevKeys.length > 0 && prev?.alertSince ? prev.alertSince : now;
  const regular = problems.filter((p) => !p.daily);
  const dailyDue = problems.filter((p) => p.daily && !recent[p.key]);
  const hasNew = regular.some((p) => !prevKeys.includes(p.key) || hasNewWork(p, prev?.tracked?.[p.key]));
  const due = regular.length > 0 && (!prev?.alertedAt || now.getTime() - prev.alertedAt.getTime() >= repeatHours * 3_600_000);
  const work = problems.filter((p) => p.items);
  const tracked = work.length > 0 ? Object.fromEntries(work.map((p) => [p.key, p.items!])) : undefined;
  if (hasNew || due || dailyDue.length > 0) {
    const daily = { ...recent, ...Object.fromEntries(dailyDue.map((p) => [p.key, now.toISOString()])) };
    return { send: 'ALERT', next: { keys, alertSince, alertedAt: now, tracked, ...remember(daily) } };
  }
  return { send: null, next: { keys, alertSince, alertedAt: prev?.alertedAt ?? null, tracked, ...remember(recent) } };
}

/** Sự cố nêu trong tin của lần báo `next.alertedAt` (kể cả khi kênh ngoài gửi lại tin đó): bỏ sự cố ngày đã báo ở tin trước. */
export function problemsToReport(next: AlertMemory, problems: OpsProblem[]): OpsProblem[] {
  const at = next.alertedAt?.toISOString();
  return problems.filter((p) => !p.daily || (at !== undefined && next.daily?.[p.key] === at));
}

/**
 * Tóm tắt cho tin in-app OPS_HEALTH_ALERT ("{{title}}: {{summary}}"), không quá `max`: một sự cố thì đúng dòng của nó; nhiều sự cố thì
 * `[Cảnh báo] N sự cố vận hành · <tên từng loại> · Admin › Sức khoẻ hệ thống`, vì danh sách đủ nằm ở màn sức khoẻ, webhook và email.
 */
export function opsAlertSummary(problems: OpsProblem[], max: number): string {
  if (problems.length === 1) return clipText(problems[0]!.message, max);
  const names = problems.map((p) => p.message.replace(/^\[(?:Cảnh báo|Ổn)\] /, '').split(' · ')[0]!);
  return opsAlertLine({ name: `${problems.length} sự cố vận hành`, detail: names.join(', '), where: OPS_WHERE.health, max });
}

export interface AlertMessage {
  status: 'ALERT' | 'RECOVERED';
  title: string;
  summary: string;
  problems: OpsProblem[];
  generatedAt: string;
}

/** Chat hook chỉ nhận đúng định dạng tin nhắn của nó: Google Chat từ chối trường lạ, Slack đọc `text`. */
const CHAT_HOSTS = ['hooks.slack.com', 'chat.googleapis.com'];

/** Lưới an toàn cho kênh ra ngoài: sự cố nào không dựng bằng opsAlertLine (hay lỗi tự do lọt vào) vẫn bị che bí mật và cắt độ dài. */
const safeLine = (text: string) => clipText(opsText(text), OPS_ALERT_LINE_MAX);

export function alertText(m: AlertMessage): string {
  const lines = m.status === 'ALERT' ? m.problems.map((p) => `• ${safeLine(p.message)}`) : [safeLine(m.summary)];
  return [`*${m.title}*`, ...lines].join('\n');
}

/**
 * Thân POST tới OPS_ALERT_WEBHOOK_URL. Slack/Google Chat: chỉ `{text}`. Hook khác (n8n, Zapier...): đủ trường máy đọc
 * được, kèm `text` để kênh nào chỉ hiển thị trường đó vẫn đọc được.
 */
export function alertWebhookBody(url: string, m: AlertMessage): Record<string, unknown> {
  const text = alertText(m);
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    /* URL đã qua env.validation; sai thì gửi dạng chung */
  }
  if (CHAT_HOSTS.includes(host)) return { text };
  return { text, ...m, summary: opsText(m.summary), problems: m.problems.map((p) => ({ ...p, message: safeLine(p.message) })) };
}
