import { BadRequestException } from '@nestjs/common';
import type { ZaloBridgeEvent } from '@tubutree/shared-types';

const BRIDGE_STATES = ['CONNECTED', 'CONNECTING', 'NEED_QR', 'KICKED', 'ERROR'];

const isStr = (v: unknown): v is string => typeof v === 'string';
/** Trường tuỳ chọn: thiếu (undefined) hoặc null thì coi là null; có mà sai kiểu thì mới lỗi. */
const optStr = (v: unknown): string | null | undefined => (v === undefined || v === null ? null : isStr(v) ? v : undefined);

/**
 * Thân sự kiện của cầu nối là union theo `type` nên không khai được bằng một DTO class-validator: ValidationPipe toàn cục bỏ qua kiểu
 * interface. Kiểm tay ở đây để field sai kiểu trả 400 thay vì lọt xuống Prisma thành 500. Cầu nối coi 400 là bỏ tin, nên CHỈ trường bắt buộc
 * sai kiểu mới 400; trường tuỳ chọn thiếu (cầu nối cũ) được chuẩn hoá về null.
 */
export function parseBridgeEvent(raw: unknown): ZaloBridgeEvent {
  const bad = (why: string): never => {
    throw new BadRequestException(`Sự kiện cầu nối không hợp lệ: ${why}.`);
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('thân phải là object');
  const e = raw as Record<string, unknown>;

  if (e.type === 'undo') {
    if (!isStr(e.groupId) || !isStr(e.msgId)) return bad('undo thiếu groupId hoặc msgId');
    return raw as ZaloBridgeEvent;
  }

  if (e.type === 'state') {
    if (!isStr(e.state) || !BRIDGE_STATES.includes(e.state)) return bad('state lạ');
    if (!isStr(e.since) || Number.isNaN(new Date(e.since).getTime())) return bad('since phải là ngày');
    const lastError = optStr(e.lastError);
    const zaloUid = optStr(e.zaloUid);
    const displayName = optStr(e.displayName);
    if (lastError === undefined || zaloUid === undefined || displayName === undefined) return bad('state sai kiểu trường');
    return { ...e, type: 'state', state: e.state, since: e.since, lastError, zaloUid, displayName } as ZaloBridgeEvent;
  }

  if (e.type === 'message') {
    if (!isStr(e.groupId) || !isStr(e.msgId) || !isStr(e.cliMsgId) || !isStr(e.uidFrom) || !isStr(e.dName)) return bad('message sai kiểu trường chữ');
    if (typeof e.isSelf !== 'boolean') return bad('isSelf phải là boolean');
    // ts NaN từ cầu nối thành null qua JSON: service vẫn nhận (kiểm Number.isFinite), nên không chặn ở đây kẻo mất tin trả lời.
    if (e.ts !== null && typeof e.ts !== 'number') return bad('ts phải là số');
    const text = optStr(e.text);
    const imageUrl = optStr(e.imageUrl);
    if (text === undefined || imageUrl === undefined) return bad('text/imageUrl sai kiểu');
    if (e.unsupportedType !== undefined && e.unsupportedType !== null && !isStr(e.unsupportedType)) return bad('unsupportedType sai kiểu');
    let quote: { globalMsgId: string; cliMsgId: string; text: string | null } | null = null;
    if (e.quote !== undefined && e.quote !== null) {
      const q = e.quote as Record<string, unknown>;
      if (typeof e.quote !== 'object' || Array.isArray(e.quote) || !isStr(q.globalMsgId) || !isStr(q.cliMsgId)) return bad('quote sai kiểu');
      const qText = optStr(q.text);
      if (qText === undefined) return bad('quote.text sai kiểu');
      quote = { globalMsgId: q.globalMsgId, cliMsgId: q.cliMsgId, text: qText };
    }
    return { ...e, type: 'message', text, imageUrl, quote } as ZaloBridgeEvent;
  }

  return bad('type lạ');
}
