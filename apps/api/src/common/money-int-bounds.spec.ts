import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as ts from 'typescript';
import { CreateCouponDto, ConfirmOrderPaymentDto } from '../modules/admin/admin.controller';
import { PayoutDto } from '../modules/affiliate/affiliate.controller';
import { GoodwillCreditDto } from '../modules/loyalty/goodwill-credit.controller';
import { RecordDealerCreditPaymentDto } from '../modules/dealer/dealer-admin.controller';
import { SetRateDto, AdjustDto } from '../modules/staff/payroll/payroll.dto';

/**
 * P-T-281: ô nhập tiền/số lượng ở màn quản trị. Phía API (nguồn chặn thật, vì ô web không có min/max/step):
 * (1) mọi trường số kiểu tiền/điểm/lượt trong DTO có @IsInt hoặc @IsNumber và @Min; (2) cột Prisma là Int 32-bit nên số lớn hơn 2.147.483.647 làm
 * Prisma ném lỗi kiểu và bộ lọc trả 500 thay vì 400: trường @IsInt + @Min mà CHƯA có @Max phải nằm trong danh sách đã biết dưới đây (thêm trường mới là spec đỏ).
 */
const SRC = join(__dirname, '..');
const walk = (d: string, out: string[] = []): string[] => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.spec.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
};
const NAME = /(amount|price|points?|value|quantity|qty|stock|threshold|credit|balance|fee|cost|total|commission|rate|percent|pct|limit|bonus|reward|salary|wage|discount|vnd|xu|deposit|refund|drift|volume|order)$|^(min|max)/i;

interface Field { key: string; int: boolean; num: boolean; min: boolean; max: boolean; decorated: boolean }
function fields(): Field[] {
  const out: Field[] = [];
  for (const f of walk(SRC)) {
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
    sf.forEachChild(function visit(n) {
      if (ts.isClassDeclaration(n) && n.name) {
        for (const m of n.members) {
          if (!ts.isPropertyDeclaration(m) || !m.type || !/^(number|bigint)(\s*\|\s*(null|undefined))?$/.test(m.type.getText(sf))) continue;
          const name = m.name.getText(sf);
          if (!NAME.test(name)) continue;
          const decs = (ts.getDecorators(m) ?? []).map((d) => d.expression.getText(sf));
          const has = (re: RegExp) => decs.some((d) => re.test(d));
          out.push({
            key: `${f.slice(SRC.length + 1).replace(/\\/g, '/')}:${n.name.text}.${name}`.replace(/^/, ''),
            int: has(/^IsInt/), num: has(/^IsNumber/), min: has(/^(Min|IsPositive)/), max: has(/^Max/),
            decorated: decs.some((d) => /^(Is|Min|Max|Allow|OptionalNotNull)/.test(d)),
          });
        }
      }
      ts.forEachChild(n, visit);
    });
  }
  return out;
}

