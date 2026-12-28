import {
  ABOVE_LIMIT_REVIEW_REASON,
  CONTEST_REVIEW_REASON,
  evaluateClaimRules,
  evaluateReprice,
  GOODS_NOT_POSITIVE_REVIEW_REASON,
  GOODS_PENDING_REVIEW_REASON,
  GOODS_RECOVERED_REVIEW_REASON,
  heldForNotPositiveGoods,
  MONTHLY_CAP_REVIEW_REASON,
  PARTIAL_RETURN_REVIEW_REASON,
  REOPENED_REVIEW_REASON,
  rotateBatch,
  STAFF_MEMBER_REVIEW_REASON,
  waitsForGoodsOnly,
  withNotPositiveGoodsReason,
  ZERO_POINTS_REVIEW_REASON,
  PHONE_CONFIRM_FAILED_REVIEW_REASON,
  evaluateReviewPhoneRetry,
  isWeakPhoneConfirm,
  lockedUntil,
  NO_PHONE_REVIEW_REASON,
  PHONE_CONFIRM_RESULTS,
  PHONE_CONFIRM_WEAK_DIGITS,
  PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON,
  PHONE_CONFIRM_WEAK_MARK,
  PHONE_CONFIRM_WEAK_REVIEW_REASON,
  PHONE_CONFIRMED_NOTE,
  PHONE_MATCH_WEAK_REVIEW_REASON,
  PHONE_MISMATCH_REVIEW_REASON,
  phoneRetryableReason,
  settlePoints,
  WEB_UNVERIFIED_PHONE_REVIEW_REASON,
  type ClaimFacts,
} from './external-claim.rules';
import { isWeakConfirmReview } from './external-points-attention';

