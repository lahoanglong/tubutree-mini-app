import type { OrderStatus } from '@prisma/client';
import {
  addressEditable,
  countCustomerEdits,
  customerEditBlock,
  ORDER_EDIT_HISTORY_NOTE,
  ORDER_EDIT_MAX,
  orderEditHistoryNote,
  orderEditRefusalMessage,
  orderPhoneEditHistoryWhere,
  planCustomerEdit,
  snapshotOf,
  zoneExtrasOf,
  type OrderEditFacts,
  type OrderEditRefusal,
} from './order-customer-edit';
import { SUBSCRIPTION_NOTE_SEP, SUBSCRIPTION_ORDER_NOTE } from '../subscriptions/subscription-note';

const base: OrderEditFacts = {
  type: 'RETAIL',
  status: 'CONFIRMED',
  fulfiller: 'TUBU',
  placedForCustomer: false,
  guestTokenHash: null,
  hasRecyclingPickup: false,
  gomdonOrderId: null,
  gomdonPartnerCode: null,
  gomdonStatus: null,
  autoCancelBlockedAt: null,
  shippingCode: null,
  shippingPartner: null,
  shippedAt: null,
  pancakeOrderId: null,
  pancakePushStatus: null,
  pancakePushClaimedAt: null,
};
const on = { flagOn: true, editsUsed: 0 };

describe('customerEditBlock', () => {
  it('đơn lẻ của kho Tubu, đã xác nhận hoặc chờ thanh toán: sửa được', () => {
    expect(customerEditBlock(base, on)).toBeNull();
    expect(customerEditBlock({ ...base, status: 'PENDING_PAYMENT' }, on)).toBeNull();
  });

  it('cờ tắt: DISABLED trước mọi lý do khác', () => {
    expect(customerEditBlock({ ...base, status: 'DELIVERED', guestTokenHash: 'h' }, { flagOn: false, editsUsed: 9 })).toBe('DISABLED');
  });

  it.each<OrderStatus>(['PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED', 'CANCELLED'])('trạng thái %s: NOT_EDITABLE_STATUS', (status) => {
    expect(customerEditBlock({ ...base, status }, on)).toBe('NOT_EDITABLE_STATUS');
  });

  it.each<[string, Partial<OrderEditFacts>]>([
    ['đơn vãng lai (kể cả đã gộp vào tài khoản)', { guestTokenHash: 'hash' }],
    ['đại lý', { type: 'DEALER' }],
    ['CTV lên hộ người nhận', { placedForCustomer: true }],
    ['gian hàng tự giao', { fulfiller: 'MERCHANT' }],
    ['đơn thu gom tái chế', { hasRecyclingPickup: true }],
    ['có vận đơn Gomdon', { gomdonOrderId: 'G1' }],
    ['có trạng thái Gomdon', { gomdonStatus: 'AWAITING_PAYMENT' }],
  ])('%s: NOT_ELIGIBLE (kể cả khi trạng thái đã đóng gói)', (_l, over) => {
    expect(customerEditBlock({ ...base, ...over }, on)).toBe('NOT_ELIGIBLE');
    expect(customerEditBlock({ ...base, ...over, status: 'PACKED' }, on)).toBe('NOT_ELIGIBLE');
  });

  it.each<[string, Partial<OrderEditFacts>]>([
    ['hệ thống thôi tự huỷ (Pancake đã gửi hàng)', { autoCancelBlockedAt: new Date() }],
    ['đã có mã vận đơn hãng', { shippingCode: 'GHN123', shippingPartner: 'GHN' }],
    ['đã báo gửi hàng', { shippedAt: new Date() }],
  ])('%s: HANDED_OVER', (_l, over) => {
    expect(customerEditBlock({ ...base, ...over }, on)).toBe('HANDED_OVER');
  });

  it('lệnh tạo đơn Pancake đang bay: SYNCING', () => {
    expect(customerEditBlock({ ...base, pancakePushStatus: 'PUSHING' }, on)).toBe('SYNCING');
    expect(customerEditBlock({ ...base, pancakePushClaimedAt: new Date() }, on)).toBe('SYNCING');
    expect(customerEditBlock({ ...base, pancakePushStatus: 'PUSHING', pancakeOrderId: 'P1' }, on)).toBe('SYNCING');
  });

  it('quá cửa sổ tự đẩy (STALE): NOT_ELIGIBLE, kho có thể đã lên đơn tay mà Tubu không có mã', () => {
    expect(customerEditBlock({ ...base, pancakePushStatus: 'STALE' }, on)).toBe('NOT_ELIGIBLE');
    expect(customerEditBlock({ ...base, pancakePushStatus: 'STALE', pancakeOrderId: 'P1' }, on)).toBe('NOT_ELIGIBLE');
  });

  it('đã lên Pancake xong (có mã, không PUSHING): sửa được, dấu gửi cũ không chặn', () => {
    expect(customerEditBlock({ ...base, pancakeOrderId: 'P1', pancakePushStatus: 'SYNCED', pancakePushClaimedAt: new Date() }, on)).toBeNull();
  });

  it(`đủ ${ORDER_EDIT_MAX} lần sửa: EDIT_LIMIT`, () => {
    expect(customerEditBlock(base, { flagOn: true, editsUsed: ORDER_EDIT_MAX - 1 })).toBeNull();
    expect(customerEditBlock(base, { flagOn: true, editsUsed: ORDER_EDIT_MAX })).toBe('EDIT_LIMIT');
  });
});

