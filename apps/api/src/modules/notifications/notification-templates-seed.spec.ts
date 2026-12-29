import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NotificationsService } from './notifications.service';
import { MARKETING_TEMPLATE_CODES } from './notification-templates-admin.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

/**
 * C-053 (A1-019): mẫu thông báo thiếu thì khách nhận câu mặc định trung tính thay vì nội dung đúng. Đọc thẳng
 * mảng NOTIFICATION_TEMPLATES trong prisma/seed.ts (import seed.ts sẽ chạy main() → cần DB) và đối chiếu với mã
 * mẫu mà code gọi notify().
 */
const SRC_ROOT = join(__dirname, '../..');
const SEED_PATH = join(__dirname, '../../../prisma/seed.ts');

type SeedTemplate = { id: string; code: string; channel: string; bodyTemplate: string; createOnly?: boolean };

function seededTemplates(): SeedTemplate[] {
  const src = readFileSync(SEED_PATH, 'utf-8');
  const start = src.indexOf('const NOTIFICATION_TEMPLATES = [');
  expect(start).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('[', src.indexOf('=', start));
  const end = src.indexOf('\n];', open);
  expect(end).toBeGreaterThan(open);
  return new Function(`return ${src.slice(open, end + 2)};`)() as SeedTemplate[];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** Mã mẫu truyền thẳng dạng chuỗi vào `.notify(userId, 'CODE', ...)` ở mã chạy thật (bỏ comment). */
function codesPassedToNotify(): Set<string> {
  const source = walk(SRC_ROOT)
    .map((p) => readFileSync(p, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))
    .join('\n');
  const codes = new Set<string>();
  for (const m of source.matchAll(/notify\(\s*[^,()]*(?:\([^)]*\))?[^,()]*,\s*['"]([A-Z][A-Z0-9_]+)['"]/g)) codes.add(m[1]!);
  return codes;
}

/** Tám mã finding A1-019 ghi là thiếu ở DB, cộng các mã code gọi gián tiếp (ORDER_${status}, VouchersService.grant). */
const REQUIRED_CODES = [
  'ACCOUNT_DELETION_REQUESTED',
  'DEALER_CREDIT_PAYMENT_CONFIRMED',
  'DEALER_CREDIT_PAYMENT_REPORTED',
  'FLASH_STARTING',
  'POINTS_EXPIRING',
  'RETURN_APPROVED_NO_REFUND',
  'STOREFRONT_TRENDING_PRODUCTS',
  'SUBSCRIPTION_ORDER_FAILED',
  'ORDER_CONFIRMED',
  'ORDER_PACKED',
  'ORDER_SHIPPING',
  'ORDER_DELIVERED',
  'ORDER_CANCELLED',
  'ORDER_RETURNED',
  'WELCOME_VOUCHER',
  'BIRTHDAY_VOUCHER',
  'WINBACK_VOUCHER',
  'MILESTONE_VOUCHER',
  'SECOND_ORDER_VOUCHER',
  'DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT',
];

describe('seed mẫu thông báo', () => {
  const templates = seededTemplates();
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const MIGRATIONS_DIR = join(__dirname, '../../../prisma/migrations');

  /** Lời tin của từng mã sau khi áp lần lượt mọi migration (INSERT rồi UPDATE theo thứ tự thư mục), dừng trước thư mục `before` nếu có. */
  function bodiesAfterMigrations(before?: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const dir of readdirSync(MIGRATIONS_DIR).filter((d) => statSync(join(MIGRATIONS_DIR, d)).isDirectory()).sort()) {
      if (before && dir >= before) break;
      const sql = readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf-8');
      for (const m of sql.matchAll(/\('[^']+', '([A-Z_]+)', '[A-Z]+', '([^']*)'\)/g)) {
        if (!out.has(m[1]!)) out.set(m[1]!, m[2]!);
      }
      for (const m of sql.matchAll(/UPDATE "notification_templates"\s+SET "bodyTemplate" = '([^']*)'\s+WHERE "code" = '([A-Z_]+)'/g)) {
        out.set(m[2]!, m[1]!);
      }
    }
    return out;
  }

  it('có đủ mọi mã mà finding A1-019 liệt kê và các mã code gọi gián tiếp', () => {
    expect(REQUIRED_CODES.filter((c) => !byCode.has(c))).toEqual([]);
  });

  it('mọi mã truyền thẳng vào notify() đều có mẫu trong seed', () => {
    const used = [...codesPassedToNotify()];
    expect(used.length).toBeGreaterThan(15);
    expect(used.filter((c) => !byCode.has(c))).toEqual([]);
  });

  it('PD-3 Q-26: không mẫu tin nào nhắc TubuXu hay đổi sang xu (tính năng đã gộp vào Điểm Xanh, đổi Ví → xu trả 410)', () => {
    // Chỉ cụm "xu cũ" được phép (nói về số dư đã quy đổi), cùng luật với guard chữ ở miniapp/web. Tên biến {{xu}}
    // là dữ liệu điền vào, không phải chữ khách đọc.
    const withoutLegacy = (body: string) => body.replace(/\{\{\w+\}\}/gu, '').replace(/xu cũ/giu, '');
    expect(templates.filter((t) => /tubu ?xu|(?<![\p{L}_])xu(?![\p{L}_])/iu.test(withoutLegacy(t.bodyTemplate))).map((t) => t.code)).toEqual([]);
  });

  it('PD-3 OQ-10: "xu cũ" chỉ xuất hiện ở mẫu báo quy đổi XU_CONVERTED', () => {
    expect(templates.filter((t) => /xu cũ/iu.test(t.bodyTemplate)).map((t) => t.code)).toEqual(['XU_CONVERTED']);
  });

  it('mẫu nhân viên Marketing sửa được đều có trong seed (gõ sai mã thì quyền sửa vô tác dụng)', () => {
    const codes = new Set(seededTemplates().map((t) => t.code));
    expect([...MARKETING_TEMPLATE_CODES].filter((c) => !codes.has(c))).toEqual([]);
  });

  it.each([
    ['OPS_ORDER_NEW', 'nt-ops-order-new'],
    ['OPS_ORDER_OVERDUE', 'nt-ops-order-overdue'],
    ['OPS_ORDERS_NO_WAYBILL', 'nt-ops-orders-no-waybill'],
    ['OPS_ORDER_CANCELLED_BY_CUSTOMER', 'nt-ops-order-cancelled-by-customer'],
  ])('%s: migration đưa lên PROD đúng câu của seed (lệch thì PROD và máy dev nói hai câu khác nhau)', (code, id) => {
    expect(byCode.get(code)).toMatchObject({ id, channel: 'INAPP', bodyTemplate: bodiesAfterMigrations().get(code) });
  });

  it('id và code không trùng nhau (upsert theo id, code là unique ở DB)', () => {
    expect(new Set(templates.map((t) => t.id)).size).toBe(templates.length);
    expect(byCode.size).toBe(templates.length);
  });

  it('R-112: thân mẫu tin COMMUNITY_* không có emoji', () => {
    const withEmoji = templates.filter((t) => t.code.startsWith('COMMUNITY_') && /\p{Extended_Pictographic}/u.test(t.bodyTemplate));
    expect(withEmoji.map((t) => t.code)).toEqual([]);
  });

  it('R-112: migration bỏ emoji chỉ khớp đúng bản cũ (gõ lệch một ký tự thì PROD giữ emoji mà không báo)', () => {
    const DIR = '20261102120000_community_templates_no_emoji';
    const sql = readFileSync(join(MIGRATIONS_DIR, DIR, 'migration.sql'), 'utf-8');
    const rows = [...sql.matchAll(/SET "bodyTemplate" = '([^']*)'\s+WHERE "code" = '([A-Z_]+)'\s+AND "bodyTemplate" = '([^']*)';/g)];
    const community = templates.filter((t) => t.code.startsWith('COMMUNITY_')).map((t) => t.code);
    expect(rows.map((m) => m[2]).sort()).toEqual([...community].sort());
    const prior = bodiesAfterMigrations(DIR);
    for (const [, next, code, old] of rows) {
      // Chữ sau migration này có thể được migration về sau sửa tiếp (R55); khớp với seed hiện tại do các test "prod (chỉ chạy migration)" giữ.
      expect(old).toMatch(/\p{Extended_Pictographic}/u);
      // Bản cũ = bản mới cộng đúng một emoji và một khoảng trắng đi kèm (đầu câu, hoặc trước biến cuối câu).
      expect(old!.replace(/^\p{Extended_Pictographic}\uFE0F? | \p{Extended_Pictographic}\uFE0F?/u, '')).toBe(next);
      if (prior.has(code!)) expect(old).toBe(prior.get(code!));
    }
  });

  it('Refill đã gỡ: seed không còn mẫu REFILL_*', () => {
    expect(seededTemplates().map((t) => t.code).filter((c) => c.startsWith('REFILL_'))).toEqual([]);
  });

  describe('migration đưa mẫu thiếu lên prod (prod không chạy seed)', () => {
    const MIGRATION = join(__dirname, '../../../prisma/migrations/20261010150000_reference_data_templates_voucher_eta/migration.sql');
    const inserted = [...readFileSync(MIGRATION, 'utf-8').matchAll(/\('([^']+)', '([A-Z_]+)', '([A-Z]+)', '([^']*)'\)/g)].map((m) => ({
      id: m[1]!,
      code: m[2]!,
      channel: m[3]!,
      bodyTemplate: m[4]!,
    }));

    it('chèn đủ tám mã A1-019 và lời tin trùng từng chữ với seed (nếu lệch thì prod và dev nói hai câu khác nhau)', () => {
      expect(inserted.map((t) => t.code).sort()).toEqual(REQUIRED_CODES.slice(0, 8).sort());
      const after = bodiesAfterMigrations();
      for (const t of inserted) {
        expect(byCode.get(t.code)).toMatchObject({ id: t.id, channel: t.channel, bodyTemplate: after.get(t.code) });
      }
    });

    it('POINTS_EXPIRING viết "Điểm Xanh" hoa đúng thuật ngữ Q-26, cả seed lẫn migration', () => {
      for (const body of [byCode.get('POINTS_EXPIRING')!.bodyTemplate, inserted.find((t) => t.code === 'POINTS_EXPIRING')!.bodyTemplate]) {
        expect(body).toContain('Điểm Xanh');
        expect(body).not.toContain('điểm Xanh');
      }
    });
  });

  describe('TK-04: tin nhắc Điểm Xanh nói tổng trong số ngày tới và ngày sớm nhất', () => {
    const NEW_BODY = 'Bạn có {{points}} Điểm Xanh hết hạn trong {{days}} ngày tới, sớm nhất vào {{date}}.';
    const DIR = '20261104070000_points_expiring_template_days';
    const sql = readFileSync(join(MIGRATIONS_DIR, DIR, 'migration.sql'), 'utf-8');
    const update = /UPDATE "notification_templates" SET "bodyTemplate" = '([^']*)'\s+WHERE "code" = '([A-Z_]+)'\s+AND "bodyTemplate" = '([^']*)';/.exec(sql);

    it('seed dùng đúng câu chủ đã duyệt', () => {
      expect(byCode.get('POINTS_EXPIRING')!.bodyTemplate).toBe(NEW_BODY);
    });

    it('migration đổi đúng mã, sang đúng câu của seed, và chỉ khi nội dung còn là bản mặc định trước đó', () => {
      expect(update).not.toBeNull();
      const [, next, code, old] = update!;
      expect(code).toBe('POINTS_EXPIRING');
      expect(next).toBe(NEW_BODY);
      expect(old).toBe(bodiesAfterMigrations(DIR).get('POINTS_EXPIRING'));
      expect(bodiesAfterMigrations().get('POINTS_EXPIRING')).toBe(NEW_BODY);
    });

    it('PROD còn bản "điểm Xanh" viết thường do prisma:seed của bản thử cb92dc8 chèn (lịch sử migration ở trên không thấy): migration bổ sung khớp cả hai bản cũ', () => {
      // Nguyên văn cb92dc8:apps/api/prisma/seed.ts dòng 705, bản PROD đang giữ. Không sửa chữ.
      const OLD_LOWER = '⏳ Bạn có {{points}} điểm Xanh sắp hết hạn vào {{date}}. Dùng để đổi ưu đãi trước khi lỡ nhé! 🌿';
      const fix = readFileSync(join(MIGRATIONS_DIR, '20261104100000_points_expiring_template_lowercase_variant', 'migration.sql'), 'utf-8');
      const m = /UPDATE "notification_templates" SET "bodyTemplate" = '([^']*)'\s+WHERE "code" = '([A-Z_]+)'\s+AND "bodyTemplate" IN \(([\s\S]*?)\);/.exec(fix);
      expect(m).not.toBeNull();
      const [, next, code, list] = m!;
      expect(code).toBe('POINTS_EXPIRING');
      expect(next).toBe(NEW_BODY);
      const olds = [...list!.matchAll(/'([^']*)'/g)].map((x) => x[1]);
      expect(olds).toEqual([OLD_LOWER, update![3]]);
      expect(OLD_LOWER.replace('điểm Xanh', 'Điểm Xanh')).toBe(update![3]);
    });
  });

  describe('mốc PROD: bản thử cb92dc8 dựng bằng prisma:seed, chữ seed đổi sau đó chỉ lên PROD qua migration', () => {
    // Lời mẫu PROD giữ từ lần prisma:seed bản thử cb92dc8 (cb92dc8:apps/api/prisma/seed.ts). seed:reference ở mỗi lần deploy chỉ
    // tạo mẫu còn thiếu, không ghi đè, và INSERT của migration sau đó có ON CONFLICT DO NOTHING. Nên mã nào có chữ seed khác bản
    // này thì phải có migration UPDATE khớp đúng từng byte bản này, không thì PROD và dev nói hai câu khác nhau.
    const LAST_BASELINE_MIGRATION = '20261010080000_dealer_volume_bigint';
    const baseline = JSON.parse(
      readFileSync(join(__dirname, '../../../test/fixtures/prod-baseline-cb92dc8-notification-templates.json'), 'utf-8'),
    ) as { code: string; bodyTemplate: string }[];
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((d) => d > LAST_BASELINE_MIGRATION && statSync(join(MIGRATIONS_DIR, d)).isDirectory())
      .map((d) => readFileSync(join(MIGRATIONS_DIR, d, 'migration.sql'), 'utf-8'));
    const quoted = (body: string) => `'${body.replace(/'/g, "''")}'`;
    const quotedE = (body: string) => `E'${body.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

    it('mốc có thật: thư mục migration cuối của cb92dc8 còn trong repo, mốc có đủ mã cốt lõi', () => {
      expect(readdirSync(MIGRATIONS_DIR)).toContain(LAST_BASELINE_MIGRATION);
      expect(baseline.map((b) => b.code)).toEqual(expect.arrayContaining(['INVOICE_ISSUED', 'POINTS_EXPIRING', 'ORDER_CONFIRMED']));
    });

    it('mã nào có chữ seed khác bản PROD gốc thì có migration sau mốc chứa nguyên văn bản gốc và nguyên văn chữ seed hiện tại', () => {
      const changed = baseline.filter((b) => byCode.has(b.code) && byCode.get(b.code)!.bodyTemplate !== b.bodyTemplate);
      expect(changed.length).toBeGreaterThan(0);
      const inLater = (body: string) => later.some((sql) => sql.includes(quoted(body)) || sql.includes(quotedE(body)));
      expect(changed.filter((b) => !inLater(b.bodyTemplate)).map((b) => `${b.code}: thiếu bản gốc`)).toEqual([]);
      expect(changed.filter((b) => !inLater(byCode.get(b.code)!.bodyTemplate)).map((b) => `${b.code}: thiếu chữ seed hiện tại`)).toEqual([]);
    });

    it('INVOICE_ISSUED: PROD giữ "Hóa đơn" (bỏ dấu kiểu cũ), migration đổi đúng bản đó sang chữ seed "Hoá đơn"', () => {
      const old = baseline.find((b) => b.code === 'INVOICE_ISSUED')!.bodyTemplate;
      expect(old).toBe('Hóa đơn VAT cho đơn {{order_code}} đã được phát hành.');
      const sql = readFileSync(join(MIGRATIONS_DIR, '20261104120000_invoice_issued_template_spelling', 'migration.sql'), 'utf-8');
      const m = /UPDATE "notification_templates" SET "bodyTemplate" = '([^']*)'\s+WHERE "code" = '([A-Z_]+)'\s+AND "bodyTemplate" = '([^']*)';/.exec(sql);
      expect(m).not.toBeNull();
      expect(m!.slice(1)).toEqual([byCode.get('INVOICE_ISSUED')!.bodyTemplate, 'INVOICE_ISSUED', old]);
      expect(byCode.get('INVOICE_ISSUED')!.bodyTemplate).toBe('Hoá đơn VAT cho đơn {{order_code}} đã được phát hành.');
    });

    it('lời mẫu ở seed, ở mốc PROD và mọi file migration đều ở dạng NFC (so từng byte với PROD mới khớp)', () => {
      const notNfc = (s: string) => s !== s.normalize('NFC');
      expect(templates.filter((t) => notNfc(t.bodyTemplate)).map((t) => t.code)).toEqual([]);
      expect(baseline.filter((b) => notNfc(b.bodyTemplate)).map((b) => b.code)).toEqual([]);
      const dirs = readdirSync(MIGRATIONS_DIR).filter((d) => statSync(join(MIGRATIONS_DIR, d)).isDirectory());
      expect(dirs.filter((d) => notNfc(readFileSync(join(MIGRATIONS_DIR, d, 'migration.sql'), 'utf-8')))).toEqual([]);
    });
  });

  it('lời mẫu ở seed bỏ dấu kiểu mới: hoá, hoà, khoẻ, thuỷ (không viết hóa, hòa, khỏe, thủy)', () => {
    const oldStyle = /[óòỏõọ][ae](?![\p{L}])|[úùủũụ]y(?![\p{L}])/iu;
    expect(templates.filter((t) => oldStyle.test(t.bodyTemplate)).map((t) => `${t.code}: ${t.bodyTemplate}`)).toEqual([]);
  });

  describe('mẫu tin gói định kỳ + đơn thứ 2 (C-015, C-017): migration và seed nói cùng một câu', () => {
    const CODES = [
      'SUBSCRIPTION_PAUSED',
      'SUBSCRIPTION_ORDER_AWAITING_PAYMENT',
      'ORDER_PAYMENT_REMINDER',
      'SECOND_ORDER_VOUCHER',
      'REVIEW_REQUEST',
      'RETURN_APPROVED_POINTS',
      'RETURN_APPROVED_WALLET_POINTS',
      // PD-3 Q-26: hai mẫu từng nhắc TubuXu; prod chỉ đổi được qua migration UPDATE có điều kiện.
      'CASHBACK_PAID',
      'COMMUNITY_BEST_ANSWER',
      // PD-3 OQ-10: mẫu báo khách xu đã thành Điểm Xanh (migration chèn cùng lời với seed).
      'XU_CONVERTED',
      // P9: tin đơn định kỳ thất bại đổi lời hứa thử lại; các mã mới/đổi chữ phải đến được prod qua migration.
      'SUBSCRIPTION_ORDER_FAILED',
      'PRICE_DROP_ALERT',
      'COMMUNITY_POST_REJECTED',
      // Launch review D4-006/D4-022: tin tương tác bài và tin ẩn bài, chỉ có trên prod qua migration.
      'COMMUNITY_POST_LIKED',
      'COMMUNITY_POST_COMMENTED',
      'COMMUNITY_POST_HIDDEN',
      'COMMUNITY_EVENT_WINNER',
      // P5 (D2/D3): tin chờ thanh toán, trả hàng theo dòng, hàng đợi hoàn tiền chuyển khoản.
      'ORDER_AWAITING_PAYMENT',
      // Q1: tin chuyển thiếu tiền (đổi lời bỏ "Vui lòng" ở đợt 8, migration 20261102200000_customer_templates_voice).
      'ORDER_UNDERPAID',
      'ORDER_PAYMENT_EXPIRED',
      'ORDER_CANCELLED',
      'RETURN_APPROVED_DETAIL',
      'RETURN_REJECTED',
      'RETURN_RECEIVED',
      'REFUND_BANK_REQUESTED',
      'REFUND_BANK_COMPLETED',
      'REFUND_LATE_PAYMENT',
      'REFUND_WALLET_CREDITED',
      'OPS_REFUND_ALERT',
      // R12: báo người mời khi thưởng giới thiệu được cấp/thu lại.
      'REFERRAL_REWARD_PAID',
      'REFERRAL_MILESTONE_PAID',
      'REFERRAL_REWARD_REVOKED',
      // Đổi rác lấy quà (M1.5).
      'WASTE_PARCEL_RECEIVED',
      'WASTE_POINTS_CREDITED',
      'WASTE_REQUEST_REJECTED',
      'WASTE_REQUEST_EXPIRED',
      'WASTE_PICKUP_STARTED',
      'WASTE_PICKUP_CANCELLED',
      'WASTE_POINTS_REVERSED',
      'WASTE_SHIP_LOCKED',
      'WASTE_GIFT_CANCELLED',
      'WASTE_PERK_REVIEWED',
      'WASTE_REQUEST_EXPIRING',
      'WASTE_GIFT_EXPIRED',
      'TIER_UPGRADED',
    ];

    it.each(CODES)('%s: prod (chỉ chạy migration) có đúng lời tin như seed', (code) => {
      expect(bodiesAfterMigrations().get(code)).toBe(byCode.get(code)!.bodyTemplate);
    });

    it('không mẫu tin nào (seed và prod sau migration) còn "Vui lòng" hay "chúng tôi" (DESIGN.md: chữ khách đọc)', () => {
      const banned = /vui lòng|chúng tôi/iu;
      expect(templates.filter((t) => banned.test(t.bodyTemplate)).map((t) => t.code)).toEqual([]);
      expect([...bodiesAfterMigrations()].filter(([, body]) => banned.test(body)).map(([code]) => code)).toEqual([]);
    });

    it('SECOND_ORDER_VOUCHER không lặp "cho đơn" khi có đơn tối thiểu', () => {
      const body = byCode
        .get('SECOND_ORDER_VOUCHER')!
        .bodyTemplate.replace('{{min_order_note}}', ' cho đơn từ 199.000đ')
        .replace('{{value}}', '30.000');
      expect(body.match(/cho đơn/g)).toHaveLength(1);
    });
  });

  describe('lời tin đúng sự thật', () => {
    function makeSvc(code: string) {
      const tpl = byCode.get(code)!;
      const create = jest.fn().mockResolvedValue({ id: 'log-1' });
      const prisma = {
        notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ ...tpl, zaloTemplateId: null }) },
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: null, notifyPromo: true, notifyGarden: true }) },
        accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
        notificationLog: { create },
      } as unknown as PrismaService;
      const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
      const svc = new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, analytics);
      return { svc, bodyOf: () => create.mock.calls[0][0].data.payload.body as string };
    }

    it('ORDER_DELIVERED: không khẳng định đã cộng Điểm Xanh khi đơn không tích điểm (trả bằng xu)', async () => {
      const { svc, bodyOf } = makeSvc('ORDER_DELIVERED');
      await svc.notify('u1', 'ORDER_DELIVERED', { order_code: 'TUBU1' });
      expect(bodyOf()).toBe('Đơn TUBU1 đã giao thành công. Cảm ơn bạn đã mua sắm cùng Tubu Tree.');
      expect(bodyOf()).not.toContain('Điểm Xanh');
    });

    it('ORDER_DELIVERED: đơn có tích điểm → nêu đúng số điểm do points_note mang vào', async () => {
      const { svc, bodyOf } = makeSvc('ORDER_DELIVERED');
      await svc.notify('u1', 'ORDER_DELIVERED', { order_code: 'TUBU1', points_note: ' Bạn được cộng 12 Điểm Xanh.' });
      expect(bodyOf()).toBe('Đơn TUBU1 đã giao thành công. Bạn được cộng 12 Điểm Xanh. Cảm ơn bạn đã mua sắm cùng Tubu Tree.');
    });

    it('RETURN_APPROVED_POINTS: nói đã hoàn bao nhiêu Điểm Xanh và KHÔNG nhắc Ví (xu cũ / điểm quy đổi không ra tiền)', async () => {
      const { svc, bodyOf } = makeSvc('RETURN_APPROVED_POINTS');
      await svc.notify('u1', 'RETURN_APPROVED_POINTS', { order_code: 'TUBU1', points: '121' });
      expect(bodyOf()).toBe('Tubu Tree đã duyệt yêu cầu đổi/trả đơn TUBU1 và hoàn 121 Điểm Xanh vào tài khoản của bạn.');
      expect(bodyOf()).not.toContain('Ví');
    });

    it('RETURN_APPROVED_WALLET_POINTS: nêu cả tiền vào Ví Tubu lẫn số Điểm Xanh', async () => {
      const { svc, bodyOf } = makeSvc('RETURN_APPROVED_WALLET_POINTS');
      await svc.notify('u1', 'RETURN_APPROVED_WALLET_POINTS', { order_code: 'TUBU1', points: '150' });
      expect(bodyOf()).toBe(
        'Tubu Tree đã duyệt yêu cầu đổi/trả đơn TUBU1. Tiền đã hoàn vào Ví Tubu và 150 Điểm Xanh đã hoàn vào tài khoản của bạn.',
      );
      expect(bodyOf()).not.toContain('{{');
    });

    it('XU_CONVERTED: nêu số xu cũ và số Điểm Xanh nhận được, nói rõ không hết hạn và dùng tới 100% giá trị hàng', async () => {
      const { svc, bodyOf } = makeSvc('XU_CONVERTED');
      await svc.notify('u1', 'XU_CONVERTED', { xu: '123.456', points: '124' });
      expect(bodyOf()).toBe('123.456 xu cũ của bạn đã thành 124 Điểm Xanh không hết hạn, dùng trả tới 100% giá trị hàng.');
      expect(bodyOf()).not.toContain('{{');
      expect(bodyOf()).not.toMatch(/tubu ?xu/i);
    });

    it('COMMUNITY_BEST_ANSWER: không nhắc Điểm Xanh khi reward_note rỗng (chạm trần ngày / thưởng 0 / lỗi cấp)', async () => {
      const { svc, bodyOf } = makeSvc('COMMUNITY_BEST_ANSWER');
      await svc.notify('u1', 'COMMUNITY_BEST_ANSWER', { post_id: 'p1', reward_note: '' });
      expect(bodyOf()).toBe('Câu trả lời của bạn được chọn là hay nhất!');
      expect(bodyOf()).not.toContain('Điểm Xanh');
      expect(bodyOf()).not.toContain('{{');
    });

    it('COMMUNITY_BEST_ANSWER: đã cộng điểm → nêu đúng số điểm do reward_note mang vào', async () => {
      const { svc, bodyOf } = makeSvc('COMMUNITY_BEST_ANSWER');
      await svc.notify('u1', 'COMMUNITY_BEST_ANSWER', { post_id: 'p1', reward_note: ' Bạn nhận thêm 1.000 Điểm Xanh thưởng.' });
      expect(bodyOf()).toBe('Câu trả lời của bạn được chọn là hay nhất! Bạn nhận thêm 1.000 Điểm Xanh thưởng.');
    });

    it('WELCOME_VOUCHER: nói rõ đơn tối thiểu và dùng thuật ngữ "mã giảm giá" (Q-26)', async () => {
      const { svc, bodyOf } = makeSvc('WELCOME_VOUCHER');
      await svc.notify('u1', 'WELCOME_VOUCHER', {
        code: 'WELCOME-U1',
        value: '30000',
        min_order_note: ' cho đơn từ 199.000đ',
        expires: '10/11/2026',
      });
      expect(bodyOf()).toContain('mã giảm giá WELCOME-U1');
      expect(bodyOf()).toContain('cho đơn từ 199.000đ');
      expect(bodyOf()).not.toContain('{{');
    });
  });
});
