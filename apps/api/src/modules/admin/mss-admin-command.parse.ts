import { createHash } from 'node:crypto';
import { ANY_TUBU_ORDER_CODE_RE } from '@tubutree/shared-types';
import { z } from 'zod';

/** Ba lệnh của hợp đồng orders-console v1: đổi trạng thái, ghi chú nội bộ (W328), xác nhận đã nhận tiền (W337). */
export const MSS_ADMIN_COMMANDS = ['order.status', 'order.staff_note', 'order.confirm_payment'] as const;
export type MssAdminCommandName = (typeof MSS_ADMIN_COMMANDS)[number];

/** Trạng thái MSS được đặt. Huỷ/trả hàng và PENDING_PAYMENT cố ý không có: v1 mở Tubu để làm các việc đó. */
export const MSS_COMMAND_STATUSES = ['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED'] as const;
export const MSS_NOTE_MAX = 500;

export type MssAdminCommandErrorCode = 'invalid_body' | 'empty_note_without_base' | 'command_mismatch' | 'issued_at_mismatch' | 'status_not_allowed';

export class MssAdminCommandParseError extends Error {
  constructor(
    readonly code: MssAdminCommandErrorCode,
    message: string = code,
  ) {
    super(message);
  }
}

const actorSchema = z
  .object({
    mss_user_id: z.string().min(1).max(64),
    mss_username: z.string().min(1).max(128),
    mss_role: z.string().min(1).max(32),
    tubu_user_id: z.string().min(1).max(64),
  })
  .strict();

const envelope = {
  order_code: z.string().regex(ANY_TUBU_ORDER_CODE_RE),
  idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  actor: actorSchema,
  issued_at: z.number().int().positive(),
};

const statusBody = z
  .object({
    command: z.literal('order.status'),
    ...envelope,
    params: z.object({ status: z.string(), note: z.string().max(MSS_NOTE_MAX).optional() }).strict(),
  })
  .strict();

const noteBody = z
  .object({
    command: z.literal('order.staff_note'),
    ...envelope,
    params: z
      .object({
        note: z.string().max(MSS_NOTE_MAX),
        /** Bắt buộc: mốc ghi chú người sửa đang thấy (null = lúc mở chưa có ghi chú). Không có mốc thì không ghi đè mù. */
        base_updated_at: z
          .string()
          .datetime({ offset: true })
          // Cùng một thời điểm ở múi giờ hay độ chính xác khác phải khớp mốc Tubu (toISOString, mili giây): so chuỗi thô thì 409 oan.
          .transform((v) => new Date(v).toISOString())
          .nullable(),
      })
      .strict(),
  })
  .strict();

const confirmBody = z
  .object({
    command: z.literal('order.confirm_payment'),
    ...envelope,
    params: z
      .object({
        /** Số tiền thực nhận (đồng), bắt buộc: Tubu so với tổng đơn, lệch thì 409. MSS không được để Tubu tự điền. */
        amount: z.number().int().min(1).max(1_000_000_000),
        // Chỉ chữ, số và . _ / -: bank_ref đi thẳng vào lịch sử đơn cạnh dấu vết khoá lệnh, không để chữ MSS giả một mã giao dịch hay dấu vết.
        bank_ref: z.string().max(100).regex(/^\s*[A-Za-z0-9._/-]*\s*$/).optional(),
        note: z.string().max(MSS_NOTE_MAX).optional(),
      })
      .strict(),
  })
  .strict();

export interface MssAdminActor {
  mssUserId: string;
  mssUsername: string;
  mssRole: string;
  tubuUserId: string;
}

interface Common {
  orderCode: string;
  idempotencyKey: string;
  actor: MssAdminActor;
  /** sha256 của thân đã chuẩn hoá, bỏ `issued_at` (đổi theo từng lần gửi lại). */
  bodySha256: string;
}

export type ParsedMssAdminCommand =
  | (Common & { command: 'order.status'; status: (typeof MSS_COMMAND_STATUSES)[number]; note: string | undefined })
  | (Common & { command: 'order.confirm_payment'; amount: number; bankRef: string | undefined; note: string | undefined })
  | (Common & { command: 'order.staff_note'; note: string; baseUpdatedAt: string | null });

/** JSON chuẩn: khoá sắp xếp, nên cùng nội dung khác thứ tự khoá vẫn ra cùng băm. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export function mssCommandBodySha256(body: Record<string, unknown>): string {
  const { issued_at: _issuedAt, ...rest } = body;
  return createHash('sha256').update(canonical(rest)).digest('hex');
}

/**
 * Đọc thân lệnh. `routeCommand` là lệnh ghi trên đường dẫn: thân nói lệnh khác thì 400 `command_mismatch` (chữ ký v1 không buộc đường
 * dẫn, nên chính thân phải tự buộc). `issued_at` phải bằng `X-Mss-Timestamp` đã được guard kiểm lệch giờ.
 */
export function parseMssAdminCommand(routeCommand: MssAdminCommandName, body: unknown, timestampHeader: string | undefined): ParsedMssAdminCommand {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new MssAdminCommandParseError('invalid_body');
  const raw = body as Record<string, unknown>;
  if (typeof raw.command === 'string' && raw.command !== routeCommand) throw new MssAdminCommandParseError('command_mismatch');

  const parsed = (routeCommand === 'order.status' ? statusBody : routeCommand === 'order.confirm_payment' ? confirmBody : noteBody).safeParse(raw);
  if (!parsed.success) throw new MssAdminCommandParseError('invalid_body');
  const d = parsed.data;
  if (!timestampHeader || !/^\d+$/.test(timestampHeader) || Number(timestampHeader) !== d.issued_at) throw new MssAdminCommandParseError('issued_at_mismatch');

  const common: Common = {
    orderCode: d.order_code,
    idempotencyKey: d.idempotency_key,
    actor: { mssUserId: d.actor.mss_user_id, mssUsername: d.actor.mss_username, mssRole: d.actor.mss_role, tubuUserId: d.actor.tubu_user_id },
    bodySha256: mssCommandBodySha256(raw),
  };
  if (d.command === 'order.status') {
    const status = d.params.status;
    if (!(MSS_COMMAND_STATUSES as readonly string[]).includes(status)) throw new MssAdminCommandParseError('status_not_allowed');
    return { ...common, command: 'order.status', status: status as (typeof MSS_COMMAND_STATUSES)[number], note: d.params.note?.trim() || undefined };
  }
  if (d.command === 'order.confirm_payment') {
    return { ...common, command: 'order.confirm_payment', amount: d.params.amount, bankRef: d.params.bank_ref?.trim() || undefined, note: d.params.note?.trim() || undefined };
  }
  const note = d.params.note.trim();
  // Chữ rỗng là xoá ghi chú: không có mốc thì không có gì để xoá và không biết mình xoá bản nào.
  if (note === '' && d.params.base_updated_at === null) throw new MssAdminCommandParseError('empty_note_without_base');
  return { ...common, command: 'order.staff_note', note, baseUpdatedAt: d.params.base_updated_at };
}
