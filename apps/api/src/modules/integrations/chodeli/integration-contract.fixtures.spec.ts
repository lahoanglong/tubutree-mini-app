import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeMssSignature, computeMssSignatureV2 } from '../mss/mss-signer';
import { MssCustomerOrdersController } from '../mss/mss-customer-orders.controller';
import { MssCustomerOrdersService } from '../mss/mss-customer-orders.service';
import { MssReadGate } from '../mss/mss-read-gate';
import { buildPartnerB2cOrderBody, type PartnerOrderSource } from './chodeli-partner-order.body';

/**
 * Bộ mẫu thử dùng chung (hợp đồng v1.2 waves/queue/hop-dong-tich-hop-17-12.md mục E; mã món = Product.id của ERP, Mua hộ nhận biết bằng cờ isBuyForMe): khoá giả `test-secret`, giờ cố định.
 * Đầu nhận (ERP, MSS) chạy cùng các tệp này. Sinh lại: `WRITE_FIXTURES=1 npx jest integration-contract`.
 */
const DIR = join(__dirname, '../../../../test/fixtures/integration-contract');
const SECRET = 'test-secret';
const TS = 1797483600; // 2026-12-17T03:00:00Z

const base: PartnerOrderSource = {
  code: 'TB1234567', paymentMethod: 'COD', paymentStatus: 'PENDING', subtotal: 190000, discount: 0, shippingFee: 15000, total: 205000,
  createdAt: new Date('2026-12-17T01:00:00Z'), note: 'Gọi trước khi giao',
  shippingAddress: { recipient: 'Lan', phone: '0901234567', street: '1 Lê Lợi', ward: 'Bến Nghé', district: 'Quận 1', province: 'TP.HCM', food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } },
  guestPhone: null, user: { fullName: 'Lan', phone: '0901234567' },
  items: [
    { sku: 'CDL-cm5rau01a1b2c3d4e5f6g7h8', productName: 'Rau muống', variationName: '1kg', unitPrice: 50000, quantity: 2, total: 100000 },
    { sku: 'CDL-cm5gao02a1b2c3d4e5f6g7h8', productName: 'Mua hộ gạo', variationName: '5kg', unitPrice: 90000, quantity: 1, total: 90000, isBuyForMe: true },
  ],
};

function erpSample(description: string, order: PartnerOrderSource) {
  const raw_body = JSON.stringify(buildPartnerB2cOrderBody(order));
  return {
    description,
    method: 'POST',
    path: '/api/integrations/partner-b2c/orders',
    headers: { 'Content-Type': 'application/json', 'X-Partner-Key-Id': 'b2c-1', 'X-Partner-Timestamp': String(TS), 'Idempotency-Key': order.code },
    signed_string: `${TS}.${raw_body}`,
    signature: computeMssSignature(SECRET, TS, raw_body),
    raw_body,
  };
}

function cancelSample(ref = 'TB1234567') {
  const raw_body = JSON.stringify({ schema: 'partner_b2c.cancel.v1', external_ref: ref, reason: 'cancelled' });
  return {
    description: 'Huỷ đơn đã đẩy: Idempotency-Key = "cancel:" + external_ref, cùng cách ký',
    method: 'POST',
    path: '/api/integrations/partner-b2c/orders/cancel',
    headers: { 'Content-Type': 'application/json', 'X-Partner-Key-Id': 'b2c-1', 'X-Partner-Timestamp': String(TS), 'Idempotency-Key': `cancel:${ref}` },
    signed_string: `${TS}.${raw_body}`,
    signature: computeMssSignature(SECRET, TS, raw_body),
    raw_body,
  };
}

const MSS_PATH = '/api/integrations/mss/customer-orders';
/** Phản hồi mẫu dựng bằng chính controller (không gõ tay), trạng thái dùng mã OrderStatus/PaymentStatus của Prisma, admin_url từ ADMIN_BASE_URL. */
async function mssResponse() {
  const row = { code: 'TB1234567', status: 'SHIPPING', paymentStatus: 'PAID', total: 205000, createdAt: new Date('2026-12-16T03:00:00Z'), shippingPartner: 'BestExpress', shippingCode: 'BE123', shippingStatus: 'in_transit', trackingLink: 'https://tracking.example.com/BE123' };
  const tx = { $executeRawUnsafe: async () => 0, user: { findFirst: async () => ({ id: 'u1' }) }, order: { findMany: async (args: { where: { userId?: string } }) => (args.where.userId ? [row] : []) } };
  const prisma = { $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) };
  const prev = process.env.ADMIN_BASE_URL;
  process.env.ADMIN_BASE_URL = 'https://admin.example.com';
  try {
    return await new MssCustomerOrdersController(new MssCustomerOrdersService(prisma as never), new MssReadGate()).customerOrders('0901234567', 'org-1', { setHeader: () => undefined });
  } finally {
    if (prev === undefined) delete process.env.ADMIN_BASE_URL;
    else process.env.ADMIN_BASE_URL = prev;
  }
}