const NOW = new Date('2026-10-20T05:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() - n * 864e5);

describe('evaluateReprice: đơn đã có tiền hàng', () => {
  type Facts = Parameters<typeof evaluateReprice>[0];
  const facts = (over: Partial<Facts> = {}): Facts => ({
    reviewReason: GOODS_PENDING_REVIEW_REASON,
    goodsValue: 320_000,
    ratePct: 5,
    orderStatus: 'DELIVERED',
    phoneMatch: 'MATCH',
    phoneVisibleDigits: 3,
    reopened: false,
    userIsStaff: false,
    otherMonthPoints: 0,
    cfg: { reviewAboveVnd: 2_000_000, monthlyPointsCap: 200_000 },
    ...over,
  });

  it('chỉ thiếu tiền hàng: sang chờ cộng với đúng 5% tiền hàng', () => {
    expect(evaluateReprice(facts())).toEqual({ state: 'PENDING', points: 16_000, reviewReason: null });
  });
  it('đơn vẫn chưa có tiền hàng, hoặc claim chờ vì lý do khác: không đụng tới', () => {
    expect(evaluateReprice(facts({ goodsValue: null }))).toBeNull();
    expect(evaluateReprice(facts({ reviewReason: ABOVE_LIMIT_REVIEW_REASON }))).toBeNull();
    expect(evaluateReprice(facts({ reviewReason: null }))).toBeNull();
  });
  it.each<[string, Partial<Facts>, string]>([
    ['nhân viên', { userIsStaff: true }, STAFF_MEMBER_REVIEW_REASON],
    ['mã mở lại', { reopened: true }, REOPENED_REVIEW_REASON],
    ['hoàn một phần', { orderStatus: 'PARTIAL_RETURN' }, PARTIAL_RETURN_REVIEW_REASON],
    ['vượt ngưỡng', { goodsValue: 2_000_001 }, ABOVE_LIMIT_REVIEW_REASON],
    ['đơn không có SĐT', { phoneMatch: 'NO_DATA' }, NO_PHONE_REVIEW_REASON],
    ['chỉ khớp 2 số cuối', { phoneVisibleDigits: 2 }, PHONE_MATCH_WEAK_REVIEW_REASON],
    ['quy ra 0 điểm', { goodsValue: 10 }, ZERO_POINTS_REVIEW_REASON],
  ])('%s: vẫn chờ người kiểm, lý do nói đúng việc', (_name, over, reason) => {
    expect(evaluateReprice(facts(over))).toMatchObject({ state: 'REVIEW', reviewReason: reason });
  });
  it('vượt trần tháng: chỉ còn phần dưới trần và chờ người kiểm', () => {
    expect(evaluateReprice(facts({ otherMonthPoints: 190_000 }))).toEqual({ state: 'REVIEW', points: 10_000, reviewReason: MONTHLY_CAP_REVIEW_REASON });
    expect(evaluateReprice(facts({ otherMonthPoints: 250_000 }))).toMatchObject({ state: 'REVIEW', points: 0 });
  });
  it('lý do SĐT đi kèm được giữ nguyên, chỉ bỏ lý do thiếu tiền hàng', () => {
    const reviewReason = `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}`;
    expect(evaluateReprice(facts({ reviewReason, phoneMatch: 'MISMATCH' }))).toEqual({ state: 'REVIEW', points: 16_000, reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
  });
  it('SĐT trên đơn về sau và lệch SĐT khách: chờ người kiểm; khách đã xác nhận SĐT người nhận thì không', () => {
    expect(evaluateReprice(facts({ phoneMatch: 'MISMATCH' }))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_MISMATCH_REVIEW_REASON });
    expect(evaluateReprice(facts({ phoneMatch: 'MISMATCH', phoneConfirmed: true }))).toMatchObject({ state: 'PENDING' });
  });
  it('SĐT lệch cùng lúc với lý do không nói về SĐT: người duyệt thấy cả hai', () => {
    expect(evaluateReprice(facts({ phoneMatch: 'MISMATCH', goodsValue: 2_500_000 }))?.reviewReason).toBe(`${ABOVE_LIMIT_REVIEW_REASON}; ${PHONE_MISMATCH_REVIEW_REASON}`);
  });
  it('lý do ghi lúc quét nay hết đúng (đơn đã có SĐT khớp, khách thôi là nhân viên) thì bỏ; còn đúng thì ghi một lần', () => {
    const reviewReason = `${NO_PHONE_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}`;
    expect(evaluateReprice(facts({ reviewReason }))).toEqual({ state: 'PENDING', points: 16_000, reviewReason: null });
    expect(evaluateReprice(facts({ reviewReason: `${STAFF_MEMBER_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}` }))).toMatchObject({ state: 'PENDING' });
    expect(evaluateReprice(facts({ reviewReason, phoneMatch: 'MISMATCH' }))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_MISMATCH_REVIEW_REASON });
    expect(evaluateReprice(facts({ reviewReason, phoneMatch: 'NO_DATA' }))).toMatchObject({ state: 'REVIEW', reviewReason: NO_PHONE_REVIEW_REASON });
  });
  it.each<[string, () => Partial<ClaimFacts>, string]>([
    ['đơn không có SĐT', () => ({ order: { ...base().order!, goodsValue: null, phoneMatch: 'NO_DATA' } }), NO_PHONE_REVIEW_REASON],
    ['đơn hoàn một phần', () => ({ order: { ...base().order!, goodsValue: null, status: 'PARTIAL_RETURN' } }), PARTIAL_RETURN_REVIEW_REASON],
    ['nhân viên', () => ({ userIsStaff: true, order: { ...base().order!, goodsValue: null } }), STAFF_MEMBER_REVIEW_REASON],
  ])('lúc quét thiếu tiền hàng mà đã biết %s: ghi cả hai lý do, không hứa với khách là tự cộng', (_name, over, reason) => {
    const d = evaluateClaimRules(base(over()));
    expect(d).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', reviewReason: `${reason}; ${GOODS_PENDING_REVIEW_REASON}` });
    expect(waitsForGoodsOnly({ state: 'REVIEW', reviewReason: (d as { reviewReason: string }).reviewReason, decidedById: null })).toBe(false);
  });
  it('sàn gửi 0 hoặc âm lúc quét: chờ nhân viên với lý do riêng, 0 điểm, không báo khách là hệ thống tự tính', () => {
    const d = evaluateClaimRules(base({ order: { ...base().order!, goodsValue: null, goodsNotPositive: true } }));
    expect(d).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', points: 0, reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON });
    expect(GOODS_NOT_POSITIVE_REVIEW_REASON).not.toContain(GOODS_PENDING_REVIEW_REASON);
    expect(waitsForGoodsOnly({ state: 'REVIEW', reviewReason: GOODS_NOT_POSITIVE_REVIEW_REASON, decidedById: null })).toBe(false);
    expect(heldForNotPositiveGoods(`${NO_PHONE_REVIEW_REASON}; ${GOODS_NOT_POSITIVE_REVIEW_REASON}`)).toBe(true);
    expect(heldForNotPositiveGoods(GOODS_PENDING_REVIEW_REASON)).toBe(false);
    expect(phoneRetryableReason(`${PHONE_MISMATCH_REVIEW_REASON}; ${GOODS_NOT_POSITIVE_REVIEW_REASON}`)).toBe(false);
  });
  it('đã dính 0 hoặc âm: còn chưa có số dương thì không đụng; có số dương thì tính điểm nhưng vẫn chờ người duyệt, giữ lý do khác', () => {
    const reviewReason = GOODS_NOT_POSITIVE_REVIEW_REASON;
    expect(evaluateReprice(facts({ reviewReason, goodsValue: null }))).toBeNull();
    expect(evaluateReprice(facts({ reviewReason }))).toEqual({ state: 'REVIEW', points: 16_000, reviewReason: GOODS_RECOVERED_REVIEW_REASON });
    expect(evaluateReprice(facts({ reviewReason: `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; ${reviewReason}` }))?.reviewReason).toBe(`${PHONE_CONFIRM_WEAK_REVIEW_REASON}; ${GOODS_RECOVERED_REVIEW_REASON}`);
    expect(evaluateReprice(facts({ reviewReason: GOODS_RECOVERED_REVIEW_REASON }))).toBeNull();
  });
  it('withNotPositiveGoodsReason: giữ lý do khác, thay lý do tiền hàng đã hết đúng, ghi rồi thì không đổi', () => {
    const N = GOODS_NOT_POSITIVE_REVIEW_REASON;
    expect(withNotPositiveGoodsReason(null)).toBe(N);
    expect(withNotPositiveGoodsReason(ABOVE_LIMIT_REVIEW_REASON)).toBe(`${ABOVE_LIMIT_REVIEW_REASON}; ${N}`);
    expect(withNotPositiveGoodsReason(`${NO_PHONE_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}`)).toBe(`${NO_PHONE_REVIEW_REASON}; ${N}`);
    expect(withNotPositiveGoodsReason(GOODS_RECOVERED_REVIEW_REASON)).toBe(N);
    expect(withNotPositiveGoodsReason(`${N}; ${MONTHLY_CAP_REVIEW_REASON}`)).toBe(`${N}; ${MONTHLY_CAP_REVIEW_REASON}`);
  });
  it('rotateBatch: qua các lượt cron, đơn nào cũng tới lượt hỏi lại', () => {
    const ids = Array.from({ length: 45 }, (_, i) => i);
    const seen = new Set<number>();
    for (let turn = 7; turn < 10; turn++) {
      const batch = rotateBatch(ids, 20, turn);
      expect(batch).toHaveLength(20);
      batch.forEach((i) => seen.add(i));
    }
    expect(seen.size).toBe(45);
    expect(rotateBatch([1, 2], 20, 5)).toEqual([1, 2]);
    expect(rotateBatch([], 20, 5)).toEqual([]);
  });
  it('waitsForGoodsOnly: chỉ đúng khi REVIEW, chưa ai xử lý và tiền hàng là lý do duy nhất', () => {
    const c = { state: 'REVIEW', reviewReason: GOODS_PENDING_REVIEW_REASON, decidedById: null };
    expect(waitsForGoodsOnly(c)).toBe(true);
    expect(waitsForGoodsOnly({ ...c, state: 'PENDING' })).toBe(false);
    expect(waitsForGoodsOnly({ ...c, decidedById: 'nv1' })).toBe(false);
    expect(waitsForGoodsOnly({ ...c, reviewReason: null })).toBe(false);
    expect(waitsForGoodsOnly({ ...c, reviewReason: `${NO_PHONE_REVIEW_REASON}; ${GOODS_PENDING_REVIEW_REASON}` })).toBe(false);
  });
});

const base = (over: Partial<ClaimFacts> = {}): ClaimFacts => ({
  now: NOW,
  cfg: { enabled: true, earnPct: 1, dailyAttempts: 10, dailyMax: 3, monthlyPointsCap: 200_000, maxAgeDays: 60, reviewAboveVnd: 2_000_000, pendingDays: 14, externalSince: null },
  userOk: true,
  phoneVerified: true,
  deliveredAppOrder: false,
  userIsStaff: false,
  lockedUntil: null,
  attemptsToday: 0,
  isAppOrder: false,
  order: { source: 'MARKETPLACE', status: 'OPEN', insertedAt: day(3), goodsValue: 200_000, phoneMatch: 'MATCH' },
  claim: null,
  codeTaken: false,
  claimsToday: 0,
  monthPoints: 0,
  ...over,
});

describe('evaluateClaimRules: thứ tự luật', () => {
  it('đơn hợp lệ: CLAIM PENDING, 1% của 200.000 = 2.000 điểm', () => {
    expect(evaluateClaimRules(base())).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000 });
  });
  it('cờ tắt thắng mọi luật khác', () => {
    const f = base({ userOk: false, lockedUntil: day(-1) });
    f.cfg.enabled = false;
    expect(evaluateClaimRules(f)).toEqual({ kind: 'REJECT', code: 'DISABLED' });
  });
  it('user không đủ điều kiện (guest, không SĐT, bị khoá) đứng trước khoá 24h', () => {
    expect(evaluateClaimRules(base({ userOk: false, lockedUntil: day(-1) }))).toEqual({ kind: 'REJECT', code: 'NOT_ELIGIBLE_USER' });
  });
  it('khoá 24h đứng trước giới hạn lần thử/ngày', () => {
    expect(evaluateClaimRules(base({ lockedUntil: day(-1), attemptsToday: 99 }))).toEqual({ kind: 'REJECT', code: 'LOCKED' });
  });
  it('lần thử/ngày đứng trước mã trùng đơn trong app', () => {
    expect(evaluateClaimRules(base({ attemptsToday: 10, isAppOrder: true }))).toEqual({ kind: 'REJECT', code: 'DAILY_ATTEMPTS' });
  });
  it('mã trùng đơn trong app đứng trước tra đơn ngoài (kể cả không có đơn ngoài)', () => {
    expect(evaluateClaimRules(base({ isAppOrder: true, order: null }))).toEqual({ kind: 'REJECT', code: 'APP_ORDER' });
  });
  it('không thấy đơn: UNMATCHED (ghi attempt, cron ghép lại)', () => {
    expect(evaluateClaimRules(base({ order: null }))).toEqual({ kind: 'UNMATCHED' });
  });
  it('đơn CHAT bị từ chối (tự cộng theo SĐT); đơn UNKNOWN vào hàng admin', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, source: 'CHAT' } }))).toEqual({ kind: 'REJECT', code: 'CHAT_ORDER' });
    expect(evaluateClaimRules(base({ order: { ...base().order!, source: 'UNKNOWN' } }))).toEqual({ kind: 'UNKNOWN_SOURCE' });
  });
  it('đơn quá cũ, trước mốc external_since, đã huỷ/hoàn', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, insertedAt: day(61) } }))).toEqual({ kind: 'REJECT', code: 'TOO_OLD' });
    const f = base();
    f.cfg.externalSince = day(1);
    expect(evaluateClaimRules(f)).toEqual({ kind: 'REJECT', code: 'BEFORE_SINCE' });
    for (const status of ['CANCELLED', 'RETURNED', 'DELETED'] as const) {
      expect(evaluateClaimRules(base({ order: { ...base().order!, status } }))).toEqual({ kind: 'REJECT', code: 'CLOSED' });
    }
  });
  it('external_since null: chỉ áp tuổi đơn tối đa; đúng 60 ngày vẫn được', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, insertedAt: day(60) } })).kind).toBe('CLAIM');
  });
  it('tuổi đơn đứng trước "mã đã được tích"; mã đã tích đứng trước trần ngày', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, insertedAt: day(90) }, claim: { id: 'c1', reopenable: false, own: false, state: 'PENDING' } }))).toEqual({ kind: 'REJECT', code: 'TOO_OLD' });
    expect(evaluateClaimRules(base({ claim: { id: 'c1', reopenable: false, own: false, state: 'PENDING' }, claimsToday: 3 }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
  });
  it('claim đã huỷ và mở lại mã thì nhận được lại', () => {
    expect(evaluateClaimRules(base({ claim: { id: 'c1', reopenable: true, own: false, state: 'VOIDED' } })).kind).toBe('CLAIM');
  });
  it('C2: gửi lại mã của chính mình trả claim hiện có (không phải lỗi); claim đóng hoặc của người khác vẫn là ALREADY_CLAIMED', () => {
    expect(evaluateClaimRules(base({ claim: { id: 'c9', reopenable: false, own: true, state: 'CREDITED' } }))).toEqual({ kind: 'OWN_CLAIM', claimId: 'c9', state: 'CREDITED' });
    expect(evaluateClaimRules(base({ claim: { id: 'c9', reopenable: false, own: true, state: 'VOIDED' } }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
    expect(evaluateClaimRules(base({ claim: { id: 'c9', reopenable: false, own: false, state: 'PENDING' } }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
  });
  it('claim gửi lúc chưa đăng nhập của đúng SĐT này: gắn vào tài khoản khi SĐT khớp đơn; SĐT lệch, đơn che hết SĐT hay đơn chỉ hiện 2 số thì không', () => {
    const claim = { id: 'c9', reopenable: false, own: false, state: 'HELD_NO_MEMBER', adoptable: { points: 2_000, approved: false } };
    const phone = (phoneMatch: 'MISMATCH' | 'NO_DATA') => ({ ...base().order!, phoneMatch });
    expect(evaluateClaimRules(base({ claim }))).toEqual({ kind: 'ADOPT_CLAIM', claimId: 'c9', recheck: false });
    expect(evaluateClaimRules(base({ claim, claimsToday: 3 }))).toEqual({ kind: 'REJECT', code: 'DAILY_MAX' });
    expect(evaluateClaimRules(base({ claim, monthPoints: 198_000 }))).toMatchObject({ kind: 'ADOPT_CLAIM' });
    expect(evaluateClaimRules(base({ claim, monthPoints: 198_001 }))).toEqual({ kind: 'REJECT', code: 'MONTHLY_CAP' });
    const approved = { ...claim, adoptable: { points: 2_000, approved: true } };
    expect(evaluateClaimRules(base({ claim: approved, phoneVerified: false }))).toMatchObject({ recheck: true });
    expect(evaluateClaimRules(base({ claim: approved, phoneVerified: true }))).toMatchObject({ recheck: false });
    expect(evaluateClaimRules(base({ claim, order: phone('MISMATCH') }))).toMatchObject({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
    expect(evaluateClaimRules(base({ claim, order: phone('NO_DATA') }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
    expect(evaluateClaimRules(base({ claim: { ...claim, contestable: true } }))).toEqual({ kind: 'CONTEST', claimId: 'c9' });
  });
  it('C5: đơn khác cùng mã đã có claim còn hiệu lực thì ALREADY_CLAIMED', () => {
    expect(evaluateClaimRules(base({ codeTaken: true }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
  });
  it('thành viên là nhân viên: luôn REVIEW với lý do riêng, kể cả đơn nhỏ khớp SĐT', () => {
    expect(evaluateClaimRules(base({ userIsStaff: true }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', reviewReason: expect.stringContaining('nhân viên') });
  });
  it('N1: nhận lại mã đã được nhân viên mở lại luôn vào REVIEW, kể cả đơn không có SĐT để đối chiếu', () => {
    const f = base({ claim: { id: 'c1', reopenable: true, own: false, state: 'VOIDED' }, order: { ...base().order!, phoneMatch: 'NO_DATA' } });
    expect(evaluateClaimRules(f)).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', reviewReason: expect.stringContaining('mở lại') });
  });
  it('N2: đơn đã hoàn một phần vào REVIEW', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, status: 'PARTIAL_RETURN' } }))).toMatchObject({ state: 'REVIEW', reviewReason: expect.stringContaining('hoàn một phần') });
  });
  it('trần ngày (3 claim) đứng trước trần tháng', () => {
    expect(evaluateClaimRules(base({ claimsToday: 3, monthPoints: 999_999 }))).toEqual({ kind: 'REJECT', code: 'DAILY_MAX' });
  });
  it('trần tháng tính cả điểm của claim này: 199.000 + 2.000 > 200.000 bị từ chối, 198.000 + 2.000 vừa đủ', () => {
    expect(evaluateClaimRules(base({ monthPoints: 199_000 }))).toEqual({ kind: 'REJECT', code: 'MONTHLY_CAP' });
    expect(evaluateClaimRules(base({ monthPoints: 198_000 })).kind).toBe('CLAIM');
  });
  it('REVIEW: thiếu tiền hàng (points 0 không áp luật tháng), vượt ngưỡng, hoặc đơn không có SĐT để đối chiếu', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, goodsValue: null } }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', points: 0 });
    expect(evaluateClaimRules(base({ order: { ...base().order!, goodsValue: 2_000_001 } }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', points: 20_000 });
    expect(evaluateClaimRules(base({ order: { ...base().order!, goodsValue: 2_000_000 } }))).toMatchObject({ state: 'PENDING' });
    expect(evaluateClaimRules(base({ order: { ...base().order!, phoneMatch: 'NO_DATA' } }))).toEqual({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: NO_PHONE_REVIEW_REASON,
      points: 2_000,
    });
    expect(evaluateClaimRules(base({ order: { ...base().order!, phoneMatch: 'MATCH' } }))).toMatchObject({ state: 'PENDING', reviewReason: null });
  });
  it('giá trị đơn quá nhỏ (dưới 100đ ở 1%) bị từ chối vì 0 điểm', () => {
    expect(evaluateClaimRules(base({ order: { ...base().order!, goodsValue: 99 } }))).toEqual({ kind: 'REJECT', code: 'ZERO_POINTS' });
  });
});

describe('evaluateClaimRules: SĐT trên đơn sàn (W42)', () => {
  const mismatch = (over: Partial<ClaimFacts> = {}) => base({ ...over, order: { ...base().order!, ...(over.order ?? {}), phoneMatch: 'MISMATCH' } });
  it('SĐT lệch: từ chối PHONE_MISMATCH, không tạo claim', () => {
    expect(evaluateClaimRules(mismatch())).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
  });
  it('khoá 24h, lần thử/ngày, đơn chat, đơn lạ đứng trước SĐT lệch', () => {
    expect(evaluateClaimRules(mismatch({ lockedUntil: day(-1) }))).toEqual({ kind: 'REJECT', code: 'LOCKED' });
    expect(evaluateClaimRules(mismatch({ attemptsToday: 10 }))).toEqual({ kind: 'REJECT', code: 'DAILY_ATTEMPTS' });
    expect(evaluateClaimRules(mismatch({ order: { ...base().order!, source: 'CHAT' } }))).toEqual({ kind: 'REJECT', code: 'CHAT_ORDER' });
    expect(evaluateClaimRules(mismatch({ order: { ...base().order!, source: 'UNKNOWN' } }))).toEqual({ kind: 'UNKNOWN_SOURCE' });
  });
  it('SĐT lệch đứng trước đơn quá hạn, đã đóng, đã được tích: người cầm mã không dò được trạng thái đơn của người khác', () => {
    expect(evaluateClaimRules(mismatch({ order: { ...base().order!, insertedAt: day(400) } }))).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
    expect(evaluateClaimRules(mismatch({ order: { ...base().order!, status: 'CANCELLED' } }))).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
    expect(evaluateClaimRules(mismatch({ codeTaken: true }))).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
    expect(evaluateClaimRules(mismatch({ claim: { id: 'c9', reopenable: false, own: false, state: 'CREDITED' } }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_MISMATCH',
    });
    expect(evaluateClaimRules(mismatch({ claim: { id: 'c9', reopenable: true, own: false, state: 'VOIDED' } }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_MISMATCH',
    });
  });
  it('claim của chính khách (đã đổi SĐT) vẫn xem được trạng thái cũ', () => {
    expect(evaluateClaimRules(mismatch({ claim: { id: 'c1', reopenable: false, own: true, state: 'PENDING' } }))).toEqual({
      kind: 'OWN_CLAIM',
      claimId: 'c1',
      state: 'PENDING',
    });
  });
  it('claim của chính khách được nhân viên mở lại mà SĐT lệch: vào REVIEW và lý do nêu SĐT lệch trước lý do mở lại', () => {
    const d = evaluateClaimRules(mismatch({ claim: { id: 'c1', reopenable: true, own: true, state: 'VOIDED' } }));
    expect(d).toMatchObject({ kind: 'CLAIM', state: 'REVIEW' });
    expect(d.kind === 'CLAIM' && d.reviewReason).toBe(`${PHONE_MISMATCH_REVIEW_REASON}; Mã được nhân viên mở lại, cần người khác duyệt`);
  });
});

describe('evaluateClaimRules: SĐT liên hệ tự gõ trên Web, chưa xác minh qua Zalo (W45)', () => {
  const web = (over: Partial<ClaimFacts> = {}) => base({ phoneVerified: false, ...over });
  const order = (phoneMatch: 'MATCH' | 'MISMATCH' | 'NO_DATA') => ({ ...base().order!, phoneMatch });

  it('W59: SĐT trên đơn khớp: PENDING ngay như SĐT Zalo, không tạo claim REVIEW chờ CSKH', () => {
    expect(evaluateClaimRules(web({ order: order('MATCH') }))).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000 });
  });
  it('đơn không có SĐT nhưng đã có đơn app giao thành công: REVIEW, giữ cả lý do thiếu SĐT trên đơn', () => {
    expect(evaluateClaimRules(web({ order: order('NO_DATA'), deliveredAppOrder: true }))).toEqual({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: `${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; ${NO_PHONE_REVIEW_REASON}`,
      points: 2_000,
    });
  });
  it('đơn không có SĐT và chưa có đơn app nào giao: NOT_ELIGIBLE_USER có ghi lần thử', () => {
    expect(evaluateClaimRules(web({ order: order('NO_DATA') }))).toEqual({ kind: 'REJECT', code: 'NOT_ELIGIBLE_USER', record: true });
  });
  it('SĐT trên đơn lệch: PHONE_MISMATCH (tính vào khoá 24h) dù đã có đơn app giao', () => {
    expect(evaluateClaimRules(web({ order: order('MISMATCH'), deliveredAppOrder: true }))).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
  });
  it('không thấy đơn: UNMATCHED như mọi khách (cron ghép lại sẽ chạy luật này lần nữa)', () => {
    expect(evaluateClaimRules(web({ order: null }))).toEqual({ kind: 'UNMATCHED' });
  });
  it('trần chống gian lận giữ nguyên: khoá 24h, lần thử/ngày, mã đã tích, trần claim/ngày, trần điểm/tháng', () => {
    const ok = { order: order('MATCH') };
    expect(evaluateClaimRules(web({ ...ok, lockedUntil: day(-1) }))).toEqual({ kind: 'REJECT', code: 'LOCKED' });
    expect(evaluateClaimRules(web({ ...ok, attemptsToday: 10 }))).toEqual({ kind: 'REJECT', code: 'DAILY_ATTEMPTS' });
    expect(evaluateClaimRules(web({ ...ok, codeTaken: true }))).toEqual({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
    expect(evaluateClaimRules(web({ ...ok, claimsToday: 3 }))).toEqual({ kind: 'REJECT', code: 'DAILY_MAX' });
    expect(evaluateClaimRules(web({ ...ok, monthPoints: 199_000 }))).toEqual({ kind: 'REJECT', code: 'MONTHLY_CAP' });
  });
  it('gửi lại mã của chính mình: trả trạng thái claim cũ, không chặn', () => {
    expect(evaluateClaimRules(web({ order: order('NO_DATA'), claim: { id: 'c1', reopenable: false, own: true, state: 'REVIEW' } }))).toEqual({
      kind: 'OWN_CLAIM',
      claimId: 'c1',
      state: 'REVIEW',
    });
  });
  it('SĐT đã xác minh: không đổi gì (PENDING, không thêm lý do)', () => {
    expect(evaluateClaimRules(base({ order: order('MATCH') }))).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000 });
    expect(evaluateClaimRules(base({ order: { ...order('MATCH'), phoneVisibleDigits: 3 } }))).toMatchObject({ state: 'PENDING', reviewReason: null });
  });
  it('R68: SĐT (kể cả đã xác minh) tự khớp đơn chỉ hiện 2 số cuối: REVIEW "khớp tự động nhưng chỉ 2 số", không PENDING', () => {
    expect(evaluateClaimRules(base({ order: { ...order('MATCH'), phoneVisibleDigits: 2 } }))).toEqual({ kind: 'CLAIM', state: 'REVIEW', reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON, points: 2_000 });
    expect(evaluateClaimRules(base({ order: { ...order('MATCH'), phoneVisibleDigits: 2, goodsValue: 9_000_000 } }))).toMatchObject({
      state: 'REVIEW',
      reviewReason: `${PHONE_MATCH_WEAK_REVIEW_REASON}; Giá trị đơn vượt ngưỡng tự duyệt`,
    });
    expect(PHONE_MATCH_WEAK_REVIEW_REASON).toContain(PHONE_CONFIRM_WEAK_MARK);
    expect(isWeakConfirmReview({ state: 'REVIEW', reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON })).toBe(true);
    expect(phoneRetryableReason(PHONE_MATCH_WEAK_REVIEW_REASON)).toBe(false);
    expect(PHONE_MATCH_WEAK_REVIEW_REASON).not.toContain('; ');
  });
  it('R68: đơn 2 số đã có claim, người thứ hai cũng khớp: vẫn CONTEST (không tạo claim thứ hai)', () => {
    const claim = { id: 'c1', reopenable: false, own: false, state: 'REVIEW', contestable: true };
    expect(evaluateClaimRules(base({ order: { ...order('MATCH'), phoneVisibleDigits: 2 }, claim }))).toEqual({ kind: 'CONTEST', claimId: 'c1' });
  });
  it('W59: khớp đơn che số (từ 3 số) đi PENDING, mức khớp chuyển sang trustNote (sổ claim) thay vì lý do REVIEW; R68: 2 số thì REVIEW', () => {
    expect(evaluateClaimRules(web({ order: { ...order('MATCH'), phoneVisibleDigits: 3 } }))).toMatchObject({
      state: 'PENDING',
      reviewReason: null,
      trustNote: 'SĐT tự nhập chỉ khớp 3/10 chữ số nhìn thấy trên đơn sàn',
    });
    expect(evaluateClaimRules(web({ order: { ...order('MATCH'), phoneVisibleDigits: 2 } }))).toMatchObject({
      state: 'REVIEW',
      reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON,
      trustNote: 'SĐT tự nhập chỉ khớp 2/10 chữ số nhìn thấy trên đơn sàn',
    });
    expect(evaluateClaimRules(web({ order: { ...order('MATCH'), phoneVisibleDigits: 11 } }))).toMatchObject({
      state: 'PENDING',
      reviewReason: null,
      trustNote: 'SĐT tự nhập khớp số đầy đủ trên đơn sàn',
    });
    expect(evaluateClaimRules(web({ order: { ...order('NO_DATA'), phoneVisibleDigits: 0 }, deliveredAppOrder: true }))).toMatchObject({
      reviewReason: `${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; ${NO_PHONE_REVIEW_REASON}`,
    });
  });
});

describe('evaluateClaimRules: xác nhận 4 số cuối SĐT người nhận khi SĐT lệch (W46)', () => {
  const hour = (n: number) => new Date(NOW.getTime() - n * 36e5);
  // Các ca W46 là đơn cho so đủ 4 số; ca chỉ so được 2 số ở khối W66 bên dưới.
  const mismatch = (pc: Omit<NonNullable<ClaimFacts['phoneConfirm']>, 'verifiedDigits'> | undefined, over: Partial<ClaimFacts> = {}) =>
    base({ order: { ...base().order!, phoneMatch: 'MISMATCH' }, phoneConfirm: pc && { verifiedDigits: 4, ...pc }, ...over });

  it('SĐT khớp: PENDING ngay, không hỏi 4 số (kể cả khi lượt này là khách tự gửi)', () => {
    expect(evaluateClaimRules(base({ phoneConfirm: { last4: null, matches: false, wrongTimes: [], verifiedDigits: 4 } }))).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000 });
  });
  it('SĐT lệch, chưa nhập 4 số: PHONE_CONFIRM_REQUIRED, ghi lần thử REQUIRED (tính vào khoá 24h)', () => {
    expect(evaluateClaimRules(mismatch({ last4: null, matches: false, wrongTimes: [] }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_REQUIRED',
      attemptResult: PHONE_CONFIRM_RESULTS.required,
    });
  });
  it('vẫn hỏi 4 số trước khi lộ trạng thái đơn (đã huỷ, quá hạn, đã tích)', () => {
    const pc = { last4: null, matches: false, wrongTimes: [] };
    for (const over of [{ order: { ...base().order!, phoneMatch: 'MISMATCH' as const, status: 'CANCELLED' as const } }, { codeTaken: true }]) {
      expect(evaluateClaimRules(mismatch(pc, over))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_REQUIRED' });
    }
  });
  it('nhập đúng: PENDING, không vào REVIEW vì SĐT lệch, đánh dấu phoneConfirmed', () => {
    expect(evaluateClaimRules(mismatch({ last4: '8326', matches: true, wrongTimes: [] }))).toEqual({
      kind: 'CLAIM',
      state: 'PENDING',
      reviewReason: null,
      points: 2_000,
      phoneConfirmed: true,
    });
  });
  it('nhập đúng nhưng luật khác vẫn chạy: giá trị vượt ngưỡng → REVIEW; đơn đã huỷ → CLOSED', () => {
    const ok = { last4: '4321', matches: true, wrongTimes: [] };
    expect(evaluateClaimRules(mismatch(ok, { order: { ...base().order!, phoneMatch: 'MISMATCH', goodsValue: 3_000_000 } }))).toMatchObject({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: 'Giá trị đơn vượt ngưỡng tự duyệt',
      phoneConfirmed: true,
    });
    expect(evaluateClaimRules(mismatch(ok, { order: { ...base().order!, phoneMatch: 'MISMATCH', status: 'CANCELLED' } }))).toEqual({ kind: 'REJECT', code: 'CLOSED' });
  });
  it('nhập sai lần 1 → còn 2 lượt; lần 2 → còn 1; lần 3 → PHONE_CONFIRM_LOCKED (vẫn ghi là một lần sai)', () => {
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: [] }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_WRONG',
      attemptResult: PHONE_CONFIRM_RESULTS.wrong,
      remainingAttempts: 2,
    });
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: [hour(1)] }))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 1 });
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: [hour(2), hour(1)] }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_LOCKED',
      attemptResult: PHONE_CONFIRM_RESULTS.wrong,
      remainingAttempts: 0,
    });
  });
  it('đủ 3 lần sai trong 24 giờ: khoá cả lần nhập đúng; hết 24 giờ kể từ lần sai thứ 3 thì mở lại', () => {
    const three = [hour(3), hour(2), hour(1)];
    expect(evaluateClaimRules(mismatch({ last4: '4321', matches: true, wrongTimes: three }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_LOCKED',
      attemptResult: PHONE_CONFIRM_RESULTS.locked,
      remainingAttempts: 0,
    });
    expect(evaluateClaimRules(mismatch({ last4: null, matches: false, wrongTimes: three }))).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
    const old = [hour(27), hour(26), hour(25)];
    expect(evaluateClaimRules(mismatch({ last4: '4321', matches: true, wrongTimes: old }))).toMatchObject({ kind: 'CLAIM', state: 'PENDING' });
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: old }))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 2 });
  });
  it('2 lần sai cách nhau hơn 24 giờ không cộng dồn thành khoá', () => {
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: [hour(30), hour(1)] }))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 1 });
  });
  it('lượt không có khách (cron, nhân viên) vẫn PHONE_MISMATCH như W42', () => {
    expect(evaluateClaimRules(mismatch(undefined))).toEqual({ kind: 'REJECT', code: 'PHONE_MISMATCH' });
  });
  it('claim của chính khách (gửi lại mã đã có) không bị hỏi 4 số', () => {
    const own = { claim: { id: 'c1', reopenable: false, own: true, state: 'PENDING' } };
    expect(evaluateClaimRules(mismatch({ last4: null, matches: false, wrongTimes: [] }, own))).toEqual({ kind: 'OWN_CLAIM', claimId: 'c1', state: 'PENDING' });
  });
  it('W59: SĐT tự gõ trên Web chưa xác minh + nhập đúng: PENDING (không còn REVIEW chờ CSKH), đánh dấu phoneConfirmed', () => {
    expect(evaluateClaimRules(mismatch({ last4: '4321', matches: true, wrongTimes: [] }, { phoneVerified: false }))).toEqual({
      kind: 'CLAIM',
      state: 'PENDING',
      reviewReason: null,
      points: 2_000,
      phoneConfirmed: true,
    });
  });
  it('W59: SĐT web chưa xác minh + chưa nhập hoặc nhập sai: từ chối, không bao giờ ra CLAIM REVIEW', () => {
    for (const pc of [{ last4: null, matches: false, wrongTimes: [] }, { last4: '0000', matches: false, wrongTimes: [] }]) {
      const d = evaluateClaimRules(mismatch(pc, { phoneVerified: false, deliveredAppOrder: true }));
      expect(d.kind).toBe('REJECT');
      expect(d).toMatchObject({ code: pc.last4 ? 'PHONE_CONFIRM_WRONG' : 'PHONE_CONFIRM_REQUIRED' });
    }
  });
});

