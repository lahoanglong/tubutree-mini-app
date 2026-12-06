import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { HttpException } from '@nestjs/common';
import { redactUrl } from '../common/filters/redact-url';
import { isPrismaError } from '../common/prisma-log-safe';

/** Phần SDK mà module này dùng: test truyền bản giả, chạy thật dùng `@sentry/node`. */
export type SentrySdk = Pick<typeof Sentry, 'init' | 'captureException' | 'getDefaultIntegrations'>;

let on = false;

export const isSentryOn = (): boolean => on;

export function resetSentryForTest(): void {
  on = false;
}

/**
 * Chỉ giữ header vô hại (so không phân biệt hoa thường). Danh sách cho phép chứ không phải danh sách cấm: SDK chép nguyên
 * header request và mỗi nhà cung cấp webhook có header token riêng (x-accesstrade-token, x-webhook-token...).
 */
const ALLOW_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'accept', 'accept-language', 'host', 'referer']);

/** OnUnhandledRejection: xem initSentry. LocalVariables*: giá trị biến cục bộ trong stack có thể là SĐT/địa chỉ/token. */
const DROP_INTEGRATIONS = new Set(['OnUnhandledRejection', 'LocalVariables', 'LocalVariablesAsync']);

/**
 * Xoá mọi thứ có thể chứa dữ liệu khách trước khi gửi ra ngoài: cookie, header xác thực, thân request, query.
 * Breadcrumb bỏ hết vì nội dung (URL gọi ra ngoài, dòng log) khó đảm bảo sạch.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent | null {
  const req = event.request;
  if (req) {
    delete req.cookies;
    delete req.data;
    delete req.query_string;
    if (req.url) req.url = redactUrl(req.url.split(/[?#]/)[0]!);
    if (req.headers) {
      req.headers = Object.fromEntries(
        Object.entries(req.headers)
          .filter(([k]) => ALLOW_HEADERS.has(k.toLowerCase()))
          // Referer của callback OAuth Zalo mang ?code=&state=.
          .map(([k, v]) => [k, k.toLowerCase() === 'referer' ? String(v).split(/[?#]/)[0]! : v]),
      );
    }
  }
  // Integration Http đặt transaction = "METHOD /đường/dẫn/thô" (token webhook nằm trong path).
  if (event.transaction) event.transaction = redactUrl(event.transaction.split(/[?#]/)[0]!);
  if (event.breadcrumbs) event.breadcrumbs = [];
  return event;
}

/**
 * Bật Sentry khi và chỉ khi SENTRY_DSN có giá trị; rỗng thì không chạm SDK (không hook, không listener).
 * Phải gọi trước khi dựng app Nest để SDK vá các thư viện trước khi chúng được require.
 * `unhandledRejection` tự bắt của SDK bị loại: main.ts đã có handler riêng (giữ process sống) và gọi captureServerError,
 * để lỗi không bị báo hai lần. `uncaughtException` vẫn do SDK bắt rồi thoát như mặc định của Node.
 */
export function initSentry(env: Record<string, string | undefined> = process.env, sdk: SentrySdk = Sentry): boolean {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn || on) return on;
  const release = env.SENTRY_RELEASE?.trim();
  sdk.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || env.NODE_ENV || 'development',
    ...(release ? { release } : {}),
    sendDefaultPii: false,
    integrations: (defaults) => defaults.filter((i) => !DROP_INTEGRATIONS.has(i.name)),
    beforeSend: scrubEvent,
    beforeBreadcrumb: () => null,
  });
  on = true;
  return true;
}

/** Gửi lỗi phía server; 4xx (HttpException dưới 500) là lỗi của khách, không báo. Không làm gì khi Sentry tắt. */
/** `context` là nhãn nơi bắt lỗi (vào dòng gửi Sentry khi lỗi là lỗi Prisma), mặc định 'server'. */
export function captureServerError(err: unknown, sdk: SentrySdk = Sentry, context = 'server'): void {
  if (!on) return;
  // Message lỗi Prisma mang giá trị cột (SĐT, địa chỉ): luôn đi đường đã lọc, kể cả khi lỗi lọt tới unhandledRejection.
  if (isPrismaError(err)) return capturePrismaError(err, context, sdk);
  if (err instanceof HttpException && err.getStatus() < 500) return;
  // http-errors của body-parser/raw-body (413, 415, 400 request aborted) mang statusCode/status và expose=true, không phải HttpException.
  // AxiosError cũng có .status (của phản hồi từ bên thứ ba) nhưng khi không bắt thì khách nhận 500, nên không được bỏ qua.
  const e = err as { statusCode?: unknown; status?: unknown; expose?: unknown; isAxiosError?: unknown } | null;
  const status = e?.statusCode ?? e?.status;
  if (typeof status === 'number' && status < 500 && e?.expose === true && e.isAxiosError !== true) return;
  sdk.captureException(err);
}

/**
 * Lỗi Prisma: message gốc in cả tham số gọi (SĐT, địa chỉ) nên không bao giờ gửi. Chỉ gửi tên lớp, mã, model và route đã che.
 */
export function capturePrismaError(err: unknown, route: string, sdk: SentrySdk = Sentry): void {
  if (!on) return;
  const e = err as { constructor?: { name?: string }; code?: unknown; meta?: { modelName?: unknown } } | null;
  const cls = e?.constructor?.name ?? 'PrismaError';
  const code = typeof e?.code === 'string' ? ` ${e.code}` : '';
  const model = typeof e?.meta?.modelName === 'string' ? ` model=${e.meta.modelName}` : '';
  const safe = new Error(`${cls}${code}${model} on ${redactUrl(route.split(/[?#]/)[0]!)}`);
  safe.name = cls;
  // Giữ các dòng `at ...` của lỗi gốc (đường dẫn mã, không có giá trị cột) để Sentry vẫn chỉ ra chỗ gọi; dòng đầu của stack là message đã lọc ở trên.
  const frames = (typeof (err as { stack?: unknown } | null)?.stack === 'string' ? (err as { stack: string }).stack : '')
    .split('\n')
    .filter((l) => /^\s+at /.test(l))
    .join('\n');
  if (frames) safe.stack = `${cls}: ${safe.message}\n${frames}`;
  sdk.captureException(safe);
}
