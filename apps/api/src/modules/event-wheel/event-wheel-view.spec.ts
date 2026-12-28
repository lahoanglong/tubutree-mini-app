import {
  WHEEL_THEMES,
  GIFT_SHIP_LINES,
  fillShipText,
  giftView,
  missionButton,
  missionGroups,
  missionSub,
  presentPrizes,
  welcomeMessage,
  wheelResultLine,
  wheelSlices,
} from './event-wheel-view';

const contrastWithWhite = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) =>
    c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4;
  return 1.05 / (0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) + 0.05);
};

const mission = (code: string, over: object = {}) => ({
  code,
  title: code,
  url: null as string | null,
  reward: 1,
  done: 0,
  max: 1,
  progress: 0,
  target: 1,
  claimable: false,
  waitMs: null as number | null,
  ...over,
});

describe('phần hiển thị của vòng quay sự kiện', () => {
  it('mọi màu theme đạt 4,5:1 với chữ trắng', () => {
    for (const colors of Object.values(WHEEL_THEMES))
      for (const c of colors) expect(contrastWithWhite(c)).toBeGreaterThanOrEqual(4.5);
  });

  it('thanh tiến độ: 8/3, 20/10 màu hồng, "Khác" màu xanh Tubu Tree', () => {
    expect(WHEEL_THEMES.womens_day![1]).toBe('#be185d');
    expect(WHEEL_THEMES.custom![1]).toBe('#245e3e');
  });

  it.each([2, 3, 5, 7, 8])('%i múi: góc giữa từng múi chia đều từ 12 giờ', (n) => {
    expect(wheelSlices(n).map((s) => s.angle)).toEqual(
      Array.from({ length: n }, (_, i) => (i + 0.5) * (360 / n)),
    );
  });

  it('một giải thì vẽ tròn kín', () => {
    expect(wheelSlices(1)[0]!.d).toBe('M0 -98A98 98 0 1 1 0 98A98 98 0 1 1 0 -98Z');
  });

  it('múi cuối không trùng màu múi đầu, tên dài bị cắt', () => {
    const out = presentPrizes(
      ['a', 'b', 'c', 'Một giải thưởng tên rất dài'].map((label) => ({ label })),
      ['#1', '#2', '#3'],
    );
    expect(out.map((p) => p.fill)).toEqual(['#1', '#2', '#3', '#2']);
    expect(out[3]!.text).toBe('Một giải thưởn…');
  });

  it('xếp nhóm: Shopee, TikTok, Facebook/Zalo/YouTube, trong app, kênh còn lại thu gọn', () => {
    const groups = missionGroups(
      [
        'FOLLOW_SHOPEE_PINEBOO',
        'FOLLOW_TIKTOK_FUWA3E',
        'FOLLOW_ZALO_FUWA3E',
        'FOLLOW_LAZADA_FUWA3E',
        'FOLLOW_X_TUBUTREE',
        'DAILY_CHECKIN',
      ].map((c) => mission(c)),
    );
    expect(groups.map((g) => [g.title, g.collapsed, g.items.map((m) => m.code)])).toEqual([
      ['Shopee · Ưu tiên', false, ['FOLLOW_SHOPEE_PINEBOO']],
      ['TikTok', false, ['FOLLOW_TIKTOK_FUWA3E']],
      ['Facebook, Zalo, YouTube', false, ['FOLLOW_ZALO_FUWA3E']],
      ['Trên Tubu Tree', false, ['DAILY_CHECKIN']],
      ['Xem thêm kênh khác', true, ['FOLLOW_LAZADA_FUWA3E', 'FOLLOW_X_TUBUTREE']],
    ]);
  });

  it('nút nhiệm vụ kênh: chưa mở, đã mở, đã nhận', () => {
    const m = mission('FOLLOW_SHOPEE_TUBUTREE');
    expect(missionButton(m)).toEqual({ kind: 'open', label: 'Mở & Follow' });
    expect(missionButton({ ...m, waitMs: 3200 })).toEqual({ kind: 'claim', label: 'Nhận +1 lượt' });
    expect(missionButton({ ...m, done: 1, waitMs: 0 })).toEqual({ kind: 'done', label: 'Đã nhận' });
  });

  it('Google Maps: lượt tính cho việc mở trang, nút không mời theo dõi hay đánh giá', () => {
    const m = mission('FOLLOW_GOOGLEMAPS_TUBUTREE');
    expect(missionButton(m)).toEqual({ kind: 'open', label: 'Ghé xem' });
    expect(missionButton({ ...m, waitMs: 0 })).toEqual({ kind: 'claim', label: 'Nhận +1 lượt' });
  });

  it('nhiệm vụ trong app: chưa xong thì dẫn tới chỗ làm, xong thì nhận', () => {
    expect(missionButton(mission('REFER_FRIEND', { reward: 2, max: 3 }))).toEqual({
      kind: 'go',
      label: 'Mời bạn',
      to: 'invite',
    });
    expect(missionButton(mission('FRIEND_FIRST_ORDER', { reward: 2, max: 5 }))).toEqual({
      kind: 'go',
      label: 'Mời bạn',
      to: 'invite',
    });
    expect(missionButton(mission('ORDER_199K', { reward: 2, claimable: true }))).toEqual({
      kind: 'claim',
      label: 'Nhận +2 lượt',
    });
  });

  it('dòng phụ của nhiệm vụ', () => {
    expect(missionSub(mission('VIEW_PRODUCTS_3', { progress: 1, target: 3 }))).toBe('+1 lượt · 1/3');
    expect(missionSub(mission('REFER_FRIEND', { reward: 2, max: 3, done: 1 }))).toBe(
      '+2 lượt · đã nhận 1 lần',
    );
    expect(missionSub(mission('ORDER_199K', { reward: 2 }))).toBe('+2 lượt');
  });

  it('câu chào 3 lượt Giáng Sinh đúng chữ chủ chốt', () => {
    expect(welcomeMessage(3, 'christmas')).toBe('Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí');
    expect(welcomeMessage(3, 'tet')).toBe('Chào mừng! Bạn nhận ngay 3 lượt quay miễn phí');
  });

  it('mẫu câu phí giao của quà 0đ', () => {
    expect(GIFT_SHIP_LINES).toEqual({
      freeLine: 'Đơn đã được miễn phí giao',
      moreLine: 'Mua thêm {0} để được miễn phí giao',
    });
  });

  it.each([
    [199_000, 19_000, 'Đơn có quà từ 199.000đ được miễn phí giao. Dưới 199.000đ, phí giao là 19.000đ.'],
    [250_000, 25_000, 'Đơn có quà từ 250.000đ được miễn phí giao. Dưới 250.000đ, phí giao là 25.000đ.'],
  ])('thể lệ hiện đúng mức %i và phí %i đang cấu hình', (threshold, fee, expected) => {
    expect(fillShipText('Đơn có quà từ {nguong} được miễn phí giao. Dưới {nguong}, phí giao là {phi}.', threshold, fee)).toBe(expected);
  });

  it('tên nhiệm vụ đặt đơn theo mức của sự kiện', () => {
    expect(fillShipText('Đặt đơn từ {nguong}', 300_000, 19_000)).toBe('Đặt đơn từ 300.000đ');
  });

  it.each([
    ['AVAILABLE', '2026-12-27T00:00:00Z', true, 'Còn 7 ngày để nhận'],
    ['IN_CART', '2026-12-20T05:30:00Z', true, 'Còn 5 giờ để nhận'],
    ['EXPIRED', '2026-12-19T00:00:00Z', false, 'Đã hết hạn'],
    ['REDEEMED', '2026-12-27T00:00:00Z', false, 'Đã gửi kèm đơn'],
    ['CANCELLED', '2026-12-27T00:00:00Z', false, 'Đã huỷ'],
  ])('túi quà %s', (status, at, live, sub) => {
    expect(giftView(status, new Date(at), Date.parse('2026-12-20T00:00:00Z'))).toEqual({ live, sub });
  });
});

