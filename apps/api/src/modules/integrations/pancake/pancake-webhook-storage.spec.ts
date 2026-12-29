import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_ORDER_SOURCE_MAP } from '../../external-points/external-order.config';
import { ingestExternalOrder } from '../../external-points/external-order.ingest';
import { pancakePayloadFieldNames, pancakePayloadForStorage, pancakePayloadShopId } from './pancake-webhook-storage';
import { pancakeEventData, pancakeEventId, pancakeEventOrderCode } from './pancake-webhook-dedupe';
import { isPancakeOrderPaid, pancakePaidAmount } from './pancake-payment.util';
import { pancakeTotalMismatch } from './pancake-total';

const DIR = join(__dirname, '../../../../test/fixtures/pancake');
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => [f, JSON.parse(readFileSync(join(DIR, f), 'utf-8')) as Record<string, unknown>] as const);

const APP_ORDER: Record<string, unknown> = {
  type: 'orders',
  id: 9001,
  shop_id: 77,
  status: 3,
  status_name: 'delivered',
  updated_at: '2026-12-25T02:00:00',
  note: 'Gọi chị Hạnh trước khi giao\nOrder code: TB7K4M\nnhà số 9 ngõ Tạm',
  tags: [{ id: 1, name: 'WEB' }],
  bill_full_name: 'Nguyễn Hồng Hạnh',
  bill_phone_number: '0912345678',
  bill_email: 'hanh@example.com',
  shipping_address: { full_name: 'Nguyễn Hồng Hạnh', phone_number: '0912345678', full_address: '9 ngõ Tạm, Ba Đình' },
  customer: { name: 'Nguyễn Hồng Hạnh', phone_numbers: ['0912345678'], notes: 'khách quen' },
  partner: {
    partner_name: 'GHN',
    extend_code: 'GHN123456',
    partner_status: 'delivered',
    printed_form: 'https://ghn.vn/in/1',
    delivery_tel: '0987654321',
    delivery_name: 'Tài xế Bình',
  },
  tracking_link: 'https://ghn.vn/t/1',
  total_price: 300_000,
  total_discount: 0,
  total_price_after_sub_discount: 300_000,
  shipping_fee: 30_000,
  prepaid: 100_000,
  bank_payment: 230_000,
  items: [{ quantity: 1, variation_info: { retail_price: 300_000, name: 'Nước giặt' }, note: 'gói quà cho chị Hạnh' }],
  histories: [{ editor: 'x', bill_phone_number: { old: '0912345678' } }],
};

describe('pancakePayloadForStorage', () => {
  it('đơn đặt trên Tubu: không lưu tên, SĐT, email, địa chỉ, ghi chú tự do của khách hay tài xế', () => {
    const text = JSON.stringify(pancakePayloadForStorage(APP_ORDER));
    for (const secret of ['Hạnh', '0912345678', '0987654321', 'hanh@example.com', 'ngõ Tạm', 'khách quen', 'Bình', 'gói quà']) {
      expect(text).not.toContain(secret);
    }
  });

  it('đơn đặt trên Tubu: bộ xử lý đọc bản đã cắt ra đúng kết quả như đọc bản gốc', () => {
    const kept = pancakeEventData(pancakePayloadForStorage(APP_ORDER));
    expect(pancakeEventId(kept)).toBe('9001');
    expect(pancakeEventOrderCode(kept)).toBe('TB7K4M');
    expect(pancakePaidAmount(kept)).toBe(330_000);
    expect(isPancakeOrderPaid(kept, 330_000)).toBe(true);
    const order = { total: 299_000, shippingFee: 30_000 };
    expect(pancakeTotalMismatch(kept, order)).toEqual(pancakeTotalMismatch(APP_ORDER, order));
    for (const k of ['type', 'status', 'status_name', 'shop_id', 'updated_at', 'tracking_link']) expect(kept[k]).toEqual(APP_ORDER[k]);
    expect(kept['partner']).toMatchObject({ partner_name: 'GHN', extend_code: 'GHN123456', partner_status: 'delivered', printed_form: 'https://ghn.vn/in/1' });
  });

  it('giữ số COD: thiếu ô này thì webhook không bao giờ thấy shipper thu sai', () => {
    expect(pancakePayloadForStorage({ ...APP_ORDER, cod: 230_000 })).toMatchObject({ cod: 230_000 });
  });

  it.each(fixtures)('đơn mẫu %s: nạp từ bản đã cắt ra đúng dòng như nạp từ bản gốc, không còn tên và địa chỉ', async (_name, raw) => {
    const ingest = async (data: Record<string, unknown>) => {
      const createMany = jest.fn().mockResolvedValue({ count: 1 });
      const outcome = await ingestExternalOrder({ externalOrder: { createMany } } as never, data, DEFAULT_ORDER_SOURCE_MAP, new Date(0));
      return { outcome, row: createMany.mock.calls[0]?.[0] };
    };
    const kept = pancakePayloadForStorage(raw);
    expect(await ingest(pancakeEventData(kept))).toEqual(await ingest(pancakeEventData(raw)));
    const ship = (raw['shipping_address'] ?? {}) as Record<string, unknown>;
    for (const v of [raw['bill_full_name'], ship['full_name'], ship['full_address'], ship['address']]) {
      if (typeof v === 'string' && v.length > 3) expect(JSON.stringify(kept)).not.toContain(v);
    }
  });

  it('dạng bọc {event, data}: cắt phần data, giữ event và shop_id ở ngoài', () => {
    const kept = pancakePayloadForStorage({ event: 'order.updated', shop_id: 77, data: APP_ORDER });
    expect(kept).toMatchObject({ event: 'order.updated', shop_id: 77, data: { id: 9001, status: 3 } });
    expect(JSON.stringify(kept)).not.toContain('Hạnh');
  });

  it('sự kiện tồn kho và hoá đơn giữ đủ ô bộ xử lý cần', () => {
    const stock = { event: 'variation.stock_changed', variation_id: 'v1', remain_quantity: 5, updated_at: 'x' };
    expect(pancakePayloadForStorage(stock)).toEqual(stock);
    expect(pancakePayloadForStorage({ id: 'p1', invoice_url: 'https://hd.vn/1' })).toEqual({ id: 'p1', invoice_url: 'https://hd.vn/1' });
  });

  it('payload lạ (null, mảng, chuỗi) không ném', () => {
    for (const body of [null, [], 'x', 5, { data: null, partner: 'x', note: 7, extension: 'y' }]) expect(() => pancakePayloadForStorage(body)).not.toThrow();
  });
});

describe('pancakePayloadShopId', () => {
  it('đọc shop_id ở đơn hoặc ở vỏ ngoài; thiếu hay không đọc được là null', () => {
    expect(pancakePayloadShopId({ id: 1, shop_id: 77 })).toBe('77');
    expect(pancakePayloadShopId({ event: 'x', shop_id: '77', data: { id: 1 } })).toBe('77');
    expect(pancakePayloadShopId({ id: 1 })).toBeNull();
    expect(pancakePayloadShopId({ id: 1, shop_id: { a: 1 } })).toBeNull();
  });
});

describe('pancakePayloadFieldNames', () => {
  it('chỉ tên trường, không giá trị; khoá không giống tên trường bị bỏ', () => {
    const names = pancakePayloadFieldNames({ id: 1, bill_full_name: 'Hạnh', '0912345678': 1, partner: { extend_code: 'A' } });
    expect(names).toEqual(['bill_full_name', 'id', 'partner', 'partner.extend_code']);
  });
});