describe('orderEditRefusalMessage', () => {
  const reasons: OrderEditRefusal[] = [
    'DISABLED',
    'NOT_ELIGIBLE',
    'NOT_EDITABLE_STATUS',
    'HANDED_OVER',
    'PACKING_ON_PANCAKE',
    'PANCAKE_UNREACHABLE',
    'SYNCING',
    'EDIT_LIMIT',
    'PROVINCE_CHANGED',
    'PROVINCE_LOCKED',
  ];
  it.each(reasons)('%s có câu tiếng Việt riêng', (r) => {
    const msg = orderEditRefusalMessage(r, 'Hà Nội');
    expect(msg.length).toBeGreaterThan(10);
    expect(msg).not.toMatch(/undefined|null/);
  });
  it('đơn Huế còn ghi tên cũ: câu cho khách ghi "Huế"', () => {
    for (const old of ['Thừa Thiên Huế', 'Tỉnh Thừa Thiên - Huế', 'Thừa Thiên Huế'.normalize('NFD'), 'Thừa Thiên – Huế', 'Thua Thien Hue']) {
      expect(orderEditRefusalMessage('PROVINCE_CHANGED', old)).toContain('trong Huế.');
    }
  });
  it('PROVINCE_CHANGED ghi tên tỉnh của đơn', () => {
    expect(orderEditRefusalMessage('PROVINCE_CHANGED', 'Hà Nội')).toBe('Chỉ đổi được địa chỉ trong Hà Nội. Muốn giao tỉnh khác, bạn huỷ đơn rồi đặt lại nhé.');
    expect(orderEditRefusalMessage('PROVINCE_CHANGED')).toContain('tỉnh/thành của đơn');
  });
});

