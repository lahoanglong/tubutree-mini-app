import { BadRequestException } from '@nestjs/common';
import type { ZaloBridgeEvent } from '@tubutree/shared-types';

const BRIDGE_STATES = ['CONNECTED', 'CONNECTING', 'NEED_QR', 'KICKED', 'ERROR'];

const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

/**
 * Thân sự kiện của cầu nối là union theo `type` nên không khai được bằng một DTO class-validator: ValidationPipe toàn cục bỏ qua kiểu
 * interface. Kiểm tay ở đây để field sai kiểu trả 400 thay vì lọt xuống Prisma thành 500.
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
    if (!isStr(e.since) || Number.isNaN(new Date(e.since).getTime()) || !isStrOrNull(e.lastError) || !isStrOrNull(e.zaloUid) || !isStrOrNull(e.displayName)) return bad('state sai kiểu trường');
    return raw as ZaloBridgeEvent;
  }
  if (e.type === 'message') {
    if (!isStr(e.groupId) || !isStr(e.msgId) || !isStr(e.cliMsgId) || !isStr(e.uidFrom) || !isStr(e.dName)) return bad('message sai kiểu trường chữ');
    if (typeof e.isSelf !== 'boolean') return bad('isSelf phải là boolean');
    // ts NaN từ cầu nối thành null qua JSON: service vẫn nhận (kiểm Number.isFinite), nên không chặn ở đây kẻo mất tin trả lời.
    if (e.ts !== null && typeof e.ts !== 'number') return bad('ts phải là số');
    if (!isStrOrNull(e.text) || !isStrOrNull(e.imageUrl)) return bad('text/imageUrl sai kiểu');
    if (e.unsupportedType !== undefined && !isStr(e.unsupportedType)) return bad('unsupportedType sai kiểu');
    const q = e.quote;
    if (q !== null && q !== undefined) {
      const o = q as Record<string, unknown>;
      if (typeof q !== 'object' || Array.isArray(q) || !isStr(o.globalMsgId) || !isStr(o.cliMsgId) || !isStrOrNull(o.text)) return bad('quote sai kiểu');
    }
    return raw as ZaloBridgeEvent;
  }
  return bad('type lạ');
}
