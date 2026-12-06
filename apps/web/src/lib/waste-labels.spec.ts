import { describe, expect, it } from 'vitest';
import {
  WASTE_ACTOR_ROLE_LABELS,
  WASTE_ADMIN_SECTIONS,
  WASTE_EVENT_KIND_LABELS,
  WASTE_MATCH_BASIS_LABELS,
  summarizeOpeningHours,
  wasteActorRoleLabel,
  wasteEventKindLabel,
  wasteEventMetaLines,
  WASTE_CLOSE_REASON_LABELS,
  WASTE_GIFT_KIND_LABELS,
  WASTE_GIFT_REDEMPTION_STATUS_LABELS,
  WASTE_GIFT_STATUS_LABELS,
  WASTE_ITEM_STATUS_LABELS,
  WASTE_METHOD_LABELS,
  WASTE_POINT_KIND_LABELS,
  WASTE_POINT_STATUS_LABELS,
  WASTE_REJECTION_REASON_LABELS,
  WASTE_REQUEST_STATUS_LABELS,
  WASTE_SECTION_LABELS,
  WASTE_SHORTFALL_REASON_LABELS,
  WASTE_STAFF_SECTIONS,
  WASTE_UNMATCHED_REASON_LABELS,
} from './waste-labels';
import { expectNoBannedCopy } from '@/test-utils/fixtures/waste-admin';