const snap = {
  recipient: 'Lan',
  phone: '0912345678',
  province: 'Hà Nội',
  district: '',
  ward: 'Phường Ba Đình',
  street: '12 Kim Mã',
  provinceCode: '84_VN01',
  districtCode: '',
  wardCode: '84_VN0100004',
};
const current = { shippingAddress: snap, note: 'Giao giờ hành chính', notifyRecipientZalo: false, source: 'checkout' as string | null };
const addr = { recipient: 'Lan', phone: '0912345678', ward: 'Phường Ba Đình', street: '12 Kim Mã', provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN0100004' };

describe('planCustomerEdit', () => {
  it('đổi phường + số nhà + ghi chú: giữ tên tỉnh và mã tỉnh của đơn', () => {
    const plan = planCustomerEdit(current, {
      address: { ...addr, ward: 'Phường Giảng Võ', wardCode: '84_VN0100007', street: '5 Giảng Võ' },
      note: 'Gọi trước khi giao',
    });
    expect(plan).toEqual({
      kind: 'WRITE',
      shippingAddress: { ...snap, ward: 'Phường Giảng Võ', wardCode: '84_VN0100007', street: '5 Giảng Võ' },
      note: 'Gọi trước khi giao',
      disableRecipientZalo: false,
      changed: ['phường/xã', 'số nhà', 'ghi chú'],
      addressChanged: true,
    });
  });

  it('khác tỉnh: PROVINCE_CHANGED (so sau trim), không ghi gì', () => {
    expect(planCustomerEdit(current, { address: { ...addr, provinceCode: '84_VN79' } })).toEqual({ kind: 'REFUSED', reason: 'PROVINCE_CHANGED' });
    expect(planCustomerEdit(current, { address: { ...addr, provinceCode: ' 84_VN01 ', street: '1 A' } }).kind).toBe('WRITE');
  });

  it('đơn cũ thiếu mã tỉnh hoặc mã tỉnh hệ cũ: địa chỉ khoá (PROVINCE_LOCKED), ghi chú vẫn sửa được', () => {
    const old = { ...current, shippingAddress: { ...snap, provinceCode: '' } };
    expect(planCustomerEdit(old, { address: addr })).toEqual({ kind: 'REFUSED', reason: 'PROVINCE_LOCKED' });
    expect(planCustomerEdit({ ...current, shippingAddress: { ...snap, provinceCode: '01' } }, { address: addr })).toEqual({ kind: 'REFUSED', reason: 'PROVINCE_LOCKED' });
    expect(planCustomerEdit(old, { note: 'mới' })).toMatchObject({ kind: 'WRITE', changed: ['ghi chú'], addressChanged: false });
  });

  it('không đổi gì (trim, +84 ↔ 0, ghi chú trùng): NOOP', () => {
    expect(planCustomerEdit(current, { address: { ...addr, recipient: ' Lan ', phone: '+84912345678' }, note: ' Giao giờ hành chính ' })).toEqual({ kind: 'NOOP' });
    expect(planCustomerEdit(current, { note: undefined })).toEqual({ kind: 'NOOP' });
  });

  it("ghi chú '' hoặc null: xoá ghi chú", () => {
    expect(planCustomerEdit(current, { note: '' })).toMatchObject({ kind: 'WRITE', note: null, changed: ['ghi chú'] });
    expect(planCustomerEdit(current, { note: null })).toMatchObject({ kind: 'WRITE', note: null });
    expect(planCustomerEdit({ ...current, note: null }, { note: '  ' })).toEqual({ kind: 'NOOP' });
  });

  it('đổi SĐT khi đang báo Zalo người nhận: tắt báo Zalo; không đổi SĐT thì giữ', () => {
    const zalo = { ...current, notifyRecipientZalo: true };
    expect(planCustomerEdit(zalo, { address: { ...addr, phone: '0987654321' } })).toMatchObject({ disableRecipientZalo: true, changed: ['SĐT'] });
    expect(planCustomerEdit(zalo, { address: { ...addr, recipient: 'Mai' } })).toMatchObject({ disableRecipientZalo: false, changed: ['người nhận'] });
    expect(planCustomerEdit(current, { address: { ...addr, phone: '0987654321' } })).toMatchObject({ disableRecipientZalo: false });
  });

  it('chỉ ghi chú đổi: ảnh chụp địa chỉ giữ nguyên', () => {
    const plan = planCustomerEdit(current, { address: { ...addr, phone: '+84912345678' }, note: 'mới' });
    expect(plan).toMatchObject({ kind: 'WRITE', shippingAddress: snap, addressChanged: false, changed: ['ghi chú'] });
  });

  it('quận (tên và mã) giữ của đơn, không lấy của client: hệ 2 cấp không có quận để đổi', () => {
    const withDistrict = { ...current, shippingAddress: { ...snap, district: 'Quận Ba Đình', districtCode: 'D01' } };
    expect(planCustomerEdit(withDistrict, { address: { ...addr, districtCode: 'D99' } })).toEqual({ kind: 'NOOP' });
    const plan = planCustomerEdit(withDistrict, { address: { ...addr, districtCode: 'D99', street: '7 Kim Mã' } });
    expect(plan).toMatchObject({ kind: 'WRITE', changed: ['số nhà'], shippingAddress: { district: 'Quận Ba Đình', districtCode: 'D01', street: '7 Kim Mã' } });
  });

  describe('phường theo mã (NIT 4 w40-02): tên danh mục khác tên đang lưu cùng mã không tính là sửa', () => {
    const shortName = { ...current, shippingAddress: { ...snap, ward: 'P. Ba Đình' } };

    it('cùng wardCode, chỉ khác tên (người gọi đã thay bằng tên danh mục): NOOP, không mất lượt', () => {
      expect(planCustomerEdit(shortName, { address: addr })).toEqual({ kind: 'NOOP' });
    });

    it('cùng wardCode, sửa trường khác: giữ tên phường đang lưu, không ghi lại tên danh mục', () => {
      const plan = planCustomerEdit(shortName, { address: { ...addr, street: '7 Kim Mã' } });
      expect(plan).toMatchObject({ kind: 'WRITE', changed: ['số nhà'], shippingAddress: { ward: 'P. Ba Đình', wardCode: '84_VN0100004', street: '7 Kim Mã' } });
    });

    it('khác wardCode: đổi phường, lấy tên mới', () => {
      const plan = planCustomerEdit(shortName, { address: { ...addr, ward: 'Phường Giảng Võ', wardCode: '84_VN0100007' } });
      expect(plan).toMatchObject({ kind: 'WRITE', changed: ['phường/xã'], shippingAddress: { ward: 'Phường Giảng Võ', wardCode: '84_VN0100007' } });
    });

    it('đơn cũ không có wardCode: so cả mã lẫn tên như trước', () => {
      const noCode = { ...current, shippingAddress: { ...snap, ward: 'P. Ba Đình', wardCode: '' } };
      expect(planCustomerEdit(noCode, { address: { ...addr, wardCode: '' } })).toMatchObject({ kind: 'WRITE', changed: ['phường/xã'], shippingAddress: { ward: 'Phường Ba Đình' } });
      expect(planCustomerEdit(noCode, { address: { ...addr, ward: 'P. Ba Đình', wardCode: '' } })).toEqual({ kind: 'NOOP' });
      expect(planCustomerEdit(noCode, { address: addr })).toMatchObject({ kind: 'WRITE', changed: ['phường/xã'], shippingAddress: { wardCode: '84_VN0100004' } });
    });
  });
});

describe('planCustomerEdit — đơn đặt định kỳ giữ dấu hệ thống trong ghi chú', () => {
  const sub = { ...current, source: 'subscription', note: SUBSCRIPTION_ORDER_NOTE };

  it('khách thêm ghi chú: lưu `dấu · phần của khách`', () => {
    expect(planCustomerEdit(sub, { note: ' Giao giờ HC ' })).toMatchObject({
      kind: 'WRITE',
      note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC`,
      changed: ['ghi chú'],
      addressChanged: false,
    });
  });

  it('sửa phần của khách: so và thay đúng phần đó, dấu ở lại', () => {
    const withCustomer = { ...sub, note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC` };
    expect(planCustomerEdit(withCustomer, { note: 'Gọi trước 15 phút' })).toMatchObject({
      kind: 'WRITE',
      note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Gọi trước 15 phút`,
    });
    // Màn khách điền sẵn phần của khách (chi tiết đơn trả customerFacingNote): gửi lại đúng chữ đó là không đổi.
    expect(planCustomerEdit(withCustomer, { note: 'Giao giờ HC' })).toEqual({ kind: 'NOOP' });
  });

  it('khách xoá trắng: còn đúng dấu, không bao giờ mất dấu', () => {
    const withCustomer = { ...sub, note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC` };
    expect(planCustomerEdit(withCustomer, { note: '' })).toMatchObject({ kind: 'WRITE', note: SUBSCRIPTION_ORDER_NOTE, changed: ['ghi chú'] });
    expect(planCustomerEdit(withCustomer, { note: null })).toMatchObject({ kind: 'WRITE', note: SUBSCRIPTION_ORDER_NOTE });
    // Đơn chưa có phần của khách: xoá trắng là không đổi gì.
    expect(planCustomerEdit(sub, { note: '' })).toEqual({ kind: 'NOOP' });
    expect(planCustomerEdit(sub, { note: null })).toEqual({ kind: 'NOOP' });
  });

  it('khách dán lại nguyên ghi chú có dấu: NOOP', () => {
    expect(planCustomerEdit(sub, { note: SUBSCRIPTION_ORDER_NOTE })).toEqual({ kind: 'NOOP' });
    const withCustomer = { ...sub, note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC` };
    expect(planCustomerEdit(withCustomer, { note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC` })).toEqual({ kind: 'NOOP' });
    expect(planCustomerEdit(sub, { note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Mới` })).toMatchObject({
      note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Mới`,
    });
  });

  it('sửa riêng địa chỉ: ghi chú lưu giữ nguyên từng chữ (kể cả ghi chú cũ không mở đầu bằng dấu)', () => {
    expect(planCustomerEdit(sub, { address: { ...addr, street: '9 Kim Mã' } })).toMatchObject({ kind: 'WRITE', note: SUBSCRIPTION_ORDER_NOTE, changed: ['số nhà'] });
    const legacy = { ...sub, note: 'ghi chú lạ' };
    expect(planCustomerEdit(legacy, { address: { ...addr, street: '9 Kim Mã' } })).toMatchObject({ note: 'ghi chú lạ' });
  });

  it('đơn không phải định kỳ: chữ giống dấu vẫn là ghi chú của khách như cũ', () => {
    const checkout = { ...current, note: SUBSCRIPTION_ORDER_NOTE };
    expect(planCustomerEdit(checkout, { note: '' })).toMatchObject({ kind: 'WRITE', note: null });
    expect(planCustomerEdit({ ...current, source: null }, { note: 'Giao giờ HC' })).toMatchObject({ kind: 'WRITE', note: 'Giao giờ HC' });
  });
});

describe('orderPhoneEditHistoryWhere', () => {
  it('chỉ dòng tự sửa của khách có tên trường SĐT', () => {
    expect(orderPhoneEditHistoryWhere('o1')).toEqual({
      orderId: 'o1',
      actorType: 'CUSTOMER',
      note: { startsWith: ORDER_EDIT_HISTORY_NOTE, contains: 'SĐT' },
    });
    expect(orderEditHistoryNote(['người nhận', 'SĐT'])).toContain('SĐT');
    expect(orderEditHistoryNote(['người nhận', 'phường/xã', 'số nhà', 'ghi chú'])).not.toContain('SĐT');
  });
});

describe('snapshotOf / addressEditable / history note', () => {
  it('Json lạ: chuỗi rỗng, không ném', () => {
    expect(snapshotOf(null).provinceCode).toBe('');
    expect(snapshotOf(['x']).recipient).toBe('');
    expect(snapshotOf({ recipient: 5, phone: ' 09 ' }).phone).toBe('09');
  });
  it('chỉ tỉnh hệ mới đổi được địa chỉ', () => {
    expect(addressEditable({ provinceCode: '84_VN01' })).toBe(true);
    expect(addressEditable({ provinceCode: '01' })).toBe(false);
    expect(addressEditable({ provinceCode: '' })).toBe(false);
  });
  it('dòng lịch sử chỉ có tên trường, không có giá trị', () => {
    expect(orderEditHistoryNote(['phường/xã', 'số nhà', 'ghi chú'])).toBe(`${ORDER_EDIT_HISTORY_NOTE}: phường/xã, số nhà, ghi chú`);
  });
});

describe('countCustomerEdits', () => {
  it('chỉ đếm dòng cùng trạng thái của khách mang dấu sửa', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { fromStatus: 'CONFIRMED', toStatus: 'CONFIRMED' },
      { fromStatus: 'PENDING_PAYMENT', toStatus: 'PENDING_PAYMENT' },
      { fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED' },
    ]);
    await expect(countCustomerEdits({ orderStatusHistory: { findMany } } as never, 'o1')).resolves.toBe(2);
    expect(findMany).toHaveBeenCalledWith({
      where: { orderId: 'o1', actorType: 'CUSTOMER', note: { startsWith: ORDER_EDIT_HISTORY_NOTE } },
      select: { fromStatus: true, toStatus: true },
    });
  });
});