describe('chữ sau mỗi lượt quay (bản nháp 20/12 phần 2f)', () => {
  it('quà hiện vật đã vào giỏ: nêu tên quà và hạn giữ theo giờ VN', () => {
    expect(wheelResultLine({ type: 'PHYSICAL_GIFT', label: 'Nước rửa chén 100ml', inCartUntil: new Date('2026-12-29T16:59:59.999Z') })).toBe(
      'Chúc mừng bạn nhận được Nước rửa chén 100ml! Quà đã nằm trong giỏ, giữ đến 29/12. Đặt đơn trước hạn để Tubu giao quà cùng đơn nhé.',
    );
  });

  it('quà hiện vật chưa vào giỏ (vừa hết hàng): quà nằm trong Túi quà', () => {
    expect(wheelResultLine({ type: 'PHYSICAL_GIFT', label: 'Granola' })).toBe(
      'Chúc mừng bạn nhận được Granola! Quà nằm trong Túi quà, bấm Nhận quà ngay để giao kèm đơn với giá 0đ.',
    );
  });

  it('mã giảm giá và Điểm Xanh', () => {
    expect(wheelResultLine({ type: 'VOUCHER', label: 'Giảm 10.000đ' })).toBe(
      'Chúc mừng bạn nhận được Giảm 10.000đ! Mã đã lưu trong tài khoản, dùng được trong 30 ngày khi thanh toán.',
    );
    expect(wheelResultLine({ type: 'POINTS', label: '2.000 Điểm Xanh' })).toBe(
      'Chúc mừng bạn nhận được 2.000 Điểm Xanh! Điểm đã cộng vào tài khoản, dùng trừ tiền ở lần mua tới.',
    );
    expect(wheelResultLine({ type: 'EXTRA_SPIN', label: 'Thêm 1 lượt' })).toBe('Bạn được cộng thêm 1 lượt quay.');
  });

  it('ô Chúc may mắn: không chúc mừng, không hứa quà', () => {
    expect(wheelResultLine({ type: 'NONE', label: 'Chúc may mắn lần sau' })).toBe('Lượt này chưa trúng quà. Chúc bạn may mắn ở lượt sau nhé!');
  });
});
