import { BadRequestException, ConflictException } from '@nestjs/common';
import type { WasteConfirmLineInput, WasteShortfallReason } from '@tubutree/shared-types';
import { lineDrops, linePoints } from '../waste-points';

export interface WasteStoredLine {
  id: string;
  itemId: string;
  declaredQty: number;
  unitsPerPoint: number;
  pointsPerGroup: number;
  dropsPerUnit: number;
  gramsPerUnit: number | null;
}

export interface WasteValidatedLine {
  lineId: string;
  itemId: string;
  declaredQty: number;
  receivedQty: number;
  shortfallReason: WasteShortfallReason | null;
  pointsAwarded: number;
  drops: number;
}

const STALE_REQUEST = 'Khách vừa sửa yêu cầu, bạn tra lại mã';
const RECEIVED_OUT_OF_RANGE = 'Số thực nhận phải là số nguyên từ 0 tới số khai';
const SHORT_NEEDS_REASON = 'Dòng nhận thiếu phải có lý do';

/**
 * Checks the desk's confirm body against the lines stored on the request (spec 15.5 step 5). The rates come from the
 * stored snapshot, never from the catalogue, so a later rate change cannot alter what the customer was promised.
 * Pure: totals and the grant ceiling are checked by the caller.
 */
export function validateConfirmLines(stored: ReadonlyArray<WasteStoredLine>, body: ReadonlyArray<WasteConfirmLineInput>): WasteValidatedLine[] {
  if (body.length !== stored.length) throw new ConflictException(STALE_REQUEST);
  const byItem = new Map<string, WasteConfirmLineInput>();
  for (const b of body) {
    if (byItem.has(b.itemId)) throw new ConflictException(STALE_REQUEST);
    byItem.set(b.itemId, b);
  }
  for (const s of stored) {
    const b = byItem.get(s.itemId);
    if (!b || b.declaredQty !== s.declaredQty) throw new ConflictException(STALE_REQUEST);
  }

  return stored.map((s) => {
    const b = byItem.get(s.itemId) as WasteConfirmLineInput;
    const received = b.receivedQty;
    if (!Number.isInteger(received) || received < 0 || received > s.declaredQty) throw new BadRequestException(RECEIVED_OUT_OF_RANGE);
    const short = received < s.declaredQty;
    if (short && !b.shortfallReason) throw new BadRequestException(SHORT_NEEDS_REASON);
    return {
      lineId: s.id,
      itemId: s.itemId,
      declaredQty: s.declaredQty,
      receivedQty: received,
      shortfallReason: short ? (b.shortfallReason as WasteShortfallReason) : null,
      pointsAwarded: linePoints(received, s),
      drops: lineDrops(received, s),
    };
  });
}

/** Số nhận tối đa một dòng khi cộng theo số thực nhận: chặn gõ nhầm, không phải hạn mức khách. */
export const WASTE_RECEIVED_QTY_MAX = 1_000_000;

const RECEIVED_NOT_VALID = 'Số thực nhận phải là số nguyên không âm';
const ITEM_NOT_CREDITABLE = 'Món này không nhận cộng điểm được, bạn kiểm lại món';

export interface WasteCreditRate {
  itemId: string;
  itemCode: string;
  itemName: string;
  unitLabel: string;
  unitsPerPoint: number;
  pointsPerGroup: number;
  dropsPerUnit: number;
  gramsPerUnit: number | null;
}

export interface WasteCreditLine extends Omit<WasteValidatedLine, 'lineId'> {
  /** null = dòng mới do kho thêm (món khách không khai), cần insert. */
  lineId: string | null;
  newLine: WasteCreditRate | null;
}

/**
 * W424 (khách TỰ MANG TỚI, cờ `waste.received_credit_enabled`): điểm tính trên số thực nhận, kể cả nhiều hơn số khai và món không khai.
 * Dòng đã lưu phải có đủ trong thân (khai đúng số đã lưu), nhận thiếu vẫn cần lý do. Món không khai phải khai 0 và nằm trong `creditable`
 * (danh mục món đang bật và được cộng ở đường này): nhận 0 thì bỏ qua. Giá của dòng mới lấy từ danh mục lúc xác nhận.
 * Trần điểm tháng và trần điểm một yêu cầu do bên gọi kiểm sau khi cộng.
 */
export function validateCreditLines(
  stored: ReadonlyArray<WasteStoredLine>,
  body: ReadonlyArray<WasteConfirmLineInput>,
  creditable: ReadonlyMap<string, WasteCreditRate>,
): WasteCreditLine[] {
  const byItem = new Map<string, WasteConfirmLineInput>();
  for (const b of body) {
    if (byItem.has(b.itemId)) throw new ConflictException(STALE_REQUEST);
    byItem.set(b.itemId, b);
  }
  const storedIds = new Set(stored.map((s) => s.itemId));
  for (const s of stored) {
    const b = byItem.get(s.itemId);
    if (!b || b.declaredQty !== s.declaredQty) throw new ConflictException(STALE_REQUEST);
  }
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= WASTE_RECEIVED_QTY_MAX;

  const out: WasteCreditLine[] = stored.map((s) => {
    const received = (byItem.get(s.itemId) as WasteConfirmLineInput).receivedQty;
    if (!ok(received)) throw new BadRequestException(RECEIVED_NOT_VALID);
    const short = received < s.declaredQty;
    const reason = (byItem.get(s.itemId) as WasteConfirmLineInput).shortfallReason;
    if (short && !reason) throw new BadRequestException(SHORT_NEEDS_REASON);
    return {
      lineId: s.id,
      itemId: s.itemId,
      declaredQty: s.declaredQty,
      receivedQty: received,
      shortfallReason: short ? (reason as WasteShortfallReason) : null,
      pointsAwarded: linePoints(received, s),
      drops: lineDrops(received, s),
      newLine: null,
    };
  });

  for (const b of body) {
    if (storedIds.has(b.itemId)) continue;
    if (b.declaredQty !== 0) throw new ConflictException(STALE_REQUEST);
    if (!ok(b.receivedQty)) throw new BadRequestException(RECEIVED_NOT_VALID);
    const rate = creditable.get(b.itemId);
    if (!rate) throw new BadRequestException(ITEM_NOT_CREDITABLE);
    if (b.receivedQty === 0) continue;
    out.push({
      lineId: null,
      itemId: b.itemId,
      declaredQty: 0,
      receivedQty: b.receivedQty,
      shortfallReason: null,
      pointsAwarded: linePoints(b.receivedQty, rate),
      drops: lineDrops(b.receivedQty, rate),
      newLine: rate,
    });
  }
  return out;
}
