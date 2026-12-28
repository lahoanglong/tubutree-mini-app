import { TILE_COPY } from './commerce/tile-copy';
import { fillTemplate } from './copy-template';

/**
 * Chữ gian hàng của các mô-đun nằm trong gói đầu Mini App (Trang chủ, thanh điều hướng, thẻ và kệ sản phẩm, Giờ vàng, đồng hồ, mã giảm giá trên
 * banner). Tách khỏi `shop-copy.ts` để gói đầu không mang cả bảng ~1 000 khoá: `SHOP_COPY` spread lại bảng này nên vẫn một nơi định nghĩa,
 * `fillCopy` vẫn tra được mọi khoá ở đây và `shop-copy.spec.ts` vẫn kiểm độ dài. Mô-đun của gói đầu gọi `fillBootCopy` (khoá có kiểu, khoá
 * ngoài bảng là lỗi tsc); khoá mới của chúng thêm ở đây VÀ ở `shop-copy-budget.ts`. Gọi `fillCopy` trong mô-đun gói đầu là kéo cả `SHOP_COPY`
 * về entry: `mini-lazy-chunks.cjs` chặn (chunk `shop-copy` nằm trong đường nạp đầu) và `bundle-budget.cjs` báo entry vượt ngưỡng.
 */
export const BOOT_COPY = {
  // Giờ vàng
  'flash.title': 'Giờ vàng',
  'flash.todayTitle': 'Giờ vàng hôm nay',
  'flash.endsIn': 'Kết thúc sau {t}',
  'flash.startsIn': 'Bắt đầu sau {t}',
  'flash.startsInTile': 'Sau {t}',
  'flash.justOpened': 'Vừa mở bán',
  'flash.soldPct': 'Đã bán {n}%',
  'flash.almostGone': 'Sắp hết',
  'flash.leftN': 'Còn {n} sản phẩm',
  'flash.soldOut': 'Đã bán hết',
  // Dòng ghi chú ở bảng chọn phân loại và dưới ô Số lượng khi số mua vượt giới hạn: máy chủ tính CẢ dòng giá thường (flash-line-price.ts).
  'flash.sheetOverLimit': 'Giờ vàng tối đa {n} sản phẩm mỗi khách. Mua {qty} thì cả dòng tính giá thường.',
  // Cùng ghi chú khi giới hạn là số suất còn lại của đợt (ít hơn giới hạn mỗi khách), không phải giới hạn của riêng khách.
  'flash.sheetOverQuota': 'Giờ vàng còn {n} suất. Mua {qty} thì cả dòng tính giá thường.',
  // Giỏ đã có sẵn phân loại này: thêm giỏ cộng dồn và máy chủ giá cả dòng (n + qty = total), nên nói theo giỏ, không nêu nguyên nhân chặn.
  'flash.sheetOverInCart': 'Giỏ đã có {n}. Thêm {qty} thì cả {total} sản phẩm tính giá thường.',
  // Khách đã mua bớt suất ở các đơn trước (perUserLeft nhỏ hơn giới hạn mỗi khách): hết hẳn thì 'flash.sheetSpent', còn một phần thì câu này. Chữ "không còn suất" đúng cả khi khách là người tạo đợt (máy chủ cũng trả 0).
  'flash.sheetSpent': 'Bạn không còn suất Giờ vàng của sản phẩm này nên tính giá thường.',
  'flash.sheetOverLeft': 'Bạn còn {n} suất Giờ vàng. Mua {qty} thì cả dòng tính giá thường.',
  // Giỏ đã vượt suất từ trước (n > allowance): dòng giỏ đang tính giá thường rồi, phần thêm không phải nguyên nhân mất giá.
  'flash.sheetOverInCartAlready': 'Giỏ có {n}, quá {allowance} suất Giờ vàng nên cả dòng tính giá thường.',
  // "Mua ngay" thanh toán cả dòng giỏ của phân loại (số có sẵn + số thêm), nên nói trước khi bấm khi giỏ đã có sẵn mà chưa mất giá.
  'flash.sheetBuyMerge': 'Mua ngay sẽ thanh toán cả {total} sản phẩm trong giỏ.',
  'flash.remind': 'Nhắc tôi',
  'flash.nextSlot': '{time} · {n} món sắp mở',
  // Thẻ vào khu bán riêng (ZoneEntryCards ở Trang chủ nên nằm ở gói đầu)
  'zone.food': 'Thực phẩm',
  'zone.gifts': 'Quà tặng',
  'zone.main': 'Tubu Tree',
  'zone.cardsLabel': 'Khu mua sắm',
  'zone.cardSpoken': 'Vào khu {name}',
  // Bán chạy nhất
  'rank.title': 'Bán chạy nhất',
  // Kệ Bán chạy nhất khi chưa đủ số bán thật: chỉ món admin ghim ở tab Xếp kệ, không xếp hạng, không dòng thước đo.
  'rank.curatedTitle': 'Tubu chọn cho bạn',
  'rank.basis': 'Theo lượt bán 30 ngày qua',
  'rank.basisAll': 'Theo tổng lượt bán',
  'rank.tabAll': 'Tất cả',
  // Kệ can 10L và Refill
  'shelf.refillTitle': 'Can 10L và Refill',
  'shelf.perLitre': '≈ {price} / lít',
  // Nhãn, tồn kho, số liệu shop
  'stock.discontinued': 'Ngừng bán',
  'stats.followers': 'Theo dõi',
  'stats.followersSpoken': '{n} người theo dõi',
  // Đồng hồ (countdown.ts)
  'time.days': '{d} ngày',
  'time.daysHours': '{d} ngày {h} giờ',
  'time.hoursMinutes': '{h} giờ {m} phút',
  'time.hours': '{h} giờ',
  'time.minutes': '{m} phút',
  'time.underMinute': 'dưới 1 phút',
  'time.daysClock': '{d} ngày {clock}',
  'campaign.dateRange': 'Từ {a} đến {b}',
  'coupon.freeship': 'Miễn phí giao hàng',
  'coupon.amount': 'Giảm {amount}',
  'coupon.percent': 'Giảm {pct}%',
  'coupon.percentMax': 'Giảm {pct}% (tối đa {max})',
  'coupon.titlePercentMax': 'Giảm {pct}%, tối đa {max}',
  'coupon.minOrder': 'Đơn từ {min}',
  'coupon.expires': 'Dùng đến {date}',
  // Hạn khác năm hiện tại (date có năm 2 số): nhãn ngắn để "<hạn> · Còn n lượt" vẫn một dòng ở đáy phiếu 375px.
  'coupon.expiresYear': 'Hạn {date}',
  'coupon.expiresToday': 'Hết hạn hôm nay',
  'coupon.expiresInDays': 'Còn {n} ngày',
  'coupon.usesLeft': 'Còn {n} lượt',
  'coupon.expired': 'Đã hết hạn',
  'offers.tabDeals': 'Săn mã',
  'offers.tabWallet': 'Mã của tôi',
  'offers.tabRewards': 'Đổi quà',
  'combo.pdpTitle': 'Combo ưu đãi',
  'combo.homeTitle': 'Combo tiết kiệm',
  'addon.title': 'Mua kèm giá tốt',
  'addon.error': 'Chưa thêm được món mua kèm, bạn thử lại nhé',
  'bundle.ended': 'Đã kết thúc',
  // Giá theo đơn vị ở trang chi tiết và thẻ sản phẩm (tubu-w4-02, cờ catalog.unit_price_enabled).
  'pdp.unitPrice': '≈ {price} / {per}',
  'pdp.unitBetter': 'Lợi hơn {pct}% mỗi {per}',
  // Mua lại đơn cũ: câu dưới từng dòng và câu đầu sheet (web và Mini App)
  'reorder.qtyReduced': 'Không đủ {old} như đơn trước, đã giảm số lượng',
  'reorder.qtyCapped': 'Mua lại tối đa {n} mỗi món, đã giảm số lượng',
  'reorder.priceUp': 'Giá tăng so với đơn trước ({old})',
  'reorder.priceDown': 'Giá giảm so với đơn trước ({old})',
  'reorder.someSkipped': '{n} món hết hàng hoặc ngừng bán sẽ không được thêm vào giỏ.',
  'reorder.allSkipped': 'Các món trong đơn này đều đã hết hàng hoặc ngừng bán.',
  'reorder.selectAll': 'Chọn tất cả ({n})',
  'reorder.savedVsBefore': 'Tiết kiệm {x} so với lúc mua trước',
  // Bộ thành phần section-kit (SectionHeader, ComboCard)
  'section.seeAll': 'Xem tất cả',
  'section.seeAllSpoken': 'Xem tất cả {title}',
  'section.seeAllCount': 'Tất cả ({n})',
  'combo.setLabel': 'Mua cả bộ',
  'combo.save': 'Tiết kiệm {save}',
  'combo.addSpoken': 'Thêm cả combo {title}, {n} món, {price}',
  'combo.seeItems': 'Xem từng món',
  'combo.soldOut': 'Combo tạm hết',
  'combo.itemsLabel': 'Gồm {n} món',
  'combo.more': '+{n}',
  'combo.soldOutSpoken': 'Combo tạm hết: {title}',
  // Thẻ combo gọn: nhãn phần trăm dán góc ảnh, dòng phụ tóm tắt món, nút ở hàng giá (tên đọc vẫn là 'combo.addSpoken').
  'combo.saveBadge': '-{pct}%',
  'combo.summary': '{n} món · {names}',
  'combo.pick': '+ Thêm',
  // Trang shop (gian hàng CTV, thương hiệu)
  'shop.tabShop': 'Shop',
  'shop.tabProducts': 'Sản phẩm',
  'shop.tabCategories': 'Danh mục',
  'shop.tabStory': 'Câu chuyện',
  'shop.sortPopular': 'Phổ biến',
  'shop.sortNew': 'Mới',
  'shop.sortSold': 'Bán chạy',
  'shop.sortPrice': 'Giá ⇅',
  'shop.sortPriceSpoken': 'Giá, đổi chiều sắp xếp',
  'shop.comboAdded': 'Đã thêm cả combo vào giỏ',
  'shop.comboError': 'Chưa thêm được combo, giỏ vẫn như cũ. Bạn thử lại nhé.',
  // Lời mời kèm thẻ chia sẻ Zalo (W146B). Số tiền lấy từ cấu hình công khai (`newCustomer.welcomeVoucher`), thiếu thì nói chung, không hứa con số.
  'share.offer': 'Tubu Tree tặng khách mới mã {amount} cho đơn đầu từ {min}',
  'share.offerNoMin': 'Tubu Tree tặng khách mới mã {amount} cho đơn đầu',
  'share.offerPlain': 'Tubu Tree tặng khách mới mã giảm giá cho đơn đầu',
  'refill.railBadge': 'Đổi sang túi Refill{size}',
  'refill.railAdd': '+ Thêm Refill',
  'refill.railAddAria': 'Thêm Refill{size} thay cho {bottle} vào giỏ, {price}{save}',
  'refill.railSave': '. Rẻ hơn {pct}% mỗi {per}',
  'refill.railAllNote': ', gồm {n} túi Refill',
  // Khối Giờ vàng dạng Giờ Xanh (cờ flashsale.green_hour_enabled): cùng suất Giờ vàng, tông xanh, có nút thêm nhanh.
  'greenHour.title': 'Giờ Xanh Ưu Đãi',
  // Dải Mua lại món quen ở Trang chủ (W43A): thẻ ngang, "+ Thêm" một chạm và "Thêm lại tất cả".
  'quickReorder.title': 'Mua lại món quen',
  'quickReorder.addAll': 'Thêm lại tất cả',
  'quickReorder.add': '+ Thêm',
  'quickReorder.addAria': 'Thêm {name} vào giỏ, {price}',
  'quickReorder.addAllAria': 'Thêm lại tất cả {n} món vào giỏ, tổng {total}',
  'quickReorder.timesBought': 'Đã mua {n} lần',
  'quickReorder.addedAll': 'Đã thêm {n} món vào giỏ',
  'quickReorder.error': 'Chưa thêm được vào giỏ. Bạn thử lại nhé.',
  'fbt.error': 'Chưa thêm được vào giỏ. Bạn thử lại nhé.',
  // Trang chủ gọn: thẻ Mua xoay vòng chỉ nêu con số tiết kiệm khi máy chủ đã gửi cấu hình; dải Việc cần làm một dòng; nút ＋ thêm nhanh trên thẻ sản phẩm.
  'home.pillar.subscribe.subtitle': 'Đặt định kỳ, khỏi lo hết hàng',
  'home.pillar.subscribe.subtitlePct': 'Đặt định kỳ tiết kiệm tới {pct}%',
  'home.todo.more': '+{n} việc khác',
  'home.todo.moreAria': 'Xem {n} việc khác trong Đơn hàng',
  'card.quickAdd': 'Thêm {name} vào giỏ',
  'daily.progress': '{n}/{total}',
  'daily.mission.DAILY_QUIZ': 'Chơi Đố Xanh',
  'daily.mission.DAILY_PLAY': 'Chơi một trò trong Vườn Xanh',
  'daily.mission.DAILY_STORY': 'Xem một sản phẩm',
  'daily.mission.DAILY_WISHLIST': 'Thêm một sản phẩm vào Yêu thích',
  'daily.mission.DAILY_WATER': 'Tưới cây',
  'daily.water': '+{n} 💧',
  'daily.bonus': 'Xong cả 3 nhiệm vụ: +{points} Điểm Xanh',
  'daily.bonusDone': 'Đã nhận +{points} Điểm Xanh hôm nay',
  'daily.claimAria': 'Nhận thưởng: {title}',
  'daily.goAria': 'Làm nhiệm vụ: {title}',
  'daily.claimedAria': '{title}, đã nhận thưởng',
  'daily.doneAria': '{title}, đã xong',
  'daily.toastWater': 'Đã nhận +{n} 💧',
  'daily.toastBonus': 'Đã nhận +{n} 💧 và +{points} Điểm Xanh',
  'daily.toastCapped': 'Hôm nay Vườn Xanh đã trao đủ phần thưởng, mai bạn quay lại nhé.',
  'badges.count': '{n}/{total}',
  'badges.name.FIRST_ORDER': 'Đơn đầu tiên',
  'badges.name.RECYCLE_3': 'Đổi rác 3 lần',
  'badges.name.REFILL_5': '5 đơn refill',
  'badges.name.STREAK_7': 'Chuỗi 7 ngày',
  'badges.name.STREAK_30': 'Chuỗi 30 ngày',
  'badges.name.QUIZ_PERFECT_10': 'Đố Xanh 10 ngày',
  'badges.name.PHOTO_REVIEW': 'Đánh giá có ảnh',
  'badges.name.INVITE_1': 'Mời được bạn',
  'badges.how.FIRST_ORDER': 'Nhận đơn hàng đầu tiên.',
  'badges.how.RECYCLE_3': 'Hoàn tất 3 lần Đổi rác lấy quà.',
  'badges.how.REFILL_5': 'Nhận 5 đơn có sản phẩm refill.',
  'badges.how.STREAK_7': 'Giữ chuỗi Vườn Xanh 7 ngày liền.',
  'badges.how.STREAK_30': 'Giữ chuỗi Vườn Xanh 30 ngày liền.',
  'badges.how.QUIZ_PERFECT_10': 'Trả lời đúng cả 3 câu Đố Xanh trong 10 ngày.',
  'badges.how.PHOTO_REVIEW': 'Gửi một đánh giá kèm ảnh.',
  'badges.how.INVITE_1': 'Mời một người bạn mua đơn thứ hai thành công.',
  'badges.earnedAria': '{name}, đã đạt',
  'badges.lockedAria': '{name}, chưa đạt. {how}',
  // Chấm nhắc (cùng cờ nhiệm vụ hằng ngày): chữ đọc của thẻ Vườn Xanh ở Trang chủ và của tab Cá nhân khi có chấm.
  'home.pillar.garden.dot': '{name}, có việc hôm nay',
  // Dòng nhắc Đổi rác ngay trên lưới lối tắt Trang chủ (tubu-w68-03); dòng phụ là câu của lối vào Đổi rác.
  'home.recycle.title': 'Đổi rác lấy quà',
  'nav.profileDot': '{name}, có thông báo chưa đọc',
} as const;

const BOOT_TABLE = { ...TILE_COPY, ...BOOT_COPY };

export type BootCopyKey = keyof typeof BOOT_TABLE;

/** Điền mẫu của bảng gói đầu (gồm chữ thẻ `TILE_COPY`); thiếu biến thì ném lỗi như `fillCopy`. */
export function fillBootCopy(key: BootCopyKey, vars: Record<string, string | number> = {}): string {
  // Khoá ghép lúc chạy (`badges.name.${id}`, `daily.mission.${id}`) có thể là id máy chủ mới mà bản Mini cũ chưa có chữ.
  if (!Object.prototype.hasOwnProperty.call(BOOT_TABLE, key)) throw new Error(`shop-copy: không có khoá "${key}"`);
  return fillTemplate(BOOT_TABLE[key], vars, key);
}
