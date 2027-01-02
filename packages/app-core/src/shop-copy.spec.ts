import { describe, expect, it } from 'vitest';
import { homeCopy } from './home-copy';
import { FORBIDDEN_TERMS, SHOP_COPY, fillCopy } from './shop-copy';
import { ARCADE_COPY, fillArc } from './arcade-game-copy';
import { B2B_COPY, fillB2b } from './b2b-gifting-copy';
import { SHOP_COPY_MAX } from './shop-copy-budget';
import { BOOT_COPY, fillBootCopy, type BootCopyKey } from './shop-copy-boot';
import { TILE_COPY } from './commerce/tile-copy';

// Giá trị xấu nhất của từng biến để đo độ dài. Biến mang chữ tự do (name, title, a, b, when) không có ở đây:
// khoá dùng chúng phải có max null.
const WORST: Record<string, string> = {
  t: '23:59:59',
  time: '12:00',
  day: '02/11',
  n: '99',
  qty: '99',
  total: '99',
  allowance: '99',
  pct: '99',
  d: '99',
  h: '23',
  m: '59',
  price: '999.999đ',
  save: '999.999đ',
  x: '999k',
  min: '999k',
  max: '999k',
  amount: '999.999đ',
  from: '999.999đ',
  date: '31/12',
  avg: '5,0',
  i: '9',
  clock: '03:15',
  points: '999.999',
  days: '99',
};

// Khoá cần giá trị xấu nhất riêng (số tiền rút gọn có thể ghi "999,9tr", dài hơn "999k" dùng chung cho x).
const WORST_BY_KEY: Record<string, Record<string, string>> = {
  'coupon.hintShort': { x: '9.999.999đ' },
  'parcel.eta.flowerSlot': { date: 'hôm nay', slot: '18:00–20:00' },
  'parcel.eta.flowerDay': { date: 'hôm nay' },
  'parcel.open': { code: 'TB-123456' },
  'review.replyTitle': { author: 'Tubu Tree' },
  'order.payBy': { at: '23:59 31/12' },
  'reorder.qtyReduced': { old: '99' },
  'reorder.priceUp': { old: '9.999.999đ' },
  'reorder.priceDown': { old: '9.999.999đ' },
  'reorder.savedVsBefore': { x: '99.999.999đ' },
  'order.action.payLeft': { t: '99 ngày 23 giờ' },
  'order.payByLeft': { at: '23:59 31/12', t: '99 ngày 23 giờ' },
  'order.confirmBy': { at: '23:59 31/12' },
  'order.confirmByLeft': { at: '23:59 31/12', t: '99 ngày 23 giờ' },
  'order.action.payCodLeft': { t: '99 ngày 23 giờ' },
  'order.share.total': { amount: '99.999.999đ' },
  'shop.tierHintNext': { name: 'Đồng' },
  'support.hotline': { phone: '0984 606 774' },
  'support.orderContext': { code: 'TUBU20261015001' },
  'invite.copyFailed': { code: 'TUBU1234567890' },
  'poster.badgeStore': { code: 'TUBU1234567890' },
  'poster.badgeCtv': { code: 'TUBU1234567890' },
  'checkout.shipEstimateValue': { fee: '999.999đ–999.999đ' },
  'checkout.orderZalo.phone': { phone: '090•••4567' },
  'checkout.orderZalo.recipientNote': { phone: '090•••4567' },
  'order.zaloFriend.body': { code: 'TUBU2026111557909' },
  'order.zaloFriend.blocked': { phone: '0899149229' },
  'eco.badgePlastic': { g: '1000,0kg' },
  'eco.plastic': { g: '1000,0 kg' },
  'order.zaloDetail.on': { phone: '090•••4567' },
  'invite.progress': { a: '999', b: '999', c: '999' },
  'invite.progressNoPoints': { a: '999', b: '999' },
  'greenBox.progressNext': { next: '10' },
  'qtyTier.cartUpgrade': { next: '30' },
  'pdp.unitPrice': { per: '100ml' },
  'pdp.unitBetter': { per: '100ml' },
  'pdp.eta': { range: '31/12 – 04/01' },
  'refill.railBadge': { size: ' 10L' },
  'refill.railSave': { pct: '99', per: '100ml' },
  'refill.railAllNote': { n: '10' },
  'pdp.etaSchedule': { range: 'T5 31/12 – CN 04/01', cutoff: '15:00' },
  'pdp.etaShort': { range: 'T5 31/12 – CN 04/01' },
  'pdp.etaCutoff': { time: '15:00' },
  // n là số điểm (đã nhóm nghìn), không phải số đếm nhỏ.
  'checkout.pointsOrderOnly': { n: '999.999' },
  'checkout.pointsToggle': { n: '999.999' },
  'checkout.pointsToggleNoAmount': { n: '999.999' },
};

