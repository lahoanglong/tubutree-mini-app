import { META_COPY } from './commerce/meta-copy';
import { fillTemplate } from './copy-template';
import { TILE_COPY } from './commerce/tile-copy';
import { ECO_COPY } from './eco/copy';
import { BOOT_COPY } from './shop-copy-boot';

/**
 * Một nguồn chữ cho gian hàng (Mini App và web). Chữ của màn mua sắm chỉ thêm ở đây; số ký tự tối đa của từng khoá ở
 * `shop-copy-budget.ts` (tách riêng để bản build không phải mang bảng ngân sách). Mẫu có chỗ trống `{tên}`, điền bằng `fillCopy`.
 * Nguồn chữ: docs/2026-10-31-shop-redesign/review/ux-copy.md mục B; chữ Giờ vàng theo kế hoạch (Vừa mở bán / Đã bán n% / Sắp hết /
 * Đã bán hết) vì kế hoạch chốt sau báo cáo.
 *
 * Bảng là object literal thuần để bundler bỏ được khi không ai dùng (Mini App giữ gói đầu dưới 700 KB). Chữ nằm trên đường nạp của gói
 * đầu (dòng "Đã bán", sao, nhãn và chữ đọc của thẻ) đặt ở `commerce/meta-copy.ts` và `commerce/tile-copy.ts` để `card-meta` và
 * `productCardView` không kéo cả bảng này theo; `SHOP_COPY` lấy lại nên chỉ có một nơi định nghĩa.
 */
