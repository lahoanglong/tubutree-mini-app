import { Prisma } from '@prisma/client';
import { maskPhoneLikeRuns } from './mask-pii';

/**
 * Lỗi Prisma hay chèn GIÁ TRỊ cột vào `message` (đoạn mã gọi của Validation, `Key (phone)=(...)` của P2010, giá trị sai kiểu của P2005-P2007/P2023),
 * nên log và Sentry không dùng message thô. Chỉ các mã dưới đây có message không mang giá trị khách (tên ràng buộc/trường, không có giá trị).
 */
const MESSAGE_SAFE_CODES = new Set(['P2002', 'P2025', 'P2003', 'P2034', 'P2028', 'P2024']);

const SAFE_P2028 = /^Transaction API error: (Transaction already closed|Unable to start a transaction|Transaction not found)/;

const PRISMA_ERROR_CLASSES = [
  Prisma.PrismaClientKnownRequestError,
  Prisma.PrismaClientValidationError,
  Prisma.PrismaClientInitializationError,
  Prisma.PrismaClientUnknownRequestError,
  Prisma.PrismaClientRustPanicError,
];

export function isPrismaError(err: unknown): err is Error {
  if (PRISMA_ERROR_CLASSES.some((c) => err instanceof c)) return true;
  // Dự phòng theo tên lớp: hai bản @prisma/client trong cùng tiến trình (hoặc lỗi qua ranh giới module) làm instanceof trượt, và lỗi lọt qua sẽ in message mang giá trị cột.
  return err instanceof Error && /^PrismaClient\w*Error$/.test(err.constructor?.name ?? '');
}

/** Dòng đầu của message không mang giá trị cột (chỉ đầu mục lỗi chung của Prisma); dòng khác bị ẩn. */
const SAFE_FIRST_LINE = [
  /^Invalid `prisma\.\w+\.\w+\(\)` invocation:?$/,
  /^Can't reach database server at/,
  /^Timed out fetching a new connection from the connection pool/,
  /^Server has closed the connection/,
  /^Error querying the database/,
  /^Unable to start a transaction in the given time/,
];

export function stackFrames(err: Error): string {
  return (err.stack ?? '')
    .split('\n')
    .filter((l) => /^\s+at /.test(l))
    .join('\n');
}

/** Tóm tắt không có giá trị cột: mã, model, tên trường, target, mã Postgres; với Validation/Unknown thêm dòng đầu đã che số giống SĐT. */
export function safePrismaLogText(err: Error): { summary: string; frames: string } {
  const msg = err.message ?? '';
  const meta = (err as { meta?: { modelName?: unknown; target?: unknown } }).meta;
  const rawCode = (err as { code?: unknown }).code;
  const code = typeof rawCode === 'string' ? rawCode : undefined;
  const model = (typeof meta?.modelName === 'string' ? meta.modelName : undefined) ?? /prisma\.(\w+)\./.exec(msg)?.[1];
  const targets = Array.isArray(meta?.target) ? meta.target.filter((t): t is string => typeof t === 'string') : typeof meta?.target === 'string' ? [meta.target] : [];
  const fields = [...new Set([...msg.matchAll(/(?:Argument|argument|field) `(\w+)`/g)].map((m) => m[1]!))];
  const pg = /[Cc]ode:\s*[`"](\w{5})[`"]/.exec(msg)?.[1];
  const parts: string[] = [];
  if (code) parts.push(`${err.constructor.name} ${code}`);
  else {
    const first = (msg.split('\n')[0] ?? '').trim();
    parts.push(SAFE_FIRST_LINE.some((re) => re.test(first)) ? maskPhoneLikeRuns(first.slice(0, 200)) : `${err.constructor?.name ?? 'PrismaError'} (message đã ẩn)`);
  }
  if (model) parts.push(`model=${model}`);
  if (targets.length > 0) parts.push(`target=${targets.join(',')}`);
  if (fields.length > 0) parts.push(`fields=${fields.join(',')}`);
  if (pg) parts.push(`pg=${pg}`);
  return { summary: parts.join(' | '), frames: stackFrames(err) };
}

/** Message dùng để log lỗi Prisma CÓ mã: giữ nguyên cho mã an toàn, còn lại chỉ bản tóm tắt. */
export function safePrismaMessage(err: Error): string {
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && MESSAGE_SAFE_CODES.has(code)) {
    // Chỉ DÒNG CUỐI không rỗng: phần đầu của message Prisma là header "Invalid `prisma.x.y()` invocation", đường dẫn tệp và khung mã nguồn
    // (có thể kèm đối số ở bản chạy thử), lý do thật nằm ở dòng cuối.
    const lines = err.message.split('\n').map((l) => l.trim()).filter(Boolean);
    const last = lines[lines.length - 1] ?? '';
    // P2028 còn mang chữ tự do của lớp giao dịch: chỉ giữ ba lý do quen, còn lại về bản tóm tắt.
    if (code === 'P2028' && !SAFE_P2028.test(last)) return safePrismaLogText(err).summary;
    if (last) return last;
  }
  return safePrismaLogText(err).summary;
}

/** Chuỗi lỗi để ghép vào log ở bất kỳ chỗ nào: lỗi Prisma không bao giờ in message thô. */
export function safeErrorText(err: unknown): string {
  // Mã có message an toàn (P2002, P2025, P2003, P2034, P2028, P2024): giữ chữ đọc được trong log; mã khác và lỗi không mã chỉ ra bản tóm tắt.
  if (isPrismaError(err)) return safePrismaMessage(err);
  return err instanceof Error ? err.message : String(err);
}

/**
 * Câu cho GHI CHÚ mà nhân viên đọc (ghi chú đơn, lastError hiển thị trong admin): không tên lớp Prisma, không message; chỉ "lỗi hệ thống (P2034)"
 * khi có mã, "lỗi hệ thống" khi không. Lỗi thường giữ message.
 */
export function staffErrorNote(err: unknown): string {
  if (isPrismaError(err)) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? `lỗi hệ thống (${code})` : 'lỗi hệ thống';
  }
  return err instanceof Error ? err.message : String(err);
}

/** Ngăn xếp cho tham số thứ hai của logger.error: lỗi Prisma chỉ các dòng "at ..." (stack gốc bắt đầu bằng message mang giá trị cột), lỗi thường nguyên stack. */
export function safeErrorStack(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined;
  return isPrismaError(err) ? safePrismaLogText(err).frames : (err as Error).stack;
}

/** Dùng cho handler unhandledRejection: stack cho lỗi thường, tóm tắt + frame cho lỗi Prisma, chuỗi cho giá trị khác. */
export function describeRejection(reason: unknown): string {
  if (isPrismaError(reason)) {
    const { summary, frames } = safePrismaLogText(reason);
    return frames ? `${summary}\n${frames}` : summary;
  }
  return reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
}