/** `arcade.*` (`ARCADE_COPY`) và `b2b.*` (`B2B_COPY`) tách khỏi gói đầu nhưng cùng luật chữ và ngân sách với `SHOP_COPY`. */
const ALL_COPY: Record<string, string> = { ...SHOP_COPY, ...ARCADE_COPY, ...B2B_COPY };
const fillAny = (key: string, vars?: Record<string, string | number>): string =>
  key.startsWith('arcade.') ? fillArc(key, vars) : key.startsWith('b2b.') ? fillB2b(key, vars) : fillCopy(key, vars);

const hit = (text: string) => FORBIDDEN_TERMS.filter((t) => t.pattern.test(text)).map((t) => t.use);

describe('SHOP_COPY', () => {
  it('SHOP_COPY và SHOP_COPY_MAX cùng tập khoá, không có chữ rỗng', () => {
    expect(Object.keys(ALL_COPY).sort()).toEqual(Object.keys(SHOP_COPY_MAX).sort());
    for (const [key, text] of Object.entries(ALL_COPY)) expect(text.trim(), key).not.toBe('');
  });

  it('mọi khoá có ngân sách thì chữ điền giá trị xấu nhất vẫn trong ngân sách', () => {
    for (const [key, max] of Object.entries(SHOP_COPY_MAX)) {
      if (max === null) continue;
      expect(fillAny(key, { ...WORST, ...WORST_BY_KEY[key] }).length, key).toBeLessThanOrEqual(max);
    }
  });

  it('không chữ nào dính thuật ngữ cấm hay dấu chấm than', () => {
    for (const [key, text] of Object.entries(ALL_COPY)) {
      expect(hit(text), key).toEqual([]);
      expect(text, key).not.toContain('!');
    }
  });

  it('chữ Ưu đãi của F10d: tiêu đề Giờ vàng hôm nay (Q10), một nhãn đăng nhập, nút Tất cả (n)', () => {
    expect(SHOP_COPY['flash.todayTitle']).toBe('Giờ vàng hôm nay');
    expect(SHOP_COPY['login.cta']).toBe('Đăng nhập');
    expect(fillCopy('section.seeAllCount', { n: 8 })).toBe('Tất cả (8)');
    expect(fillCopy('coupon.titlePercentMax', { pct: 10, max: '50k' })).toBe('Giảm 10%, tối đa 50k');
  });

  it('H1: nhãn "Liên kết Zalo" chỉ có một nguồn (homeCopy.profile.guestCta), shop-copy không nhân đôi', () => {
    expect(homeCopy.profile.guestCta).toBe('Liên kết Zalo');
    expect(Object.keys(SHOP_COPY)).not.toContain('zalo.link');
    expect(Object.keys(SHOP_COPY_MAX)).not.toContain('zalo.link');
    expect(Object.values(SHOP_COPY)).not.toContain(homeCopy.profile.guestCta);
  });

  it('chữ chốt ở thiết kế §4 Q5 và Giờ vàng theo kế hoạch', () => {
    expect(SHOP_COPY['rank.title']).toBe('Bán chạy nhất');
    expect(SHOP_COPY['badge.freeship']).toBe('Miễn phí giao hàng');
    expect(SHOP_COPY['badge.loved']).toBe('Được yêu thích');
    expect(SHOP_COPY['badge.featured']).toBe('Tubu chọn');
    expect(SHOP_COPY['coupon.title']).toBe('Mã giảm giá');
    expect(SHOP_COPY['coupon.rowInvite']).toBe('Chọn hoặc nhập mã');
    expect(SHOP_COPY['stock.out']).toBe('Tạm hết hàng');
    expect(SHOP_COPY['stock.discontinued']).toBe('Ngừng bán');
    expect(fillCopy('flash.endsIn', { t: '02:05:33' })).toBe('Kết thúc sau 02:05:33');
    expect(SHOP_COPY['flash.endsLabel']).toBe('Kết thúc sau');
    expect(fillCopy('flash.limitShort', { n: 2 })).toBe('Tối đa 2/khách');
    expect(fillCopy('flash.sheetOverLimit', { n: 3, qty: 5 })).toBe('Giờ vàng tối đa 3 sản phẩm mỗi khách. Mua 5 thì cả dòng tính giá thường.');
    expect(fillCopy('flash.sheetOverQuota', { n: 2, qty: 3 })).toBe('Giờ vàng còn 2 suất. Mua 3 thì cả dòng tính giá thường.');
    expect(SHOP_COPY['flash.justOpened']).toBe('Vừa mở bán');
    expect(SHOP_COPY['flash.almostGone']).toBe('Sắp hết');
    expect(SHOP_COPY['flash.soldOut']).toBe('Đã bán hết');
  });

  it('dải thương hiệu ở PDP: tiêu đề không kèm tên (ux-copy UC-01), tên đi vào nhãn đọc', () => {
    expect(SHOP_COPY['pdp.brandShelf']).toBe('Cùng thương hiệu');
    expect(fillCopy('pdp.brandShelfLabel', { brand: 'Cô Lan' })).toBe('Cùng thương hiệu Cô Lan');
  });
});

