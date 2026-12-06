import { EXPORT_REF_ID_TYPES, publicPointsReason, publicPointsRefId } from './points-reason-public';

describe('publicPointsReason (reason trả cho khách)', () => {
  it.each([
    ['REFERRAL_FIRST_ORDER_REFERRER:cm0userfriend', 'REFERRAL_FIRST_ORDER_REFERRER'],
    ['REFERRAL_FIRST_ORDER_REFEREE:cm0userfriend', 'REFERRAL_FIRST_ORDER_REFEREE'],
    ['REFERRAL_ORDER2:cm0userfriend', 'REFERRAL_ORDER2'],
    ['REFERRAL_ORDER2_REVOKE:cm0userfriend', 'REFERRAL_ORDER2_REVOKE'],
    ['REFERRAL_ORDER2_PARTIAL_DEBT:cm0userfriend:120', 'REFERRAL_ORDER2_PARTIAL_DEBT'],
    ['REFERRAL_MILESTONE:cm0userfriend:5', 'REFERRAL_MILESTONE'],
    ['REFERRAL_FIRST_ORDER_DEBT:REFERRER:cm0userfriend:40', 'REFERRAL_FIRST_ORDER_DEBT'],
    ['MERGED:cm0guest:REFERRAL_ORDER2:cm0userfriend', 'MERGED:cm0guest:REFERRAL_ORDER2'],
  ])('%s → chỉ giữ phần mã', (raw, shown) => {
    expect(publicPointsReason(raw)).toBe(shown);
  });

  it('reason không phải REFERRAL giữ nguyên (mã đơn, ngày điểm danh... khách cần đọc)', () => {
    for (const r of ['ORDER_DELIVERED:TUBU1', 'CHECKIN:DAY_3', 'GAME_FIRST_HARVEST', 'REFERRAL', 'AFFILIATE_MILESTONE_DEBT:x:5']) {
      expect(publicPointsReason(r)).toBe(r);
    }
  });
});

describe('publicPointsRefId (refId trong data-export: danh sách trắng refType)', () => {
  it('giữ refId với loại là hồ sơ của chính khách', () => {
    for (const t of EXPORT_REF_ID_TYPES) expect(publicPointsRefId(t, 'id1')).toBe('id1');
  });
  it('REFERRAL, USER, GOODWILL, loại lạ hoặc null: bỏ refId', () => {
    for (const t of ['REFERRAL', 'REFERRAL_DEBT', 'USER', 'GOODWILL', 'CUSTOMER_REFUND', 'LOAI_MOI', null]) expect(publicPointsRefId(t, 'id1')).toBeNull();
    expect(publicPointsRefId('ORDER', null)).toBeNull();
  });
});
