import { merchantStoreUnavailableReason } from '../checkout/checkout-split';
import { zoneOwnerProblem, zoneOwnerState, type ZoneOwnerFacts } from './zone-storefront-owner';

const store = (over: Partial<ZoneOwnerFacts> = {}): ZoneOwnerFacts => ({ ordersPausedAt: null, owner: { role: 'DEALER', isBlocked: false }, ...over });

describe('zoneOwnerState: gian hàng khu có chủ còn vào được Cổng người bán', () => {
  it('đủ: chủ là Đại lý, Cộng tác viên hay Quản trị, không bị khoá, gian hàng không tạm nghỉ', () => {
    for (const role of ['DEALER', 'AFFILIATE', 'ADMIN']) expect(zoneOwnerState(store({ owner: { role, isBlocked: false } }))).toBe('ok');
  });
  it('thiếu chủ → no_owner', () => {
    expect(zoneOwnerState(store({ owner: null }))).toBe('no_owner');
  });
  it('chủ bị khoá → owner_blocked (kể cả chủ có vai hợp lệ)', () => {
    expect(zoneOwnerState(store({ owner: { role: 'DEALER', isBlocked: true } }))).toBe('owner_blocked');
  });
  it('chủ sai vai (khách, nhân viên) → owner_role', () => {
    for (const role of ['CUSTOMER', 'STAFF']) expect(zoneOwnerState(store({ owner: { role, isBlocked: false } }))).toBe('owner_role');
  });
  it('gian hàng đang tạm nghỉ nhận đơn → paused', () => {
    expect(zoneOwnerState(store({ ordersPausedAt: new Date('2026-12-17T01:00:00Z') }))).toBe('paused');
  });
  it('MỘT nguồn luật: ok khi và chỉ khi merchantStoreUnavailableReason (giỏ, checkout) trả null; không viết luật thứ hai', () => {
    const owners = [null, { role: 'DEALER', isBlocked: false }, { role: 'AFFILIATE', isBlocked: false }, { role: 'ADMIN', isBlocked: false }, { role: 'CUSTOMER', isBlocked: false }, { role: 'STAFF', isBlocked: false }, { role: 'DEALER', isBlocked: true }];
    for (const owner of owners) {
      for (const ordersPausedAt of [null, new Date()]) {
        const facts = { owner, ordersPausedAt };
        expect(zoneOwnerState(facts) === 'ok').toBe(merchantStoreUnavailableReason(facts) === null);
        expect(zoneOwnerState(facts) === 'paused').toBe(merchantStoreUnavailableReason(facts) === 'STORE_PAUSED');
      }
    }
  });
});

describe('zoneOwnerProblem: câu tiếng Việt nói rõ phải làm gì', () => {
  const food = { slug: 'cho-deli', zoneName: 'Thực phẩm' };
  it('ok thì không có vấn đề', () => {
    expect(zoneOwnerProblem(food, 'ok')).toBeNull();
  });
  it.each([
    ['no_owner', /chưa có chủ/, /Gán/],
    ['owner_blocked', /bị khoá/, /Mở khoá/],
    ['owner_role', /Đại lý, Cộng tác viên hoặc Quản trị/, /Cấp lại vai/],
    ['paused', /Tạm nghỉ/, /nhận đơn lại/],
  ] as const)('%s: nêu gian hàng, khu, hậu quả và việc phải làm', (state, what, todo) => {
    const text = zoneOwnerProblem(food, state)!;
    expect(text).toContain('cho-deli');
    expect(text).toContain('Thực phẩm');
    expect(text).toMatch(what);
    expect(text).toMatch(todo);
    expect(text).toMatch(/giỏ|bật khu/);
  });
});