/** Trường @IsInt + @Min nhưng chưa có @Max (cột Int 32-bit: số quá lớn thành 500). Danh sách chốt lúc quét 06/12. */
const KNOWN_NO_MAX = new Set([
  'modules/academy/dto/academy.dto.ts:CreateCourseDto.sortOrder',
  'modules/academy/dto/academy.dto.ts:CreateLessonDto.sortOrder',
  'modules/academy/dto/academy.dto.ts:UpdateCourseDto.sortOrder',
  'modules/academy/dto/academy.dto.ts:UpdateLessonDto.sortOrder',
  'modules/admin/admin-coupon-batch.controller.ts:CreateCouponBatchDto.maxDiscount',
  'modules/admin/admin-coupon-batch.controller.ts:CreateCouponBatchDto.minOrder',
  'modules/admin/admin.controller.ts:ConfirmOrderPaymentDto.amount',
  'modules/admin/admin.controller.ts:CreateCouponDto.maxDiscount',
  'modules/admin/admin.controller.ts:CreateCouponDto.minOrder',
  'modules/admin/admin.controller.ts:CreateCouponDto.perUserLimit',
  'modules/admin/admin.controller.ts:CreateCouponDto.usageLimit',
  'modules/admin/admin.controller.ts:UpdateCouponDto.usageLimit',
  'modules/affiliate/affiliate.controller.ts:PayoutDto.amount',
  'modules/affiliate/dto/place-order-for-customer.dto.ts:PlaceOrderForCustomerDto.expectedTotal',
  'modules/affiliate/payout-admin.controller.ts:MarkPayoutPaidDto.expectedAmount',
  'modules/affiliate/payout-admin.controller.ts:ReviewPayoutDto.expectedAmount',
  'modules/brand/dto/brand.dto.ts:DealerRewardDto.sortOrder',
  'modules/brand/dto/brand.dto.ts:PromotionDto.sortOrder',
  'modules/brand/dto/brand.dto.ts:UpdateDealerRewardDto.sortOrder',
  'modules/brand/dto/brand.dto.ts:UpdatePromotionDto.sortOrder',
  'modules/checkout/dto/checkout.dto.ts:PlaceOrderDto.expectedTotal',
  'modules/checkout/guest/dto/guest-checkout.dto.ts:GuestPlaceOrderDto.expectedTotal',
  'modules/cskh/dto/quick-reply.dto.ts:CreateQuickReplyDto.sortOrder',
  'modules/cskh/dto/quick-reply.dto.ts:UpdateQuickReplyDto.sortOrder',
  'modules/dealer/dealer-admin.controller.ts:RecordDealerCreditPaymentDto.amount',
  'modules/dealer/dealer-admin.controller.ts:RecordDealerCreditPaymentDto.paymentDiscount',
  'modules/dealer/dealer.controller.ts:CreditPaymentDto.amount',
  'modules/dealer/dealer.controller.ts:TemplateItemDto.quantity',
  'modules/dealer/dto/dealer.dto.ts:DealerOrderLine.quantity',
  'modules/faq/dto/faq.dto.ts:CreateFaqDto.sortOrder',
  'modules/faq/dto/faq.dto.ts:UpdateFaqDto.sortOrder',
  'modules/flash-sale/flash-sale-admin.controller.ts:AddItemDto.flashPrice',
  'modules/flash-sale/flash-sale-admin.controller.ts:AddItemDto.perUserLimit',
  'modules/orders/customer-refunds-admin.controller.ts:VerifyOverpaymentDto.amount',
  'modules/orders/dto/return-request.dto.ts:ReviewReturnDto.expectedRefund',
  'modules/storefront/storefront.controller.ts:PickerQuery.limit',
  'modules/users/admin-account-deletion.controller.ts:WalletOverrideDto.expectedWalletBalance',
  'modules/users/users.controller.ts:DeletionRequestDto.acknowledgedWalletBalance',
  'modules/waste-exchange/catalog/waste-admin-gifts.controller.ts:WasteVoucherSpecDto.maxDiscount',
  'modules/waste-exchange/catalog/waste-admin-gifts.controller.ts:WasteVoucherSpecDto.minOrder',
]);