describe('lockedUntil: 5 lần không tìm thấy trong 24h thì khoá 24h kể từ lần thứ 5', () => {
  const t = (h: number) => new Date(NOW.getTime() - h * 36e5);
  it('4 lần: không khoá', () => {
    expect(lockedUntil([t(1), t(2), t(3), t(4)], NOW)).toBeNull();
  });
  it('5 lần trong 24h: khoá tới lần mới nhất + 24h', () => {
    expect(lockedUntil([t(1), t(2), t(3), t(4), t(5)], NOW)?.toISOString()).toBe(new Date(t(1).getTime() + 864e5).toISOString());
  });
  it('5 lần nhưng lần mới nhất đã quá 24h: hết khoá', () => {
    expect(lockedUntil([t(25), t(26), t(27), t(28), t(29)], NOW)).toBeNull();
  });
  it('5 lần rải hơn 24h (lần mới nhất chỉ có 4 lần trong cửa sổ 24h): không khoá', () => {
    expect(lockedUntil([t(1), t(10), t(20), t(23.5), t(30)], NOW)).toBeNull();
  });
  it('danh sách rỗng', () => {
    expect(lockedUntil([], NOW)).toBeNull();
  });
});

describe('settlePoints', () => {
  it('chốt = min(mới, max(đã kiểm, trần - các claim khác))', () => {
    expect(settlePoints({ newPoints: 21_000, checkedPoints: 19_000, others: 0, cap: 20_000 })).toBe(20_000);
    expect(settlePoints({ newPoints: 21_000, checkedPoints: 19_000, others: 5_000, cap: 20_000 })).toBe(19_000);
    expect(settlePoints({ newPoints: 21_000, checkedPoints: 0, others: 20_000, cap: 20_000 })).toBe(0);
    expect(settlePoints({ newPoints: 10_000, checkedPoints: 9_000, others: 0, cap: 200_000 })).toBe(10_000);
  });
});

