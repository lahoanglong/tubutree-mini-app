import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { WASTE_CLOSE_REASON_VALUES, WASTE_REJECTION_REASON_VALUES } from '@tubutree/shared-types';
import { WASTE_EXPIRED_DETAIL_TEXT, WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT, WASTE_MAIL_IN_HOLD_EXPIRED_TEXT, WASTE_REJECTION_REASON_TEXT, WASTE_REVERSED_CUSTOMER_REASON, WasteNotifierService, stripTrailingStop } from './waste-notifier.service';
import type { NotificationsService } from '../../notifications/notifications.service';

const make = (fail = false) => {
  const notify = jest.fn(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve()));
  return { svc: new WasteNotifierService({ notify } as unknown as NotificationsService), notify };
};
const req = { id: 'r1', code: 'TR-A2C4E' };
type Call = (s: WasteNotifierService) => Promise<void>;

describe('WasteNotifierService (spec 10.2, 11.6; registry 4.4)', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each<[string, Call, string, string, Record<string, string>, string]>([
    ['parcelReceived', (s) => s.parcelReceived('u1', req, 'ev9'), 'u1', 'WASTE_PARCEL_RECEIVED', { code: 'TR-A2C4E', request_id: 'r1' }, 'waste:r1:RECEIVED:ev9'],
    ['pointsCredited points and drops', (s) => s.pointsCredited('u1', req, 12_000, 4), 'u1', 'WASTE_POINTS_CREDITED', { code: 'TR-A2C4E', result: 'Tubu đã cộng 12.000 Điểm Xanh và 4 giọt nước', request_id: 'r1' }, 'waste:r1:COMPLETED'],
    ['pointsCredited points only', (s) => s.pointsCredited('u1', req, 12_000, 0), 'u1', 'WASTE_POINTS_CREDITED', { code: 'TR-A2C4E', result: 'Tubu đã cộng 12.000 Điểm Xanh', request_id: 'r1' }, 'waste:r1:COMPLETED'],
    ['pointsCredited zero', (s) => s.pointsCredited('u1', req, 0, 0), 'u1', 'WASTE_POINTS_CREDITED', { code: 'TR-A2C4E', result: 'Số đếm được chưa đủ để cộng Điểm Xanh', request_id: 'r1' }, 'waste:r1:COMPLETED'],
    ['pointsCredited zero points with drops', (s) => s.pointsCredited('u1', req, 0, 6), 'u1', 'WASTE_POINTS_CREDITED', { code: 'TR-A2C4E', result: 'Số đếm được chưa đủ để cộng Điểm Xanh, Tubu đã thêm 6 giọt nước vào bình của bạn', request_id: 'r1' }, 'waste:r1:COMPLETED'],
    ['requestRejected HAZARDOUS', (s) => s.requestRejected('u1', req, 'HAZARDOUS'), 'u1', 'WASTE_REQUEST_REJECTED', { code: 'TR-A2C4E', reason: 'có vật không nhận', request_id: 'r1' }, 'waste:r1:REJECTED'],
    ['requestExpired HOLD_EXPIRED', (s) => s.requestExpired('u1', req, 'HOLD_EXPIRED', new Date('2026-10-20T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'hết hạn giữ chỗ, phần trần của bạn đã được trả lại', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-20T03:00:00.000Z'],
    ['requestExpired LOST_AT_WAREHOUSE', (s) => s.requestExpired('u1', req, 'LOST_AT_WAREHOUSE', new Date('2026-10-21T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'kiện bị thất lạc tại kho Tubu, xin lỗi bạn. Bạn nhắn Tubu Tree để được hỗ trợ', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-21T03:00:00.000Z'],
    ['requestExpired PICKUP_NOT_DISPATCHED', (s) => s.requestExpired('u1', req, 'PICKUP_NOT_DISPATCHED', new Date('2026-10-22T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'Tubu chưa sắp xếp được người đến lấy đồ thu kèm đơn, xin lỗi bạn. Bạn có thể gửi về kho Tubu ở lần sau', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-22T03:00:00.000Z'],
    ['requestExpired HOLD_EXPIRED DROP_OFF keeps the generic sentence', (s) => s.requestExpired('u1', { ...req, method: 'DROP_OFF' }, 'HOLD_EXPIRED', new Date('2026-10-20T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'hết hạn giữ chỗ, phần trần của bạn đã được trả lại', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-20T03:00:00.000Z'],
    ['requestExpired HOLD_EXPIRED MAIL_IN points to CSKH with the tracking code', (s) => s.requestExpired('u1', { ...req, method: 'MAIL_IN' }, 'HOLD_EXPIRED', new Date('2026-10-20T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'hết hạn giữ chỗ. Nếu bạn đã gửi kiện, hãy nhắn CSKH kèm mã vận đơn để được hỗ trợ', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-20T03:00:00.000Z'],
    ['requestExpired LOST on MAIL_IN is not rewritten', (s) => s.requestExpired('u1', { ...req, method: 'MAIL_IN' }, 'LOST', new Date('2026-10-21T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'kiện thất lạc trên đường gửi. Bạn nhắn Tubu Tree để được hỗ trợ', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-21T03:00:00.000Z'],
    ['requestExpired HOLD_EXPIRED HOME_PICKUP nói rõ bưu tá chưa tới và điểm ship đã hoàn', (s) => s.requestExpired('u1', { ...req, method: 'HOME_PICKUP' }, 'HOLD_EXPIRED', new Date('2026-10-20T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT.HOLD_EXPIRED!, request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-20T03:00:00.000Z'],
    ['requestExpired PICKUP_NO_SHOW HOME_PICKUP nói bưu tá không lấy được đồ', (s) => s.requestExpired('u1', { ...req, method: 'HOME_PICKUP' }, 'PICKUP_NO_SHOW', new Date('2026-10-20T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT.PICKUP_NO_SHOW!, request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-20T03:00:00.000Z'],
    ['requestExpired lý do HOME_PICKUP không có câu riêng (LOST) dùng câu chung', (s) => s.requestExpired('u1', { ...req, method: 'HOME_PICKUP' }, 'LOST', new Date('2026-10-21T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: WASTE_EXPIRED_DETAIL_TEXT.LOST, request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-21T03:00:00.000Z'],
    ['homePickupClosed dùng lý do do nơi gọi truyền vào', (s) => s.homePickupClosed('u1', req, 'đơn vị vận chuyển không nhận đơn thu gom của bạn. Điểm Xanh trả phí ship đã được hoàn lại', new Date('2026-10-22T03:00:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRED', { code: 'TR-A2C4E', detail: 'đơn vị vận chuyển không nhận đơn thu gom của bạn. Điểm Xanh trả phí ship đã được hoàn lại', request_id: 'r1' }, 'waste:r1:EXPIRED:2026-10-22T03:00:00.000Z'],
    ['requestExpiring DROP_OFF', (s) => s.requestExpiring('u1', req, 'DROP_OFF', new Date('2026-10-20T17:30:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRING', { code: 'TR-A2C4E', until: '21/10/2026', next_step: 'mang đồ tái chế tới điểm nhận', request_id: 'r1' }, 'waste:r1:EXPIRING'],
    ['requestExpiring MAIL_IN', (s) => s.requestExpiring('u1', req, 'MAIL_IN', new Date('2026-10-20T17:30:00.000Z')), 'u1', 'WASTE_REQUEST_EXPIRING', { code: 'TR-A2C4E', until: '21/10/2026', next_step: 'gửi kiện và nhập mã vận đơn', request_id: 'r1' }, 'waste:r1:EXPIRING'],
    ['pickupStarted', (s) => s.pickupStarted('u1', req, new Date('2026-10-20T17:30:00.000Z')), 'u1', 'WASTE_PICKUP_STARTED', { code: 'TR-A2C4E', until: '21/10/2026', request_id: 'r1' }, 'waste:r1:IN_TRANSIT'],
    ['pickupCancelled', (s) => s.pickupCancelled('u1', req), 'u1', 'WASTE_PICKUP_CANCELLED', { code: 'TR-A2C4E', request_id: 'r1' }, 'waste:r1:CANCELLED'],
    ['pointsReversed', (s) => s.pointsReversed('u1', req, 7_000), 'u1', 'WASTE_POINTS_REVERSED', { code: 'TR-A2C4E', points: '7.000', reason: WASTE_REVERSED_CUSTOMER_REASON, request_id: 'r1' }, 'waste:r1:REVERSED'],
    ['shipLocked', (s) => s.shipLocked('u1', new Date('2026-10-18T01:02:03.000Z')), 'u1', 'WASTE_SHIP_LOCKED', {}, 'waste-lock:u1:2026-10-18T01:02:03.000Z'],
    ['giftCancelled refunded', (s) => s.giftCancelled('u1', { id: 'g1', giftName: 'Hạt giống rau' }, 50_000), 'u1', 'WASTE_GIFT_CANCELLED', { gift: 'Hạt giống rau', points_note: ' Tubu đã hoàn 50.000 Điểm Xanh vào tài khoản của bạn.', redemption_id: 'g1' }, 'waste-gift:g1:CANCELLED'],
    ['giftCancelled not refunded', (s) => s.giftCancelled('u1', { id: 'g1', giftName: 'Hạt giống rau' }, 0), 'u1', 'WASTE_GIFT_CANCELLED', { gift: 'Hạt giống rau', points_note: ' Lượt đổi này không được hoàn điểm.', redemption_id: 'g1' }, 'waste-gift:g1:CANCELLED'],
    ['giftExpired', (s) => s.giftExpired('u1', { id: 'g1', giftName: 'Hạt giống rau' }, 50_000), 'u1', 'WASTE_GIFT_EXPIRED', { gift_name: 'Hạt giống rau', points: '50.000', redemption_id: 'g1' }, 'waste-gift:g1:EXPIRED'],
    ['perkReviewed approved', (s) => s.perkReviewed('o1', { id: 'p1', name: 'Tạp hoá Cô Ba' }, true, 'ev5'), 'o1', 'WASTE_PERK_REVIEWED', { point: 'Tạp hoá Cô Ba', result: 'đã được duyệt', point_id: 'p1' }, 'waste-perk:p1:ev5'],
    ['perkReviewed rejected', (s) => s.perkReviewed('o1', { id: 'p1', name: 'Tạp hoá Cô Ba' }, false, 'ev6'), 'o1', 'WASTE_PERK_REVIEWED', { point: 'Tạp hoá Cô Ba', result: 'chưa được duyệt', point_id: 'p1' }, 'waste-perk:p1:ev6'],
  ])('%s', async (_n, call, user, code, data, dedupeKey) => {
    const { svc, notify } = make();
    await expect(call(svc)).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledWith(user, code, data, { dedupeKey });
  });

  it('a failing notify is swallowed with one warning', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc } = make(true);
    await expect(svc.pickupCancelled('u1', req)).resolves.toBeUndefined();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('every rejection and close reason has a text: no full stop at the end, no apostrophe, no voucher, no standalone xu', () => {
    expect(Object.keys(WASTE_REJECTION_REASON_TEXT).sort()).toEqual([...WASTE_REJECTION_REASON_VALUES].sort());
    expect(Object.keys(WASTE_EXPIRED_DETAIL_TEXT).sort()).toEqual([...WASTE_CLOSE_REASON_VALUES].sort());
    for (const t of [...Object.values(WASTE_REJECTION_REASON_TEXT), ...Object.values(WASTE_EXPIRED_DETAIL_TEXT)]) {
      expect(t.endsWith('.')).toBe(false);
      expect(t).not.toContain("'");
      expect(t).not.toMatch(/voucher/i);
      expect(t).not.toMatch(/(?<![\p{L}_])xu(?![\p{L}_])/iu);
    }
  });

  it('câu đóng phiếu HOME_PICKUP: không dấu chấm cuối, không nháy đơn, chỉ gồm lý do thật sự xảy ra với shipper', () => {
    expect(Object.keys(WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT).sort()).toEqual(['FEE_UNPAID', 'HOLD_EXPIRED', 'PICKUP_NO_SHOW', 'SHIP_LOCKED']);
    for (const t of Object.values(WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT)) {
      expect(t!.endsWith('.')).toBe(false);
      expect(t).not.toContain("'");
      expect(t).not.toMatch(/voucher/i);
      expect(t).toContain('Điểm Xanh dùng để trả phí shipper');
    }
  });

  it('pins the rejection and expiry sentences (spec 4.6, 14.1)', () => {
    expect(WASTE_REJECTION_REASON_TEXT).toEqual({ WET: 'hàng bị ướt', DIRTY: 'hàng còn bẩn', FOREIGN_OBJECT: 'có lẫn vật lạ', WRONG_TYPE: 'không đúng loại hàng Tubu nhận', DAMAGED: 'hàng bị hỏng', NOT_ACCEPTED: 'có món Tubu không nhận', OVERSIZE: 'kiện vượt giới hạn cân nặng hoặc kích thước', HAZARDOUS: 'có vật không nhận', UNPAID_POSTAGE: 'kiện còn cước phải trả khi nhận', OTHER: 'lý do khác, Tubu đã ghi chú trong yêu cầu' });
    expect(WASTE_EXPIRED_DETAIL_TEXT).toEqual({ HOLD_EXPIRED: 'hết hạn giữ chỗ, phần trần của bạn đã được trả lại', PICKUP_NO_SHOW: 'kho chưa nhận được đồ thu kèm đơn', PICKUP_NOT_DISPATCHED: 'Tubu chưa sắp xếp được người đến lấy đồ thu kèm đơn, xin lỗi bạn. Bạn có thể gửi về kho Tubu ở lần sau', LOST: 'kiện thất lạc trên đường gửi. Bạn nhắn Tubu Tree để được hỗ trợ', LOST_AT_WAREHOUSE: 'kiện bị thất lạc tại kho Tubu, xin lỗi bạn. Bạn nhắn Tubu Tree để được hỗ trợ', SHIP_LOCKED: 'đường gửi kho và thu kèm đơn đang tạm dừng', ORDER_CANCELLED: 'đơn mua gắn kèm đã bị huỷ', FEE_UNPAID: 'quá hạn chuyển khoản phần phí lấy tận nơi còn thiếu' });
  });

  it('renders the LOST close inside the seed template as one sentence with one verb and the contact step (finding 11)', () => {
    const seed = readFileSync(join(__dirname, '../../../../prisma/seed.ts'), 'utf-8');
    const template = /code: 'WASTE_REQUEST_EXPIRED'[^\n]*bodyTemplate: '([^']+)'/u.exec(seed)?.[1] ?? '';
    const rendered = template.replace('{{code}}', 'TR-ABCDE').replace('{{detail}}', WASTE_EXPIRED_DETAIL_TEXT.LOST);
    expect(rendered).toBe('Yêu cầu TR-ABCDE đã đóng: kiện thất lạc trên đường gửi. Bạn nhắn Tubu Tree để được hỗ trợ.');
    expect(rendered.match(/đã đóng/gu)).toHaveLength(1);
    expect(rendered).not.toContain('..');
  });

  it('the MAIL_IN hold-expired sentence promises nothing: no reopen, no points, no full stop at the end', () => {
    expect(WASTE_MAIL_IN_HOLD_EXPIRED_TEXT).toBe('hết hạn giữ chỗ. Nếu bạn đã gửi kiện, hãy nhắn CSKH kèm mã vận đơn để được hỗ trợ');
    expect(WASTE_MAIL_IN_HOLD_EXPIRED_TEXT.endsWith('.')).toBe(false);
    expect(WASTE_MAIL_IN_HOLD_EXPIRED_TEXT).not.toMatch(/mở lại|cộng|hoàn|điểm/iu);
  });

  it('stripTrailingStop removes trailing dots and spaces only', () => {
    expect(stripTrailingStop(' Gian lận số lượng... ')).toBe('Gian lận số lượng');
    expect(stripTrailingStop('Đã kiểm 3.5 kg')).toBe('Đã kiểm 3.5 kg');
  });

  it('passes each of the twelve codes as a string literal to notify (notification-templates-seed gate)', () => {
    const src = readFileSync(join(__dirname, 'waste-notifier.service.ts'), 'utf-8');
    for (const code of ['WASTE_PARCEL_RECEIVED', 'WASTE_POINTS_CREDITED', 'WASTE_REQUEST_REJECTED', 'WASTE_REQUEST_EXPIRED', 'WASTE_REQUEST_EXPIRING', 'WASTE_PICKUP_STARTED', 'WASTE_PICKUP_CANCELLED', 'WASTE_POINTS_REVERSED', 'WASTE_SHIP_LOCKED', 'WASTE_GIFT_CANCELLED', 'WASTE_GIFT_EXPIRED', 'WASTE_PERK_REVIEWED']) {
      expect(src).toMatch(new RegExp(`notify\\(\\s*\\w+,\\s*'${code}'`));
    }
  });
});
