import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeMssSignatureV2 } from '../mss/mss-signer';
import { MssCustomerOrdersController } from '../mss/mss-customer-orders.controller';
import { MssCustomerOrdersService } from '../mss/mss-customer-orders.service';
import { MssReadGate } from '../mss/mss-read-gate';
import {
  buildPartnerInboundOrderBody,
  PARTNER_INBOUND_PATH,
  type PartnerOrderSource,
} from './chodeli-partner-order.body';
import { PARTNER_SIGNATURE_HEADER, signPartnerInboundBody } from './chodeli-partner-order.sender';

/**
 * Bộ mẫu thử dùng chung (hợp đồng v2.0 waves/queue/hop-dong-tich-hop-17-12.md mục E): giờ cố định, khoá giả.
 * Đầu nhận (ERP route `/api/partner/orders/inbound`, MSS) chạy cùng các tệp này. Sinh lại: `WRITE_FIXTURES=1 npx jest integration-contract`.
 */
const DIR = join(__dirname, '../../../../test/fixtures/integration-contract');
const SECRET = 'test-secret';
/** ERP coi khoá dưới 24 ký tự là chưa cấu hình (từ chối mọi lời gọi), nên mẫu ERP dùng khoá giả đủ dài. */
const ERP_SECRET = 'test-secret-partner-inbound-0123456789';
const TS = 1797483600; // 2026-12-17T03:00:00Z

const base: PartnerOrderSource = {
  code: 'TB1234567',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  subtotal: 190000,
  discount: 0,
  shippingFee: 15000,
  total: 205000,
  createdAt: new Date('2026-12-17T01:00:00Z'),
  note: 'Gọi trước khi giao',
  shippingAddress: {
    recipient: 'Lan',
    phone: '0901234567',
    street: '1 Lê Lợi',
    ward: 'Bến Nghé',
    district: 'Quận 1',
    province: 'TP.HCM',
    food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false },
  },
  guestPhone: null,
  user: { fullName: 'Lan', phone: '0901234567' },
  items: [
    {
      sku: 'CDL-cm5rau01a1b2c3d4e5f6g7h8',
      productName: 'Rau muống',
      variationName: '1kg',
      unitPrice: 50000,
      quantity: 2,
      total: 100000,
    },
    {
      sku: 'CDL-cm5cac02a1b2c3d4e5f6g7h8',
      productName: 'Cà chua',
      variationName: '1kg',
      unitPrice: 45000,
      quantity: 2,
      total: 90000,
    },
  ],
};

function erpSample(description: string, order: PartnerOrderSource) {
  const raw_body = JSON.stringify(buildPartnerInboundOrderBody(order));
  return {
    description,
    method: 'POST',
    path: PARTNER_INBOUND_PATH,
    headers: {
      'Content-Type': 'application/json',
      [PARTNER_SIGNATURE_HEADER]: signPartnerInboundBody(ERP_SECRET, raw_body),
    },
    raw_body,
    expected: {
      first_send: 201,
      resend_same_body: '200 duplicate=true',
      resend_other_body: '409 PAYLOAD_MISMATCH',
    },
  };
}

const MSS_PATH = '/api/integrations/mss/customer-orders';
/** Phản hồi mẫu dựng bằng chính controller (không gõ tay), trạng thái dùng mã OrderStatus/PaymentStatus của Prisma, admin_url từ ADMIN_BASE_URL. */
async function mssResponse() {
  const row = {
    code: 'TB1234567',
    status: 'SHIPPING',
    paymentStatus: 'PAID',
    total: 205000,
    createdAt: new Date('2026-12-16T03:00:00Z'),
    shippingPartner: 'BestExpress',
    shippingCode: 'BE123',
    shippingStatus: 'in_transit',
    trackingLink: 'https://tracking.example.com/BE123',
  };
  const tx = {
    $executeRawUnsafe: async () => 0,
    user: { findFirst: async () => ({ id: 'u1' }) },
    order: {
      findMany: async (args: { where: { userId?: string } }) => (args.where.userId ? [row] : []),
    },
  };
  const prisma = { $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) };
  const prev = process.env.ADMIN_BASE_URL;
  process.env.ADMIN_BASE_URL = 'https://admin.example.com';
  try {
    return await new MssCustomerOrdersController(
      new MssCustomerOrdersService(prisma as never),
      new MssReadGate(),
    ).customerOrders('0901234567', 'org-1', { setHeader: () => undefined });
  } finally {
    if (prev === undefined) delete process.env.ADMIN_BASE_URL;
    else process.env.ADMIN_BASE_URL = prev;
  }
}

function mssSample(response: unknown) {
  const org = 'org-1';
  const phone = '0901234567';
  return {
    secret: SECRET,
    timestamp: TS,
    description: 'MSS đọc đơn: SĐT và tổ chức trong header đã ký, không có query',
    method: 'GET',
    path: MSS_PATH,
    headers: { 'X-Mss-Org-Id': org, 'X-Mss-Customer-Phone': phone, 'X-Mss-Timestamp': String(TS) },
    signed_string: `v2.${TS}.GET.${org}.${MSS_PATH}.${phone}`,
    signature: computeMssSignatureV2(
      SECRET,
      TS,
      { method: 'GET', path: MSS_PATH, idempotencyKey: org },
      phone,
    ),
    response_body: response,
  };
}

const ERP_SAMPLES = [
  'erp-order-fresh.json',
  'erp-order-after-cutoff.json',
  'erp-order-partial.json',
];