export const SHOP_COPY: Record<string, string> = {
  ...TILE_COPY,
  ...ECO_COPY,
  ...BOOT_COPY,
  // Giờ vàng
  'flash.tabsLabel': 'Khung giờ',
  'flash.chipsLabel': 'Danh mục',
  'flash.slotLive': 'Đang diễn ra',
  'flash.slotNext': 'Sắp diễn ra',
  'flash.slotTomorrow': 'Ngày mai',
  'flash.endsLabel': 'Kết thúc sau',
  'flash.outOfStock': 'Hết hàng',
  'flash.limit': 'Mỗi khách tối đa {n}',
  // Dạng ngắn cho ghi chú một dòng nowrap của hàng thẻ trong danh sách Giờ vàng; thanh Giờ vàng ở PDP giữ 'flash.limit'.
  'flash.limitShort': 'Tối đa {n}/khách',
  // Bản đọc của 'flash.limitShort': trình đọc màn hình đọc dấu "/" thành "gạch chéo".
  'flash.limitSpoken': 'Tối đa {n} sản phẩm mỗi khách',
  'flash.limitAll': 'Mỗi khách mua tối đa {n} mỗi món',
  'flash.buy': 'Mua ngay',
  'flash.reminded': 'Đã đặt nhắc',
  'flash.unremind': 'Bỏ nhắc',
  'flash.slotEndedNotice': 'Khung {time} đã kết thúc',
  'flash.remindedToast': 'Tubu sẽ nhắc bạn lúc {time}',
  'flash.unremindToast': 'Đã bỏ nhắc',
  'flash.emptyTitle': 'Chưa có Giờ vàng lúc này',
  'flash.emptyBody': 'Khung giờ tiếp theo sẽ hiện ở đây.',
  'flash.emptyCta': 'Xem sản phẩm khác',
  'flash.slotEmpty': 'Chưa có sản phẩm trong khung giờ này',
  'flash.endedTitle': 'Khung giờ này đã kết thúc',
  'flash.endedCta': 'Xem khung giờ tiếp theo',
  'flash.overLimitError':
    'Giá Giờ vàng chỉ áp cho {n} sản phẩm mỗi khách. Bạn giảm số lượng rồi đặt lại nhé.',
  'rank.tabsLabel': 'Danh mục bán chạy',
  'rank.emptyTitle': 'Chưa đủ lượt bán để xếp hạng',
  'rank.emptyCta': 'Xem sản phẩm trong danh mục',

  // Nhãn, tồn kho, giá đọc, dòng meta, số liệu shop
  'meta.sold': META_COPY.sold,
  'stats.products': 'Sản phẩm',
  'stats.rating': 'Đánh giá',
  'stats.sold': 'Đã bán',
  'stats.productsSpoken': '{n} sản phẩm',
  'stats.ratingSpoken': '{avg} sao',
  'stats.soldSpoken': 'Đã bán hơn {n}',

  // Chi tiết đơn (commerce/order-tracking.ts)
  'order.step.PENDING_PAYMENT': 'Chờ thanh toán',
  'order.step.CONFIRMED': 'Đã xác nhận',
  'order.step.PACKED': 'Đang đóng gói',
  'order.step.SHIPPING': 'Đang giao',
  'order.step.DELIVERED': 'Giao thành công',
  'order.timeline.done': 'đã qua',
  'order.timeline.current': 'hiện tại',
  // Thanh tiến trình 4 bước (commerce/order-timeline.ts)
  'order.timeline.barLabel': 'Tiến trình đơn hàng',
  'order.timeline.received': 'Đã tiếp nhận',
  'order.timeline.preparing': 'Đang chuẩn bị',
  'order.timeline.shipping': 'Đang giao hàng',
  'order.timeline.delivered': 'Hoàn tất',
  'order.timeline.cancelled': 'Đã huỷ',
  'order.timeline.returned': 'Đã hoàn trả',
  // Các kiện của một lần đặt tách theo nơi giao (commerce/parcel-timeline.ts); dùng ở chi tiết đơn Mini App và web
  'parcel.title': 'Các kiện của lần đặt', // tối đa 28 ký tự
  'parcel.kind.tubu': 'Kiện {name}', // tên bên giao, dài theo tên gian
  'parcel.kind.food': 'Kiện Thực phẩm', // tối đa 20
  'parcel.kind.flower': 'Kiện Hoa', // tối đa 20
  'parcel.eta.date': 'Dự kiến giao {date}', // tối đa 24
  'parcel.eta.flowerSlot': 'Giao {date}, khung {slot}', // tối đa 36
  'parcel.eta.flowerDay': 'Giao {date}', // tối đa 16
  'parcel.today': 'hôm nay', // tối đa 8
  'parcel.here': 'Đang xem', // tối đa 12
  'parcel.open': 'Xem kiện {code}', // tối đa 24
  // Nút chép thông tin đơn và đoạn tóm tắt khách dán vào Zalo
  'order.copy.button': 'Sao chép thông tin đơn',
  'order.copy.done': 'Đã sao chép',
  'order.copy.fail': 'Không sao chép được. Bạn chép thủ công nhé.',
  'order.share.title': 'Đơn hàng Tubu Tree {code}',
  'order.share.item': '{name} × {qty}',
  'order.share.more': 'và {n} sản phẩm khác',
  'order.share.total': 'Tổng tiền: {amount}',
  'order.share.track': 'Theo dõi đơn: {url}',
  // Dòng chỉ đọc ở khối Ghi chú của chi tiết đơn (web + Mini): lựa chọn gói quà lúc đặt (`orderGiftWrap`), không sửa được ở tấm sửa đơn.
  'order.giftWrapCard': 'Gói quà + thiệp: {message}',
  'order.giftWrapNoCard': 'Gói quà, không kèm thiệp',
  // Khối "Sản phẩm hoa hồng nổi bật" của CTV và lời giới thiệu kèm link (commerce/affiliate-share.ts)
  'ctv.featured.title': 'Sản phẩm hoa hồng nổi bật',
  'ctv.featured.eyebrow': 'Chia sẻ nhanh',
  'ctv.featured.rate': 'Hoa hồng tới {pct}%',
  'ctv.featured.perOrder': 'Dự kiến tới {amount} mỗi đơn',
  'ctv.featured.copy': 'Chép link',
  'ctv.featured.copied': 'Đã chép link',
  'ctv.featured.copyFail': 'Không chép được. Bạn chép link thủ công nhé.',
  'ctv.featured.copyAria': 'Chép link giới thiệu {name}',
  'ctv.featured.copiedAria': 'Đã chép link giới thiệu {name}',
  'ctv.featured.note': 'Ước tính theo giá hiện tại; hoa hồng thật tính trên tiền khách trả.',
  'ctv.featured.empty': 'Chưa có sản phẩm nào có hoa hồng để chia sẻ.',
  'ctv.featured.error': 'Chưa tải được danh sách sản phẩm.',
  'ctv.featured.retry': 'Thử lại',
  'ctv.share.introProduct': 'Mình gợi ý {name} của Tubu Tree: {url}',
  'ctv.share.introHome': 'Sống xanh cùng Tubu Tree: {url}',
  'ctv.featured.kit': 'Ảnh + Bài mẫu',
  'ctv.featured.kitAria': 'Ảnh và bài mẫu {name}',
  // Ảnh chia sẻ có QR của CTV (commerce/share-poster.ts): chữ vẽ trên ảnh và chữ quanh ảnh trong bảng chia sẻ, bảng nội dung bán hàng.
  'poster.kicker': 'Tubu Tree',
  'poster.scanStore': 'Quét mã bằng camera điện thoại để xem',
  'poster.scanProduct': 'Quét mã bằng camera để xem và đặt hàng',
  'poster.badgeStore': 'Mã giới thiệu {code}',
  'poster.badgeCtv': 'CTV giới thiệu · Mã {code}',
  'poster.alt': 'Ảnh có mã QR: {title}',
  'poster.making': 'Đang tạo ảnh có mã QR',
  'poster.hold': 'Nhấn giữ ảnh để lưu hoặc gửi',
  'poster.cardHeading': 'Ảnh giới thiệu sản phẩm',
  'order.sentence.payWait': 'Đơn đang chờ bạn thanh toán.',
  'order.sentence.payManual': 'Tubu đang xử lý đơn này, liên hệ Tubu nếu cần hỗ trợ.',
  'order.sentence.payOverdue': 'Đơn đã quá hạn thanh toán và sắp tự huỷ.',
  'order.sentence.confirmed': 'Tubu đã nhận đơn và đang chuẩn bị hàng.',
  'order.sentence.packed': 'Hàng đã đóng gói, chờ giao cho đơn vị vận chuyển.',
  'order.sentence.carrierBooked': 'Tubu đã đặt đơn vị vận chuyển, hàng sắp được lấy.',
  'order.sentence.shipping': 'Đơn đang trên đường giao đến bạn.',
  'order.sentence.delivered': 'Đơn đã giao thành công.',
  'order.sentence.cancelled': 'Đơn đã huỷ.',
  'order.sentence.returned': 'Đơn đã hoàn trả.',
  'order.payBy': 'Thanh toán trước {at}.',
  'order.payByLeft': 'Thanh toán trước {at}, còn {t}.',
  'order.returnUntil': 'Đổi/trả được đến {date}.',
  'order.returnClosed': 'Đã hết hạn đổi/trả.',
  'order.next.payWait': 'Thanh toán xong, Tubu sẽ xác nhận đơn.',
  'order.next.payOverdue': 'Cần hỗ trợ thì bạn liên hệ Tubu.',
  'order.next.cancelable': 'Bạn huỷ được đơn tới khi hàng giao cho đơn vị vận chuyển.',
  'order.next.handed': 'Hàng đã giao cho đơn vị vận chuyển nên đơn không huỷ được.',
  'order.next.carrierBooked': 'Đơn đã có mã vận đơn của hãng nên không huỷ được.',
  'order.next.shipping': 'Khi nhận hàng, bạn có thể đổi/trả trong {n} ngày.',
  'order.next.review': 'Bạn có thể đánh giá sản phẩm đã nhận.',
  'order.next.refund': 'Tiền hoàn của đơn xem ở mục Hoàn tiền bên dưới.',
  'order.next.rebuy': 'Bạn có thể mua lại các sản phẩm trong đơn.',
  'order.action.pay': 'Thanh toán ngay',
  'order.action.payLeft': 'Còn {t} để thanh toán',
  'order.action.cancel': 'Huỷ đơn',
  'order.action.contact': 'Liên hệ Tubu',
  'order.action.review': 'Đánh giá sản phẩm',
  'order.action.reorder': 'Mua lại đơn này',
  'order.action.return': 'Yêu cầu đổi/trả',
  'order.action.returnMore': 'Trả thêm sản phẩm',
  'order.action.more': 'Thêm thao tác',
  'order.action.moreTitle': 'Thao tác với đơn',
  'support.title': 'Cần hỗ trợ?',
  'support.chat': 'Chat với Tubu Tree',
  'support.chatLogin': 'Đăng nhập để chat với Tubu Tree',
  'support.oa': 'Nhắn Zalo OA',
  'support.zalo': 'Nhắn Zalo',
  'support.hotline': 'Gọi hotline {phone}',
  'support.orderContext': 'Hỗ trợ đơn {code}',
  'order.shipping.title': 'Vận chuyển',
  'order.shipping.carrier': 'Đơn vị vận chuyển',
  'order.shipping.copy': 'Chép mã',
  'order.shipping.eventsMore': 'Xem thêm {n} mốc vận chuyển',
  'order.shipping.eventsLess': 'Thu gọn mốc vận chuyển',
  'order.shipping.copyAria': 'Sao chép mã vận đơn {code}',
  // Viên vận đơn in "mã · hãng": nhãn đọc phải nói cả hãng để khách dùng trình đọc biết dán mã vào ứng dụng nào.
  'order.shipping.copyAriaPartner': 'Sao chép mã vận đơn {code} ({partner})',

  // Gợi ý hôm nay

  // Banner và chiến dịch
  'campaign.carouselLabel': 'Chương trình nổi bật',
  'campaign.slideLabel': '{title}, {i} trên {n}',
  'campaign.dot': 'Xem chương trình {i}',
  'campaign.pause': 'Dừng tự chuyển',
  'campaign.sectionCoupons': 'Mã giảm giá của chương trình',
  'campaign.sectionProducts': 'Sản phẩm trong chương trình',
  'campaign.endedTitle': 'Chương trình đã kết thúc',
  'campaign.endedBody': 'Cảm ơn bạn đã ghé. Xem các ưu đãi đang có nhé.',
  'campaign.copyCode': 'Sao chép mã',
  'campaign.backHome': 'Về trang chủ',

  // Cẩm nang (web /cam-nang, Mini /guides): bài viết sức khoẻ, dọn nhà, chọn quà, sống xanh do admin soạn.
  'guide.title': 'Cẩm nang',
  'guide.homeTitle': 'Cẩm nang Sống Xanh',
  'guide.published': 'Đăng {date}',
  'guide.updated': 'Cập nhật {date}',
  'guide.empty': 'Cẩm nang chưa có bài nào',
  'guide.emptyBody': 'Bài mới sẽ lên sớm. Bạn xem sản phẩm trước nhé.',
  'guide.notFound': 'Không tìm thấy bài viết này',
  'guide.notFoundBody': 'Bài có thể đã được gỡ. Xem các bài khác trong Cẩm nang nhé.',
  'guide.backList': 'Về Cẩm nang',
  'guide.shopTitle': 'Mua chính hãng tại Tubu Tree',
  'guide.seeProducts': 'Xem sản phẩm',
  'guide.suggestedTitle': 'Gợi ý cho chủ đề này',
  'guide.disclaimer': 'Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.',
  'guide.topicsTitle': 'Chủ đề',
  'guide.latestTitle': 'Bài mới',
  'guide.searchLabel': 'Tìm trong Cẩm nang',
  'guide.searchPlaceholder': 'Ví dụ: rửa rau, nước giặt',
  'guide.searchClear': 'Xoá tìm kiếm',
  'guide.searchEmpty': 'Chưa có bài nào khớp “{q}”',
  'guide.searchEmptyBody': 'Thử từ khoá ngắn hơn, hoặc xem các bài mới nhất:',
  'guide.topicCount': '{n} bài',
  'guide.faqTitle': 'Câu hỏi thường gặp',
  'guide.sourcesTitle': 'Nguồn tham khảo',
  'guide.relatedGuides': 'Cẩm nang liên quan',
  'guide.share': 'Chia sẻ bài viết',
  'guide.saveLater': 'Lưu đọc sau',
  'guide.saved': 'Đã lưu, bấm để bỏ',
  'guide.savedTitle': 'Đọc sau',
  'guide.topicEmpty': 'Chủ đề này chưa có bài nào',
  'guide.topicNotFound': 'Không tìm thấy chủ đề này',
  'guide.topicNotFoundBody': 'Chủ đề có thể đã đổi hoặc không còn. Xem các bài khác trong Cẩm nang nhé.',
  'guide.topicEmptyBody': 'Bài mới sẽ lên sớm. Bạn xem các chủ đề khác nhé.',

  // Video mẹo (web /cam-nang/video, Mini /clips): video ngắn gắn sản phẩm, đăng ở admin /admin/cam-nang tab Video.
  'clip.title': 'Video mẹo',
  'clip.openAria': 'Xem video: {title}',
  'clip.toggleAria': 'Phát hoặc dừng video',
  'clip.mute': 'Tắt tiếng',
  'clip.unmute': 'Bật tiếng',
  'clip.share': 'Chia sẻ video',
  'clip.more': 'Xem thêm',
  'clip.less': 'Thu gọn',
  'clip.add': 'Thêm giỏ',
  'clip.empty': 'Chưa có video nào',
  'clip.emptyBody': 'Video mới sẽ lên sớm. Bạn xem sản phẩm trước nhé.',
  'clip.failed': 'Video này chưa phát được',
  // Mini /clips/:id không còn video. Web có khoá riêng ở `web-only-copy.ts` ('clip.notFound'), hai bảng không được trùng khoá.
  'clip.goneTitle': 'Không tìm thấy video này',
  'clip.goneBody': 'Video có thể đã được gỡ. Bạn xem sản phẩm trước nhé.',

  // Mã giảm giá
  'coupon.title': 'Mã giảm giá',
  'coupon.tabClaim': 'Nhận mã',
  'coupon.tabMine': 'Mã của tôi',
  'coupon.tabHistory': 'Đã dùng–hết hạn',
  'coupon.save': 'Lưu mã',
  'coupon.use': 'Dùng ngay',
  'coupon.copy': 'Sao chép',
  'coupon.needMore': 'Mua thêm {x} để dùng',
  'coupon.outOfQuota': 'Đã hết lượt',
  'coupon.used': 'Đã dùng',
  'coupon.hintShort': '{n} mã · giảm đến {x}',
  'coupon.hintShortPlain': '{n} mã dùng được',
  'coupon.savedToast': 'Đã lưu vào Mã của tôi',
  'coupon.emptyClaimTitle': 'Hôm nay chưa có mã mới',
  'coupon.oneCodeHint': 'Mỗi đơn dùng 1 mã',
  'coupon.emptyHistoryTitle': 'Chưa có mã đã dùng hoặc hết hạn',
  'coupon.emptyFilterTitle': 'Không có mã nào ở mục này',
  'coupon.emptyFilterCta': 'Xem tất cả mã',
  'coupon.loadError': 'Chưa tải được mã giảm giá',
  'coupon.filterAll': 'Tất cả',
  'coupon.filterDiscount': 'Giảm giá',
  'coupon.filterFreeship': 'Miễn phí giao hàng',
  'coupon.filterShop': 'Của shop',
  'coupon.filterExpiring': 'Sắp hết hạn',
  'coupon.newCustomerOnlyReason': 'Chỉ dành cho khách đặt đơn đầu tiên',
  'coupon.claimedIneligibleReason': 'Chỉ dành cho khách đặt đơn đầu tiên, nên không còn áp dụng',
  'coupon.walletLoadError': 'Chưa tải được mã bạn đã lưu',
  // Bảng chọn mã ở giỏ và thanh toán (VoucherPicker), một bộ chữ cho Mini App và web.
  'coupon.pickTitle': 'Chọn mã giảm giá',
  'coupon.pickMine': 'Mã giảm giá của bạn',
  'coupon.pickManual': 'Nhập mã giảm giá khác',
  'coupon.pickPlaceholder': 'Nhập mã',
  // Lời mời ở hàng mã (giỏ, thanh toán) khi chưa có mã và chưa có gợi ý; nhãn "Mã giảm giá" nằm ngay trên nên không lặp "giảm giá".
  'coupon.rowInvite': 'Chọn hoặc nhập mã',
  'coupon.pickApply': 'Áp dụng',
  'coupon.pickLoading': 'Đang tải danh sách mã',
  'coupon.pickLoadError': 'Chưa tải được danh sách mã giảm giá. Bạn thử lại nhé.',
  'coupon.pickEmptyTitle': 'Bạn chưa có mã giảm giá trong ví',
  'coupon.pickEmptyBody': 'Nhập mã giảm giá ở trên để áp dụng.',
  'coupon.pickUse': 'Dùng',
  'coupon.pickRemove': 'Bỏ chọn',
  'coupon.pickShort': 'Chưa đủ',
  'coupon.pickBlocked': 'Không áp dụng',
  'coupon.pickApplied': 'Đang dùng',
  'coupon.pickUseAria': 'Dùng mã {code}',
  'coupon.pickRemoveAria': 'Bỏ chọn mã {code}',
  'coupon.pickShortAria': 'Chưa đủ điều kiện dùng mã {code}',
  'coupon.pickBlockedAria': 'Không áp dụng mã {code}',
  'coupon.saveOrder': 'Giảm {amount} cho đơn này',
  'coupon.saveOrderCapped':
    'Giảm {amount}. Mã và Điểm Xanh chung một mức giảm tối đa (mã này giảm được {from})',
  'coupon.saveShip': 'Miễn phí giao hàng {amount} cho đơn này',
  'coupon.shipAlreadyFree': 'Đơn này đã miễn phí giao hàng',
  'coupon.minOrderBase': 'Đơn tối thiểu {min} không tính hàng Giờ vàng và phần giảm combo',
  'coupon.zeroDiscountPdp': 'Không giảm cho sản phẩm Giờ vàng này',
  'coupon.scopeOnly': 'Chỉ áp cho {names}',
  'coupon.copiedToast':
    'Đã sao chép mã {code}. Mã có sẵn trong ví, bạn chọn ở bước thanh toán nhé.',
  'coupon.copyShowToast': 'Mã của bạn: {code}. Bạn chọn mã ở bước thanh toán nhé.',

  // Ưu đãi khi chưa đăng nhập: mỗi khối cần tài khoản một thẻ mời, một nhãn nút chung ở hai app
  'login.cta': 'Đăng nhập',
  'offers.guestPointsTitle': 'Điểm Xanh và điểm danh',
  'offers.guestPointsBody': 'Đăng nhập để xem điểm, hạng và điểm danh nhận thưởng mỗi ngày.',
  'offers.guestMineBody': 'Đăng nhập để xem mã bạn đã lưu và dùng ngay khi mua hàng.',
  'rewards.guestTitle': 'Đổi quà bằng Điểm Xanh',
  'garden.guestBody': 'Đăng nhập để giữ cây của bạn, nhận Giọt nước mỗi ngày và đổi quà.',
  'groupBuy.guestTitle': 'Mở và tham gia nhóm',
  'groupBuy.guestBody': 'Đăng nhập để mở nhóm mới hoặc tham gia nhóm của bạn bè.',
  'groupBuy.subtitle': 'Đủ nhóm, ai cũng có mã giảm giá',
  'groupBuy.starterTitle': 'Mở nhóm mới',
  'groupBuy.starterBody': 'Chọn món, mở nhóm rồi gửi bạn bè.',
  'groupBuy.starterRule': 'Đủ {n} người, mỗi người nhận mã giảm giá {pct}%.',
  // Trung tâm Ưu đãi: ba phân mục đổi tại chỗ (commerce/offers-hub.ts).
  'offers.tabsLabel': 'Các mục Ưu đãi',
  // Dải điểm danh mỏng ở Săn mã: điểm danh làm ở Vườn Xanh, đây chỉ báo trạng thái hôm nay.
  'offers.checkInDone': 'Hôm nay bạn đã điểm danh',
  'offers.checkInTodo': 'Hôm nay bạn chưa điểm danh',
  'offers.openGarden': 'Mở Vườn Xanh',
  // Thẻ Vườn Xanh ở Ưu đãi cho khách chưa đăng nhập hoặc khi trạng thái điểm danh chưa về (W42: Vườn Xanh không còn là tab của thanh đáy).
  'offers.gardenTitle': 'Vườn Xanh',
  'offers.gardenSub': 'Tưới cây mỗi ngày, nhận quà thật',
  'offers.walletMore': 'Nhận thêm mã',
  'offers.walletHistory': 'Mã đã dùng, hết hạn',
  // Nút cuối kho mã đang mở cả ở Săn mã (`?codes=all`), gập về 3 mã đầu.
  'offers.codesCollapse': 'Thu gọn',

  // Combo và mua kèm
  'addon.condition': 'Chỉ khi mua cùng {name}',
  'addon.add': 'Thêm {n} món vào giỏ',
  'addon.added': 'Đã thêm vào giỏ',
  'addon.pickHint': 'Chọn món muốn mua kèm',
  'addon.pickSpoken': 'Chọn mua kèm {name}, {price}, giảm {pct}%',
  'addon.pickSpokenFlat': 'Chọn mua kèm {name}, {price}',
  'pdp.boughtTogether': 'Khách thường mua cùng',
  // Khối Hỏi đáp (cờ catalog.qa_enabled): câu hỏi cộng đồng gắn món, đã có trả lời.
  'pdp.qa.title': 'Hỏi đáp',
  'pdp.qa.expert': 'Chuyên gia Tubu',
  'pdp.qa.answers': '{n} câu trả lời',
  // PDP và giỏ (P8)
  'pdp.offers': 'Ưu đãi',
  'pdp.shipping': 'Vận chuyển',
  // Quyết nhanh ở trang chi tiết (tubu-w4-02): ngày nhận và phần còn thiếu để miễn phí giao (cờ shipping.pdp_eta_enabled); giá theo đơn vị ở shop-copy-boot.ts.
  // Câu còn thiếu phải vừa MỘT dòng của khối Vận chuyển ở 360px (khối chỉ được cao thêm 24px, đã dành cho dòng ngày nhận), nên ngắn hơn câu tĩnh cũ.
  'pdp.eta': 'Nhận dự kiến {range}',
  // Ngày nhận theo lịch kho (tubu-w6-02, cùng cờ shipping.pdp_eta_enabled): {range} kiểu "T6 20/11 – T3 24/11", {cutoff} là giờ cắt đơn "15:00".
  // Khoảng trắng không ngắt: khổ Mini xuống dòng ngay sau "·", giữ nguyên cụm giờ cắt thay vì cắt đôi "Đặt / trước".
  'pdp.etaSchedule':
    'Dự kiến nhận {range}\u00a0· Đặt\u00a0trước\u00a0{cutoff}\u00a0giao\u00a0sớm\u00a0hơn',
  'pdp.etaShort': 'Nhận {range}',
  'pdp.etaCutoff': 'Đặt trước {time} giao sớm hơn',
  'pdp.freeshipGap': 'Món này + {amount} là miễn phí giao',
  'pdp.freeshipReach': 'Thêm món này là đủ miễn phí giao',
  'pdp.freeshipFree': 'Đơn này được miễn phí giao hàng',
  'pdp.reviewsMore': 'Xem thêm đánh giá',
  // Đánh giá rỗng: một dòng, nút viết chỉ khi khách đã mua và còn lần mua chưa đánh giá.
  'pdp.reviewsEmpty': 'Chưa có đánh giá',
  'pdp.reviewWrite': 'Viết đánh giá',
  // Dòng mua lại (khách đã có đơn đã giao chứa sản phẩm): thay chỗ dòng Đặt định kỳ; bấm là thêm đúng phân loại lần trước.
  'pdp.rebuyLine': 'Bạn đã mua ngày {date}',
  'pdp.rebuyCta': 'Mua lại',
  'pdp.rebuySpoken': 'Mua lại phân loại {name} đã mua ngày {date}',
  // Dòng Đặt định kỳ: số % đọc từ cấu hình; cấu hình thiếu thì không nêu số.
  'pdp.subscribeSave': 'Đặt định kỳ — tiết kiệm {pct}%',
  'pdp.subscribeSaveNoPct': 'Đặt định kỳ — tiết kiệm mỗi kỳ',
  // Dải chọn cách mua (w47-01): một hàng nút ở dưới Số lượng thay ba khối chồng nhau; dòng phụ chỉ khi có số để nói.
  'pdp.modesLabel': 'Cách mua',
  'pdp.modeRetail': 'Mua lẻ',
  'pdp.modeRefillBag': 'Túi Refill',
  'pdp.modeRefillCan': 'Can Refill',
  'pdp.modeSubscribe': 'Định kỳ',
  'pdp.modeSave': 'Tiết kiệm {pct}%',
  'pdp.modeSaveApprox': 'Tiết kiệm ~{pct}%',
  // Điểm nổi bật (tối đa 3 dòng) và dải "Chi tiết sản phẩm" gồm các dòng gập sẵn.
  'pdp.highlights': 'Điểm nổi bật',
  'pdp.certifications': 'Chứng nhận',
  // Câu chuyện sản phẩm v2 (cờ product_story.v2_enabled): tiêu đề bốn khối ở trang chi tiết web và nhãn link nguồn.
  'story2.facts': 'Số liệu đã duyệt',
  'story2.brand': 'Về thương hiệu',
  'story2.process': 'Quy trình',
  'story2.usage': 'Cách dùng',
  'pdp.details': 'Chi tiết sản phẩm',
  'pdp.descriptionRow': 'Mô tả chi tiết',
  'pdp.ingredientsCount': '{n} thành phần',
  // Thành phần mở sẵn 3 dòng.
  'pdp.ingredients': 'Thành phần',
  // So với món tương tự (cờ catalog.pdp_compare_enabled): bảng 3 cột.
  'pdp.compareTitle': 'So với món tương tự',
  'pdp.compareThis': 'Món này',
  'pdp.comparePrice': 'Giá',
  'pdp.compareUnit100ml': 'Giá/100ml',
  'pdp.compareUnit100g': 'Giá/100g',
  'pdp.compareSize': 'Dung tích',
  'pdp.compareIngredients': 'Thành phần chính',
  'pdp.compareView': 'Xem',
  'pdp.compareViewSpoken': 'Xem {name}',
  // Trang Mua xoay vòng: số % đọc từ cấu hình như dòng Đặt định kỳ ở trang sản phẩm.
  'subs.heroEyebrow': 'Đặt định kỳ · Tiết kiệm {pct}%',
  'subs.heroEyebrowNoPct': 'Đặt định kỳ · Tiết kiệm mỗi kỳ',
  // Dải Mua xoay vòng một hàng (web /san-pham?filter=subscription, Mini /subscriptions): lối sang lịch định kỳ của khách.
  'subs.myScheduleLink': 'Lịch của tôi →',
  'subs.emptyHeading': 'Chưa có món nào đặt định kỳ',
  // Video sản phẩm trong thư viện ảnh PDP (PdpVideoSlide): nút phát trên ô poster, nhãn đọc, nút ở dải ảnh nhỏ (web), câu khi không phát được.
  'pdp.videoPlayAria': 'Phát video của {name}',
  // Nhãn trên ảnh đầu của thư viện khi sản phẩm có video (tubu-w68-03): chạm thì dải cuộn tới ô video đầu tiên.
  'pdp.videoJump': 'Video',
  'pdp.realPhoto': 'Ảnh thực tế',
  'pdp.muaHo': 'Mua hộ đặt trước · báo ngày giao sau khi đặt',
  'pdp.videoFailed': 'Không phát được video này.',
  // Xem ảnh/video đánh giá toàn màn hình (ReviewMediaLightbox): nhãn đọc của nút mở, nút trước/sau, nhãn người mua, nút thêm giỏ ở chân.
  'review.mediaOpenImage': 'Xem ảnh đánh giá {n}',
  'review.mediaOpenVideo': 'Xem video đánh giá',
  'review.mediaDialog': 'Ảnh và video đánh giá',
  'review.mediaPrev': 'Tệp trước',
  'review.mediaNext': 'Tệp sau',
  'review.mediaVerified': 'Đã mua hàng',
  'review.mediaAdd': 'Thêm vào giỏ',
  // Form viết đánh giá (web và Mini App): lỗi ở ô, đọc qua role=alert
  'review.ratingInvalid': 'Chọn từ 1 đến 5 sao để gửi đánh giá.',
  'review.commentTooLong': 'Nhận xét tối đa {max} ký tự, bạn đang có {n} ký tự.',
  // Góc Sống Xanh: thẻ cảm nhận lưu bằng khoá (REVIEW_ECO_TAGS ở shared-types), chữ ở đây. Ô chọn ở form, dòng chữ dưới đánh giá và trên thẻ Trang chủ.
  'review.eco.soft': 'Mềm mịn',
  'review.eco.dust_free': 'Không bụi',
  'review.eco.saving': 'Tiết kiệm',
  'review.eco.baby_safe': 'An toàn cho bé',
  'review.eco.gentle_scent': 'Mùi dịu nhẹ',
  'review.eco.less_plastic': 'Ít nhựa',
  'review.ecoPick': 'Cảm nhận của bạn (chọn tối đa {n})',
  // Dải đánh giá ảnh đã duyệt ở Trang chủ (GreenCornerStrip); nhãn đọc của mỗi thẻ (thẻ là liên kết tới khối đánh giá của sản phẩm).
  'home.greenCorner.title': 'Khách hàng sống xanh cùng Tubu Tree',
  'home.greenCorner.cardLabel': '{product}, {author} đánh giá {rating} sao',
  'pdp.alsoLike': 'Có thể bạn cũng thích',
  // Tiêu đề dải không kèm tên (tên dài thì xuống dòng); tên thương hiệu nằm ở nhãn đọc của dải.
  'pdp.brandShelf': 'Cùng thương hiệu',
  'pdp.brandShelfLabel': 'Cùng thương hiệu {brand}',
  'pdp.offerCount': '{n} mã giảm giá',
  'cart.saving': 'Tiết kiệm {x}',
  // Chân dính gọn của giỏ (w47-01): các dòng giảm giá và phí giao ước tính nằm trong phần mở thêm dưới tổng tiền.
  'cart.breakdownShow': 'Xem chi tiết tính tiền',
  'cart.breakdownHide': 'Ẩn chi tiết tính tiền',
  'cart.subtotal': 'Tạm tính',
  'cart.subtotalNet': 'Tạm tính (đã giảm)',
  // Phí giao ước tính ngay ở giỏ (GET /checkout/shipping-estimate), dưới Tạm tính; giá trị "Miễn phí" ngắn để không lặp câu của thanh Miễn phí giao hàng.
  'cart.shipEstimate': 'Phí vận chuyển (ước tính)',
  'cart.shipEstimateFree': 'Miễn phí',
  'cart.shipEstimateRange': '{min}–{max}',
  'cart.totalEstimate': 'Tổng tạm tính',
  // Dòng "Giao tới …" đầu giỏ (tubu-w75-03): địa chỉ dùng để tính phí giao (phường, tỉnh), chạm để đổi; chưa có địa chỉ thì mời chọn.
  'cart.shipTo': 'Giao tới {area}',
  'cart.shipToPick': 'Chọn địa chỉ giao hàng',
  'cart.shipToAria': 'Giao tới {area}. Đổi địa chỉ giao hàng',
  // Món đang chọn hết hàng trong lúc khách vắng (cart/sold-out-recovery.ts): nút chính bỏ chọn món hết rồi sang Thanh toán, món hết vẫn ở giỏ.
  'cart.dropSoldOutCta': 'Bỏ món hết hàng và thanh toán',
  'cart.dropSoldOutNote': '{names} đã hết hàng, được giữ lại trong giỏ.',
  // Gửi giỏ cho người quen (cờ cart.share_enabled).
  'cart.share': 'Gửi giỏ này',
  'cart.shareTitle': 'Giỏ hàng Tubu Tree',
  'cart.shareReady': 'Link đã sẵn sàng. Bấm lại để gửi.',
  'cart.shareCopied': 'Đã chép link. Bạn dán vào Zalo nhé.',
  'cart.shareCopyFailed': 'Chưa gửi được link, bạn thử lại nhé.',
  // Giỏ khách trên web (cờ web.guest_cart_enabled): một nút chính, không mã giảm giá, không điểm (cần tài khoản).
  // Trang giỏ sau khi đăng nhập: món chọn lúc chưa đăng nhập đã chuyển vào giỏ tài khoản, chỉ báo khi có món không chuyển đủ.
  // Thanh toán (K2): Mini App và web cùng một nguồn chữ
  'checkout.addressNeeded': 'Chọn địa chỉ giao hàng để đặt hàng.',
  'checkout.quoteFailed': 'Chưa tính được tổng tiền. Bấm Thử lại ở phần tóm tắt nhé.',
  'checkout.addressFix': 'Sửa địa chỉ giao hàng rồi đặt hàng.',
  'checkout.totalPending': 'Chưa tính',
  'checkout.shipNeedsAddress': 'Nhập địa chỉ để tính phí',
  // Dải cam kết ở thanh toán (cờ checkout.trust_strip_enabled, tắt mặc định). Số ngày đổi trả lấy từ cấu hình công khai (returns.window_days), không gõ cứng.
  'checkout.trust.groupAria': 'Cam kết khi đặt hàng',
  'checkout.trust.inspect': 'Đồng kiểm khi nhận hàng',
  'checkout.trust.hotline': 'Hotline {phone}',
  // Chưa có địa chỉ mà đã ước tính được phí kiện Tubu (cùng hàm tính phí của báo giá).
  'checkout.shipEstimateValue': '{fee} (ước tính)',
  'checkout.calculating': 'Đang tính…',
  'checkout.priceChangedBody':
    'Vài món Giờ vàng hết suất hoặc hết giờ nên đổi giá. Cập nhật rồi đặt nhé.',
  'checkout.priceAccept': 'Cập nhật giá mới',
  'checkout.priceViewCart': 'Xem lại giỏ hàng',
  'checkout.priceUpdated': 'Đã cập nhật giá. Tổng mới {price}.',
  'checkout.priceLineFlashEnded': 'Giờ vàng đã hết suất — giá {name} giờ là {now} (trước {was}).',
  'checkout.priceLineChanged': 'Giá {name} giờ là {now} (trước {was}).',
  'checkout.priceLineRemove': 'Bỏ món',
  'checkout.lineSoldOut': 'Hết hàng',
  'checkout.lineOver': 'Còn {n} sản phẩm',
  'checkout.lineOverMany': 'Vượt số hàng đang có',
  'checkout.lineRemove': 'Bỏ khỏi đơn',
  'checkout.lineReduce': 'Giảm còn {n}',
  'checkout.lineToCart': 'Về giỏ hàng',
  'checkout.selectionLostHeading': 'Món bạn chọn không còn trong giỏ',
  'checkout.selectionLostBody': 'Có thể bạn đã bỏ món đó ở nơi khác. Về giỏ để chọn lại nhé.',
  'checkout.retryWith': 'Thử lại · {price}',
  'checkout.retryNote':
    'Tubu chưa chắc đơn đã được ghi nhận. Bạn bấm Thử lại, Tubu sẽ không tạo đơn trùng.',
  'checkout.fixLinesHint': 'Sửa sản phẩm đang báo lỗi để đặt tiếp.',
  'checkout.taxCodeInvalid': 'Mã số thuế gồm 10 số (chi nhánh thêm -3 số) hoặc 12 số.',
  'checkout.pointsNone': 'Tích điểm từ đơn đầu tiên nhé',
  // Dòng chú thích trong ô Điểm Xanh màn thanh toán (W43): phần điểm từ đơn sàn trong số đang đề nghị, n đã nhóm nghìn.
  'checkout.pointsOrderOnly': 'Gồm {n} điểm từ đơn mua trên sàn, giảm ngay',
  // Hàng Điểm Xanh một dòng có công tắc (w47-01); các lưu ý trần/đối tác/quy đổi nằm trong tấm "Cách dùng Điểm Xanh".
  'checkout.pointsToggle': 'Dùng {n} Điểm Xanh (-{amount})',
  'checkout.pointsToggleNoAmount': 'Dùng {n} Điểm Xanh',
  'checkout.pointsTitle': 'Điểm Xanh',
  'checkout.pointsInfo': 'Cách dùng Điểm Xanh',
  'checkout.pointsInfoDone': 'Đã hiểu',
  'checkout.pointsInfoBody':
    'Mỗi điểm trừ {rate} vào tiền hàng. Số điểm dùng được tuỳ giá trị đơn, Tubu tính lại khi bạn đổi giỏ hay địa chỉ.',
  // Một dòng đồng ý điều khoản cạnh nút Đặt hàng; chạm mở tấm năm chính sách.
  'checkout.consentLine': 'Đặt đơn nghĩa là bạn đồng ý Điều khoản & Chính sách',
  'checkout.consentSheet': 'Điều khoản & Chính sách',
  'checkout.addressEmpty': 'Bạn chưa thêm địa chỉ',
  // Khối địa chỉ gọn một dòng + tấm chọn địa chỉ đã lưu (wave tubu-w2-06)
  'checkout.addressChange': 'Đổi',
  'checkout.addressChangeAria': 'Đổi địa chỉ giao hàng',
  'checkout.addressSheetTitle': 'Chọn địa chỉ giao hàng',
  'checkout.addressAddNew': 'Thêm địa chỉ mới',
  'checkout.recalculating': 'Đang tính lại…',
  // Thẻ xem trước chuyển khoản (cờ checkout.transfer_preview_enabled): chưa có mã QR trước khi có mã đơn
  'checkout.transferBank': 'Ngân hàng',
  'checkout.transferHolder': 'Chủ tài khoản',
  'checkout.transferAmount': 'Số tiền chuyển',
  'checkout.transferNote': 'Mã QR đúng số tiền, nội dung hiện ngay khi bạn bấm Đặt hàng.',
  // Một dòng dưới mỗi cách thanh toán: điều khách cần biết trước khi chọn (theo đúng xử lý của máy chủ: COD và Ví xác nhận ngay; chuyển khoản chờ tiền về,
  // qua webhook ngân hàng hoặc ops bấm tay, nên câu không hứa "tự" hay "ngay")
  'checkout.payCueCod': 'Không cần trả trước',
  'checkout.payCueBank': 'Quét mã QR, đơn xác nhận khi Tubu nhận tiền',
  'checkout.payCueWallet': 'Trừ số dư Ví, đơn xác nhận ngay',
  // Đổi rác kèm đơn (thẻ thanh toán + tấm chọn món)
  'checkout.pickup.title': '♻️ Đổi rác kèm đơn',
  'checkout.pickup.sub': 'Miễn 100% phí vận chuyển',
  'checkout.pickup.aria': '♻️ Đổi rác kèm đơn — Miễn 100% phí vận chuyển',
  'checkout.pickup.badge': '-{amount} phí giao',
  'checkout.pickup.summary': 'Gửi lại ~{n} kg · +{points} điểm sau khi kho nhận',
  'checkout.pickup.sheetTitle': 'Đổi rác kèm đơn',
  'checkout.pickup.existing': 'Phiếu {code} · {items} · {points} điểm',
  'checkout.pickup.change': 'Đổi món',
  'checkout.pickup.itemPoints': '{n} {unit} = {points} điểm',
  'checkout.pickup.blockedBattery':
    'Pin cũ cần xử lý an toàn riêng nên hiện chỉ nhận tại điểm thu gom hoặc lấy tận nơi ở khu vực TP.HCM',
  'checkout.pickup.progress': 'Dự kiến {points} / {min} điểm',
  'checkout.pickup.kgTitle': 'Số kg gửi lại',
  'checkout.pickup.kgChip': '{n} kg',
  'checkout.pickup.kgNote':
    'Bưu tá Best Express giao đơn mới và nhận gói đồ tái chế đã bọc (tối đa {max} kg theo kiện mua). Điểm Xanh cộng sau khi kho kiểm.',
  'checkout.pickup.done': 'Xong',
  'checkout.pickup.needItems': 'Chọn ít nhất một món tái chế',
  'checkout.pickup.needPoints': 'Còn thiếu {points} điểm',
  'checkout.pickup.needWeight': 'Chọn số kg gửi lại',
  'checkout.pickup.loadFailed': 'Chưa tải được danh sách món tái chế',
  'checkout.pickup.changed': 'Phần đổi rác kèm đơn vừa thay đổi, Tubu đã cập nhật lại giá',
  'checkout.pickup.reconciled': 'Đã bỏ món tái chế không nhận được ở địa chỉ này',
  'checkout.pickup.maxOpenLink': 'Xem yêu cầu đang mở',
  'checkout.pickup.nudgeOrder': 'Đơn trước bạn có {items}',
  'checkout.pickup.nudgeOrders': '{n} đơn trước bạn có {items}',
  'checkout.pickup.nudgeRequest': 'Phiếu {code} chờ gửi: {items}',
  'checkout.pickup.nudgeOneTap':
    'Bật để gửi kèm: miễn phí giao kiện Tubu Tree, +{points} Điểm Xanh',
  'checkout.pickup.nudgeMore': 'Còn thiếu {points} điểm để gửi kèm, chạm để thêm món',
  'checkout.pickup.nudgeReview': 'Chạm để xem lại món gửi kèm, +{points} Điểm Xanh',
  'order.packagingInvite.enough': '{items}: miễn ship, +{points} Điểm Xanh',
  'order.packagingInvite.more': '{items}: +{points} Điểm Xanh, đủ {min} điểm thì miễn ship',
  'checkout.shipWaived': 'Miễn phí vận chuyển (đổi rác kèm đơn)',
  // Đồng ý nhận tin hành trình đơn qua Zalo (quyết định PO số 3). Câu `body` phải giữ nguyên cụm PO duyệt; đổi chữ thì đổi
  // ORDER_ZALO_CONSENT_TEXT_VERSION ở API (mss-order-event-types.ts): máy chủ đóng dấu phiên bản này khi ghi lựa chọn.
  'checkout.orderZalo.label': 'Nhận hành trình đơn hàng qua Zalo',
  'checkout.orderZalo.body': 'Sẽ có tin nhắn nhắc xác nhận hành trình đơn hàng qua Zalo này.',
  'checkout.orderZalo.phone': 'Số nhận: {phone}',
  // PO A1 (khoá chữ 24/11): số nhận hàng khác số tài khoản. Lời báo và công tắc chỉ hiện dưới ô đồng ý đang tick; công tắc mặc định tắt.
  'checkout.orderZalo.recipientNote':
    'Số nhận hàng khác số tài khoản. Tin xác nhận đơn gửi về Zalo số {phone}.',
  'checkout.orderZalo.recipientToggle':
    'Gửi thêm thông báo giao hàng (không kèm giá) cho số người nhận',
  'checkout.orderZalo.recipientOff':
    'Số người nhận đã đổi. Muốn báo cho họ, bạn tick lại nhé.',
  'settings.orderZalo': 'Hành trình đơn hàng qua Zalo',
  // Lời mời kết bạn Zalo Tubu Tree ở màn đặt xong, chi tiết đơn và trang theo dõi đơn vãng lai /don (chỉ đơn có đồng ý, khách chưa là bạn Zalo).
  'order.zaloFriend.body': 'Nhận tin và theo dõi đơn {code} miễn phí qua Zalo Tubu Tree',
  'order.zaloFriend.cta': 'Mở Zalo Tubu Tree',
  // Chỉ web từ md trở lên: mã QR cạnh nút, khách quét bằng Zalo trên điện thoại.
  'order.zaloFriend.blocked': 'Chưa mở được Zalo. Tìm số {phone} trên Zalo để kết bạn.',
  'order.zaloFriend.copy': 'Chép số',
  'order.zaloFriend.copied': 'Đã chép số',
  // Bật tin hành trình qua Zalo cho một đơn đang đi, ngay ở chi tiết đơn. Chỉ hiện khi máy chủ cho phép (đơn chưa có đồng ý,
  // còn đang đi, số đã xác minh); tắt thì dẫn sang Cài đặt, không có công tắc thứ hai ở đây.
  'order.zaloDetail.cta': 'Nhận thông báo Zalo cho đơn này',
  'order.zaloDetail.on': 'Sẽ báo qua Zalo số {phone}',
  'order.zaloDetail.settings': 'Tắt trong Cài đặt',
  'order.zaloDetail.done': 'Đã bật thông báo Zalo cho đơn này',
  // Một dòng thời gian ở chi tiết đơn (cờ orders.timeline_v2_enabled, commerce/order-timeline.ts `buildOrderJourney`).
  'order.journey.noticeZalo': 'Đã báo qua Zalo · {time}',
  'order.journey.noticeZns': 'Đã báo qua Zalo · {time}',
  'order.journey.stale': 'Đang chờ hãng vận chuyển cập nhật',
  'order.journey.eventsAll': 'Xem đủ {n} mốc vận chuyển',
  'order.journey.inviteLead': 'Thích Tubu Tree?',
  // Quà đổi điểm tặng kèm 0đ
  'checkout.gift.line': '🎁 Quà đổi điểm tặng kèm: {name} · 0đ',
  'checkout.gift.defer': 'Để đơn sau',
  'checkout.gift.merged': '🎁 {n} quà đổi điểm tặng kèm · 0đ',
  'checkout.gift.sheetTitle': 'Quà đổi điểm tặng kèm',
  'checkout.gift.blockedMinOrder': 'Mua thêm {amount} để nhận quà này',
  'checkout.gift.blockedOnePerOrder': 'Mỗi đơn nhận 1 quà, quà này giữ cho đơn sau',
  'checkout.gift.blockedPhone': 'Xác minh số điện thoại để nhận quà',
  // Mini App: lối xác minh SĐT nằm ngay trên dòng quà (không mở sheet lúc bấm Đặt hàng).
  'checkout.gift.verifyPhone': 'Xác minh ngay',
  // Đơn chỉ có quà vòng quay (không món mua): báo phí giao trước khi đặt, ở giỏ và Thanh toán.
  'gift.onlyShip': 'Đơn chỉ có quà tính phí giao {fee}. Mua thêm đủ {amount} để được miễn phí giao.',
  'checkout.useZaloPhone': 'Dùng số Zalo của tôi',
  // Trang đăng nhập web trên điện thoại: chế độ ẩn danh mất nút mở app ở trang Zalo mà web không nhận ra được.
  'login.zaloPrivate': 'Đang ẩn danh? Mở cửa sổ thường để đăng nhập qua ứng dụng Zalo.',
  // Form địa chỉ (Mini App + web): đọc qua aria-live và hiện dưới ô Phường/Xã sau khi dán một khối địa chỉ (address-paste.ts).
  'checkout.addressPasteFilled': 'Đã điền từ nội dung bạn dán. Bạn kiểm lại Phường/Xã nhé.',
  'cart.giftNote': '🎁 Quà đổi điểm sẽ tự thêm ở bước thanh toán · 0đ',
  'coupon.autoApplied': 'Tubu đã tự áp mã tốt nhất',
  // Giỏ gom món của combo (K5): đầu nhóm, nhắc chọn đủ món, hộp báo trước khi bỏ món làm bộ mất giảm. Nút xác nhận không ghi "Xoá" để khỏi lặp nhãn thùng rác.
  'cart.comboTitle': 'Combo: {name}',
  'cart.comboSaving': 'Tiết kiệm {x}',
  'cart.comboNeedAll': 'Chọn đủ các món để được giảm {x}',
  'cart.comboRemoveTitle': 'Bỏ món khỏi combo?',
  'cart.comboRemoveBody': 'Combo {name} sẽ mất giảm {x} nếu bạn bỏ món này.',
  'cart.comboRemoveConfirm': 'Vẫn bỏ',
  'cart.comboRemoveKeep': 'Giữ lại',

  // Bộ thành phần section-kit (SectionHeader, SortBar, ComboCard)
  'sort.groupLabel': 'Sắp xếp',
  // Ô "Sắp xếp" và nhóm chip lọc của khối Đánh giá (web và Mini dùng chung).
  'review.sort.label': 'Sắp xếp',
  'review.sort.aria': 'Sắp xếp đánh giá',
  'review.sort.newest': 'Mới nhất',
  'review.sort.ratingDesc': 'Sao cao nhất',
  'review.sort.ratingAsc': 'Sao thấp nhất',
  'review.sort.helpful': 'Hữu ích nhất',
  'review.helpful': 'Hữu ích',
  'review.helpfulOthers': '{n} người thấy hữu ích',
  'review.helpfulError': 'Chưa ghi nhận được lượt bấm. Bạn thử lại nhé.',
  'review.helpfulRate': 'Bạn bấm nhanh quá, đợi một chút nhé.',
  'review.replyTitle': 'Phản hồi từ {author}',
  'review.replyMore': 'Xem thêm',
  'review.filterGroup': 'Lọc đánh giá',
  'sort.filter': 'Lọc',
  'sort.filterCount': 'Lọc ({n})',
  'sort.filterSpoken': 'Lọc, {n} bộ lọc đang bật',
  'sort.default': 'Phổ biến',
  'sort.relevant': 'Liên quan',
  'sort.bestSeller': 'Bán chạy',
  'sort.newest': 'Mới',
  'sort.price': 'Giá ⇅',
  'sort.priceAsc': 'Giá thấp',
  'sort.priceDesc': 'Giá cao',
  'sort.priceSpoken': 'Giá, chạm để xếp từ thấp đến cao',
  'sort.priceAscSpoken': 'Giá thấp, từ thấp đến cao',
  'sort.priceDescSpoken': 'Giá cao, từ cao đến thấp',
  'sort.priceHint': 'Chạm để đổi chiều',

  // Danh mục (hub + danh sách)
  'browse.categories': 'Danh mục',
  'browse.all': 'Tất cả',
  'browse.seeAllProducts': 'Xem tất cả sản phẩm',
  'browse.brands': 'Thương hiệu',
  'zone.cutoffOpen': 'Đặt trước {time} để nhận ngày mai',
  'zone.cutoffClosed': 'Đã quá giờ chốt {time}: đơn nhận ngày kia',
  'zone.cutoffDayOff': 'Đơn đặt bây giờ giao ngày {date}',
  'zone.priceSpoken': '{name}, {price} mỗi {unit}',
  'zone.searchLabel': 'Tìm trong khu',
  'zone.searchHint': 'Tìm trong khu này',
  'zone.searchClear': 'Xoá ô tìm',
  'zone.searchEmpty': 'Không thấy món nào khớp “{q}” trong khu này.',
  'zone.freshTitle': 'Thực phẩm Chợ Deli',
  // Thực đơn bữa cơm 1 chạm ở khu Thực phẩm (`GET /meal-kits`, cờ commerce.meal_kit_enabled).
  // Chỉ còn câu lỗi ở đây vì `useBundleAdd` của web đọc `errorKey` qua `fillCopy`; các chữ khác của khối nằm ở `WEB_ONLY_COPY` (Mini không có khối này).
  'mealKit.error': 'Chưa thêm được. Bạn thử lại nhé.',
  'browse.brandSpoken': '{name}, xem thương hiệu',
  'browse.chipsLabel': 'Danh mục con',
  // Tìm kiếm (wave tubu-w2-05): kết quả gần đúng, kết quả rỗng có lối đi tiếp, cụm tìm phổ biến, gỡ mọi bộ lọc.
  'search.showingFor': 'Đang hiện kết quả cho “{q}”',
  'search.didYouMean': 'Ý bạn là "{q}"?',
  'search.popular': 'Tìm phổ biến',
  'search.nearCategories': 'Thử danh mục',
  'search.bestInStock': 'Bán chạy còn hàng',
  'search.askTubu': 'Chưa thấy món cần tìm? Nhắn Tubu',
  'search.clearFilters': 'Xoá tất cả',
  'search.tetGifts': 'Xem bộ quà Tết',
  'search.giftSets': 'Xem bộ quà tặng',
  // Tiêu đề kệ liên khu trên lưới kết quả tìm (browse/discover.ts); kệ Thực phẩm dùng 'zone.freshTitle'.
  'discover.flower': 'Hoa tươi',
  'discover.gift': 'Hộp quà xanh',
  // Trang Bộ quà tặng & combo khởi đầu (web /bo-qua-tang, Mini App /gift-combos): số tiền đều do máy chủ trả.
  'giftCombos.title': 'Bộ quà tặng & combo khởi đầu',
  'giftCombos.intro': 'Combo xanh chọn sẵn, giá cả bộ đã giảm, thêm vào giỏ một chạm.',
  'giftCombos.metaDescription':
    'Bộ quà tặng và combo khởi đầu sống xanh của Tubu Tree: giá cả bộ đã giảm, thêm vào giỏ một chạm, kèm Miễn phí giao hàng và quà dùng thử theo mốc đơn.',
  'giftCombos.freeship': 'Miễn phí giao hàng từ {amount}',
  'giftCombos.gift': 'Quà 0đ cho đơn từ {amount}',
  'giftCombos.calloutsLabel': 'Ưu đãi kèm đơn',
  'giftCombos.listLabel': 'Danh sách combo, {n} bộ',
  'giftCombos.empty': 'Chưa có combo nào đang mở bán',

  // Trang shop (gian hàng CTV, thương hiệu)
  'shop.follow': 'Theo dõi',
  'shop.following': 'Đang theo dõi',
  'shop.share': 'Chia sẻ',
  'shop.vouchers': 'Mã giảm giá của shop',
  'shop.seeAllNSpoken': 'Xem tất cả {n} sản phẩm trong {title}',
  'shop.loadMore': 'Xem thêm',
  'shop.emptyProducts': 'Shop chưa có sản phẩm nào để hiện',
  'shop.categoryCount': '{n} món',
  'shop.noteMore': 'Xem thêm',
  'shop.noteLess': 'Thu gọn',
  'shop.readStory': 'Đọc câu chuyện',
  'shop.learnStore': 'Muốn có gian hàng như thế này? Tìm hiểu thêm',
  'shop.tierBadge': 'CTV {name}',
  'shop.tierHint': 'Huy hiệu chưa tải',
  'shop.tierHintNext': 'Huy hiệu từ bậc {name}',
  // Dải câu chuyện sản phẩm (ProductStoryShowcase)
  'story.title': 'Câu chuyện sản phẩm',
  'story.close': 'Đóng',
  'story.part.what': 'Món là gì',
  'story.part.made': 'Làm từ gì',
  'story.part.use': 'Dùng thế nào',
  'story.part.size': 'Cỡ và hạn dùng',
  'story.part.who': 'Ai nên mua',
  'story.addToCart': 'Thêm vào giỏ',
  'story.buyNow': 'Mua ngay',
  'story.soldOut': 'Hết hàng',
  // Dải Story đầu Trang chủ và khung Reel toàn màn (W42A)
  'reel.badge': 'Xem',
  'reel.openAria': 'Xem {name}, mở câu chuyện',
  'reel.openAriaSeen': 'Xem {name}, câu chuyện đã xem',
  'reel.next': 'Câu chuyện kế',
  'reel.nextAria': 'Câu chuyện kế, xem sản phẩm kế tiếp',
  'reel.addPrice': 'Thêm vào giỏ · {price}',
  'reel.position': '{n}/{total}',
  'reel.loadError': 'Chưa mở được câu chuyện. Bạn thử lại nhé.',
  // Lời mời kèm thẻ chia sẻ Zalo và khối "Mời bạn sống xanh" (W146B). Số tiền lấy từ cấu hình công khai (`newCustomer.welcomeVoucher`), thiếu thì nói chung, không hứa con số.
  'invite.title': 'Mời bạn sống xanh',
  'invite.friendGift': 'Bạn mới nhận mã {amount} cho đơn đầu từ {min}.',
  'invite.friendGiftNoMin': 'Bạn mới nhận mã {amount} cho đơn đầu.',
  'invite.friendGiftPlain': 'Bạn mới nhận mã giảm giá cho đơn đầu.',
  'invite.reward': 'Bạn nhận {points} Điểm Xanh khi bạn ấy hoàn tất đơn thứ hai.',
  'invite.rewardRules':
    'Bạn nhận {points} Điểm Xanh khi bạn ấy hoàn tất đơn thứ hai từ {min} trong {days} ngày.',
  'invite.rewardPlain': 'Bạn nhận Điểm Xanh khi bạn ấy hoàn tất đơn thứ hai.',
  'invite.codeLabel': 'Mã của bạn',
  'invite.shareZalo': 'Chia sẻ qua Zalo',
  'invite.copyLink': 'Sao chép link mời bạn',
  'invite.copied': 'Đã sao chép link mời bạn',
  'invite.copyFailed': 'Không sao chép được. Mã của bạn: {code}',
  'invite.shareTitle': 'Tubu Tree: trồng cây, nhận quà',
  'invite.shareText': 'Sống xanh cùng mình nhé, vào Tubu Tree bằng link này: {url}',
  // Trang đích của link mời và tiến độ mời (cờ referral.share_card_enabled). Không nêu tên, ảnh hay số của người mời.
  'invite.progress':
    '{a} người nhận mã · {b} người mua đơn đầu · {c} người đủ điều kiện, bạn nhận {points} Điểm Xanh',
  'invite.progressNoPoints': '{a} người nhận mã · {b} người mua đơn đầu',
  // Hộp Xanh ở giỏ và thanh toán (chữ chỉ có ở web nằm ở GREEN_BOX_WEB_COPY của commerce/green-box.ts). Bậc và % đọc từ máy chủ, không gõ cứng.
  'greenBox.name': 'Hộp Xanh',
  'greenBox.cartHint': 'Thêm {n} món nữa giảm {pct}% Hộp Xanh',
  'greenBox.progressStart': 'Ghép Hộp Xanh: thêm {n} món nữa giảm {pct}%',
  'greenBox.progressNext': 'Hộp Xanh đang giảm {pct}%. Thêm {n} món nữa giảm {next}%',
  'greenBox.progressTop': 'Hộp Xanh đã giảm {pct}%, mức cao nhất',
  'greenBox.marks': 'Mốc {marks} món',
  // Quà tặng dùng thử 0đ theo mốc giỏ (tubu-w3-06): một dòng ở Giỏ và Thanh toán, đổi quà trong tấm "Chọn quà tặng 0đ".
  'giftTrial.locked': '🎁 Thêm {amount} để nhận quà dùng thử 0đ',
  'giftTrial.chosen': '🎁 Quà 0đ: {name}',
  'giftTrial.declined': '🎁 Không nhận quà dùng thử 0đ',
  'giftTrial.gone': 'Quà bạn chọn vừa hết, mời bạn chọn quà khác',
  'giftTrial.nextTier': 'Thêm {amount} để mở thêm quà',
  'giftTrial.change': 'Đổi',
  'giftTrial.badge': 'Quà tặng',
  'giftTrial.swap': 'Đổi quà',
  'giftTrial.qty': 'x1',
  'giftTrial.choose': 'Chọn quà',
  'giftTrial.sheetTitle': 'Chọn quà tặng 0đ',
  'giftTrial.lockedOption': 'Đơn từ {amount}',
  'giftTrial.free': '0đ',
  'giftTrial.none': 'Không nhận quà',
  'giftTrial.noneHint': 'Đơn vẫn giữ nguyên số tiền',
  'giftTrial.saveFailed': 'Chưa đổi được quà. Bạn thử lại nhé.',
  // Gói Refill cho khách đã có chai (cờ catalog.refill_first_enabled, wave tubu-w4-04): chỉ nói điều kiểm được ngay (giá, dung tích, dùng lại chai).
  'refill.swapLink': 'Đã có chai? Đổi sang Refill{size} · {price}',
  'refill.dropFreeship': 'Giỏ sẽ thiếu {amount} để Miễn phí giao hàng',
  'refill.dropGift': 'Giỏ sẽ thiếu {amount} để nhận quà 0đ',
  'refill.dropGreenBox': 'Hộp Xanh sẽ giảm {pct}%',
  'refill.loseGreenBox': 'Giỏ sẽ mất giảm Hộp Xanh',
  'refill.confirmTitle': 'Đổi sang Refill?',
  'refill.confirmBody': '{name} · {price}, dùng lại chai bạn đang có.',
  'refill.confirmUp': 'Dòng này tăng {amount}.',
  // Câu tiết kiệm ở tấm xác nhận: {saving} là huy hiệu của liên kết ("Tiết kiệm 470.000đ" hoặc "Rẻ hơn 34%/100ml").
  'refill.confirmSaving': '{saving} so với mua chai cùng lượng.',
  // Mốc giỏ đang thiếu mà đổi xong thì đạt (cùng số với thanh Miễn phí giao hàng / quà 0đ của giỏ).
  'refill.gainFreeship': 'Giỏ sẽ đủ Miễn phí giao hàng',
  'refill.gainGift': 'Giỏ sẽ đủ nhận quà 0đ',
  'refill.confirmCta': 'Đổi sang Refill',
  'refill.swapped': 'Đã đổi sang Refill',
  'wasteRepeat.title': 'Gửi lại như lần trước',
  'wasteRepeat.sub': '{method}{point} · {n} loại',
  'wasteRepeat.cta': 'Gửi lại',
  'wasteRepeat.newRequest': 'Tạo yêu cầu mới',
  'wasteRepeat.droppedItems': 'Đã bỏ {n} loại đồ tái chế nay không còn nhận',
  'wasteRepeat.pickAgain': 'Cách gửi hoặc điểm nhận lần trước nay tạm đóng, bạn chọn lại nhé',
  // Thanh tiến độ Miễn phí giao hàng và dải gợi ý mua thêm ở đầu Giỏ (W42A)
  'freeship.progress': 'Mua thêm {price} để được Miễn phí giao hàng',
  'freeship.progressTubu': 'Thêm {price} hàng Tubu để Miễn phí giao hàng',
  'freeship.reached': 'Đơn hàng đã được Miễn phí giao hàng',
  'freeship.reachedTubu': 'Hàng Tubu Tree đã được Miễn phí giao hàng',
  'freeship.barAria': 'Đã đạt {pct}% để được Miễn phí giao hàng',
  'freeship.addonsTitle': 'Gợi ý mua thêm cho đủ Miễn phí giao hàng',
  'freeship.boosterTitle': 'Thêm 1 món nhỏ để đủ Miễn phí giao hàng',
  'freeship.boosterToggle': 'Gợi ý thêm để được Miễn phí giao hàng',
  // Dòng đầu dải gợi ý mua thêm ở Giỏ khi đã Miễn phí giao hàng (tubu-w7-02, `aovUpsellGoal`): số còn thiếu tới quà dùng thử 0đ. Có hàng gian hàng tự giao thì nói rõ chỉ hàng Tubu Tree giao được tính.
  'aov.giftLine': 'Thêm {amount} nữa để nhận quà dùng thử 0đ',
  'aov.giftLineTubu': 'Thêm {amount} hàng Tubu Tree giao để nhận quà dùng thử 0đ',
  // Dòng đầu dải gợi ý ở Giỏ khi kiện Thực phẩm/Hoa (gian hàng tự giao, mốc riêng) còn thiếu ít (`aovUpsellGoal` mốc `zone`): không thanh nào khác nói số này nên có số.
  'aov.zoneLineFood': 'Mua thêm {amount} Thực phẩm để được miễn phí giao hàng',
  'aov.zoneLineFlower': 'Mua thêm {amount} Hoa tươi để được miễn phí giao hàng',
  'freeship.add': '+ Thêm',
  'freeship.addAria': 'Thêm {name} vào giỏ, {price}',
  'freeship.shopMoreCta': 'Mua thêm',
  'freeship.shopMoreAria': 'Mua thêm: còn thiếu {price} để được Miễn phí giao hàng',
  'freeship.shopMoreAriaTubu':
    'Mua thêm: còn thiếu {price} để được Miễn phí giao hàng cho phần hàng Tubu Tree giao',
  'cart.voucherHint.apply': '🎟️ Bạn có mã giảm giá {amount} đủ điều kiện',
  'cart.voucherHint.applyAria': 'Áp dụng ngay mã {code}',
  'cart.voucherHint.applied': 'Đã áp dụng mã {code}',
  'cart.voucherHint.unlockAmount': 'Mua thêm {price} để mở mã giảm giá {amount}',
  'cart.voucherHint.unlockPercent': 'Mua thêm {price} để mở mã giảm giá {pct}%',
  'cart.voucherHint.unlockShip': 'Mua thêm {price} để mở mã Miễn phí giao hàng',
  'cart.voucherHint.barAria': 'Đã đạt {pct}% đơn tối thiểu của mã giảm giá',
  'cart.voucherHint.shopMoreCta': 'Mua thêm',

  // Hàng "Mua kèm" ở trang chi tiết sản phẩm: tối đa 3 món nhỏ cùng kiện, mỗi món một nút "+" thêm ngay.
  // "tiết kiệm" chỉ dùng khi có món kèm đang giảm giá thật (`smartAddonTitle`).
  'fbt.title': 'Mua kèm tiết kiệm',
  'fbt.titlePlain': 'Thường mua kèm',
  'fbt.freeshipOne': 'Mua kèm 1 món là được miễn phí giao',
  'fbt.addAria': 'Thêm {name}, {price} vào giỏ',
  'fbt.addedAria': 'Đã thêm {name} vào giỏ',
  'fbt.added': 'Đã thêm vào giỏ',

  // Dải cam kết ở trang chi tiết (W45A, ProductTrustStrip): ba trụ cột ngắn và một lối xem chính sách. Chỉ nói điều Tubu làm được cho mọi sản phẩm
  // Tubu giao; không hứa chứng nhận hữu cơ hay giờ giao (chưa có dữ liệu trong hệ thống).
  'trust.groupAria': 'Cam kết của Tubu Tree khi mua sản phẩm này',
  'trust.origin.title': 'Nguồn gốc rõ ràng',
  'trust.origin.sub': 'Chọn lọc kỹ từng thương hiệu',
  'trust.delivery.title': 'Giao hàng cẩn thận',
  'trust.delivery.sub': 'Đóng gói kỹ trước khi giao',
  'trust.returns.title': 'Đổi trả dễ dàng',
  'trust.returns.sub': 'Hỗ trợ nhanh nếu sản phẩm lỗi',
  'trust.cta.returns': 'Xem chính sách đổi trả',
  'trust.cta.shipping': 'Xem chính sách vận chuyển',
  'trust.ctaAria.returns': 'Xem chính sách đổi trả của Tubu Tree',
  'trust.ctaAria.shipping': 'Xem chính sách vận chuyển của Tubu Tree',
  // Sản phẩm yêu thích: dải lọc nhanh
  'wishlist.filter.groupAria': 'Lọc sản phẩm yêu thích',
  'wishlist.filter.all': 'Tất cả',
  'wishlist.filter.sale': 'Đang giảm',
  'wishlist.filter.inStock': 'Còn hàng',
  'wishlist.empty.sale': 'Chưa có sản phẩm đang giảm giá trong danh sách yêu thích',
  'wishlist.empty.inStock': 'Chưa có sản phẩm còn hàng trong danh sách yêu thích',
  'wishlist.empty.cta': 'Xem tất cả sản phẩm đã lưu',
  // Báo hàng về ngay trên trang Yêu thích (cờ catalog.restock_alert_enabled): chip lọc chỉ có khi đếm > 0, nhãn ở dòng ghi chú của thẻ hết hàng,
  // chuông 44px ở góc dưới ảnh là công tắc (aria-pressed) nên tên đọc giữ nguyên ở cả hai trạng thái.
  'wishlist.filter.restock': 'Chờ hàng về',
  'wishlist.empty.restock': 'Chưa có sản phẩm nào đang chờ hàng về',
  'wishlist.restock.waiting': 'Đang chờ hàng về',
  // Dòng ghi chú của thẻ Yêu thích (cờ wishlist.saved_price_enabled): chỉ khi giá giảm ≥ 3% so với lúc khách lưu; không bao giờ nêu giá tăng.
  'wishlist.saved.drop': 'Giảm {pct}% từ khi bạn lưu',
  'wishlist.restock.bell': 'Báo khi {name} có hàng',
  // Cộng đồng: khung hướng dẫn ở cột phụ bên phải trang web từ lg (`app/cong-dong/feed-shell.tsx`); điện thoại và Mini App không có cột này.
  // Chẩn đoán tổ ấm (W164): thẻ ở Trang chủ, sheet ba câu, kết quả. Câu hỏi ghép khoá `homeQuiz.<id>.title` và `homeQuiz.<id>.<đáp án>` (xem `arcade/home-quiz.ts`).
  'homeQuiz.card.title': 'Chẩn đoán tổ ấm',
  'homeQuiz.card.cta': 'Bắt đầu',
  'homeQuiz.card.reward': 'Lần đầu hoàn thành có quà Giọt nước',
  'homeQuiz.step': 'Câu {n}/{m}',
  'homeQuiz.back': 'Quay lại',
  'homeQuiz.family.title': 'Nhà bạn có em bé hoặc thú cưng không?',
  'homeQuiz.family.baby_pet': 'Có em bé hoặc thú cưng',
  'homeQuiz.family.adult_only': 'Chỉ có người lớn',
  'homeQuiz.worry.title': 'Bạn ngại điều gì nhất khi dọn nhà, rửa chén?',
  'homeQuiz.worry.dry_skin': 'Da tay khô ráp',
  'homeQuiz.worry.strong_scent': 'Mùi hoá chất nồng',
  'homeQuiz.worry.grease': 'Vết dầu mỡ bám dai',
  'homeQuiz.format.title': 'Bạn thích dùng kiểu nào?',
  'homeQuiz.format.bottle': 'Chai vòi tiện lợi',
  'homeQuiz.format.refill': 'Túi Refill tiết kiệm',
  'homeQuiz.result.title': 'Bộ gợi ý cho nhà bạn',
  'homeQuiz.result.empty': 'Chưa có sản phẩm để gợi ý lúc này',
  'homeQuiz.result.retake': 'Làm lại',
  'homeQuiz.result.addAll': '+ Thêm vào giỏ',
  'homeQuiz.result.granted': 'Bạn nhận {n} Giọt nước vào Vườn',
  'homeQuiz.result.claimed': 'Bạn đã nhận quà Giọt nước của Chẩn đoán tổ ấm',
  'homeQuiz.result.guest': 'Đăng nhập để nhận quà Giọt nước',
  'homeQuiz.result.error': 'Chưa lưu được kết quả. Bạn thử lại nhé.',
  'homeQuiz.result.loadError': 'Chưa tải được gợi ý. Bạn thử lại nhé.',
  'homeQuiz.result.browse': 'Xem sản phẩm',
  // Báo hàng về: nút chính của thanh mua khi phân loại đang chọn hết hàng (cờ catalog.restock_alert_enabled). Đã đăng ký thì bấm lại là huỷ.
  'restock.notifyMe': 'Báo tôi khi có hàng',
  'restock.subscribed': 'Đã đăng ký báo hàng · Huỷ',
  'restock.subscribedToast': 'Khi có hàng, Tubu sẽ báo bạn ở mục Thông báo.',
  'restock.cancelledToast': 'Đã huỷ báo hàng về.',
  // Ô hết hàng của kệ "Mua lại món quen" ở Trang chủ: nút ở chỗ "+ Thêm" (ô rộng 128px), bấm lại để huỷ. Câu đọc mở đầu bằng đúng chữ trên nút
  // để khách điều khiển bằng giọng gọi được nút (WCAG 2.5.3).
  'quickReorder.notify': 'Báo khi có',
  'quickReorder.notifyOn': 'Đang chờ hàng',
  'quickReorder.notifyAria': '{label}: {name}',
  // Mua chung: hạn nhóm (dưới 24 giờ là đồng hồ sống `Countdown`), dòng suất còn lại ở trang mời /mua-chung/:id và tin chia sẻ (xem trước = tin gửi đi).
  // Không dùng "Chỉ còn" (thuật ngữ cấm, trừ stock.few): "Còn {n} suất".
  'groupBuy.done': 'đã đủ nhóm',
  'groupBuy.expired': 'đã hết hạn',
  'groupBuy.daysLeft': 'còn {d} ngày',
  'groupBuy.left': 'còn',
  'groupBuy.slotsLeft': 'Còn {n} suất',
  'groupBuy.slotsLeftSave': 'Còn {n} suất · Tiết kiệm {save}',
  'groupBuy.shareTitle': 'Mua chung {name} giảm {pct}%',
  'groupBuy.shareBody': 'Còn thiếu {n} người nữa là đủ nhóm, vào tham gia cùng mình nhé',
  'groupBuy.sharePreview': 'Tin mời sẽ gửi',
  'groupBuy.shareCta': 'Chia sẻ',
  'groupBuy.shareCtaLabel': 'Chia sẻ nhóm mua chung {name}',
  // Web: trình duyệt không có hộp chia sẻ (Firefox/Chrome máy tính) thì link mời được chép, báo bằng thông báo nổi cạnh đáy màn hình.
  // Dải "Mở nhóm mua chung" ở trang sản phẩm: tiêu đề chỉ nói việc, lợi ích nằm ở dòng phụ (groupBuyPitch) để hai dòng không lặp ý.
  'groupBuy.openRow': 'Mở nhóm mua chung',
  'groupBuy.opening': 'Đang mở nhóm…',
  // Cài đặt thông báo: hai công tắc tách từ công tắc gộp cũ. Đổi chữ ở đây thì đổi cả NOTIFY_PREFS_TEXT_VERSION (api/account.ts).
  'settings.notifyGarden': 'Nhắc Vườn Xanh',
  'settings.notifySocial': 'Tương tác bài viết',
  'settings.snow': 'Tuyết rơi mùa Noel',
  // Nhiệm vụ hằng ngày (cờ engagement.daily_missions_enabled): phần "Hôm nay" ở đầu thẻ Nhiệm vụ của Vườn Xanh.
  'daily.today': 'Hôm nay',
  'daily.claim': 'Nhận',
  'daily.go': 'Làm',
  'daily.toastError': 'Chưa nhận được thưởng. Bạn thử lại nhé.',
  'daily.toastStale': 'Nhiệm vụ vừa đổi trạng thái, Tubu đã tải lại cho bạn.',
  'daily.toastTooNew': 'Tài khoản mới tạo chưa nhận được thưởng nhiệm vụ, bạn quay lại sau nhé.',
  'daily.oneTimeShow': 'Xem nhiệm vụ một lần ({n})',
  'daily.oneTimeHide': 'Ẩn nhiệm vụ một lần',
  // Huy hiệu ghi nhận (cờ engagement.badges_enabled): một hàng cuộn ngang ở Cá nhân, không có điểm.
  'badges.title': 'Huy hiệu',
  'badges.earnedToast': 'Bạn đã đạt huy hiệu {name}.',
  // Trang Điểm Xanh: đổi quà và mã nằm ở hub Ưu đãi nên chỉ còn một dòng dẫn sang; luật kiếm/tiêu nằm trong một mục gập.
  'loyalty.offersRowTitle': 'Đổi quà & mã giảm giá',
  'loyalty.offersRowSub': 'Đổi Điểm Xanh lấy mã giảm giá và quà',
  'loyalty.offersRowCount': 'Bạn đang có {n} mã giảm giá',
  'loyalty.rulesTitle': 'Cách kiếm và dùng Điểm Xanh',
  // Điểm thường còn ≤ 30 ngày là hết hạn (`expiringPointsNote().urgent`): một lối thẳng sang tab Đổi quà ngay dưới dòng báo hạn. Chỗ dùng: trang Điểm Xanh
  // (Mini `pages/loyalty.tsx`, web `tai-khoan/diem-xanh/page.tsx`) qua `expiringRedeemCta` của loyalty-page.ts.
  'loyalty.expiringCta': 'Đổi điểm ngay trước khi hết hạn →',
  'loyalty.expiringRedeemable': 'Điểm sắp hết hạn là điểm thường. Hiện bạn đổi quà được {n} điểm',
  // Thẻ thành viên số (sheet mã QR): mã thành viên không đổi theo thời gian nên ảnh chụp màn hình quét được khi máy mất mạng ở quầy.
  'loyalty.cardOfflineHint': 'Mất mạng ở quầy? Chụp sẵn thẻ này, mã không đổi nên vẫn quét được.',
  // Đánh giá có nguồn sàn TMĐT & dải ảnh từ khách đã mua (W85).
  'review.galleryTitle': 'Ảnh thực tế từ khách mua',
  'review.galleryOpenAria': 'Xem ảnh đánh giá của {author}',
  'review.filterMarketplace': 'Từ sàn TMĐT',
  'review.sourceShop': 'Đánh giá từ {platform} chính hãng · {shop}',
  'review.sourceGeneric': 'Đánh giá từ {platform} chính hãng',
  'review.variantLabel': 'Phân loại: {variant}',
  // Mua nhiều giảm sâu: bậc giảm theo số lượng ở PDP, giỏ và thanh toán (W85).
  'qtyTier.title': 'Mua nhiều giảm sâu',
  'qtyTier.pill': 'Từ {n} giảm {pct}%',
  'qtyTier.pillAria': 'Chọn số lượng {n} để giảm {pct}%',
  'qtyTier.activeSave': 'Đang giảm {pct}% · Tiết kiệm {save}',
  'qtyTier.cartNudge': 'Thêm {n} giảm {pct}%',
  'qtyTier.cartUpgrade': 'Đã giảm {pct}% · Thêm {n} giảm {next}%',
  'qtyTier.cartApplied': 'Đã giảm {pct}% mua nhiều',
  'qtyTier.cartNudgeAria': 'Tăng số lượng lên {n} để giảm {pct}%',
  'qtyTier.rowLabel': 'Mua nhiều giảm sâu',
};