describe('planCustomerEdit — đơn gói quà + thiệp giữ dòng gói quà trong ghi chú (W139)', () => {
  const gift = { ...current, note: '[Gói quà] Thiệp: Chúc năm mới\nGọi trước' };

  it('khách sửa phần ghi chú: dòng gói quà ở lại nguyên, phần của khách được thay', () => {
    expect(planCustomerEdit(gift, { note: 'Giao giờ HC' })).toMatchObject({
      kind: 'WRITE',
      note: '[Gói quà] Thiệp: Chúc năm mới\nGiao giờ HC',
      changed: ['ghi chú'],
    });
  });

  it('khách xoá trắng hay dán lại cả ghi chú có dòng gói quà: không bao giờ mất dòng gói quà; gửi lại y nguyên là không đổi', () => {
    expect(planCustomerEdit(gift, { note: '' })).toMatchObject({ kind: 'WRITE', note: '[Gói quà] Thiệp: Chúc năm mới' });
    expect(planCustomerEdit(gift, { note: '[Gói quà] Thiệp: Chúc năm mới\nGọi trước' })).toEqual({ kind: 'NOOP' });
    expect(planCustomerEdit(gift, { note: 'Gọi trước' })).toEqual({ kind: 'NOOP' });
  });

  it('khách sửa chữ trên dòng gói quà: bị bỏ qua, lời chúc đã đặt không đổi', () => {
    expect(planCustomerEdit(gift, { note: '[Gói quà] Thiệp: Sửa lại\nGọi trước' })).toEqual({ kind: 'NOOP' });
    expect(planCustomerEdit(gift, { note: '[Gói quà] Thiệp: Sửa lại\nGọi sau' })).toMatchObject({ note: '[Gói quà] Thiệp: Chúc năm mới\nGọi sau' });
  });

  it('gói quà không thiệp giữ dạng "Không thiệp"; đơn thường không bị ảnh hưởng', () => {
    const noCard = { ...current, note: '[Gói quà] Không thiệp' };
    expect(planCustomerEdit(noCard, { note: 'Gọi trước' })).toMatchObject({ note: '[Gói quà] Không thiệp\nGọi trước' });
    expect(planCustomerEdit({ ...current, note: 'Cũ' }, { note: 'Mới' })).toMatchObject({ note: 'Mới' });
  });

  it('đơn thường: khách gõ dấu [Gói quà] vào ghi chú sửa không tạo được dòng gói quà (dấu bị bỏ)', () => {
    expect(planCustomerEdit(current, { note: '[Gói quà] Thiệp: GIẢ' })).toMatchObject({ kind: 'WRITE', note: 'Thiệp: GIẢ' });
    expect(planCustomerEdit(current, { note: '[Gói quà] [Gói quà]' })).toMatchObject({ kind: 'WRITE', note: null });
  });
});

describe('zoneExtrasOf (giữ ngày giao Thực phẩm và thông tin hoa khi khách sửa địa chỉ)', () => {
  it('giữ food và flower, bỏ mọi khoá khác', () => {
    const raw = { recipient: 'A', ward: 'W', food: { date: '2026-12-10', cutoff: '21:00', afterCutoff: false }, flower: { cardMessage: 'x' } } as never;
    expect(zoneExtrasOf(raw)).toEqual({ food: { date: '2026-12-10', cutoff: '21:00', afterCutoff: false }, flower: { cardMessage: 'x' } });
  });
  it('đơn thường hoặc dữ liệu hỏng: rỗng', () => {
    expect(zoneExtrasOf({ recipient: 'A' } as never)).toEqual({});
    expect(zoneExtrasOf(null as never)).toEqual({});
    expect(zoneExtrasOf([] as never)).toEqual({});
  });
});
