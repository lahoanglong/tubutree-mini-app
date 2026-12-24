import { FLASH_HOLD_BANK_TRANSFER_GRACE_MS } from '../orders/pending-payment-ttl';
import { FLOWER_DELIVERY_SLOTS } from '@tubutree/shared-types';
import { validateAdminConfigValue } from '../admin/admin-config-rules';
import {
  PARTNER_TRANSFER_ENABLED_KEY,
  PARTNER_TRANSFER_SLUGS_KEY,
  partnerTransferDeadline,
  transferPartnersOf,
} from './partner-transfer';

const HOUR = 3_600_000;
const MIN = 60_000;
/** Đặt hoa trong ngày: khung giao phải còn cách ít nhất 120 phút (flowerSlotAvailable). */
const LEAD_MINUTES = 120;
const vn = (s: string) => new Date(`${s}:00+07:00`);
const merchant = (storefrontId: string) => ({ fulfiller: { kind: 'MERCHANT' as const, storefrontId } });
const TUBU = { fulfiller: { kind: 'TUBU' as const, storefrontId: null } };

describe('transferPartnersOf', () => {
  function deps(cfg: Record<string, unknown>, found = true) {
    const get = jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb));
    const findFirst = jest.fn().mockResolvedValue(found ? { id: 'sf-hoa' } : null);
    return { get, findFirst, d: { config: { get }, prisma: { storefront: { findFirst } } } as never };
  }

  it('cờ bật, một kiện của gian hàng trong danh sách: mở cho đúng gian hàng đó', async () => {
    const { d, findFirst } = deps({ [PARTNER_TRANSFER_ENABLED_KEY]: true });
    expect([...(await transferPartnersOf([merchant('sf-hoa')], d))]).toEqual(['sf-hoa']);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'sf-hoa', slug: { in: ['la-vie-est-belle'] } } }));
  });

  it('gian hàng ngoài danh sách: không mở', async () => {
    const { d } = deps({ [PARTNER_TRANSFER_ENABLED_KEY]: true }, false);
    expect((await transferPartnersOf([merchant('sf-khac')], d)).size).toBe(0);
  });

  it.each([undefined, false, 'true', 1, null])('cờ = %p: không mở, không hỏi DB', async (v) => {
    const { d, findFirst } = deps(v === undefined ? {} : { [PARTNER_TRANSFER_ENABLED_KEY]: v });
    expect((await transferPartnersOf([merchant('sf-hoa')], d)).size).toBe(0);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('đơn chỉ hàng Tubu hoặc nhiều nơi giao: không đọc cấu hình, không hỏi DB', async () => {
    const { d, get, findFirst } = deps({ [PARTNER_TRANSFER_ENABLED_KEY]: true });
    for (const s of [[TUBU], [TUBU, merchant('sf-hoa')], [merchant('sf-hoa'), merchant('sf-khac')], []]) {
      expect((await transferPartnersOf(s, d)).size).toBe(0);
    }
    expect(get).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each([[[]], ['la-vie-est-belle'], [null], [['shop-khac']]])('danh sách = %p: không gian hàng nào dùng được', async (slugs) => {
    const { d, findFirst } = deps({ [PARTNER_TRANSFER_ENABLED_KEY]: true, [PARTNER_TRANSFER_SLUGS_KEY]: slugs });
    expect((await transferPartnersOf([merchant('sf-hoa')], d)).size).toBe(0);
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('partnerTransferDeadline', () => {
  const slot = (deliveryDate: string, deliverySlot: string) => ({ deliveryDate, deliverySlot });

  it('giao ngày xa: theo hạn chuyển khoản thường', () => {
    const now = vn('2026-12-23T09:00');
    expect(partnerTransferDeadline(slot('2026-12-28', '08:00-10:00'), now, 24)).toEqual(new Date(now.getTime() + 24 * HOUR));
  });

  it('giao sáng mai: hạn là 2 giờ trước khung giao', () => {
    expect(partnerTransferDeadline(slot('2026-12-24', '08:00-10:00'), vn('2026-12-23T20:00'), 24)).toEqual(vn('2026-12-24T06:00'));
  });

  it('đặt sát khung: cho khách 30 phút', () => {
    expect(partnerTransferDeadline(slot('2026-12-23', '12:00-14:00'), vn('2026-12-23T09:50'), 24)).toEqual(vn('2026-12-23T10:20'));
  });

  it('mọi khung còn đặt được: hạn cộng ân hạn vẫn sớm hơn khung giao ít nhất 60 phút, và khách có ít nhất 30 phút', () => {
    for (const s of FLOWER_DELIVERY_SLOTS) {
      const start = vn(`2026-12-24T${s.slice(0, 5)}`).getTime();
      for (let lead = LEAD_MINUTES; lead <= 48 * 60; lead += 7) {
        const now = new Date(start - lead * MIN);
        const at = partnerTransferDeadline(slot('2026-12-24', s), now, 24).getTime();
        expect(start - (at + FLASH_HOLD_BANK_TRANSFER_GRACE_MS)).toBeGreaterThanOrEqual(60 * MIN);
        expect(at - now.getTime()).toBeGreaterThanOrEqual(30 * MIN);
      }
    }
  });
});

describe('luật ghi cấu hình', () => {
  it('cờ chỉ nhận true/false; danh sách chỉ nhận gian hàng máy chủ tính được khung giao', () => {
    expect(() => validateAdminConfigValue(PARTNER_TRANSFER_ENABLED_KEY, true)).not.toThrow();
    expect(() => validateAdminConfigValue(PARTNER_TRANSFER_ENABLED_KEY, 'true')).toThrow();
    for (const ok of [[], ['la-vie-est-belle']]) expect(() => validateAdminConfigValue(PARTNER_TRANSFER_SLUGS_KEY, ok)).not.toThrow();
    for (const bad of ['la-vie-est-belle', ['shop-khac'], ['la-vie-est-belle', 'la-vie-est-belle'], [1], null]) {
      expect(() => validateAdminConfigValue(PARTNER_TRANSFER_SLUGS_KEY, bad)).toThrow();
    }
  });
});