/** Thuật ngữ không được xuất hiện trong chữ hiển thị cho khách; `use` là chữ thay thế. Bảng gốc: ux-copy mục D2 và thiết kế §4 Q5. */
export const FORBIDDEN_TERMS: readonly { pattern: RegExp; use: string }[] = [
  // "nhãn" đứng một mình chỉ hợp lệ khi là nhãn dán/tem trên kiện hàng ("trên nhãn", "nhãn dán", "tem nhãn", "quét nhãn", "nhãn vận đơn", "hoa nhãn", "quả nhãn") hoặc "nhãn hiệu/nhãn mác" của văn bản pháp lý; còn lại nghĩa thương hiệu.
  {
    pattern:
      /Nhãn hàng|theo dõi nhãn|nhãn này|Cùng nhà|(?<!(?<![\p{L}])(?:tem|trên|dán|long|quét|in|hoa|quả|trái|kỹ) )\bnhãn\b(?! (?:dán|hiệu|mác|lồng|sấy|vận|sản phẩm|giao hàng))/iu,
    use: 'Thương hiệu',
  },
  { pattern: /\bTop\b/, use: 'Bán chạy nhất' },
  { pattern: /Freeship/i, use: 'Miễn phí giao hàng' },
  { pattern: /voucher/i, use: 'Mã giảm giá' },
  { pattern: /mã giảm(?! giá)/i, use: 'Mã giảm giá' },
  { pattern: /Flash sale/i, use: 'Giờ vàng' },
  { pattern: /giờ vàng/, use: 'Giờ vàng (hoa chữ G)' },
  { pattern: /\bHSD\b/, use: 'Hạn dùng hoặc Dùng đến' },
  // Ngoại lệ duy nhất: mẫu `Chỉ còn {n} sản phẩm` (khoá stock.few của `stockText`, tồn 1–20); chữ đã điền số ở mã chạy thật vẫn bị bắt. "Chỉ còn n suất" (Giờ vàng) và mọi chỗ khác vẫn cấm.
  { pattern: /Chỉ còn(?! \{n\} sản phẩm)/i, use: 'Còn {n} sản phẩm' },
  { pattern: /Vui lòng|chúng tôi/i, use: 'Bạn hoặc Tubu' },
  { pattern: /cửa hàng/i, use: 'Gian hàng' },
  { pattern: /\.{3}/, use: '… (một ký tự)' },
  { pattern: /\b\d+h \d+m\b/, use: 'countdownText, ví dụ "2 giờ 05 phút"' },
  { pattern: /\bHOT\b|SỐC|Nhanh tay/i, use: 'bỏ chữ giục mua' },
];

/** Điền mẫu `SHOP_COPY[key]`. Khoá lạ hoặc thiếu biến thì ném lỗi: lỗi của người viết mã, bắt ở test chứ không để "{t}" tới tay khách. */
export function fillCopy(key: string, vars: Record<string, string | number> = {}): string {
  if (!Object.prototype.hasOwnProperty.call(SHOP_COPY, key))
    throw new Error(`shop-copy: không có khoá "${key}"`);
  return fillTemplate(SHOP_COPY[key]!, vars, key);
}