describe('trường số tiền/điểm/lượt trong DTO API', () => {
  const all = fields();
  it('quét được đủ trường', () => expect(all.length).toBeGreaterThan(100));

  it('trường đã gắn decorator có @IsInt hoặc @IsNumber và @Min, trừ trường được service kiểm khoảng (tỷ lệ hoa hồng, bậc đại lý) hoặc ID giá trị tuỳ ý', () => {
    const serviceChecked = new Set(['modules/affiliate/commission-admin.controller.ts:SetCommissionRateDto.rate', 'modules/affiliate/commission-admin.controller.ts:SetOrClearCommissionRateDto.rate', 'modules/dealer/dealer-accounts-admin.controller.ts:TierValuesDto.discountPct', 'modules/dealer/dealer-accounts-admin.controller.ts:TierValuesDto.creditLimit', 'modules/dealer/dealer-accounts-admin.controller.ts:TierValuesDto.minOrderVolume', 'modules/merchant/merchant-admin.controller.ts:CreateMerchantPayoutDto.expectedTotal', 'modules/staff/shifts/dto/shift.dto.ts:ShiftTemplateDto.sortOrder', 'modules/staff/shifts/dto/shift.dto.ts:UpdateShiftTemplateDto.sortOrder']);
    const bad = all.filter((f) => f.decorated && !(f.min && (f.int || f.num)) && !serviceChecked.has(f.key)).map((f) => f.key);
    expect(bad).toEqual([]);
  });

  it('trường @IsInt + @Min mà chưa có @Max phải nằm trong danh sách đã biết (và danh sách không còn mục thừa)', () => {
    const noMax = new Set(all.filter((f) => f.decorated && f.int && f.min && !f.max).map((f) => f.key));
    expect([...noMax].filter((k) => !KNOWN_NO_MAX.has(k)).sort()).toEqual([]);
    expect([...KNOWN_NO_MAX].filter((k) => !noMax.has(k)).sort()).toEqual([]);
  });

  it.todo('CreateCouponDto/ConfirmOrderPaymentDto/PayoutDto… chặn số lớn hơn 2.147.483.647 bằng 400 (hiện lọt DTO rồi Prisma báo lỗi kiểu, bộ lọc trả 500)');
});

describe('DTO tiền của màn quản trị từ chối số âm, số lẻ, chữ, null, NaN', () => {
  const errs = (cls: new () => object, plain: Record<string, unknown>) => validateSync(plainToInstance(cls, plain)).map((e) => e.property).sort();
  const BAD = [-1, 1.5, '12', null, NaN, Infinity];

  it.each(BAD.filter((v) => v !== null))('ConfirmOrderPaymentDto.amount = %p (null = bỏ trống, được phép)', (v) => expect(errs(ConfirmOrderPaymentDto, { amount: v })).toContain('amount'));
  it.each(BAD)('PayoutDto.amount = %p', (v) => expect(errs(PayoutDto, { amount: v })).toContain('amount'));
  it.each([0, ...BAD])('RecordDealerCreditPaymentDto.amount = %p', (v) => expect(errs(RecordDealerCreditPaymentDto, { amount: v })).toContain('amount'));
  it.each([0, ...BAD])('GoodwillCreditDto.amount = %p', (v) => expect(errs(GoodwillCreditDto, { kind: 'POINTS', amount: v, reason: 'x' })).toContain('amount'));
  it.each([-1, 1.5, '12', null, NaN])('SetRateDto.hourlyRate = %p', (v) => expect(errs(SetRateDto, { hourlyRate: v })).toContain('hourlyRate'));
  it('SetRateDto.hourlyRate: biên trên 100.000.000 nhận, 100.000.001 từ chối', () => {
    expect(errs(SetRateDto, { hourlyRate: 100_000_000 })).toEqual([]);
    expect(errs(SetRateDto, { hourlyRate: 100_000_001 })).toEqual(['hourlyRate']);
  });
  it.each([-1, 1.5, '5', NaN])('CreateCouponDto.minOrder / usageLimit = %p', (v) => {
    const base = { code: 'ABCD12', type: 'AMOUNT', value: 1000, startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-31T00:00:00Z' };
    expect(errs(CreateCouponDto, { ...base, minOrder: v })).toContain('minOrder');
    expect(errs(CreateCouponDto, { ...base, usageLimit: v })).toContain('usageLimit');
  });
  it('AdjustDto.amount thiếu hoặc là chữ bị từ chối', () => {
    expect(errs(AdjustDto, { staffId: 's', workDate: '2026-12-01', amount: 'abc' })).toContain('amount');
  });
});