describe('waste-labels', () => {
  it('nhãn trạng thái món đúng ba giá trị của spec 9', () => {
    expect(Object.values(WASTE_ITEM_STATUS_LABELS)).toEqual(['Đang nhận', 'Sắp nhận', 'Ẩn']);
  });

  it('lý do thiếu đúng bảy nhãn của spec 4.10', () => {
    expect(Object.values(WASTE_SHORTFALL_REASON_LABELS)).toEqual(['Ướt', 'Bẩn', 'Lẫn vật lạ', 'Sai loại', 'Hỏng', 'Không nhận', 'Khác']);
  });

  it('lý do từ chối có đủ 10 mã, thêm Quá khổ / Hàng nguy hại / Chưa trả đủ cước', () => {
    expect(Object.keys(WASTE_REJECTION_REASON_LABELS)).toHaveLength(10);
    expect(WASTE_REJECTION_REASON_LABELS.UNPAID_POSTAGE).toBe('Chưa trả đủ cước');
    expect(WASTE_REJECTION_REASON_LABELS.OVERSIZE).toBe('Quá khổ');
    expect(WASTE_REJECTION_REASON_LABELS.HAZARDOUS).toBe('Hàng nguy hại (pin, hoá chất)');
  });

  it('quà TREE ghi "Góp quỹ trồng cây"', () => {
    expect(WASTE_GIFT_KIND_LABELS.TREE).toBe('Góp quỹ trồng cây');
  });

  it('năm mục theo thứ tự, nhân viên chỉ có Yêu cầu và Quà', () => {
    expect(WASTE_ADMIN_SECTIONS.map((s) => WASTE_SECTION_LABELS[s])).toEqual(['Hàng nhận', 'Điểm nhận', 'Yêu cầu', 'Quà', 'Cấu hình chung']);
    expect(WASTE_STAFF_SECTIONS).toEqual(['requests', 'gifts']);
  });

  it('nhãn bốn cách giao, có shipper lấy tận nhà', () => {
    expect(WASTE_METHOD_LABELS.HOME_PICKUP).toBe('Shipper lấy tận nhà');
    expect(Object.keys(WASTE_METHOD_LABELS)).toEqual(['DROP_OFF', 'MAIL_IN', 'PICKUP', 'HOME_PICKUP']);
  });

  it('không nhãn nào chứa chữ cấm', () => {
    const records: Record<string, string>[] = [
      WASTE_METHOD_LABELS,
      WASTE_REQUEST_STATUS_LABELS,
      WASTE_CLOSE_REASON_LABELS,
      WASTE_SHORTFALL_REASON_LABELS,
      WASTE_REJECTION_REASON_LABELS,
      WASTE_ITEM_STATUS_LABELS,
      WASTE_POINT_STATUS_LABELS,
      WASTE_POINT_KIND_LABELS,
      WASTE_GIFT_KIND_LABELS,
      WASTE_GIFT_STATUS_LABELS,
      WASTE_GIFT_REDEMPTION_STATUS_LABELS,
      WASTE_UNMATCHED_REASON_LABELS,
      WASTE_SECTION_LABELS,
    ];
    expectNoBannedCopy(records.flatMap((r) => Object.values(r)).join(' '));
  });

  it('nhật ký sự kiện: nhãn có chữ, kind lạ là "Sự kiện khác", meta chỉ ra câu đã biết', () => {
    expect(wasteEventKindLabel('REQUEST_CONFIRMED')).toBe('Xác nhận và cộng điểm');
    expect(wasteEventKindLabel('FEE_BANK_PAID')).toBe('Xác nhận chuyển khoản phí lấy tận nơi');
    expect(wasteEventKindLabel('GIFT_FULFIL_DENIED')).toBe('Trao quà bị chặn (chưa có nhóm Kho)');
    expect(wasteEventMetaLines('FEE_BANK_PAID', { amount: 17000, bankRef: 'FT99', lateRefundedToWallet: true })).toEqual([
      'Số tiền: 17.000đ',
      'Mã GD: FT99',
      'Phiếu đã đóng nên hoàn thẳng vào Ví Tubu',
    ]);
    // C-T-WASTE-FEE-2: tài khoản đã xoá nên không cộng Ví: dòng thời gian nói tiền đang GIỮ chờ kế toán hoàn tay (cả sự kiện đóng phiếu mang cờ này).
    const HELD_LINE = 'Tài khoản khách đã xoá: không cộng Ví, tiền đang giữ chờ kế toán hoàn tay';
    expect(wasteEventMetaLines('FEE_BANK_PAID', { amount: 17000, bankRef: 'FT99', lateRefundedToWallet: false, cashRefundSkippedAnonymized: '2026-11-01T00:00:00.000Z' })).toEqual([
      'Số tiền: 17.000đ',
      'Mã GD: FT99',
      HELD_LINE,
    ]);
    expect(wasteEventMetaLines('REQUEST_EXPIRED', { cashRefundSkippedAnonymized: '2026-11-01T00:00:00.000Z' })).toContain(HELD_LINE);
    expect(wasteEventMetaLines('REQUEST_EXPIRED', {})).not.toContain(HELD_LINE);
    expect(wasteEventMetaLines('FEE_BANK_PAID', { amount: 17000, bankRef: 'FT99', lateRefundedToWallet: false })).not.toContain(HELD_LINE);
    expect(wasteEventKindLabel('NOPE')).toBe('Sự kiện khác');
    expect(wasteEventKindLabel('toString')).toBe('Sự kiện khác');
    expect(wasteActorRoleLabel('SYSTEM')).toBe('Hệ thống');
    expect(wasteEventMetaLines('REQUEST_CONFIRMED', null)).toEqual([]);
    expect(wasteEventMetaLines('REQUEST_CONFIRMED', { subjectUserId: 'u-1', device: { ua: 'x' }, before: { status: 'OPEN' } })).toEqual([]);
    expect(wasteEventMetaLines('REQUEST_CONFIRMED', { after: { pointsAwarded: 3000 } })).toEqual(['Cộng 3.000 điểm']);
    expect(wasteEventMetaLines('REQUEST_CONFIRMED', { pointsAwarded: 0 })).toEqual(['Cộng 0 điểm']);
    expect(wasteEventMetaLines('POINTS_REVERSED', { reason: 'Nhầm', pointsAwarded: 17000, pointsTaken: 5000, shortfallPoints: 12000 })).toEqual([
      'Thu hồi 5.000 điểm',
      'Còn thiếu 12.000 điểm chưa thu hồi được',
      'Lý do: Nhầm',
    ]);
    expect(wasteEventMetaLines('POINTS_REVERSED', { pointsTaken: 500, shortfallPoints: 0, reason: ' Nhầm ' })).toEqual(['Thu hồi 500 điểm', 'Lý do: Nhầm']);
    const unmatched = wasteEventMetaLines('PARCEL_UNMATCHED', { reason: 'EXPIRED_REQUEST', unmatchedId: 'x' });
    expect(unmatched).toEqual(['Lý do: Yêu cầu đã hết hạn']);
    expect(unmatched.join(' ')).not.toContain('EXPIRED_REQUEST');
    expect(wasteEventMetaLines('PARCEL_UNMATCHED', { reason: 'SOMETHING_NEW' })).toEqual([]);
    for (const k of ['POINTS_REVERSED', 'REQUEST_CLOSED_LOST', 'REQUEST_REOPENED', 'USER_FLAGS_UPDATED', 'GIFT_CANCELLED', 'GIFT_EXPIRED']) {
      expect(wasteEventMetaLines(k, { reason: 'Khách nhờ' })).toEqual(['Lý do: Khách nhờ']);
    }
    expect(wasteEventMetaLines('UNMATCHED_CLOSED', { reason: 'NO_MATCH' })).toEqual([]);
    expectNoBannedCopy([...Object.values(WASTE_EVENT_KIND_LABELS), ...Object.values(WASTE_ACTOR_ROLE_LABELS), ...Object.values(WASTE_MATCH_BASIS_LABELS)].join(' '));
  });

  it('nhật ký sự kiện: mã vận đơn cũ và mới, kiện khác mã khách nhập', () => {
    const edited = { before: { status: 'IN_TRANSIT', carrier: 'GHN', trackingCode: 'GHN111' }, after: { status: 'IN_TRANSIT', carrier: 'GHN', trackingCode: 'GHN777' } };
    expect(wasteEventMetaLines('TRACKING_EDITED', edited)).toEqual(['Mã vận đơn: GHN · GHN111 → GHN · GHN777']);
    const first = { before: { status: 'OPEN', carrier: null, trackingCode: null }, after: { status: 'IN_TRANSIT', carrier: 'GHN', trackingCode: 'GHN111' } };
    expect(wasteEventMetaLines('TRACKING_SET', first)).toEqual(['Mã vận đơn: GHN · GHN111']);
    expect(wasteEventMetaLines('TRACKING_SET', { after: first.after })).toEqual(['Mã vận đơn: GHN · GHN111']);
    const same = { before: { carrier: 'GHN', trackingCode: 'GHN111' }, after: { carrier: 'GHN', trackingCode: 'GHN111' } };
    expect(wasteEventMetaLines('TRACKING_EDITED', same)).toEqual([]);
    expect(wasteEventMetaLines('TRACKING_EDITED', { before: edited.before })).toEqual([]);
    expect(wasteEventMetaLines('REQUEST_EDITED', edited)).toEqual([]);
    const mismatch = 'Mã vận đơn trên kiện khác mã khách nhập';
    expect(wasteEventMetaLines('PARCEL_RECEIVED', { matchBasis: 'TR_CODE', parcelTrackingNorm: 'X', trackingMismatch: true })).toEqual([
      'Khớp theo mã TR-',
      mismatch,
    ]);
    expect(wasteEventMetaLines('PARCEL_RECEIVED', { matchBasis: 'TR_CODE', trackingMismatch: false })).toEqual(['Khớp theo mã TR-']);
    expect(wasteEventMetaLines('PARCEL_RECEIVED', { matchBasis: 'TR_CODE', trackingMismatch: null })).toEqual(['Khớp theo mã TR-']);
    expect(wasteEventMetaLines('PARCEL_RECEIVED', { matchBasis: 'TR_CODE' })).toEqual(['Khớp theo mã TR-']);
    expect(wasteEventMetaLines('TRACKING_EDITED', { ...edited, subjectUserId: 'u-1', device: { ua: 'x' } }).join(' ')).not.toMatch(/u-1|ua/);
  });

  it('giờ mở cửa: gộp ngày liền nhau cùng khung giờ, bỏ ngày nghỉ', () => {
    const wk = [{ open: '08:00', close: '17:00' }];
    expect(summarizeOpeningHours({})).toEqual([]);
    expect(summarizeOpeningHours({ MON: wk, TUE: wk, WED: wk, SAT: [{ open: '08:00', close: '12:00' }] })).toEqual(['T2–T4 08:00–17:00', 'T7 08:00–12:00']);
    expect(summarizeOpeningHours({ MON: wk, WED: wk })).toEqual(['T2 08:00–17:00', 'T4 08:00–17:00']);
    expect(summarizeOpeningHours({ SUN: [{ open: '08:00', close: '11:00' }, { open: '14:00', close: '17:00' }] })).toEqual(['CN 08:00–11:00, 14:00–17:00']);
  });
});
