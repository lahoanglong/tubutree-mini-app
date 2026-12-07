import { EXPORT_REF_ID_TYPES, publicPointsReason, publicPointsRefId, publicPointsRow } from './points-reason-public';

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

describe('C-T-REFERRAL-REASON-ID-2: publicPointsReason / publicPointsRow chịu dòng thiếu cột', () => {
  it('reason undefined hoặc null giữ nguyên, không ném', () => {
    expect(publicPointsReason(undefined)).toBeUndefined();
    expect(publicPointsReason(null)).toBeNull();
  });

  it('dòng không có khoá refId (select lịch sử điểm không chọn cột này): không thêm refId, reason vẫn cắt về mã', () => {
    const out = publicPointsRow({ id: 't1', reason: 'REFERRAL_FIRST_ORDER_REFERRER:cmfriend99', refType: 'REFERRAL' });
    expect('refId' in out).toBe(false);
    expect(out.reason).toBe('REFERRAL_FIRST_ORDER_REFERRER');
  });

  it('dòng có refId: REFERRAL* bỏ refId, loại khác giữ', () => {
    expect(publicPointsRow({ reason: 'REFERRAL_X:a', refType: 'REFERRAL_DEBT', refId: 'o:a' }).refId).toBeNull();
    expect(publicPointsRow({ reason: 'ORDER_DELIVERED:T1', refType: 'ORDER', refId: 'o1' }).refId).toBe('o1');
  });
});

describe('C-T-REFERRAL-REASON-ID-3: publicPointsRow dùng chung danh sách trắng refType', () => {
  it('loại lạ, USER, GOODWILL, CUSTOMER_REFUND, loại mới: bỏ refId (không còn danh sách đen REFERRAL)', () => {
    for (const refType of ['USER', 'GOODWILL', 'CUSTOMER_REFUND', 'LOAI_MOI', 'REFERRAL', 'REFERRAL_DEBT']) {
      expect([refType, publicPointsRow({ reason: 'X:1', refType, refId: 'nguoi-khac' }).refId]).toEqual([refType, null]);
    }
  });

  it('refType null hoặc refId null: refId là null, khoá vẫn có', () => {
    const a = publicPointsRow({ reason: 'X', refType: null, refId: 'abc' });
    expect(a.refId).toBeNull();
    const b = publicPointsRow({ reason: 'X', refType: 'ORDER', refId: null });
    expect(b.refId).toBeNull();
    expect('refId' in b).toBe(true);
  });

  it('mọi loại trong danh sách trắng giữ refId, gồm RECYCLE và RECYCLE_REVERSED', () => {
    expect(EXPORT_REF_ID_TYPES).toEqual(expect.arrayContaining(['RECYCLE', 'RECYCLE_REVERSED']));
    for (const refType of EXPORT_REF_ID_TYPES) expect([refType, publicPointsRow({ reason: 'X', refType, refId: 'r1' }).refId]).toEqual([refType, 'r1']);
  });

  it('dòng thiếu khoá refId vẫn không thêm khoá', () => {
    expect('refId' in publicPointsRow({ reason: 'X', refType: 'ORDER' })).toBe(false);
  });
});
