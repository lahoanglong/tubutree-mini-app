import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { WasteConfigService } from './waste-config.service';
import { WASTE_CONFIG_KEYS } from '../waste-config.keys';
import type { SystemConfigService } from '../../system-config/system-config.service';

function makeConfig(values: Record<string, unknown> = {}) {
  const get = jest.fn(async (key: string, fallback?: unknown) => (key in values ? values[key] : fallback));
  return { svc: new WasteConfigService({ get } as unknown as SystemConfigService), get };
}
const FEE = { zones: [], defaultZone: { name: 'Toàn quốc', low: 30000, high: 85000 } };
const THRESHOLDS = {
  quotaPacePct: 60, quotaPaceDays: 10, fullMatchPct: 95, fullMatchMinSample: 10, repeatCustomerCount: 3, repeatCustomerDays: 7,
  avgUnitsFactor: 2, lookupMissCount: 10, lookupMissDays: 1, staffDirectCount: 5, staffDirectDays: 7,
};
const DEFAULTS = {
  enabled: false, laneDropoff: true, laneMailin: true, lanePickup: false, mailinMinPoints: 15_000, pickupMinPoints: 3_000,
  customerMonthlyCapPoints: 60_000, maxOpenRequests: 2, requestHoldDays: 7, pickupWaitDays: 14, inTransitReviewDays: 30,
  mailinMaxWeightKg: 20, mailinMaxEdgeCm: 50, shortfallLockPct: 50, shortfallLockStreak: 2, staffDailyCapPoints: 1_000_000,
  giftClaimDays: 60, pointInactiveDays: 60, mailinFeeTable: FEE, alertThresholds: THRESHOLDS, rulesText: '', rulesVersion: '2026-10-17.1',
  homePickupBankTransferEnabled: false, feePaymentTtlHours: 24, receivedCredit: false,
};