describe('chữ đồng ý nhận hành trình đơn qua Zalo (quyết định PO số 3)', () => {
  it('câu dưới ô tick giữ nguyên cụm PO duyệt', () => {
    expect(SHOP_COPY['checkout.orderZalo.body']!.toLowerCase()).toContain('sẽ có tin nhắn nhắc xác nhận hành trình đơn hàng qua zalo này');
  });

  it('lời mời kết bạn nêu mã đơn, nút nói rõ mở Zalo của Tubu Tree', () => {
    expect(fillCopy('order.zaloFriend.body', { code: 'TUBU2026111557909' })).toContain('TUBU2026111557909');
    expect(SHOP_COPY['order.zaloFriend.cta']).toBe('Mở Zalo Tubu Tree');
  });
});

describe('chữ khối "Cần hỗ trợ?" ở chi tiết đơn', () => {
  it('nhãn các kênh CSKH chỉ có một nguồn cho Mini và web (kèm mã đơn khi kênh nhận được ngữ cảnh)', () => {
    expect(fillCopy('support.title')).toBe('Cần hỗ trợ?');
    expect(fillCopy('support.chat')).toBe('Chat với Tubu Tree');
    expect(fillCopy('support.chatLogin')).toBe('Đăng nhập để chat với Tubu Tree');
    expect(fillCopy('support.oa')).toBe('Nhắn Zalo OA');
    expect(fillCopy('support.hotline', { phone: '0984 606 774' })).toBe('Gọi hotline 0984 606 774');
    expect(fillCopy('support.orderContext', { code: 'TUBU20261015001' })).toBe('Hỗ trợ đơn TUBU20261015001');
  });
});