describe('W59: phoneRetryableReason (claim REVIEW chỉ vì SĐT, khách tự gỡ bằng 4 số cuối)', () => {
  it('chỉ lý do SĐT (web chưa xác minh, SĐT lệch, kèm mức khớp): được thử lại', () => {
    expect(phoneRetryableReason(WEB_UNVERIFIED_PHONE_REVIEW_REASON)).toBe(true);
    expect(phoneRetryableReason(`${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; SĐT tự nhập chỉ khớp 2/10 chữ số nhìn thấy trên đơn sàn`)).toBe(true);
    expect(phoneRetryableReason(`${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; SĐT tự nhập khớp số đầy đủ trên đơn sàn`)).toBe(true);
    expect(phoneRetryableReason(`${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; ${PHONE_CONFIRMED_NOTE}`)).toBe(true);
    expect(phoneRetryableReason(PHONE_MISMATCH_REVIEW_REASON)).toBe(true);
  });
  it('có lý do khác SĐT (đơn không có SĐT, tiền hàng, nhân viên, vượt ngưỡng, mở lại) hoặc rỗng: không', () => {
    expect(phoneRetryableReason(`${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; ${NO_PHONE_REVIEW_REASON}`)).toBe(false);
    expect(phoneRetryableReason(`${PHONE_MISMATCH_REVIEW_REASON}; Mã được nhân viên mở lại, cần người khác duyệt`)).toBe(false);
    expect(phoneRetryableReason('Giá trị đơn vượt ngưỡng tự duyệt')).toBe(false);
    expect(phoneRetryableReason(PHONE_CONFIRMED_NOTE)).toBe(false);
    expect(phoneRetryableReason(null)).toBe(false);
    expect(phoneRetryableReason('')).toBe(false);
  });
});