const samples: Record<string, () => object | Promise<object>> = {
  'erp-order-fresh.json': () => ({
    secret: ERP_SECRET,
    ...erpSample('Đơn Thực phẩm COD, đặt trước giờ chốt, giao D+1', base),
  }),
  'erp-order-after-cutoff.json': () => ({
    secret: ERP_SECRET,
    ...erpSample('Đơn đã chuyển khoản, đặt sau 21:00: giao ngày kia', {
      ...base,
      code: 'TB7654321',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'PAID',
      subtotal: 100000,
      shippingFee: 0,
      total: 100000,
      note: null,
      shippingAddress: {
        ...(base.shippingAddress as object),
        food: { date: '2026-12-19', cutoff: '21:00', afterCutoff: true },
      },
      items: [base.items[0]!],
    }),
  }),
  'erp-order-partial.json': () => ({
    secret: ERP_SECRET,
    ...erpSample('Đơn cũ lẫn hàng khác: chỉ gửi dòng Chợ Deli, chỉ thu tiền các dòng đó', {
      ...base,
      code: 'TB2345678',
      subtotal: 340000,
      total: 355000,
      items: [
        base.items[0]!,
        {
          sku: 'FW-NUOCGIAT-01',
          productName: 'Nước giặt',
          variationName: '3.6L',
          unitPrice: 150000,
          quantity: 1,
          total: 150000,
        },
      ],
    }),
  }),
  'mss-customer-orders.json': async () => mssSample(await mssResponse()),
};

/** Khuôn `PartnerInboundOrderSchema` + `WEB_ORDER_ACCEPTED_SLOTS` của ERP (src/lib/partner/inbound-order.ts, src/lib/web-orders/slots.ts trên main), chép đúng giới hạn để đầu gửi không trôi khỏi khuôn. */
const ERP_SLOTS = ['04:30-07:00', '07:00-09:00', '09:00-11:00', '11:00-14:00', '05:00-07:00'];
function expectErpShape(body: Record<string, unknown>) {
  expect(Object.keys(body).sort()).toEqual([
    'branch',
    'deliveryDate',
    'deliverySlot',
    'externalOrderId',
    'items',
    'note',
    'recipient',
  ]);
  expect(body.externalOrderId).toMatch(/^[A-Za-z0-9._:-]{1,64}$/);
  expect((body.branch as string).length).toBeLessThanOrEqual(10);
  expect(body.deliveryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(ERP_SLOTS).toContain(body.deliverySlot);
  const r = body.recipient as Record<string, string>;
  expect(Object.keys(r).sort()).toEqual(['address', 'name', 'phone']);
  expect(r.name!.length).toBeGreaterThanOrEqual(2);
  expect(r.name!.length).toBeLessThanOrEqual(80);
  expect(r.phone!.length).toBeGreaterThanOrEqual(8);
  expect(r.phone!.length).toBeLessThanOrEqual(20);
  expect(r.address!.length).toBeGreaterThanOrEqual(8);
  expect(r.address!.length).toBeLessThanOrEqual(300);
  expect((body.note as string).length).toBeLessThanOrEqual(500);
  const items = body.items as { productId: string; qty: number }[];
  expect(items.length).toBeGreaterThanOrEqual(1);
  expect(items.length).toBeLessThanOrEqual(80);
  for (const it of items) {
    expect(Object.keys(it).sort()).toEqual(['productId', 'qty']);
    expect(it.productId.length).toBeGreaterThanOrEqual(1);
    expect(it.productId.length).toBeLessThanOrEqual(50);
    expect(it.qty).toBeGreaterThanOrEqual(0.01);
    expect(it.qty).toBeLessThanOrEqual(10000);
  }
}

describe('bộ mẫu thử hợp đồng tích hợp', () => {
  if (process.env.WRITE_FIXTURES) {
    it('ghi tệp mẫu', async () => {
      mkdirSync(DIR, { recursive: true });
      for (const [name, make] of Object.entries(samples))
        writeFileSync(join(DIR, name), `${JSON.stringify(await make(), null, 2)}\n`);
    });
    return;
  }
  for (const [name, make] of Object.entries(samples)) {
    it(`${name} khớp đầu gửi từng byte`, async () => {
      expect(existsSync(join(DIR, name))).toBe(true);
      expect(JSON.parse(readFileSync(join(DIR, name), 'utf8'))).toEqual(await make());
    });
  }
  it('mẫu ERP: đúng route có sẵn, thân đúng khuôn ERP, chữ ký sha256 đúng byte thân, không mang chữ thương hiệu bên gửi', () => {
    for (const name of ERP_SAMPLES) {
      const s = JSON.parse(readFileSync(join(DIR, name), 'utf8')) as {
        path: string;
        headers: Record<string, string>;
        raw_body: string;
      };
      expect(s.path).toBe('/api/partner/orders/inbound');
      expect(s.headers[PARTNER_SIGNATURE_HEADER]).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(s.headers[PARTNER_SIGNATURE_HEADER]).toBe(
        signPartnerInboundBody(ERP_SECRET, s.raw_body),
      );
      expectErpShape(JSON.parse(s.raw_body) as Record<string, unknown>);
      expect(JSON.stringify(s.headers) + s.raw_body).not.toMatch(/tubu/i);
    }
  });
  it('thư mục mẫu không còn tệp của hợp đồng cũ (route huỷ, ký v1=)', () => {
    for (const old of [
      'erp-cancel.json',
      'erp-cancel-before-create.json',
      'erp-order-mua-ho-after-cutoff.json',
    ])
      expect(existsSync(join(DIR, old))).toBe(false);
  });
});
