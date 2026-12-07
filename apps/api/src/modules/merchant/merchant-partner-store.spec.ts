import { ADMIN_TOGGLE_MARK, PARTNER_STORE_WHERE, isPartnerStore, lockStoreOwner, losesPartnerStore, storeHasPayouts } from './partner-store';
import { PENDING_MERCHANT_PRODUCT_WHERE } from './merchant-product-review';

/** P-T-TG-MERCHANT: luật gian hàng đối tác (chưa có spec): ai mất tư cách, nhận diện đối tác, khoá chủ gian hàng, điều kiện duyệt sản phẩm. */
const ROLES = ['CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN'] as const;

describe('losesPartnerStore: chủ rơi xuống CUSTOMER/AFFILIATE từ DEALER/STAFF/ADMIN thì mất tư cách', () => {
  it('đủ 25 cặp vai trò: chỉ 6 cặp (DEALER|STAFF|ADMIN → CUSTOMER|AFFILIATE) là true', () => {
    const lose: string[] = [];
    for (const from of ROLES) for (const to of ROLES) if (losesPartnerStore(from, to)) lose.push(`${from}>${to}`);
    expect(lose.sort()).toEqual(['ADMIN>AFFILIATE', 'ADMIN>CUSTOMER', 'DEALER>AFFILIATE', 'DEALER>CUSTOMER', 'STAFF>AFFILIATE', 'STAFF>CUSTOMER']);
  });

  it('DEALER lên STAFF/ADMIN (thăng tạm thời) không mất; CUSTOMER ↔ AFFILIATE không mất; vai trò lạ không mất', () => {
    expect(losesPartnerStore('DEALER', 'STAFF')).toBe(false);
    expect(losesPartnerStore('DEALER', 'ADMIN')).toBe(false);
    expect(losesPartnerStore('CUSTOMER', 'AFFILIATE')).toBe(false);
    expect(losesPartnerStore('AFFILIATE', 'CUSTOMER')).toBe(false);
    expect(losesPartnerStore('OWNER', 'CUSTOMER')).toBe(false);
    expect(losesPartnerStore('DEALER', '')).toBe(false);
  });
});

describe('isPartnerStore / PARTNER_STORE_WHERE: cùng một định nghĩa đối tác', () => {
  it('loại MERCHANT hoặc cờ isPartner đúng true; CTV có cờ vẫn là đối tác; isPartner null/undefined/false không', () => {
    expect(isPartnerStore({ type: 'MERCHANT' })).toBe(true);
    expect(isPartnerStore({ type: 'MERCHANT', isPartner: false })).toBe(true);
    expect(isPartnerStore({ type: 'CTV', isPartner: true })).toBe(true);
    expect(isPartnerStore({ type: 'CTV', isPartner: false })).toBe(false);
    expect(isPartnerStore({ type: 'CTV', isPartner: null })).toBe(false);
    expect(isPartnerStore({ type: 'CTV' })).toBe(false);
  });

  it('điều kiện Prisma khớp với hàm: MERCHANT hoặc isPartner = true', () => {
    expect(PARTNER_STORE_WHERE).toEqual({ OR: [{ type: 'MERCHANT' }, { isPartner: true }] });
  });
});

describe('storeHasPayouts', () => {
  it('có ít nhất một phiếu đối soát của đúng gian hàng đó → true; 0 → false', async () => {
    const count = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const db = { merchantPayout: { count } };
    expect(await storeHasPayouts(db, 's1')).toBe(true);
    expect(await storeHasPayouts(db, 's2')).toBe(false);
    expect(count).toHaveBeenNthCalledWith(1, { where: { storefrontId: 's1' } });
    expect(count).toHaveBeenNthCalledWith(2, { where: { storefrontId: 's2' } });
  });
});

describe('lockStoreOwner: khoá tư vấn theo chủ gian hàng', () => {
  it('lấy advisory lock theo khoá "store-owner:<id chủ>" trong tx', async () => {
    const executeRaw = jest.fn().mockResolvedValue(1);
    await lockStoreOwner({ $executeRaw: executeRaw } as never, 'owner-7');
    const [strings, ...values] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock(hashtext(');
    expect(values).toEqual(['store-owner:owner-7']);
  });
});

describe('dấu admin bật tay', () => {
  it('ADMIN_TOGGLE_MARK là hậu tố ":ADMIN_TOGGLE" (cờ admin khác cờ theo vai trò ghi id trơn)', () => {
    expect(ADMIN_TOGGLE_MARK).toBe(':ADMIN_TOGGLE');
    expect(`store1${ADMIN_TOGGLE_MARK}`.endsWith(ADMIN_TOGGLE_MARK)).toBe(true);
    expect('store1'.endsWith(ADMIN_TOGGLE_MARK)).toBe(false);
  });
});

describe('PENDING_MERCHANT_PRODUCT_WHERE: SP đối tác chờ duyệt', () => {
  it('SP chờ duyệt HOẶC SP đang bán có bản sửa chờ duyệt (hai con số "Việc cần xử lý" dùng chung)', () => {
    expect(PENDING_MERCHANT_PRODUCT_WHERE).toEqual({ OR: [{ approvalStatus: 'PENDING_REVIEW' }, { editDraft: { isNot: null } }] });
  });
});
