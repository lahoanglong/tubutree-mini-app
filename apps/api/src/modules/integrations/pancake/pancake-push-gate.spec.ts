import {
  NOT_STALE_WHERE,
  PANCAKE_PUSH,
  PANCAKE_PUSHABLE_STATUSES,
  PancakeOrderService,
  awaitsGomdonWaybill,
  isPancakeBeforePacking,
  mayExistOnPancake,
  moneyOf,
  pancakePushGate,
  sendSettlingMessage,
  sendWindowOpenWhere,
  waybillNoteAlert,
} from './pancake-order.service';
import { isMerchantFulfilledOrder } from './pancake-fulfilment';
import { PancakeApiError } from './pancake-outbound';

type GateOrder = Parameters<typeof pancakePushGate>[0];

const order = (over: Partial<GateOrder> = {}): GateOrder => ({
  status: 'CONFIRMED',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  type: 'RETAIL',
  fulfiller: 'TUBU',
  hasRecyclingPickup: false,
  gomdonOrderId: null,
  gomdonPartnerCode: null,
  gomdonStatus: null,
  items: [{ backorderedQty: 0 }],
  ...over,
});

describe('pancakePushGate: đơn có được đẩy sang kho Pancake lúc này không', () => {
  it('COD chưa thu tiền ở trạng thái còn trước kho: PUSH', () => {
    for (const status of ['CONFIRMED', 'PACKED']) expect(pancakePushGate(order({ status }))).toBe('PUSH');
    expect([...PANCAKE_PUSHABLE_STATUSES]).toEqual(['PENDING_PAYMENT', 'CONFIRMED', 'PACKED']);
  });

  it('COD còn PENDING_PAYMENT (chờ khách xác nhận trong Zalo): WAIT_PAYMENT, kể cả đơn có thu gom', () => {
    expect(pancakePushGate(order({ status: 'PENDING_PAYMENT' }))).toBe('WAIT_PAYMENT');
    expect(pancakePushGate(order({ status: 'PENDING_PAYMENT', hasRecyclingPickup: true }))).toBe('WAIT_PAYMENT');
  });

  it('đã rời kho (đang giao, đã giao): LEFT_WAREHOUSE, đẩy là kho giao lần hai', () => {
    for (const status of ['SHIPPING', 'DELIVERED']) expect(pancakePushGate(order({ status }))).toBe('LEFT_WAREHOUSE');
  });

  it('đã huỷ / đã trả: DEAD', () => {
    for (const status of ['CANCELLED', 'RETURNED']) expect(pancakePushGate(order({ status }))).toBe('DEAD');
  });

  it('trạng thái lạ chưa biết: coi như đã rời kho, không đẩy', () => {
    expect(pancakePushGate(order({ status: 'MỚI_LẠ' }))).toBe('LEFT_WAREHOUSE');
  });

  it.each(['ZALOPAY', 'VNPAY', 'WALLET', 'XU'])('trả trước qua cổng %s chưa PAID: WAIT_PAYMENT (kho không cần thấy đơn có thể bị bỏ dở); PAID thì PUSH', (paymentMethod) => {
    for (const paymentStatus of ['UNPAID', 'PENDING', 'FAILED', 'REFUNDED']) expect(pancakePushGate(order({ paymentMethod, paymentStatus }))).toBe('WAIT_PAYMENT');
    expect(pancakePushGate(order({ paymentMethod, paymentStatus: 'PAID' }))).toBe('PUSH');
  });

  it('chuyển khoản chưa PAID VẪN đẩy: Pancake đối soát ngân hàng theo nội dung CK = mã đơn, cần có đơn để khớp', () => {
    expect(pancakePushGate(order({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }))).toBe('PUSH');
    expect(pancakePushGate(order({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }))).toBe('PUSH');
  });

  it('COD không bao giờ phải chờ tiền', () => {
    expect(pancakePushGate(order({ paymentMethod: 'COD', paymentStatus: 'UNPAID' }))).toBe('PUSH');
  });

  it('đơn đối tác tự giao: MERCHANT trước mọi luật khác (kể cả đã huỷ, đã rời kho, trả trước chưa trả)', () => {
    expect(pancakePushGate(order({ fulfiller: 'MERCHANT' }))).toBe('MERCHANT');
    expect(pancakePushGate(order({ fulfiller: 'MERCHANT', status: 'CANCELLED' }))).toBe('MERCHANT');
    expect(pancakePushGate(order({ fulfiller: 'MERCHANT', status: 'DELIVERED' }))).toBe('MERCHANT');
    expect(pancakePushGate(order({ fulfiller: 'MERCHANT', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }))).toBe('MERCHANT');
    for (const fulfiller of [null, undefined, 'TUBU', '']) expect(pancakePushGate(order({ fulfiller }))).toBe('PUSH');
  });

  it('thứ tự ưu tiên: DEAD / LEFT_WAREHOUSE đứng trước chờ tiền (đơn huỷ không "chờ khách trả tiền" mãi)', () => {
    expect(pancakePushGate(order({ status: 'CANCELLED', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }))).toBe('DEAD');
    expect(pancakePushGate(order({ status: 'SHIPPING', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }))).toBe('LEFT_WAREHOUSE');
  });

  describe('đơn đại lý còn hàng đặt trước (WAIT_STOCK)', () => {
    const backordered = [{ backorderedQty: 2 }];

    it('đại lý có dòng chưa đủ hàng: WAIT_STOCK dù đã thanh toán', () => {
      expect(pancakePushGate(order({ type: 'DEALER', items: backordered, paymentMethod: 'WALLET', paymentStatus: 'PAID' }))).toBe('WAIT_STOCK');
      expect(pancakePushGate(order({ type: 'DEALER', items: [{ backorderedQty: 0 }, { backorderedQty: 1 }] }))).toBe('WAIT_STOCK');
    });

    it('chờ hàng đứng trước chờ tiền', () => {
      expect(pancakePushGate(order({ type: 'DEALER', items: backordered, paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }))).toBe('WAIT_STOCK');
    });

    it('đại lý đủ hàng (0, null, thiếu trường) thì PUSH; khách lẻ có số lượng đặt trước không bị giữ', () => {
      for (const items of [[{ backorderedQty: 0 }], [{ backorderedQty: null }], [{}], []]) expect(pancakePushGate(order({ type: 'DEALER', items }))).toBe('PUSH');
      expect(pancakePushGate(order({ type: 'RETAIL', items: backordered }))).toBe('PUSH');
    });

    it('đơn đã huỷ vẫn là DEAD dù còn hàng đặt trước', () => {
      expect(pancakePushGate(order({ type: 'DEALER', items: backordered, status: 'CANCELLED' }))).toBe('DEAD');
    });
  });

  describe('đơn thu gom chờ vận đơn Gomdon (WAIT_GOMDON)', () => {
    const recycling = { hasRecyclingPickup: true };

    it('chưa có vận đơn và chưa chạy Gomdon (null) hoặc đang tạo (CREATING): chờ', () => {
      expect(pancakePushGate(order({ ...recycling }))).toBe('WAIT_GOMDON');
      expect(pancakePushGate(order({ ...recycling, gomdonStatus: 'CREATING' }))).toBe('WAIT_GOMDON');
    });

    it('đã có mã vận đơn (id hoặc mã đối tác): không chờ nữa', () => {
      expect(pancakePushGate(order({ ...recycling, gomdonOrderId: 'g-1' }))).toBe('PUSH');
      expect(pancakePushGate(order({ ...recycling, gomdonPartnerCode: 'P-1' }))).toBe('PUSH');
    });

    it('Gomdon đã chốt thất bại / cần kiểm tay / chưa cấu hình / có mã trạng thái: không chờ, đẩy kèm cảnh báo', () => {
      for (const gomdonStatus of ['FAILED', 'NEEDS_MANUAL_CHECK', 'NOT_CONFIGURED', 'MANUAL_HANDLED', '1', '3', '7']) {
        expect(pancakePushGate(order({ ...recycling, gomdonStatus }))).toBe('PUSH');
      }
    });

    it('AWAITING_PAYMENT: chờ khi đơn đã "thanh toán được" (COD hoặc PAID), không chờ khi chuyển khoản chưa trả (Pancake cần đơn để đối soát)', () => {
      expect(pancakePushGate(order({ ...recycling, gomdonStatus: 'AWAITING_PAYMENT', paymentMethod: 'COD', paymentStatus: 'UNPAID' }))).toBe('WAIT_GOMDON');
      expect(pancakePushGate(order({ ...recycling, gomdonStatus: 'AWAITING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }))).toBe('WAIT_GOMDON');
      expect(pancakePushGate(order({ ...recycling, gomdonStatus: 'AWAITING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }))).toBe('PUSH');
    });

    it('không có thu gom (false, null, undefined): không bao giờ chờ Gomdon', () => {
      for (const hasRecyclingPickup of [false, null, undefined]) expect(pancakePushGate(order({ hasRecyclingPickup }))).toBe('PUSH');
    });

    it('chờ tiền đứng trước chờ vận đơn: thu gom trả trước chưa PAID chưa tới lượt Gomdon', () => {
      expect(pancakePushGate(order({ ...recycling, paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }))).toBe('WAIT_PAYMENT');
    });
  });
});

describe('awaitsGomdonWaybill', () => {
  const base = { hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null, paymentMethod: 'COD', paymentStatus: 'UNPAID' };

  it('chỉ chờ khi là đơn thu gom, chưa có mã vận đơn nào, và Gomdon chưa chạy / đang tạo / chờ thanh toán đã xong', () => {
    expect(awaitsGomdonWaybill(base)).toBe(true);
    expect(awaitsGomdonWaybill({ ...base, gomdonStatus: 'CREATING' })).toBe(true);
    expect(awaitsGomdonWaybill({ ...base, gomdonStatus: undefined as never })).toBe(true);
  });

  it('không chờ khi thiếu một điều kiện', () => {
    expect(awaitsGomdonWaybill({ ...base, hasRecyclingPickup: false })).toBe(false);
    expect(awaitsGomdonWaybill({ ...base, hasRecyclingPickup: undefined })).toBe(false);
    expect(awaitsGomdonWaybill({ ...base, gomdonOrderId: 'g' })).toBe(false);
    expect(awaitsGomdonWaybill({ ...base, gomdonPartnerCode: 'p' })).toBe(false);
    expect(awaitsGomdonWaybill({ ...base, gomdonStatus: 'FAILED' })).toBe(false);
    expect(awaitsGomdonWaybill({ ...base, gomdonStatus: '2' })).toBe(false);
  });
});

describe('mayExistOnPancake / isMerchantFulfilledOrder', () => {
  it('có mã Pancake hoặc dấu đã gửi lệnh tạo (có thể đang tạo) thì có thể đã tồn tại bên Pancake: phải huỷ bên đó', () => {
    const at = new Date();
    expect(mayExistOnPancake({ pancakeOrderId: 'pk-1', pancakePushClaimedAt: null })).toBe(true);
    expect(mayExistOnPancake({ pancakeOrderId: null, pancakePushClaimedAt: at })).toBe(true);
    expect(mayExistOnPancake({ pancakeOrderId: 'pk-1', pancakePushClaimedAt: at })).toBe(true);
    expect(mayExistOnPancake({ pancakeOrderId: null, pancakePushClaimedAt: null })).toBe(false);
    expect(mayExistOnPancake({ pancakeOrderId: '', pancakePushClaimedAt: null })).toBe(false);
  });

  it('chỉ fulfiller đúng chữ MERCHANT là đối tác tự giao', () => {
    expect(isMerchantFulfilledOrder({ fulfiller: 'MERCHANT' })).toBe(true);
    for (const fulfiller of ['TUBU', 'merchant', ' MERCHANT', '', null, undefined]) expect(isMerchantFulfilledOrder({ fulfiller })).toBe(false);
    expect(isMerchantFulfilledOrder({})).toBe(false);
  });
});

describe('isPancakeBeforePacking: sửa địa chỉ chỉ khi kho chưa đóng gói', () => {
  it('năm trạng thái trước "Chờ in": Mới 0, Chờ xác nhận 17, Chờ hàng 11, Đã đặt hàng 20, Đã xác nhận 1 (số hoặc chuỗi, có khoảng trắng)', () => {
    for (const s of [0, 17, 11, 20, 1, '0', '17', '11', '20', '1', ' 11 ']) expect(isPancakeBeforePacking(s)).toBe(true);
  });

  it('từ "Chờ in" (12) trở đi, đã gửi, huỷ: không; không đọc được trạng thái cũng coi là kho đã bắt đầu', () => {
    for (const s of [12, 8, 9, 2, 3, 6, 7, 16, '12', '2', 'abc', '', '  ', '1.0', null, undefined, {}]) expect(isPancakeBeforePacking(s)).toBe(false);
  });
});

describe('moneyOf: tiền Pancake trả về (số hoặc chuỗi số)', () => {
  it('số và chuỗi số thành số, kể cả 0 và số âm', () => {
    expect(moneyOf(230000)).toBe(230000);
    expect(moneyOf('230000')).toBe(230000);
    expect(moneyOf(' 230000 ')).toBe(230000);
    expect(moneyOf('230000.5')).toBe(230000.5);
    expect(moneyOf(0)).toBe(0);
    expect(moneyOf('0')).toBe(0);
    expect(moneyOf(-5)).toBe(-5);
  });

  it('vắng, rỗng, chỉ khoảng trắng, không phải số, vô cực → null (thiếu trường không chứng minh được có lệch)', () => {
    for (const v of [null, undefined, '', '   ', 'abc', '12abc', NaN, Infinity, -Infinity, {}]) expect(moneyOf(v)).toBeNull();
  });
});

describe('điều kiện Prisma của cửa sổ gửi / đơn STALE', () => {
  it('sendWindowOpenWhere: chưa có dấu gửi, hoặc dấu cũ hơn 5 phút (CAS đóng dấu trước MỖI lệnh tạo đơn)', () => {
    const at = new Date('2026-12-07T03:00:00.000Z');
    expect(PancakeOrderService.SEND_SETTLE_MS).toBe(5 * 60_000);
    expect(sendWindowOpenWhere(at)).toEqual({
      OR: [{ pancakePushClaimedAt: null }, { pancakePushClaimedAt: { lt: new Date('2026-12-07T02:55:00.000Z') } }],
    });
  });

  it('NOT_STALE_WHERE: chưa có trạng thái đẩy, hoặc khác STALE', () => {
    expect(PANCAKE_PUSH.STALE).toBe('STALE');
    expect(NOT_STALE_WHERE).toEqual({ OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: 'STALE' } }] });
  });
});

describe('lời báo cho admin', () => {
  it('sendSettlingMessage: giờ Việt Nam (không theo múi giờ tiến trình), mốc thử lại = giờ gửi + 5 phút, qua nửa đêm ra 00:xx không phải 24:xx', () => {
    expect(sendSettlingMessage('TUBU-1', new Date('2026-12-07T03:00:00.000Z'))).toBe(
      'Đơn TUBU-1 vừa được gửi sang Pancake lúc 10:00, Pancake có thể đang tạo đơn. Thử lại sau 10:05.',
    );
    const late = sendSettlingMessage('TUBU-2', new Date('2026-12-07T16:58:00.000Z'));
    expect(late).toContain('lúc 23:58');
    expect(late).toContain('Thử lại sau 00:03.');
    expect(late).not.toContain('24:');
  });

  it('waybillNoteAlert: nêu mã vận đơn và mã đơn Pancake, dặn ghi tay và KHÔNG tạo vận đơn khác; lời lỗi bị cắt 300 ký tự', () => {
    const text = waybillNoteAlert('GM-77', 'pk-9', new PancakeApiError('Pancake 500', true, false, 500));
    expect(text).toContain('Gomdon GM-77');
    expect(text).toContain('#pk-9');
    expect(text).toContain('Pancake 500');
    expect(text).toContain('KHÔNG tạo vận đơn khác');
    const long = waybillNoteAlert('GM-77', 'pk-9', new Error('x'.repeat(2000)));
    expect(long).not.toContain('x'.repeat(301));
    expect(long).toContain('x'.repeat(297) + '...');
  });

  it('waybillNoteAlert: lỗi không phải Error vẫn thành chuỗi, không ném', () => {
    expect(waybillNoteAlert('GM-1', 'pk-1', 'mất kết nối')).toContain('(mất kết nối)');
  });
});