describe('WasteConfigService.snapshot', () => {
  afterEach(() => jest.restoreAllMocks());

  it('receivedCredit (W424c): chỉ boolean true mới bật; chuỗi "true" hay số 1 là tắt', async () => {
    expect((await makeConfig({ 'waste.received_credit_enabled': true }).svc.snapshot()).receivedCredit).toBe(true);
    expect((await makeConfig({ 'waste.received_credit_enabled': 'true' }).svc.snapshot()).receivedCredit).toBe(false);
    expect((await makeConfig({ 'waste.received_credit_enabled': 1 }).svc.snapshot()).receivedCredit).toBe(false);
  });

  it('no stored rows -> the defaults', async () => {
    expect(await makeConfig().svc.snapshot()).toEqual(DEFAULTS);
  });

  it('valid stored values pass through', async () => {
    const fee = { zones: [{ name: 'Miền Bắc', provinceCodes: ['01'], low: 35000, high: 90000 }], defaultZone: FEE.defaultZone };
    const { svc } = makeConfig({
      'waste.enabled': true, 'waste.lane_pickup_enabled': true, 'waste.mailin_min_points': 20_000,
      'waste.customer_monthly_cap_points': 80_000, 'waste.mailin_fee_table': fee, 'waste.rules_text': 'Thể lệ',
    });
    expect(await svc.snapshot()).toEqual({ ...DEFAULTS, enabled: true, lanePickup: true, mailinMinPoints: 20_000, customerMonthlyCapPoints: 80_000, mailinFeeTable: fee, rulesText: 'Thể lệ' });
  });

  it('every key maps to its own field (a distinct valid non-default value per key)', async () => {
    const { svc } = makeConfig({
      'waste.enabled': true, 'waste.lane_dropoff_enabled': false, 'waste.lane_mailin_enabled': true, 'waste.lane_pickup_enabled': true,
      'waste.mailin_min_points': 11, 'waste.pickup_min_points': 12, 'waste.customer_monthly_cap_points': 13, 'waste.max_open_requests': 1,
      'waste.request_hold_days': 15, 'waste.pickup_wait_days': 16, 'waste.in_transit_review_days': 17, 'waste.mailin_max_weight_kg': 18,
      'waste.mailin_max_edge_cm': 19, 'waste.shortfall_lock_pct': 20, 'waste.shortfall_lock_streak': 4, 'waste.staff_daily_cap_points': 22,
      'waste.gift_claim_days': 23, 'waste.point_inactive_days': 24, 'waste.rules_version': '2026-11-05.2',
      'waste.home_pickup_bank_transfer_enabled': true, 'waste.fee_payment_ttl_hours': 36,
    });
    expect(await svc.snapshot()).toEqual({
      ...DEFAULTS, enabled: true, laneDropoff: false, laneMailin: true, lanePickup: true, mailinMinPoints: 11, pickupMinPoints: 12,
      customerMonthlyCapPoints: 13, maxOpenRequests: 1, requestHoldDays: 15, pickupWaitDays: 16, inTransitReviewDays: 17,
      mailinMaxWeightKg: 18, mailinMaxEdgeCm: 19, shortfallLockPct: 20, shortfallLockStreak: 4, staffDailyCapPoints: 22,
      giftClaimDays: 23, pointInactiveDays: 24, rulesVersion: '2026-11-05.2',
      homePickupBankTransferEnabled: true, feePaymentTtlHours: 36,
    });
  });

  it.each([
    ['waste.enabled', 'true', 'enabled', false],
    ['waste.mailin_min_points', 0, 'mailinMinPoints', 15_000],
    ['waste.mailin_min_points', 1_000_001, 'mailinMinPoints', 15_000],
    ['waste.max_open_requests', 2.5, 'maxOpenRequests', 2],
    ['waste.max_open_requests', 3, 'maxOpenRequests', 2],
    ['waste.in_transit_review_days', 6, 'inTransitReviewDays', 30],
    ['waste.mailin_fee_table', { zones: 'x' }, 'mailinFeeTable', FEE],
    ['waste.mailin_fee_table', { zones: [{ name: 'A', provinceCodes: ['01'], low: 90000, high: 30000 }], defaultZone: FEE.defaultZone }, 'mailinFeeTable', FEE],
    ['waste.alert_thresholds', { quotaPacePct: 60 }, 'alertThresholds', THRESHOLDS],
    ['waste.rules_text', 42, 'rulesText', ''],
    ['waste.rules_version', '', 'rulesVersion', '2026-10-17.1'],
    ['waste.rules_version', 'x'.repeat(33), 'rulesVersion', '2026-10-17.1'],
    ['waste.rules_version', 7, 'rulesVersion', '2026-10-17.1'],
  ])('invalid %s = %p -> default and exactly one warning naming the key', async (key, raw, field, expected) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const snap = await makeConfig({ [key]: raw }).svc.snapshot();
    expect(snap[field as keyof typeof snap]).toEqual(expected);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain(key);
  });

  it('reads each registry key once (+ the received_credit flag), with an inline string literal and the record default as fallback', async () => {
    const { svc, get } = makeConfig();
    await svc.snapshot();
    // Ngoài bảng khoá: cờ `waste.received_credit_enabled` (W424) đọc kèm để phiếu mang tới bỏ trần điểm tháng, mặc định tắt.
    expect(get.mock.calls.map((c) => c[0]).sort()).toEqual([...Object.keys(WASTE_CONFIG_KEYS), 'waste.received_credit_enabled'].sort());
    for (const [key, fb] of get.mock.calls) {
      expect(fb).toEqual(key === 'waste.received_credit_enabled' ? false : WASTE_CONFIG_KEYS[key as keyof typeof WASTE_CONFIG_KEYS].default);
    }
    const src = readFileSync(join(__dirname, 'waste-config.service.ts'), 'utf-8');
    const literals = [...src.matchAll(/\.get<unknown>\(\s*'(waste\.[a-z_]+)'/g)].map((m) => m[1]);
    expect([...new Set(literals)].sort()).toEqual(Object.keys(WASTE_CONFIG_KEYS).sort());
  });
});

describe('WasteConfigService.isEnabled', () => {
  it.each([[true, true], [false, false], ['true', false], [1, false], [undefined, false]])('waste.enabled = %p -> %p', async (raw, expected) => {
    const { svc, get } = makeConfig(raw === undefined ? {} : { 'waste.enabled': raw });
    await expect(svc.isEnabled()).resolves.toBe(expected);
    expect(get).toHaveBeenCalledWith('waste.enabled', false);
  });
});

describe('WasteConfigService.pointExpiresAt (hạn của Điểm Xanh phí ship được hoàn)', () => {
  const NOW = new Date('2026-11-15T03:00:00.000Z');
  it('cộng loyalty.point_expire_months tháng vào lúc hoàn; đọc đúng khoá cấu hình', async () => {
    const { svc, get } = makeConfig({ 'loyalty.point_expire_months': 6 });
    await expect(svc.pointExpiresAt(NOW)).resolves.toEqual(new Date('2027-05-15T16:59:59.999Z'));
    expect(get).toHaveBeenCalledWith('loyalty.point_expire_months', 12);
  });
  it.each([[undefined], [0], [-3], ['x'], [Number.NaN]])('cấu hình hỏng (%p) rơi về 12 tháng, không trả ngày trong quá khứ', async (raw) => {
    const { svc } = makeConfig(raw === undefined ? {} : { 'loyalty.point_expire_months': raw });
    await expect(svc.pointExpiresAt(NOW)).resolves.toEqual(new Date('2027-11-15T16:59:59.999Z'));
  });
});