describe('W59: evaluateReviewPhoneRetry (nhập 4 số cuối từ dòng lịch sử)', () => {
  const hour = (n: number) => new Date(NOW.getTime() - n * 36e5);
  const f = (over: Partial<Parameters<typeof evaluateReviewPhoneRetry>[0]> = {}) => ({
    now: NOW,
    lockedUntil: null,
    attemptsToday: 0,
    dailyAttempts: 10,
    phoneConfirm: { last4: '4321', matches: true, wrongTimes: [] as Date[] },
    ...over,
  });
  it('đúng 4 số: null (claim sang PENDING)', () => {
    expect(evaluateReviewPhoneRetry(f())).toBeNull();
  });
  it('sai: PHONE_CONFIRM_WRONG còn 2 lượt, ghi một lần sai; sai lần 3: LOCKED', () => {
    expect(evaluateReviewPhoneRetry(f({ phoneConfirm: { last4: '0000', matches: false, wrongTimes: [] } }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_WRONG',
      attemptResult: PHONE_CONFIRM_RESULTS.wrong,
      remainingAttempts: 2,
    });
    expect(evaluateReviewPhoneRetry(f({ phoneConfirm: { last4: '0000', matches: false, wrongTimes: [hour(2), hour(1)] } }))).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
  });
  it('khoá 24h của khách và trần lần thử/ngày đứng trước, kể cả khi 4 số đúng', () => {
    expect(evaluateReviewPhoneRetry(f({ lockedUntil: new Date(NOW.getTime() + 36e5) }))).toEqual({ kind: 'REJECT', code: 'LOCKED' });
    expect(evaluateReviewPhoneRetry(f({ attemptsToday: 10 }))).toEqual({ kind: 'REJECT', code: 'DAILY_ATTEMPTS' });
    expect(evaluateReviewPhoneRetry(f({ phoneConfirm: { last4: '4321', matches: true, wrongTimes: [hour(3), hour(2), hour(1)] } }))).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
  });
});

describe('W66 (PO A4): nhập đúng 4 số cuối nhưng đơn chỉ so được 2 số cuối → REVIEW, không PENDING', () => {
  const hour = (n: number) => new Date(NOW.getTime() - n * 36e5);
  const mismatch = (pc: ClaimFacts['phoneConfirm'], over: Partial<ClaimFacts> = {}) =>
    base({ order: { ...base().order!, phoneMatch: 'MISMATCH' }, phoneConfirm: pc, ...over });
  const weakOk = { last4: '8326', matches: true, wrongTimes: [] as Date[], verifiedDigits: 2 };

  it('ngưỡng: so được ≤ 2 số là bằng chứng yếu; 3 và 4 số không', () => {
    expect(PHONE_CONFIRM_WEAK_DIGITS).toBe(2);
    expect([0, 1, 2].map(isWeakPhoneConfirm)).toEqual([true, true, true]);
    expect([3, 4].map(isWeakPhoneConfirm)).toEqual([false, false]);
  });
  it('2 số được so + nhập đúng: CLAIM REVIEW với lý do bằng chứng yếu, vẫn giữ điểm và đánh dấu phoneConfirmed', () => {
    expect(evaluateClaimRules(mismatch(weakOk))).toEqual({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON,
      points: 2_000,
      phoneConfirmed: true,
    });
  });
  it('3 hoặc 4 số được so: vẫn PENDING như W46/W59', () => {
    for (const verifiedDigits of [3, 4]) {
      expect(evaluateClaimRules(mismatch({ ...weakOk, verifiedDigits }))).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000, phoneConfirmed: true });
    }
  });
  it('W76-01: verifiedDigits bắt buộc; thiếu hay hỏng lúc chạy thì coi là bằng chứng yếu (REVIEW), không mở cửa sang PENDING', () => {
    // @ts-expect-error verifiedDigits là khoá bắt buộc của phoneConfirm
    const missingAtCompile: ClaimFacts['phoneConfirm'] = { last4: '8326', matches: true, wrongTimes: [] };
    expect(missingAtCompile).toBeDefined();
    expect([Number.NaN, Number.POSITIVE_INFINITY, undefined as unknown as number].map(isWeakPhoneConfirm)).toEqual([true, true, true]);
    for (const broken of [undefined as unknown as number, Number.NaN]) {
      expect(evaluateClaimRules(mismatch({ ...weakOk, verifiedDigits: broken }))).toEqual({
        kind: 'CLAIM',
        state: 'REVIEW',
        reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON,
        points: 2_000,
        phoneConfirmed: true,
      });
    }
    const { verifiedDigits: _dropped, ...noDigits } = weakOk;
    void _dropped;
    expect(evaluateClaimRules(mismatch(noDigits as unknown as NonNullable<ClaimFacts['phoneConfirm']>))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
  });
  it('lý do bằng chứng yếu đứng trước các lý do khác (vượt ngưỡng, nhân viên, hoàn một phần, thiếu tiền hàng)', () => {
    const over = { order: { ...base().order!, phoneMatch: 'MISMATCH' as const, goodsValue: 3_000_000 } };
    expect(evaluateClaimRules(mismatch(weakOk, over))).toMatchObject({ state: 'REVIEW', reviewReason: `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; Giá trị đơn vượt ngưỡng tự duyệt` });
    expect(evaluateClaimRules(mismatch(weakOk, { userIsStaff: true }))).toMatchObject({
      state: 'REVIEW',
      reviewReason: `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; Thành viên là nhân viên Tubu Tree, cần người khác duyệt`,
    });
    expect(evaluateClaimRules(mismatch(weakOk, { order: { ...base().order!, phoneMatch: 'MISMATCH', goodsValue: null } }))).toMatchObject({
      state: 'REVIEW',
      reviewReason: `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; Chưa tính được tiền hàng của đơn`,
    });
  });
  it('SĐT web chưa xác minh + 2 số được so: chỉ có lý do bằng chứng yếu, không thêm lý do "chưa xác thực Zalo"', () => {
    expect(evaluateClaimRules(mismatch(weakOk, { phoneVerified: false }))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON, phoneConfirmed: true });
  });
  it('SĐT khớp mẫu che 2 số (không cần nhập 4 số): luật W66 không đụng; R68: REVIEW vì chỉ khớp 2 số', () => {
    const pc = { last4: null, matches: false, wrongTimes: [] as Date[], verifiedDigits: 2 };
    expect(evaluateClaimRules(base({ order: { ...base().order!, phoneMatch: 'MATCH', phoneVisibleDigits: 2 }, phoneConfirm: pc }))).toEqual({ kind: 'CLAIM', state: 'REVIEW', reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON, points: 2_000 });
  });
  it('lý do bằng chứng yếu không phải lý do "chỉ vì SĐT": khách không tự thử lại để sang PENDING', () => {
    expect(phoneRetryableReason(PHONE_CONFIRM_WEAK_REVIEW_REASON)).toBe(false);
    expect(phoneRetryableReason(`${PHONE_MISMATCH_REVIEW_REASON}; ${PHONE_CONFIRM_WEAK_REVIEW_REASON}`)).toBe(false);
    expect(phoneRetryableReason(`${WEB_UNVERIFIED_PHONE_REVIEW_REASON}; ${PHONE_CONFIRM_WEAK_REVIEW_REASON}`)).toBe(false);
    expect(PHONE_CONFIRM_WEAK_REVIEW_REASON).not.toContain('; ');
  });
  it('khoá 3 lần sai của đơn vẫn thắng: đủ 3 lần sai trong 24 giờ thì lần đúng cũng LOCKED, không ra CLAIM REVIEW', () => {
    expect(evaluateClaimRules(mismatch({ ...weakOk, wrongTimes: [hour(3), hour(2), hour(1)] }))).toEqual({
      kind: 'REJECT',
      code: 'PHONE_CONFIRM_LOCKED',
      attemptResult: PHONE_CONFIRM_RESULTS.locked,
      remainingAttempts: 0,
    });
  });
  it('ranh giới khoá: mới sai 2 lần thì lần đúng qua (REVIEW); 3 lần sai nhưng cũ hơn 24 giờ thì mở lại (REVIEW)', () => {
    expect(evaluateClaimRules(mismatch({ ...weakOk, wrongTimes: [hour(2), hour(1)] }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW' });
    expect(evaluateClaimRules(mismatch({ ...weakOk, wrongTimes: [hour(27), hour(26), hour(25)] }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW' });
    expect(evaluateClaimRules(mismatch({ ...weakOk, wrongTimes: [hour(23.9), hour(2), hour(1)] }))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED' });
  });
  it('nhập sai hoặc chưa nhập: không bao giờ tạo claim, kể cả khi đơn chỉ so được 2 số cuối', () => {
    expect(evaluateClaimRules(mismatch({ last4: '9921', matches: false, wrongTimes: [], verifiedDigits: 2 }))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 2 });
    expect(evaluateClaimRules(mismatch({ last4: null, matches: false, wrongTimes: [], verifiedDigits: 2 }))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_REQUIRED' });
  });
  it('khoá 24h của khách (5 lần) và trần lần thử/ngày đứng trước cả lần đúng', () => {
    expect(evaluateClaimRules(mismatch(weakOk, { lockedUntil: new Date(NOW.getTime() + 36e5) }))).toEqual({ kind: 'REJECT', code: 'LOCKED' });
    expect(evaluateClaimRules(mismatch(weakOk, { attemptsToday: 10 }))).toEqual({ kind: 'REJECT', code: 'DAILY_ATTEMPTS' });
  });
  it('luật khác vẫn chạy trước kết luận REVIEW: đơn đã huỷ → CLOSED, trần điểm tháng → MONTHLY_CAP', () => {
    expect(evaluateClaimRules(mismatch(weakOk, { order: { ...base().order!, phoneMatch: 'MISMATCH', status: 'CANCELLED' } }))).toEqual({ kind: 'REJECT', code: 'CLOSED' });
    expect(evaluateClaimRules(mismatch(weakOk, { monthPoints: 199_000 }))).toEqual({ kind: 'REJECT', code: 'MONTHLY_CAP' });
  });
  it('claim của chính khách (gửi lại mã đã có) không đi qua bước 4 số nên không dính luật W66', () => {
    const own = { claim: { id: 'c1', reopenable: false, own: true, state: 'REVIEW' } };
    expect(evaluateClaimRules(mismatch(weakOk, own))).toEqual({ kind: 'OWN_CLAIM', claimId: 'c1', state: 'REVIEW' });
  });
});

describe('R52 (chủ chốt 12/12): nhập đủ 10 số SĐT người nhận, sai 3 lần vào hàng CSKH, người thứ hai thì tranh chấp', () => {
  const hour = (n: number) => new Date(NOW.getTime() - n * 36e5);
  const mismatch = (pc: ClaimFacts['phoneConfirm'], over: Partial<ClaimFacts> = {}) =>
    base({ order: { ...base().order!, phoneMatch: 'MISMATCH' }, phoneConfirm: pc, ...over });
  const full = (matches: boolean, wrongTimes: Date[] = [], verifiedDigits = 2) => ({ last4: '0912345612', matches, wrongTimes, verifiedDigits, full: true });

  it('R61 E1: đủ 10 số khớp đơn chỉ hiện 2 số cuối (Shopee): vẫn REVIEW "xác nhận yếu", không tự cộng', () => {
    expect(evaluateClaimRules(mismatch(full(true)))).toEqual({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON,
      points: 2_000,
      phoneConfirmed: true,
      fullPhone: true,
    });
    for (const d of [0, 1]) expect(evaluateClaimRules(mismatch(full(true, [], d)))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON });
    expect(PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON).toContain(PHONE_CONFIRM_WEAK_MARK);
    expect(PHONE_CONFIRM_WEAK_REVIEW_REASON).toContain(PHONE_CONFIRM_WEAK_MARK);
    expect(phoneRetryableReason(PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON)).toBe(false);
  });
  it('R61 E1: đủ 10 số với đơn cho so ≥ 3 số (số đầy đủ, mẫu che có đầu số): PENDING tự cộng', () => {
    for (const d of [3, 4, 10]) {
      expect(evaluateClaimRules(mismatch(full(true, [], d)))).toEqual({ kind: 'CLAIM', state: 'PENDING', reviewReason: null, points: 2_000, phoneConfirmed: true, fullPhone: true });
    }
  });
  it('Mini App cũ (4 số cuối) giữ luật W66: đơn 2 số vẫn REVIEW', () => {
    expect(evaluateClaimRules(mismatch({ last4: '5612', matches: true, wrongTimes: [], verifiedDigits: 2 }))).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
  });
  it('sai lần 1, 2: còn 2, 1 lượt như cũ', () => {
    expect(evaluateClaimRules(mismatch(full(false)))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 2 });
    expect(evaluateClaimRules(mismatch(full(false, [hour(1)])))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 1 });
  });
  it('sai lần 3: không khoá trắng mà tạo claim REVIEW chờ CSKH, không đánh dấu phoneConfirmed', () => {
    expect(evaluateClaimRules(mismatch(full(false, [hour(2), hour(1)])))).toEqual({
      kind: 'CLAIM',
      state: 'REVIEW',
      reviewReason: PHONE_CONFIRM_FAILED_REVIEW_REASON,
      points: 2_000,
    });
  });
  it('sai lần 3 khi SĐT web chưa xác minh: vẫn vào hàng CSKH (không NOT_ELIGIBLE), lý do chỉ là sai SĐT', () => {
    expect(evaluateClaimRules(mismatch(full(false, [hour(2), hour(1)]), { phoneVerified: false }))).toMatchObject({ kind: 'CLAIM', state: 'REVIEW', reviewReason: PHONE_CONFIRM_FAILED_REVIEW_REASON });
  });
  it('đã khoá (đủ 3 lần sai trong 24 giờ) thì lượt sau vẫn LOCKED, kể cả nhập đúng', () => {
    expect(evaluateClaimRules(mismatch(full(true, [hour(3), hour(2), hour(1)])))).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
  });
  it('sai lần 3 mà mã đã có người khác giữ (không tranh chấp được): LOCKED, không lộ "đã có người tích"', () => {
    const other = { claim: { id: 'c1', reopenable: false, own: false, state: 'PENDING', contestable: false } };
    expect(evaluateClaimRules(mismatch(full(false, [hour(2), hour(1)]), other))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED' });
    expect(evaluateClaimRules(mismatch(full(false, [hour(2), hour(1)]), { codeTaken: true }))).toMatchObject({ kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED' });
  });
  it('người thứ hai qua được bước SĐT cho đơn tranh chấp được: CONTEST (không ALREADY_CLAIMED)', () => {
    for (const state of ['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED']) {
      const other = { claim: { id: 'c1', reopenable: false, own: false, state, contestable: true } };
      expect(evaluateClaimRules(mismatch(full(true), other))).toEqual({ kind: 'CONTEST', claimId: 'c1' });
      // SĐT tài khoản khớp 2 số cuối đơn (MATCH) cũng là qua bước SĐT.
      expect(evaluateClaimRules(base(other))).toEqual({ kind: 'CONTEST', claimId: 'c1' });
    }
  });
  it('người thứ hai chưa qua bước SĐT: vẫn hỏi SĐT trước, nhập sai thì đếm lượt như thường', () => {
    const other = { claim: { id: 'c1', reopenable: false, own: false, state: 'PENDING', contestable: true } };
    expect(evaluateClaimRules(mismatch({ last4: null, matches: false, wrongTimes: [], verifiedDigits: 2, full: true }, other))).toMatchObject({ code: 'PHONE_CONFIRM_REQUIRED' });
    expect(evaluateClaimRules(mismatch(full(false), other))).toMatchObject({ code: 'PHONE_CONFIRM_WRONG' });
  });
  it('đơn không tranh chấp được (đủ số để đối chiếu): người thứ hai vẫn ALREADY_CLAIMED', () => {
    const other = { claim: { id: 'c1', reopenable: false, own: false, state: 'PENDING', contestable: false } };
    expect(evaluateClaimRules(base(other))).toMatchObject({ kind: 'REJECT', code: 'ALREADY_CLAIMED' });
  });
  it('lý do tranh chấp là chuỗi cố định để admin lọc', () => {
    expect(CONTEST_REVIEW_REASON).toContain('CSKH');
  });
  it('nhập lại từ lịch sử: lần sai thứ 3 của lượt 10 số trả LOCKED (claim đã nằm hàng CSKH)', () => {
    expect(
      evaluateReviewPhoneRetry({ now: NOW, lockedUntil: null, attemptsToday: 0, dailyAttempts: 10, phoneConfirm: { last4: '0912345612', matches: false, wrongTimes: [hour(2), hour(1)], full: true } }),
    ).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
  });
});