function mssSample(response: unknown) {
  const org = 'org-1';
  const phone = '0901234567';
  return {
    description: 'MSS đọc đơn: SĐT và tổ chức trong header đã ký, không có query',
    method: 'GET',
    path: MSS_PATH,
    headers: { 'X-Mss-Org-Id': org, 'X-Mss-Customer-Phone': phone, 'X-Mss-Timestamp': String(TS) },
    signed_string: `v2.${TS}.GET.${org}.${MSS_PATH}.${phone}`,
    signature: computeMssSignatureV2(SECRET, TS, { method: 'GET', path: MSS_PATH, idempotencyKey: org }, phone),
    response_body: response,
  };
}

/** Mẫu v1.3 cho ERP: lệnh huỷ tới TRƯỚC lệnh tạo. Chữ ký/thân lấy từ chính đầu gửi; `expected` là hành vi ERP phải có. */
function cancelBeforeCreateSample() {
  // Mã riêng: chạy chung DB với các mẫu khác thì ERP không bị lẫn với đơn TB1234567 đã tạo/huỷ ở mẫu trước.
  const REF = 'TB2345678';
  const cancel = cancelSample(REF);
  const create = erpSample('Lệnh tạo tới SAU lệnh huỷ (cùng external_ref, cùng Idempotency-Key = mã đơn)', { ...base, code: REF, items: [base.items[0]!], subtotal: 100000, total: 115000 });
  return {
    description: 'v1.3 huỷ-trước-tạo: gửi `cancel` rồi `create` cho CÙNG external_ref. ERP lưu mốc huỷ ở lệnh huỷ và từ chối tạo.',
    steps: [
      { step: 1, request: { headers: cancel.headers, signed_string: cancel.signed_string, signature: cancel.signature, raw_body: cancel.raw_body }, expected: { status: 404, body: { error: 'unknown_ref' }, effect: 'lưu mốc huỷ theo external_ref (giữ ≥ 8 ngày)' } },
      { step: 2, request: { headers: create.headers, signed_string: create.signed_string, signature: create.signature, raw_body: create.raw_body }, expected: { status: 409, body: { error: 'already_cancelled' }, effect: 'KHÔNG tạo đơn' } },
      { step: 3, request: 'gửi lại lệnh tạo (Idempotency-Key trùng)', expected: { status: 409, body: { error: 'already_cancelled' } } },
    ],
    sender_behaviour: 'đầu gửi coi 404 unknown_ref của lệnh huỷ và 409 already_cancelled của lệnh tạo đều là XONG, không báo Admin',
  };
}

const samples: Record<string, () => object | Promise<object>> = {
  'erp-order-fresh.json': () => erpSample('Đơn có hàng tươi và Mua hộ, đặt trước giờ chốt, giao D+1', base),
  'erp-order-mua-ho-after-cutoff.json': () =>
    erpSample('Đơn Mua hộ đặt sau 21:00: giao ngày kia, after_cutoff=true', {
      ...base, code: 'TB7654321', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID', subtotal: 90000, shippingFee: 0, total: 90000,
      shippingAddress: { ...(base.shippingAddress as object), food: { date: '2026-12-19', cutoff: '21:00', afterCutoff: true } },
      items: [base.items[1]!],
    }),
  'erp-cancel.json': cancelSample,
  'erp-cancel-before-create.json': cancelBeforeCreateSample,
  'mss-customer-orders.json': async () => mssSample(await mssResponse()),
};

describe('bộ mẫu thử hợp đồng tích hợp', () => {
  if (process.env.WRITE_FIXTURES) {
    it('ghi tệp mẫu', async () => {
      mkdirSync(DIR, { recursive: true });
      for (const [name, make] of Object.entries(samples)) writeFileSync(join(DIR, name), `${JSON.stringify({ secret: SECRET, timestamp: TS, ...(await make()) }, null, 2)}\n`);
    });
    return;
  }
  for (const [name, make] of Object.entries(samples)) {
    it(`${name} khớp đầu gửi từng byte`, async () => {
      expect(existsSync(join(DIR, name))).toBe(true);
      const onDisk = JSON.parse(readFileSync(join(DIR, name), 'utf8'));
      expect(onDisk).toEqual({ secret: SECRET, timestamp: TS, ...(await make()) });
    });
  }
  it('mẫu ERP không mang chữ thương hiệu bên gửi trong header hay giá trị', () => {
    for (const name of ['erp-order-fresh.json', 'erp-order-mua-ho-after-cutoff.json', 'erp-cancel.json', 'erp-cancel-before-create.json']) {
      const s = JSON.parse(readFileSync(join(DIR, name), 'utf8')) as { headers?: object; raw_body?: string };
      expect(JSON.stringify(s.headers ?? {}) + (s.raw_body ?? '') + (name.includes('before') ? readFileSync(join(DIR, name), 'utf8') : '')).not.toMatch(/tubu/i);
    }
  });
});