describe('FORBIDDEN_TERMS', () => {
  const caught = ['Nhãn hàng', 'Top bán chạy', 'Freeship', 'Kho voucher', 'Flash sale', 'ưu đãi giờ vàng', 'HSD', 'Chỉ còn 3', 'Vui lòng', 'chúng tôi', 'cửa hàng', 'Đang tải...', '2h 05m', '2h 5m', 'nhận mã giảm 15%', 'Mã giảm'];
  const skipped = ['Giờ vàng', 'Bán chạy nhất', 'Topping', 'Miễn phí giao hàng', 'Hạn dùng', 'Còn 3 sản phẩm', 'Đang tải…', 'Gian hàng', 'Mã giảm giá', 'nhận mã giảm giá 15%', 'Thương hiệu', 'Kết thúc sau 2 giờ 05 phút'];

  it.each(caught)('bắt "%s"', (text) => {
    expect(hit(text).length).toBeGreaterThan(0);
  });

  it.each(skipped)('bỏ qua "%s"', (text) => {
    expect(hit(text)).toEqual([]);
  });

  it('mỗi luật nói chữ nên dùng thay thế', () => {
    for (const t of FORBIDDEN_TERMS) expect(t.use.trim()).not.toBe('');
  });
});

describe('chữ của bộ thành phần section-kit', () => {
  it('chữ chốt cho SectionHeader, SortBar, ComboCard', () => {
    expect(fillCopy('section.seeAll')).toBe('Xem tất cả');
    expect(fillCopy('section.seeAllSpoken', { title: 'Giờ vàng' })).toBe('Xem tất cả Giờ vàng');
    expect(fillCopy('sort.groupLabel')).toBe('Sắp xếp');
    expect(fillCopy('sort.filter')).toBe('Lọc');
    expect(fillCopy('sort.filterCount', { n: 2 })).toBe('Lọc (2)');
    expect(fillCopy('sort.filterSpoken', { n: 2 })).toBe('Lọc, 2 bộ lọc đang bật');
    expect(fillCopy('combo.setLabel')).toBe('Mua cả bộ');
    expect(fillCopy('combo.save', { save: '36.700đ' })).toBe('Tiết kiệm 36.700đ');
    expect(fillCopy('combo.addSpoken', { title: 'Bếp xanh', n: 3, price: '337.300đ' })).toBe('Thêm cả combo Bếp xanh, 3 món, 337.300đ');
    expect(fillCopy('combo.seeItems')).toBe('Xem từng món');
    expect(fillCopy('combo.soldOut')).toBe('Combo tạm hết');
    expect(fillCopy('combo.itemsLabel', { n: 3 })).toBe('Gồm 3 món');
    expect(fillCopy('combo.more', { n: 2 })).toBe('+2');
  });

  it('huy hiệu bậc CTV ghi "CTV {tên bậc}" (K6: emoji bị ẩn khỏi trình đọc nên chữ phải tự nói "CTV")', () => {
    expect(fillCopy('shop.tierBadge', { name: 'Đồng' })).toBe('CTV Đồng');
    expect(fillCopy('shop.tierBadge', { name: 'Kim Cương' })).toBe('CTV Kim Cương');
  });
});

describe('fillCopy', () => {
  it('thay mọi lần xuất hiện của một biến', () => {
    expect(fillCopy('flash.endsIn', { t: '1' })).toBe('Kết thúc sau 1');
  });

  it('ném lỗi khi khoá lạ', () => {
    expect(() => fillCopy('khong.co.khoa')).toThrow(/khong\.co\.khoa/);
  });

  it('ném lỗi khi thiếu biến, không để lộ "{t}" ra cho khách', () => {
    expect(() => fillCopy('flash.endsIn', {})).toThrow(/\{t\}|\bt\b/);
  });
});

describe('fillBootCopy (chữ của gói đầu Mini App)', () => {
  it('mọi khoá của bảng gói đầu nằm trong SHOP_COPY và cho cùng chữ với fillCopy', () => {
    for (const key of [...Object.keys(TILE_COPY), ...Object.keys(BOOT_COPY)] as BootCopyKey[]) {
      expect(SHOP_COPY[key], key).toBe((BOOT_COPY as Record<string, string>)[key] ?? (TILE_COPY as Record<string, string>)[key]);
    }
    expect(fillBootCopy('flash.endsIn', { t: '1' })).toBe(fillCopy('flash.endsIn', { t: '1' }));
  });

  it('khoá ghép lúc chạy mà bảng chưa có thì ném lỗi nêu khoá', () => {
    expect(() => fillBootCopy('badges.name.khong-co' as BootCopyKey)).toThrow(/badges\.name\.khong-co/);
  });
});
