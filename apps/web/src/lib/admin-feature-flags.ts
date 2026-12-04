/**
 * Cờ bật/tắt tính năng hiện ở thẻ "Bật/tắt tính năng" của tab Cấu hình. `fallback` trùng giá trị mặc định ở API
 * khi khoá chưa có dòng trong DB (API chỉ coi đúng boolean `true` là bật).
 */
export interface FeatureFlag {
  key: string;
  label: string;
  description: string;
  fallback: boolean;
  /** Hệ quả khi BẬT, hiện trong hộp xác nhận. */
  onWarning?: string;
  /** Hệ quả khi TẮT. Không có thì dùng câu chung "ngừng với khách ngay". */
  offWarning?: string;
  /** Cờ có điều kiện bật riêng ở một mục khác: thẻ chỉ hiện trạng thái và dẫn tới mục đó, không có công tắc. */
  manageIn?: { tab: 'supportChat'; label: string };
}

export const DEFAULT_OFF_WARNING = 'Tính năng ngừng với khách ngay. Dữ liệu đã có được giữ nguyên.';

export const FEATURE_FLAGS: FeatureFlag[] = [
  {
    key: 'loyalty.marketplace_claim_enabled',
    label: 'Khách nhập mã đơn sàn để nhận điểm',
    description: 'Khách gửi mã vận đơn của đơn mua trên Shopee, TikTok Shop... để nhận Điểm Xanh. Nên bật thêm "Tra đơn trên Pancake" để hệ thống tự tìm đơn. Duyệt ở mục Tích điểm đơn sàn.',
    fallback: false,
    onWarning: 'Khách bắt đầu gửi được mã đơn. Điểm chỉ cộng sau khi đơn giao thành công và qua số ngày đối soát; đơn giá trị lớn chờ nhân viên duyệt. Chỉ bật khi Pancake đã gửi đơn về Tubu thành công.',
    offWarning: 'Khách không gửi được mã đơn mới. Các mã đã gửi và đang chờ cộng điểm sẽ đứng yên: chưa cộng, không bị mất, và chạy tiếp khi bạn bật lại. Dữ liệu đã có được giữ nguyên.',
  },
  {
    key: 'pancake.external_lookup_enabled',
    label: 'Tra đơn trên Pancake khi khách nhập mã',
    description: 'Khi mã khách nhập chưa có trong sổ, hệ thống hỏi Pancake để tìm đơn. Chỉ chạy khi đã cài khoá kết nối Pancake.',
    fallback: false,
    onWarning: 'Hệ thống bắt đầu hỏi Pancake mỗi khi khách nhập mã chưa có trong sổ. Chỉ bật khi đã thử và Pancake tìm được đơn theo mã vận đơn.',
  },
  {
    key: 'pancake.external_poll_enabled',
    label: 'Tự kéo đơn sàn từ Pancake định kỳ',
    description: 'Kéo bù các đơn sàn và đơn chat bị lỡ khi Pancake gửi báo. Chỉ chạy khi đã cài khoá kết nối Pancake.',
    fallback: false,
    onWarning: 'Hệ thống bắt đầu kéo đơn từ Pancake mỗi 10 phút. Điểm vẫn chỉ cộng sau khi đơn giao thành công và qua số ngày đối soát. Chỉ bật khi Pancake đã gửi đơn về Tubu thành công và bạn đã thử kéo thử thấy đúng đơn.',
  },
  {
    key: 'pancake.staff_note_enabled',
    label: 'Gửi ghi chú kho sang Pancake',
    description: 'Ghi chú nội bộ CSKH ghi ở chi tiết đơn được thêm vào ô ghi chú của đơn Pancake, dạng "Ghi chú kho: …", số điện thoại đã che. Chỉ chạy khi đã cài khoá kết nối Pancake.',
    fallback: false,
    onWarning: 'Từ lần lưu ghi chú tiếp theo, ghi chú nội bộ hiện trên đơn Pancake. Chỉ bật khi đã kiểm ô ghi chú của Pancake không in ra phiếu giao cho shipper hay khách.',
    offWarning: 'Ghi chú mới không lên Pancake nữa. Ghi chú đã gửi vẫn còn trên đơn Pancake tới lần cập nhật đơn sau.',
  },
  {
    key: 'loyalty.goodwill_oa_enabled',
    label: 'Báo khách qua Zalo OA khi tặng thiện chí',
    description: 'Khi bạn tặng Điểm Xanh hoặc tiền Ví thiện chí, khách nhận thêm tin Zalo OA nếu đã nhắn OA trong 48 giờ qua. Tin trong app luôn gửi.',
    fallback: true,
    offWarning: 'Từ lần tặng sau, khách chỉ nhận tin trong app, không nhận tin Zalo OA. Lần tặng đã gửi tin không đổi.',
  },
  {
    key: 'loyalty.chat_order_points_enabled',
    label: 'Tích điểm cho đơn chốt qua chat hoặc điện thoại',
    description: 'Đơn nhân viên chốt trên Pancake được cộng Điểm Xanh cho khách sau khi giao thành công. Cần có SĐT khách và mã vận đơn.',
    fallback: false,
    onWarning: 'Các đơn chốt qua chat bắt đầu được ghi nhận để tích điểm. Điểm chỉ cộng sau khi đơn giao thành công và qua số ngày đối soát. Chỉ bật khi Pancake đã gửi đơn về Tubu thành công và đã khai báo nguồn đơn chat.',
  },
  {
    key: 'loyalty.pos_credit_enabled',
    label: 'Tích điểm tại quầy',
    description: 'Nhân viên thu ngân cộng Điểm Xanh cho thành viên ở màn thu ngân. Hạn mức ngày chỉnh ở thẻ Tích điểm bên dưới.',
    fallback: false,
    onWarning: 'Thu ngân bắt đầu cộng điểm cho thành viên ngay.',
  },
  {
    key: 'subscriptions.box_enabled',
    label: 'Hộp định kỳ nhiều món',
    description: 'Khách gom nhiều món vào một hộp giao định kỳ: cùng lịch, cùng địa chỉ, cùng cách trả, một đơn mỗi kỳ và một phí giao. Tối đa 8 món, không giảm thêm ngoài bậc giảm hiện có. Chỉ hàng Tubu giao, hàng đối tác không vào hộp.',
    fallback: false,
    onWarning: 'Lúc 3 giờ sáng, hệ thống bắt đầu gom các hộp đến hạn thành một đơn mỗi hộp, và Ví Tubu bị trừ một lần cho cả hộp. Nên thử một chu kỳ với tài khoản thử trước.',
    offWarning: 'Không tạo được hộp mới. Hộp đã có không ra đơn kỳ nữa cho tới khi bật lại, các gói lẻ vẫn chạy bình thường.',
  },
  {
    key: 'waste.enabled',
    label: 'Đổi rác lấy quà',
    description: 'Khách tạo yêu cầu đổi rác, điểm nhận rác của đại lý hoạt động. Từng cách giao (mang tới điểm, gửi kho, thu kèm đơn) bật riêng ở Đổi rác và game, Đổi rác, Cấu hình chung.',
    fallback: false,
    onWarning: 'Mini App và web hiện chương trình cho khách.',
  },
  {
    key: 'chat.enabled',
    label: 'Cho khách chat với cửa hàng',
    description: 'Tin khách gửi được chuyển vào nhóm Zalo qua cầu nối. Chỉ bật được khi cầu nối đang kết nối và đã chọn nhóm nhận tin, nên công tắc nằm ở mục Chat CSKH.',
    fallback: false,
    manageIn: { tab: 'supportChat', label: 'Bật/tắt ở Chat CSKH' },
  },
  {
    key: 'storefront.require_approval',
    label: 'Bắt duyệt gian hàng CTV trước khi hiện',
    description: 'Bật: gian hàng CTV mới chỉ hiện với khách sau khi bạn duyệt ở mục Gian hàng. Tắt: hiện ngay khi CTV đăng, chỉ gian hàng đã duyệt mới có dấu tick xanh.',
    fallback: true,
    onWarning: 'Gian hàng CTV chưa được duyệt sẽ bị ẩn khỏi khách ngay, kể cả gian hàng đang hiện. Gian hàng hiện lại sau khi bạn duyệt ở mục Gian hàng.',
    offWarning: 'Mọi gian hàng CTV đã đăng mà chưa duyệt sẽ hiện công khai ngay, không cần bạn duyệt. Chỉ gian hàng đã duyệt mới có dấu tick xanh.',
  },
  {
    key: 'community.public_preview',
    label: 'Cho khách chưa đăng nhập xem thử Cộng đồng',
    description: 'Khách chưa đăng nhập thấy vài bài mới nhất do người dùng viết (tối đa 5 bài). Tắt: phải đăng nhập mới xem được.',
    fallback: true,
    offWarning: 'Khách chưa đăng nhập không còn thấy bài nào, phải đăng nhập mới xem được Cộng đồng.',
  },
  {
    key: 'web.guest_cart_enabled',
    label: 'Giỏ hàng cho khách chưa đăng nhập trên web',
    description: 'Khách chưa đăng nhập trên website thêm được món vào giỏ và xem giỏ (giá, tạm tính, Miễn phí giao hàng). Đặt hàng vẫn phải đăng nhập; đăng nhập xong các món tự chuyển vào giỏ tài khoản. Mini App không đổi.',
    fallback: false,
    onWarning: 'Khách chưa đăng nhập trên web bấm Thêm vào giỏ hay Mua ngay sẽ vào giỏ ngay, không bị đưa sang trang đăng nhập.',
    offWarning: 'Khách chưa đăng nhập bấm mua lại bị đưa sang trang đăng nhập như trước. Món khách đã chọn vẫn nằm trong trình duyệt của họ và hiện lại khi bạn bật lại.',
  },
  {
    key: 'web.guest_checkout_enabled',
    label: 'Cho khách chưa đăng nhập đặt hàng bằng số điện thoại trên web',
    description: 'Khách chưa đăng nhập trên website đặt hàng bằng họ tên, số điện thoại và địa chỉ (không cần Zalo) và theo dõi đơn bằng đường dẫn riêng; "Mua ngay" đi thẳng tới thanh toán. Không dùng mã giảm giá, Điểm Xanh hay giá Giờ vàng, không tích điểm. Cần bật cùng "Giỏ hàng cho khách chưa đăng nhập trên web". Mini App không đổi.',
    fallback: false,
    onWarning: 'Khách chưa đăng nhập trên web đặt được đơn ngay mà không cần tài khoản; nút Mua ngay đưa thẳng tới thanh toán. Đơn không tích Điểm Xanh và không dùng mã giảm giá.',
    offWarning: 'Khách chưa đăng nhập bấm đặt hàng bị mời đăng nhập như trước, nút Mua ngay dừng ở giỏ. Trang theo dõi và tra cứu đơn đặt không đăng nhập (/don) ngừng mở được với khách; đơn đã đặt vẫn nằm trong hệ thống, nhân viên xem như thường.',
  },
  {
    key: 'app.mobile_miniapp_redirect_enabled',
    label: 'Tự mở Mini App trên web điện thoại',
    description:
      'Khách mở tubutree.com bằng trình duyệt điện thoại được đưa sang đúng màn tương ứng trong Mini App trên Zalo. Không áp cho máy tính, máy dò của Google, trang đăng nhập, giỏ hàng, thanh toán, theo dõi đơn và link mời. Khách bấm "Ở lại web" (hoặc × trên dải mời) thì không bị chuyển trong 24 giờ. Trang sản phẩm vẫn tự mở nhưng không hiện dải mời.',
    fallback: false,
    onWarning: 'Khách mở tubutree.com trên điện thoại sẽ được chuyển sang Zalo 1 lần mỗi 24 giờ. Web nhận thay đổi trong tối đa 1 giờ.',
    offWarning: 'Web điện thoại không tự chuyển sang Zalo nữa, kể cả dải mời mở Zalo ở đầu trang. Web nhận thay đổi trong tối đa 1 giờ.',
  },
  {
    key: 'auth.zalo_link_public',
    label: 'Mời mọi khách Email xác minh bằng Zalo',
    description:
      'Khối Nhiệm vụ tuần và trang hồ sơ trên web mời khách đăng nhập bằng Email bấm "Xác minh bằng Zalo" để nhận quà và Điểm Xanh từ game. Khi tắt, Nhiệm vụ tuần ẩn ô "Chơi game xanh" với các khách đó, và trang hồ sơ chỉ hiện nút Zalo cho tài khoản thử nghiệm (auth.zalo_link_tester_ids). Chỉ bật khi Zalo đã duyệt đăng nhập Zalo trên web.',
    fallback: false,
    onWarning: 'Khách Email chưa xác minh thấy ô "Xác minh SĐT để nhận quà" ở Nhiệm vụ tuần và trang hồ sơ. Nếu Zalo chưa duyệt, khách bấm vào sẽ gặp câu "đang chờ Zalo duyệt". Web nhận thay đổi trong tối đa 1 giờ.',
    offWarning: 'Nhiệm vụ tuần ẩn ô "Chơi game xanh" với khách Email chưa xác minh. Trang hồ sơ chỉ hiện nút Zalo cho tài khoản thử nghiệm. Điểm Xanh không đổi. Web nhận thay đổi trong tối đa 1 giờ: trong lúc đó Nhiệm vụ tuần có thể còn trỏ tới trang hồ sơ đã ẩn nút.',
  },
  {
    key: 'auth.login_zalo_first',
    label: 'Trang đăng nhập web: Zalo lên đầu',
    description:
      'Trang /dang-nhap xếp nút Zalo (nút chính) lên đầu, rồi Google, còn Email thu gọn thành liên kết "Dùng email". Khi tắt, Email vẫn là nút chính như cũ. Dù bật, nếu Zalo chưa sẵn sàng (Zalo chưa duyệt, đang báo -14029) thì trang vẫn giữ thứ tự cũ với Email đứng đầu. Chỉ bật khi Zalo đã duyệt đăng nhập Zalo trên web.',
    fallback: false,
    onWarning: 'Khách mở /dang-nhap thấy Zalo là nút chính, Email chỉ còn là liên kết "Dùng email". Nếu Zalo chưa duyệt, khách ngoài danh sách thử bấm Zalo sẽ gặp câu "đang chờ Zalo duyệt". Web nhận thay đổi trong tối đa 1 giờ.',
    offWarning: 'Trang /dang-nhap quay về thứ tự cũ: Email là nút chính, Zalo và Google bên dưới. Web nhận thay đổi trong tối đa 1 giờ.',
  },
  {
    key: 'perf.rum_enabled',
    label: 'Đo tốc độ trên máy khách',
    description: 'Mini App và web gửi số đo tốc độ của từng lượt xem trang (thời gian hiện nội dung chính, độ nhảy bố cục, độ trễ khi bấm; Mini App thêm thời gian tới màn đầu bấm được), mỗi lượt một gói, theo tỉ lệ ở "perf.rum_sample_pct". Chỉ ghi mẫu trang và cỡ màn hình, không ghi đường dẫn thật hay mã khách. Kết quả ở thẻ Tốc độ trên máy khách (tab Vận hành).',
    fallback: false,
    onWarning: 'Máy khách bắt đầu gửi số đo. Web nhận cờ mới chậm tối đa khoảng 1 giờ (bộ nhớ đệm cấu hình của trang); Mini App nhận ở lần mở Trang chủ kế tiếp.',
    offWarning: 'Máy khách ngừng gửi và máy chủ bỏ mọi số đo đến sau đó. Số đo đã ghi được giữ 90 ngày rồi tự xoá.',
  },
  {
    key: 'catalog.pdp_compare_enabled',
    label: 'Bảng "So với món tương tự" trên trang sản phẩm',
    description: 'Trang sản phẩm (Mini App và web) hiện bảng so tối đa 2 món cùng phân khúc và cùng loại hàng theo tên, còn hàng: giá, dung tích, giá trên 100ml hoặc 100g và thành phần chính. Không có món nào để so thì bảng tự ẩn.',
    fallback: false,
    onWarning: 'Khách thấy bảng so sánh trên trang sản phẩm có món để so. Món được chọn và giá trên 100ml/100g tính tự động từ tên sản phẩm và tên phân loại; số liệu cập nhật chậm tối đa khoảng 15 phút.',
    offWarning: 'Bảng so sánh biến mất khỏi trang sản phẩm trong vòng khoảng 10 phút. Không dữ liệu nào bị xoá.',
  },
  {
    key: 'miniapp.hide_restricted_products',
    label: 'Ẩn mỹ phẩm và thực phẩm bảo vệ sức khoẻ trên Mini App',
    description: 'Mini App không hiện sản phẩm thuộc nhóm Zalo đòi hồ sơ riêng: danh mục Mỹ phẩm thiên nhiên, Chăm sóc cá nhân, các thương hiệu Hector, Pơ Lang, Visante, Anbinest, dầu gội Fuselab, nước rửa tay và đồ tắm, xịt tràm cho bé. Web vẫn bán đủ. Tắt khi Zalo đã duyệt hồ sơ các sản phẩm này.',
    fallback: true,
    onWarning: 'Mini App ẩn nhóm hàng này ở mọi nơi khách xem: Trang chủ, danh mục, tìm kiếm, combo, Giờ vàng, trang sản phẩm. Đơn và giỏ đã có không đổi. Có hiệu lực trong khoảng 1 phút.',
    offWarning: 'Mini App hiện lại mỹ phẩm và thực phẩm bảo vệ sức khoẻ. Chỉ tắt khi Zalo đã duyệt hồ sơ các sản phẩm này, nếu không bản Mini App kế tiếp có thể bị trả lại.',
  },
  {
    key: 'catalog.unit_price_enabled',
    label: 'Giá theo đơn vị và cỡ lợi hơn trên trang sản phẩm',
    description: 'Trang sản phẩm (Mini App và web) ghi giá theo 100ml, 100g hay theo món dưới giá và trong chip từng cỡ; cỡ còn hàng rẻ nhất (rẻ hơn cỡ đang chọn từ 5%) có nhãn "Lợi hơn X% mỗi 100ml". Lượng đọc từ tên phân loại; sản phẩm có một phân loại không đọc chắc thì không hiện gì.',
    fallback: false,
    onWarning: 'Khách thấy giá theo đơn vị trên trang sản phẩm. Lượng tính tự động từ tên phân loại (tên phân loại không ghi lượng thì lấy ở tên sản phẩm, chỉ khi các phân loại cùng giá), nên đổi tên phân loại khác giá (ví dụ "500ml" thành "Chai lớn") làm dòng này biến mất ở sản phẩm đó.',
    offWarning: 'Giá theo đơn vị và nhãn "Lợi hơn" biến mất khỏi trang sản phẩm trong vòng khoảng 5 phút. Không dữ liệu nào bị xoá.',
  },
  {
    key: 'shipping.pdp_eta_enabled',
    label: 'Ngày nhận dự kiến và phần còn thiếu để Miễn phí giao hàng trên trang sản phẩm',
    description: 'Dòng Vận chuyển ở trang sản phẩm (Mini App và web) ghi "Dự kiến nhận T6 20/11 – T3 24/11 · Đặt trước 15:00 giao sớm hơn" theo lịch kho (chỉ hàng kho Tubu còn hàng), thanh toán tính ngày theo cùng lịch và tỉnh của địa chỉ (TP.HCM hay tỉnh khác), và câu "Món này + … là miễn phí giao" theo giỏ của khách cộng món đang xem.',
    fallback: false,
    onWarning: 'Ngày tính theo "shipping.warehouse_schedule": cắt đơn 15:00 Thứ 2 – Thứ 7, nghỉ Chủ nhật và ngày lễ trong danh sách, TP.HCM 1–2 và tỉnh khác 2–4 ngày làm việc. Thêm ngày nghỉ lễ vào khoá đó trước dịp lễ. Chi tiết đơn vẫn dùng "shipping.eta_min_days" và "shipping.eta_max_days".',
    offWarning: 'Dòng Vận chuyển về lại câu Miễn phí giao hàng cố định như trước (trong vòng khoảng 5 phút). Không dữ liệu nào bị xoá.',
  },
  {
    key: 'notify.short_order_links',
    label: 'Link xem đơn rút gọn trong tin Zalo và email',
    description: 'Đơn của khách có tài khoản: tin Zalo và email gửi link ngắn tubutree.com/d/<mã đơn> thay cho link dài; bấm vào vẫn tới đúng trang đơn (cần đăng nhập đúng chủ đơn). Khách vãng lai không đổi.',
    fallback: false,
    onWarning: 'Tin và email gửi từ bây giờ dùng link ngắn. Tin đã gửi trước đó vẫn mở được bằng link dài. Kiểm một đơn thử: mở link /d/<mã> phải về đúng trang đơn.',
    offWarning: 'Tin và email gửi từ bây giờ lại dùng link dài. Link ngắn đã gửi vẫn mở được.',
    key: 'web.client_error_report_enabled',
    label: 'Web báo lỗi màn lỗi về thống kê',
    description: 'Khi khách gặp màn "Có chút trục trặc" hay "Chưa tải được trang này", web gửi một sự kiện thống kê (loại lỗi, mã băm của câu lỗi, trang đã bỏ mã đơn/đường dẫn riêng) để đếm lỗi theo trang. Sự kiện gắn với phiên trình duyệt và, nếu khách đã đăng nhập, với tài khoản đó (như mọi sự kiện web khác). Không gửi câu lỗi gốc, SĐT, email hay phần sau dấu ?. Tối đa 3 lần mỗi phiên. Loại lỗi tải trang (chunk) thường đếm thiếu vì chính việc báo lỗi cũng cần tải trang.',
    fallback: false,
    onWarning: 'Web bắt đầu gửi sự kiện client_error khi khách gặp màn lỗi. Khách bật Do Not Track thì không gửi. Xem số lỗi ở báo cáo sự kiện.',
    offWarning: 'Web ngừng gửi sự kiện client_error. Lỗi vẫn được ghi ở hệ thống giám sát lỗi như trước.',
  },
  {
    key: 'mss.payment_rescue_cancel_enabled',
    label: 'Huỷ đơn chuyển khoản khi MSS báo quá hạn',
    description: 'MSS nhắc khách chuyển khoản và báo Tubu khi đơn quá hạn. Bật thì Tubu huỷ ngay đơn chuyển khoản còn chờ tiền, chưa có khoản nào về và đã qua hạn thanh toán ghi cho khách (mặc định 24 giờ): hoàn kho, mã giảm giá, Điểm Xanh và báo khách một lần như cron tự huỷ.',
    fallback: false,
    onWarning: 'Tin của MSS không huỷ đơn đã trả, đã xác nhận, COD hay chưa tới hạn. Đơn khách chuyển một phần thì tin này bỏ qua, nhưng cron tự huỷ vẫn huỷ ở hạn và ghi hoàn số đã nhận như trước. MSS chỉ gửi tin khi bên MSS đã bật nhắc chuyển khoản.',
    offWarning: 'Tubu bỏ qua tin quá hạn của MSS; cron tự huỷ vẫn huỷ đơn quá hạn mỗi 10 phút như trước.',
  },
  {
    key: 'orders.timeline_v2_enabled',
    label: 'Một dòng thời gian ở chi tiết đơn',
    description: 'Chi tiết đơn (Mini App và web) gộp thanh tiến trình và khối hành trình thành một: 4 bước kèm giờ, ngày giao dự kiến, mốc hãng vận chuyển gập dưới "Đang giao hàng", dòng "Đã báo qua Zalo" khi tin hành trình đã tới khách.',
    fallback: false,
    onWarning: 'Khách mở chi tiết đơn chỉ còn một dòng thời gian. Đơn đang giao quá số giờ ở "orders.tracking_stale_hours" mà hãng không có mốc mới thì ghi "Đang chờ hãng vận chuyển cập nhật".',
    offWarning: 'Chi tiết đơn về lại hai khối cũ (thanh tiến trình và hành trình 5 bước). Không dữ liệu nào bị xoá.',
  },
  {
    key: 'referral.share_card_enabled',
    label: 'Trang đích link "Mời bạn sống xanh"',
    description: 'Link mời trong khối "Mời bạn sống xanh" trỏ tubutree.com/moi/<mã>: lời chào chung, quà cho bạn mới, ảnh xem trước riêng, nút "Bắt đầu mua sắm". Khối mời hiện thêm tiến độ: số bạn đã nhận mã, đã mua đơn đầu, đã đủ điều kiện. Không đổi thưởng.',
    fallback: false,
    onWarning: 'Link mời mới khách chép hay chia sẻ từ lúc này trỏ trang đích. Link cũ (/?ref=) vẫn chạy.',
    offWarning: 'Trang đích /moi/<mã> trả "Không tìm thấy", khối mời về lại link cũ. Link trang đích đã gửi đi sẽ không mở được tới khi bật lại.',
  },
  {
    key: 'catalog.restock_alert_enabled',
    label: 'Nút "Báo tôi khi có hàng" trên trang sản phẩm',
    description: 'Biến thể hết hàng: nút chính đổi từ "Tạm hết hàng" thành "Báo tôi khi có hàng". Hàng về thì mỗi khách đã bấm nhận đúng một tin, tối đa 100 tin mỗi phút.',
    fallback: false,
    onWarning: 'Khách thấy nút "Báo tôi khi có hàng" ở mọi biến thể hết hàng, trên Mini App và web. Hàng về là tin được gửi.',
    offWarning: 'Nút về lại "Tạm hết hàng" màu xám và không gửi tin hàng về nữa. Đăng ký khách đã bấm vẫn được giữ, bật lại thì gửi tiếp.',
  },
  {
    key: 'config.cross_process_invalidate_enabled',
    label: 'Đổi cấu hình có hiệu lực ngay ở mọi máy chủ API',
    description: 'Khi chạy nhiều máy chủ API, mỗi máy giữ bản cấu hình tối đa 60 giây. Bật thì mỗi lần lưu cấu hình (kể cả tắt khẩn một tính năng) báo qua Redis để mọi máy cập nhật ngay, thay vì chờ tới 60 giây. Chạy một máy thì không có khác biệt.',
    fallback: false,
    onWarning: 'Từ lần lưu cấu hình kế tiếp, các máy API khác cập nhật ngay. Cần Redis đang chạy; Redis lỗi thì quay về chờ tối đa 60 giây như cũ, không ảnh hưởng khách.',
    offWarning: 'Quay về cách cũ: máy API khác thấy thay đổi sau tối đa 60 giây.',
  },
  {
    key: 'admin.campaign_alert_enabled',
    label: 'Cảnh báo tự động 12.12 cho admin',
    description: 'Mỗi 5 phút hệ thống đo đơn thanh toán cổng lỗi (15 phút), lỗi máy chủ (5 phút) và đơn 15 phút so với cùng giờ hôm qua. Vượt ngưỡng thì admin nhận một thông báo trong app, mỗi loại tối đa 30 phút một tin. Không gửi khách. Ngưỡng chỉnh ở tab Cấu hình (admin.campaign_alert_*).',
    fallback: false,
    onWarning: 'Admin bắt đầu nhận thông báo cảnh báo trong app khi số liệu vượt ngưỡng. Đơn nền hôm qua thấp thì cảnh báo "đơn tụt" có thể nhiễu: xem ngưỡng trước ngày chạy.',
    offWarning: 'Ngừng đo và ngừng báo. Trang Theo dõi 12.12 vẫn xem được như thường.',
  },
  {
    key: 'catalog.qa_enabled',
    label: 'Khối "Hỏi đáp" trên trang sản phẩm',
    description: 'Trang sản phẩm hiện tối đa 3 câu hỏi cộng đồng đã gắn món và đã có người trả lời, kèm nút "Đặt câu hỏi" mở khung soạn bài đã chọn sẵn món. Câu hỏi chờ duyệt hay chưa có trả lời không hiện.',
    fallback: false,
    onWarning: 'Khách thấy khối Hỏi đáp ở trang sản phẩm (Mini App và web) khi món có câu hỏi đã trả lời, và nút Đặt câu hỏi. Có người trực trả lời trong mục Cộng đồng trước khi bật. Câu trả lời của nhân viên hiện nhãn Chuyên gia Tubu.',
    offWarning: 'Khối Hỏi đáp và nút Đặt câu hỏi biến khỏi trang sản phẩm. Câu hỏi đã đăng vẫn nằm trong Cộng đồng.',
  },
  {
    key: 'catalog.qa_customer_answers_enabled',
    label: 'Hỏi đáp: cho câu trả lời "hay nhất" của khách lên trang sản phẩm',
    description: 'Mặc định khối Hỏi đáp chỉ hiện câu trả lời của Admin và nhân viên nhóm CSKH, Marketing (nhãn Chuyên gia Tubu). Bật thì câu "hay nhất" của khách trong Cộng đồng cũng lên, không nhãn. Chỉ có tác dụng khi khối Hỏi đáp đang bật.',
    fallback: false,
    onWarning: 'Bình luận của khách không qua duyệt trước khi lên trang bán hàng, Mini App và web. Chỉ bật khi đã có người xem Cộng đồng đều đặn và gỡ nhanh câu sai.',
    offWarning: 'Trang sản phẩm chỉ còn câu trả lời của Chuyên gia Tubu. Câu của khách vẫn nằm trong Cộng đồng.',
  },
  {
    key: 'catalog.pancake_ignore_zero_stock',
    label: 'Giữ tồn Tubu khi Pancake báo 0',
    description: 'Pancake báo tồn 0 cho một phân loại mà Tubu còn hàng thì Tubu giữ nguyên số tồn đang có, chỉ ghi số 0 của Pancake để màn đối chiếu tồn thấy chỗ lệch. Áp cho đồng bộ 15 phút, nút đồng bộ ghi đè tồn kho, webhook tồn kho của Pancake và tồn MSS đẩy sang. Pancake báo số lớn hơn 0 thì Tubu lấy số đó trừ phần đơn app đang giữ như thường; đơn app vẫn trừ tồn Tubu.',
    fallback: false,
    onWarning: 'Chỉ bật khi kho Pancake chưa nhập đủ hàng mà hàng thật vẫn có ở kho. Khách đặt được tới hết số tồn Tubu đang ghi, kể cả khi Pancake báo hết: kiểm hàng thật trước khi bật. Đơn app đặt trong lúc Pancake báo 0 vẫn bị trừ khi Pancake báo lại số dương, nên tồn Tubu có thể thấp hơn hàng thật tới khi bấm đồng bộ ghi đè tồn kho. Áp từ lượt đồng bộ kế tiếp (tối đa khoảng 15 phút).',
    offWarning: 'Từ lượt đồng bộ kế tiếp, Pancake báo 0 là phân loại hết hàng trên Tubu như trước. Không dữ liệu nào bị xoá.',
  },
  {
    key: 'catalog.search_fuzzy_enabled',
    label: 'Ô tìm chịu gõ sai',
    description: 'Khách gõ sai chính tả hay gõ dính ("nuoc gait", "nuocgiat") vẫn ra hàng, kèm dòng "Đang hiện kết quả cho …". Từ đồng nghĩa ("nước rửa bát" ra "nước rửa chén") sửa ở /admin/tu-khoa-tim. Chỉ chạy khi tìm chính xác ra dưới 3 món.',
    fallback: false,
    onWarning: 'Từ khoá ra ít hàng sẽ có thêm món gần đúng. Kết quả cập nhật chậm tối đa khoảng 5 phút.',
    offWarning: 'Ô tìm về khớp chính xác như trước; từ đồng nghĩa không còn tác dụng. Không dữ liệu nào bị xoá.',
  },
  {
    key: 'catalog.search_popular_enabled',
    label: 'Hàng "Tìm phổ biến" ở ô tìm',
    description: 'Ô tìm trống (Mini App và web) hiện tối đa 8 cụm khách hay tìm trong 14 ngày (mỗi cụm từ 3 người trở lên, bỏ cụm có số điện thoại hay email). Chưa đủ 4 cụm thì bù bằng danh sách dự phòng ở /admin/tu-khoa-tim.',
    fallback: false,
    onWarning: 'Khách bấm vào ô tìm thấy một hàng chip từ khoá. Danh sách tính lại mỗi giờ.',
    offWarning: 'Hàng chip biến mất khỏi ô tìm trong vòng khoảng 1 giờ (bộ đệm). Không dữ liệu nào bị xoá.',
  },
  {
    key: 'remarketing.cart_abandon_enabled',
    label: 'Nhắc giỏ hàng bỏ dở',
    description:
      'Mỗi giờ hệ thống nhắc khách đã đăng nhập còn món trong giỏ sau remarketing.cart_abandon_min_hours giờ (mặc định 6) và không quá remarketing.cart_abandon_max_hours giờ (mặc định 72), mỗi lần bỏ dở một lần. Chỉ gửi cho khách còn bật "Khuyến mãi & mã giảm giá"; nhắc qua Zalo còn cần khách đã đồng ý nhận tin Zalo và cờ mss.cart_abandoned_zalo_enabled.',
    fallback: true,
    onWarning: 'Khách còn món trong giỏ nhận tin nhắc trong app (và Zalo nếu đủ điều kiện) theo khung giờ trên, từ lượt chạy kế tiếp (mỗi giờ).',
    offWarning: 'Ngừng mọi tin nhắc giỏ bỏ dở từ lượt chạy kế tiếp (tin trong app, ZNS và sự kiện nhắc Zalo qua MSS). Giỏ khách không bị đổi; bật lại thì giỏ còn trong khung giờ sẽ được nhắc.',
  },
  {
    key: 'notify.flash_starting_group_enabled',
    label: 'Gộp tin Giờ vàng đã bắt đầu theo khách',
    description:
      'Khách bấm "Nhắc tôi" trên nhiều món của cùng một khung Giờ vàng nhận MỘT tin "<món đầu> và N món khác" lúc khung mở, thay vì một tin cho mỗi món. Khách nhắc một món vẫn nhận tin y như cũ. Nội dung mẫu tin và mẫu Zalo không đổi.',
    fallback: false,
    onWarning: 'Từ khung Giờ vàng kế tiếp (cron mỗi phút), mỗi khách chỉ nhận một tin cho tất cả món đã nhắc trong khung đó.',
    offWarning: 'Mỗi món khách nhắc lại có một tin riêng lúc khung mở, như trước. Tin đã gửi giữ nguyên.',
  },
  {
    key: 'remarketing.cart_abandon_daily_cap_enabled',
    label: 'Giỏ bỏ dở: tối đa 1 tin mỗi 24 giờ',
    description:
      'Khách đã nhận tin nhắc giỏ trong 24 giờ qua thì chưa nhận thêm, kể cả khi vừa sửa giỏ. Giỏ chưa được nhắc vẫn đủ điều kiện và được nhắc ở lượt sau khi qua 24 giờ (nếu còn trong khung remarketing.cart_abandon_max_hours).',
    fallback: false,
    onWarning: 'Từ lượt chạy kế tiếp (mỗi giờ), mỗi khách tối đa một tin nhắc giỏ trong 24 giờ.',
    offWarning: 'Mỗi lần khách sửa giỏ rồi bỏ dở lại có thể nhận một tin mới (sau remarketing.cart_abandon_min_hours giờ), như trước.',
  },
  {
    key: 'remarketing.cart_abandon_low_stock_wording_enabled',
    label: 'Giỏ bỏ dở: chỉ nói "hết hàng" khi sắp hết',
    description:
      'Câu "Hoàn tất đơn ngay trước khi hết hàng nhé" chỉ có trong tin khi có món trong giỏ còn tồn từ remarketing.cart_abandon_low_stock_threshold trở xuống (mặc định 10). Chỉ có tác dụng khi mẫu tin CART_ABANDONED ở trang mẫu tin có biến {{urgency}}: mẫu hiện tại KHÔNG có sẵn, phải sửa mẫu, XOÁ câu cố định "Hoàn tất đơn ngay trước khi hết hàng nhé." và đặt {{urgency}} vào chỗ đó (để cả câu cố định lẫn biến thì giỏ sắp hết hàng nhận câu hai lần).',
    fallback: false,
    onWarning: 'Tin nhắc giỏ bỏ dở bỏ câu thúc giục khi các món còn nhiều hàng, nếu mẫu tin đã có {{urgency}}.',
    offWarning: 'Câu "trước khi hết hàng" luôn có trong tin, như trước.',
  },
  {
    key: 'reviews.green_corner_enabled',
    label: 'Góc Sống Xanh: đánh giá ảnh có duyệt',
    description:
      'Đánh giá có ảnh của khách chờ duyệt ở tab Đánh giá (chip "Chờ duyệt") rồi mới hiện. Duyệt xong khách được cộng reviews.photo_reward_points Điểm Xanh (mặc định 100), mỗi khách tối đa reviews.photo_reward_daily_cap đánh giá được cộng cho các đánh giá viết cùng ngày. Trang chủ hiện dải "Khách hàng sống xanh cùng Tubu Tree" khi có từ 3 đánh giá ảnh đã duyệt.',
    fallback: false,
    onWarning:
      'Chỉ bật khi Mini App bản có Góc Sống Xanh đã lên Zalo: bản cũ cho chọn 5 ảnh (máy chủ từ chối quá 3), báo đánh giá chờ duyệt là "đã ẩn" và vẫn hứa thưởng lúc gửi. Bảng thưởng cũ lúc gửi (5.000 / 10.000 / 15.000 điểm) ngừng hẳn. Đánh giá có ảnh mới chỉ hiện sau khi được duyệt; đánh giá chỉ chữ vẫn hiện ngay nhưng không còn được cộng điểm.',
    offWarning:
      'Đánh giá mới về lại bảng thưởng cũ lúc gửi và hiện ngay. Đánh giá đang chờ vẫn nằm ở chip "Chờ duyệt", duyệt vẫn cộng điểm như đã báo khách. Dải ở Trang chủ ẩn.',
  },
  {
    key: 'checkout.return_packaging_nudge_enabled',
    label: 'Gợi ý gửi lại bao bì từ đơn đã giao',
    description:
      'Thẻ "Đổi rác kèm đơn" ở thanh toán (Mini App và web) điền sẵn thùng carton và vỏ chai/hộp Tubu Tree của các đơn đã giao tới cùng địa chỉ trong 60 ngày. Đủ ngưỡng điểm thì một chạm là gửi kèm đơn, miễn phí giao kiện Tubu. Chi tiết đơn đã giao nêu đúng bao bì của đơn.',
    fallback: false,
    onWarning: 'Thẻ đổi rác ở thanh toán sẽ tải danh sách món ngay khi mở trang và có thể bật một chạm. Điểm Xanh vẫn chỉ cộng khi kho kiểm nhận.',
    offWarning: 'Thẻ đổi rác về lại như cũ: khách tự mở ngăn và chọn món. Phiếu đã gửi kèm đơn không bị ảnh hưởng.',
  },
  {
    key: 'commerce.freeship_booster_enabled',
    label: 'Dải "Thêm 1 món nhỏ để đủ Miễn phí giao hàng" ở giỏ',
    description: 'Giỏ hàng (Mini App và web) chưa đủ mức Miễn phí giao hàng: dải gợi ý chọn món Tubu giao còn hàng, chưa có trong giỏ, giá từ số còn thiếu tới số còn thiếu + 45.000đ, bán chạy 30 ngày trước. Mỗi món một chạm "+ Thêm", không rời giỏ.',
    fallback: false,
    onWarning: 'Dải gợi ý ở giỏ đổi tiêu đề và đổi món theo số tiền còn thiếu của từng giỏ. Danh sách món cập nhật chậm tối đa khoảng 30 giây.',
    offWarning: 'Dải gợi ý về lại món lấy từ kệ Bán chạy nhất như trước (trong vòng khoảng 5 phút). Không dữ liệu nào bị xoá.',
  },
  {
    key: 'checkout.gift_wrap_enabled',
    label: 'Gói quà + thiệp lời chúc ở thanh toán',
    description: 'Thanh toán (Mini App và web) có một ô "Gói quà + thiệp lời chúc": khách tick, gõ tối đa 200 ký tự lời chúc (hoặc để trống để gói quà không thiệp). Miễn phí, không đổi tổng tiền. Lựa chọn nằm ở dòng đầu ghi chú đơn và in kèm phiếu soạn hàng.',
    fallback: false,
    onWarning: 'Khách thấy ô gói quà ở thanh toán và kho phải gói quà + viết thiệp theo dòng "Gói quà" trên phiếu soạn hàng. Miễn phí nên cần đủ người và vật liệu gói trước khi bật.',
    offWarning: 'Ô gói quà ẩn khỏi thanh toán. Đơn đã đặt kèm gói quà vẫn giữ dòng "Gói quà" trong ghi chú để kho gói.',
  },
  {
    key: 'reviews.image_shrink_enabled',
    label: 'Mini App nén ảnh đánh giá tới dưới trần của máy chủ',
    description: 'Khi Mini App phải lưu ảnh đánh giá dạng nhúng (xin chữ ký lỗi hay chưa cấu hình Cloudinary), ảnh nhiều chi tiết được nén thêm vài bậc tới dưới 690.000 ký tự thay vì bị máy chủ từ chối lúc gửi ("Ảnh đánh giá phải là ảnh đã tải lên từ ứng dụng"). Ảnh đã tải lên Cloudinary không đổi. Chỉ có tác dụng khi bản Mini có mã này (cần dựng ZMP mới).',
    fallback: false,
    onWarning: 'Ảnh dự phòng của đánh giá trên Mini App có thể nhỏ và mờ hơn một chút khi ảnh gốc rất nhiều chi tiết. Cần bản Mini mới đã duyệt.',
    offWarning: 'Mini App giữ cách nén cũ: ảnh quá nặng có thể bị máy chủ từ chối lúc gửi đánh giá.',
  },
  {
    key: 'reviews.reminder_card_enabled',
    label: 'Thẻ nhắc "Đánh giá món đã mua" trong hộp thông báo',
    description: 'Hộp thông báo (Mini App và web) hiện một thẻ ở đầu danh sách khi có đơn đã giao đủ 3 ngày (không quá 14 ngày) mà khách còn món chưa đánh giá: nêu tối đa 3 món, chạm một món là mở đúng form đánh giá của món đó. Chỉ tính tại chỗ khi khách mở hộp thông báo, KHÔNG gửi Zalo, email hay SMS.',
    fallback: false,
    onWarning: 'Khách có đơn đã giao đủ 3 ngày sẽ thấy thẻ nhắc đánh giá ở hộp thông báo. Không có tin nào gửi ra ngoài app.',
    offWarning: 'Thẻ nhắc biến mất khỏi hộp thông báo. Tin mời đánh giá gửi theo giờ (REVIEW_REQUEST) không bị ảnh hưởng.',
  },
  {
    key: 'wishlist.saved_price_enabled',
    label: 'Nhãn "Giảm … từ khi bạn lưu" ở tab Yêu thích',
    description: 'Tab Yêu thích (Mini App và web) hiện dòng "Giảm X% từ khi bạn lưu" dưới giá món khi giá đang bán thấp hơn giá lúc khách bấm lưu từ 3% trở lên. Chỉ tính cho món lưu SAU khi tính năng này lên (món lưu trước đó không có giá lúc lưu nên không có nhãn). Không gửi tin nào ra ngoài app.',
    fallback: false,
    onWarning: 'Khách có món yêu thích đã giảm từ 3% so với lúc lưu sẽ thấy nhãn dưới giá. Món lưu trước đây không có nhãn.',
    offWarning: 'Nhãn biến mất khỏi tab Yêu thích. Giá lúc lưu vẫn được ghi sẵn cho khách lưu món mới.',
  },
  {
    key: 'reviews.helpful_enabled',
    label: 'Nút "Hữu ích" ở từng đánh giá',
    description:
      'Khách đã đăng nhập bấm "Hữu ích" ở đánh giá của người khác (mỗi người một lượt, bấm lại là bỏ; không tự bấm đánh giá của mình). Hiện số lượt và thêm mục "Hữu ích nhất" vào ô Sắp xếp. Không thưởng điểm, không đổi số sao hay điểm trung bình.',
    fallback: false,
    onWarning: 'Web và Mini App hiện nút "Hữu ích" và mục sắp xếp "Hữu ích nhất". Bản app cũ không có nút nhưng vẫn chạy bình thường.',
    offWarning: 'Nút và số lượt biến mất; thứ tự "Hữu ích nhất" quay về "Mới nhất". Lượt đã bấm vẫn được giữ.',
  },
  {
    key: 'legal.bct_badge_image_enabled',
    label: 'Ảnh huy hiệu Bộ Công Thương',
    description:
      'Hiện ảnh huy hiệu cạnh chữ "Đã thông báo" ở chân trang, trang Về Tubu Tree và Mini App. Chỉ hiện khi "company.bct_notice_url" là link xác nhận (trang chi tiết website trên online.gov.vn) và đã điền địa chỉ ảnh ở "company.bct_badge_image_url".',
    fallback: false,
    onWarning: 'Khách thấy ảnh huy hiệu; ảnh sai hoặc không phải của Bộ thì ảnh hưởng uy tín pháp lý. Kiểm link và ảnh trước khi bật.',
    offWarning: 'Ảnh biến mất; chữ huy hiệu vẫn hiện như cũ.',
  },
  {
    key: 'reviews.shop_reply_enabled',
    label: 'Trả lời của shop dưới đánh giá',
    description:
      'Quản trị viên trả lời công khai đánh giá khách viết trong app (tab Đánh giá, nút "Trả lời"), hiện dưới đánh giá với tên "Tubu Tree". Mỗi đánh giá một câu trả lời, tối đa 1.000 ký tự, không đường dẫn. Khách nhận MỘT tin trong app ở lần trả lời đầu, không Zalo/email. Cần chạy seed-reference (dep2) để có mẫu tin REVIEW_SHOP_REPLY.',
    fallback: false,
    onWarning: 'Câu trả lời đã lưu hiện công khai dưới đánh giá và quản trị viên trả lời được. Không có tin nào gửi ra ngoài app.',
    offWarning: 'Câu trả lời ẩn khỏi trang sản phẩm và không trả lời thêm được; chữ đã viết vẫn được giữ.',
  },
  {
    key: 'reviews.upload_signed_enabled',
    label: 'Tải ảnh/video đánh giá có chữ ký theo khách',
    description:
      'Máy chủ cấp chữ ký riêng cho từng khách khi tải ảnh/video đánh giá lên Cloudinary; tên tệp mang dấu chủ sở hữu của khách. Cần đặt đủ khoá Cloudinary + REVIEW_UPLOAD_SECRET ở API, thiếu thì cờ không có tác dụng và app tải như cũ. Bản app cũ vẫn tải như cũ, không lỗi.',
    fallback: false,
    onWarning: 'Bản web/Mini App mới sẽ xin chữ ký trước khi tải ảnh/video đánh giá. Chưa chặn gì: ảnh tải kiểu cũ vẫn nhận cho tới khi bật "Chỉ nhận ảnh/video do chính khách tải".',
    offWarning: 'App quay về tải bằng preset không ký như cũ. Ảnh/video đã tải ký rồi vẫn hợp lệ.',
  },
  {
    key: 'reviews.upload_signed_required',
    label: 'Chỉ nhận ảnh/video đánh giá do chính khách tải lên',
    description:
      'Máy chủ từ chối ảnh/video Cloudinary đính vào đánh giá nếu không do chính khách đó tải bằng chữ ký của họ (chặn dán ảnh của người khác). Ảnh/video đã có sẵn trong đánh giá đang sửa được giữ. Chỉ có tác dụng khi đủ khoá ở API.',
    fallback: false,
    onWarning:
      'CHỈ BẬT khi bản Mini App có chữ ký đã được Zalo duyệt và phần lớn khách đã cập nhật, và cờ "Tải ảnh/video đánh giá có chữ ký" đã bật. Bản Mini cũ (tải không ký) sẽ bị từ chối ảnh/video khi gửi đánh giá (ảnh nén gửi kèm vẫn nhận).',
    offWarning: 'Máy chủ nhận lại mọi ảnh/video đã tải lên Cloudinary của Tubu như trước.',
  },
  {
    key: 'admin.review_funnel_enabled',
    label: 'Phễu đánh giá cho admin (tab Đánh giá)',
    description: 'Hiện ở đầu tab Đánh giá của quản trị một thẻ chỉ đọc: theo tuần giao, bao nhiêu đơn đã giao → đã nhận tin mời đánh giá → đã có đánh giá trong app → có ảnh hoặc video, và danh sách món bán nhiều mà ít đơn được đánh giá để ưu tiên nhắc. Chỉ đếm, không có tên hay số điện thoại khách. Khách không thấy gì.',
    fallback: false,
    onWarning: 'Thẻ phễu đánh giá hiện cho admin và nhân viên Marketing. Mỗi lần mở chạy hai truy vấn đếm trên đơn đã giao trong 8 tuần gần nhất.',
    offWarning: 'Thẻ phễu đánh giá ẩn. Không ảnh hưởng khách hay tin mời đánh giá.',
  },
  {
    key: 'reviews.shop_reply_bulk_enabled',
    label: 'Trả lời đánh giá hàng loạt',
    description:
      'Ở tab Đánh giá, khi lọc "Chưa trả lời", quản trị viên tích chọn tối đa 20 đánh giá rồi đăng MỘT câu trả lời chung cho tất cả. Chỉ điền chỗ còn trống: đánh giá đã có câu trả lời, đã ẩn hoặc của sàn thì bỏ qua, không ghi đè. Khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin, như trả lời lẻ). Cần bật cả cờ "Trả lời của shop dưới đánh giá".',
    fallback: false,
    onWarning: 'Tab Đánh giá hiện ô chọn và nút "Trả lời đã chọn" khi lọc "Chưa trả lời". Mỗi đánh giá được trả lời gửi một thông báo trong app cho khách.',
    offWarning: 'Ô chọn và nút trả lời hàng loạt biến mất; trả lời từng đánh giá vẫn dùng được. Câu đã đăng vẫn giữ nguyên.',
  },
  {
    key: 'admin.campaign_watch_enabled',
    label: 'Trang "Theo dõi 12.12" cho admin',
    description: 'Mở trang quản trị /admin/theo-doi-1212 (chỉ đọc, chỉ ADMIN): đơn theo giờ hôm nay, tỉ lệ thanh toán cổng lỗi, món bán nhiều, hàng sắp hết, lỗi báo từ khách 5 phút gần nhất. Tự làm mới mỗi 60 giây. Không ghi gì vào dữ liệu.',
    fallback: false,
    onWarning: 'Trang Theo dõi 12.12 mở cho admin. Mỗi lần làm mới chạy khoảng 10 truy vấn đọc trên đơn hôm nay: mở một tab là đủ, đừng mở nhiều tab trong giờ cao điểm.',
    offWarning: 'Trang Theo dõi 12.12 báo "chưa bật". Không ảnh hưởng khách hay thẻ Vận hành 12.12.',
  },
  {
    key: 'admin.orders_flash_filter_enabled',
    label: 'Bộ lọc "Chỉ đơn Giờ vàng" ở tab Đơn hàng',
    description: 'Tab Đơn hàng có thêm ô lọc "Chỉ đơn Giờ vàng (số đơn)": hiện các đơn có ít nhất một món mua theo suất Giờ vàng, dùng chung với lọc ngày/giờ, trạng thái và "Cũ nhất trước". Chỉ đọc, không đổi đơn nào, cũng áp cho file Xuất CSV khi đang lọc.',
    fallback: false,
    onWarning: 'Nhân viên kho/CSKH/kế toán thấy ô lọc "Chỉ đơn Giờ vàng" và số đơn ở tab Đơn hàng. Mỗi lần mở tab chạy thêm một câu đếm đơn có món Giờ vàng.',
    offWarning: 'Ô lọc biến mất. Danh sách đơn như cũ; địa chỉ có sẵn `flash=only` bị bỏ qua.',
  },
  {
    key: 'cart.waiting_card_enabled',
    label: 'Thẻ "Giỏ hàng đang chờ bạn" trong hộp thông báo',
    description: 'Hộp thông báo (Mini App và web) hiện một thẻ ở đầu danh sách khi giỏ của khách còn món, không đổi từ 2 giờ và chưa quá 14 ngày: nêu số món, tên vài món và nút "Xem giỏ". Giỏ lưu theo tài khoản nên món thêm ở web hay Mini App đều hiện. Chỉ tính tại chỗ khi khách mở hộp thông báo, KHÔNG gửi Zalo, email hay SMS (tin nhắc ngoài app là việc của cờ remarketing).',
    fallback: false,
    onWarning: 'Khách có giỏ bỏ quên từ 2 giờ sẽ thấy thẻ nhắc ở hộp thông báo. Không có tin nào gửi ra ngoài app.',
    offWarning: 'Thẻ nhắc biến mất khỏi hộp thông báo. Tin nhắc giỏ bỏ quên gửi ra ngoài (remarketing) không bị ảnh hưởng.',
  },
  {
    key: 'coupons.claim_expiry_notice_enabled',
    label: 'Nhắc mã đã lưu sắp hết hạn (trong app)',
    description: 'Mỗi ngày lúc 9 giờ 30, khách đã đăng nhập có mã ẩn đã nhận vào ví (thẻ in, link, gõ mã) hết hạn trong 48 giờ tới mà chưa dùng sẽ thấy một tin "Voucher … sắp hết hạn" trong hộp thông báo, đúng một tin cho mỗi mã. Mã đã tắt, hết lượt dùng chung hoặc khách đã dùng thì không nhắc. KHÔNG gửi Zalo, email hay SMS; khách tắt nhóm tin khuyến mãi thì không nhận.',
    fallback: false,
    onWarning: 'Từ lượt chạy 9 giờ 30 kế tiếp, khách có mã đã lưu sắp hết hạn sẽ nhận tin trong app (mỗi mã một tin). Không có tin nào gửi ra ngoài app.',
    offWarning: 'Cron vẫn chạy nhưng không đọc và không gửi gì. Tin đã gửi giữ nguyên trong hộp thông báo của khách.',
  },
  {
    key: 'brands.follow_digest_enabled',
    label: 'Bản tin nhãn khách theo dõi (trong app)',
    description: 'Mỗi ngày lúc 10 giờ 15, khách đã đăng nhập đang theo dõi nhãn nhận tối đa MỘT tin trong hộp thông báo gom món mới (tạo trong 3 ngày) và món đang giảm giá (từ 10%) của các nhãn đó, ví dụ "Visante có 2 món mới và 1 món đang giảm giá". Chỉ món đang bán, còn hàng, giá thật, của nhãn đã xuất bản; món đã nêu trong 7 ngày không nêu lại. KHÔNG gửi Zalo, email hay SMS; khách tắt nhóm tin khuyến mãi thì không nhận. Lưu ý: "đang giảm giá" là tình trạng hiện tại, hệ thống không lưu lịch sử giá nên không nói "vừa giảm".',
    fallback: false,
    onWarning: 'Từ lượt chạy 10 giờ 15 kế tiếp, khách theo dõi nhãn có món mới hoặc đang giảm giá sẽ nhận một tin trong app mỗi ngày (tối đa). Lần đầu có thể nêu cả món đã giảm giá từ trước. Không có tin nào gửi ra ngoài app. Cần đã chạy seed-reference để có mẫu tin BRAND_FOLLOW_DIGEST.',
    offWarning: 'Cron vẫn chạy nhưng không đọc và không gửi gì. Tin đã gửi giữ nguyên trong hộp thông báo của khách.',
  },
  {
    key: 'catalog.viewed_price_notice_enabled',
    label: 'Báo giá món khách chỉ xem (trong app)',
    description:
      'Mỗi ngày lúc 11 giờ, khách đã đăng nhập đã mở trang một món trong 3 ngày qua, KHÔNG để vào yêu thích và chưa mua món đó trong 90 ngày, mà món đang giảm từ 10% (giá đang bán so với giá niêm yết ở phân loại hiển thị trên thẻ) nhận tối đa MỘT tin trong hộp thông báo nêu món giảm sâu nhất. Chỉ trong app, không Zalo/email/SMS. "Đang giảm" là hiện trạng, không phải "vừa giảm" (hệ thống không lưu lịch sử giá); mỗi món chỉ báo một lần trong 14 ngày. Cần chạy seed-reference (dep2) để có mẫu VIEWED_PRICE_NOTICE.',
    fallback: false,
    onWarning: 'Từ lượt chạy 11 giờ kế tiếp, khách đã xem món đang giảm giá (và không yêu thích/chưa mua) sẽ nhận một tin trong app mỗi ngày (tối đa). Không có tin nào gửi ra ngoài app.',
    offWarning: 'Cron vẫn chạy nhưng không đọc và không gửi gì. Tin đã gửi giữ nguyên trong hộp thông báo của khách.',
  },
  {
    key: 'notify.proactive_cap_enabled',
    label: 'Trần tin nhắc chủ động mỗi khách',
    description: 'Tin nhắc qua Zalo (ZNS) như nhắc giỏ, mua lại, điểm sắp hết hạn, nhắc chuỗi, hàng về, khuyến mãi: tối đa 1 tin mỗi ngày và 4 tin mỗi tuần cho mỗi khách. Tin đơn hàng, thanh toán, đổi trả, đổi rác không bao giờ bị chặn. Tin trong app vẫn đủ.',
    fallback: false,
    onWarning: 'Tin nhắc vượt trần chỉ còn nằm trong app, không gửi qua Zalo. Nhiều tin cùng ngày thì tin hàng về và giỏ bỏ quên được ưu tiên.',
    offWarning: 'Tin nhắc qua Zalo gửi như trước, không giới hạn số tin mỗi ngày (vẫn giữ trần 2 tin khuyến mãi mỗi tháng).',
  },
  {
    key: 'notify.order_email_fallback_enabled',
    label: 'Email xác nhận đơn khi Zalo không tới',
    description:
      'Khi tin Zalo đặt đơn / đã nhận tiền không tới khách (chưa kết bạn, chặn người lạ, hết lượt, MSS lỗi) và không có tin ZNS nào đi, gửi một email xác nhận đơn tới email tài khoản hoặc email xuất hoá đơn VAT. Tối đa một email mỗi đơn, dùng SMTP của email cảnh báo.',
    fallback: false,
    onWarning: 'Chỉ bật khi email cảnh báo đang gửi được (Sức khoẻ hệ thống). Khách đã nhận tin Zalo của đơn không bao giờ nhận thêm email.',
    offWarning: 'Khách không nhận được tin Zalo chỉ còn thông báo trong app (và ZNS khi có mẫu được duyệt).',
  },
  {
    key: 'orders.customer_self_edit_enabled',
    label: 'Khách tự sửa địa chỉ và ghi chú trước khi đóng gói',
    description:
      'Chi tiết đơn (Mini App và web) có nút "Sửa" ở khối Địa chỉ nhận hàng: khách đăng nhập đổi người nhận, SĐT, phường/xã, số nhà trong cùng tỉnh và ghi chú, không đổi tiền hàng hay phí giao. Đơn vãng lai, đơn CTV đặt hộ, đại lý, gian hàng tự giao và đơn kèm thu gom không có nút.',
    fallback: false,
    onWarning:
      'Khách đăng nhập sửa được người nhận, SĐT, phường/xã, số nhà (cùng tỉnh) và ghi chú khi đơn còn Chờ thanh toán/Đã xác nhận, tối đa 3 lần. Đơn đã lên kho thì Tubu hỏi Pancake trước và sửa đơn Pancake theo; lỗi thì vào Cần xử lý Pancake.',
    offWarning: 'Khách cần nhắn Zalo OA hoặc gọi hotline để đổi địa chỉ.',
  },
  {
    key: 'eco.product_badges_enabled',
    label: 'Nhãn xanh có nguồn trên thẻ và trang sản phẩm',
    description:
      'Thẻ sản phẩm (Mini App và web) mang tối đa 1 nhãn xanh (Can refill, Giảm ~g nhựa, Trả vỏ đổi điểm) và trang sản phẩm có khối "Điểm cộng xanh" kèm link Nguồn. Chỉ sự thật đã duyệt ở /admin/su-that-xanh mới hiện. Mặc định TẮT: giữ tắt tới khi khối lượng bao bì đã được cân trên hàng thật.',
    fallback: false,
    onWarning:
      'Chỉ bật khi số gram nhựa của từng sự thật đã duyệt được cân trên bao bì thật, không dùng số ước. Thẻ và trang sản phẩm đổi theo trong vòng vài phút (bộ đệm trang); thẻ tác động xanh của đơn cũng bắt đầu tính nhựa bớt theo các sự thật này.',
    offWarning: 'Nhãn xanh và khối "Điểm cộng xanh" biến mất khỏi thẻ và trang sản phẩm; thẻ tác động xanh của đơn thôi tính nhựa bớt. Sự thật đã duyệt được giữ nguyên.',
  },
  {
    key: 'retention.refill_21d_reminder_enabled',
    label: 'Nhắc châm lại bằng gói Refill sau 21 ngày',
    description:
      'Mỗi sáng 9:30: khách nhận một chai có gói Refill ghép cặp từ 21 tới 28 ngày trước được một tin trong app mở thẳng trang gói Refill. Mỗi đơn nhắc tối đa một lần, mỗi khách tối đa một tin mỗi 7 ngày. Bỏ qua khách đã đặt lại gói Refill đó, đã trả chai, đã tắt tin khuyến mãi hay MSS báo từ chối tin.',
    fallback: false,
    onWarning: 'Khách bắt đầu nhận tin từ lượt 9:30 kế tiếp (sáng nay nếu chưa tới 9:30, không thì sáng mai). Chỉ đơn giao trong 21–28 ngày gần nhất, không nhắc lại đơn cũ hơn. Chai đã được nhắc ở đây thì tin "Nhắc mua lại" 30 ngày bỏ chu kỳ đó. Bật cờ này cũng làm thẻ "Sắp hết hàng? Đặt lại 1 chạm" hiện trong Tài khoản, giỏ trống và trang Tiết kiệm với Refill (cùng cờ thẻ Mua lại bên dưới, bật một trong hai là hiện).',
    offWarning: 'Ngừng nhắc từ lượt sau. Tin đã gửi vẫn nằm trong chuông thông báo của khách. Thẻ trong app chỉ ẩn khi cờ thẻ Mua lại bên dưới cũng tắt.',
  },
  {
    key: 'retention.refill_21d_zns_enabled',
    label: 'Gửi tin nhắc Refill 21 ngày qua Zalo (ZNS)',
    description:
      'Khi bật, tin nhắc Refill 21 ngày gửi thêm qua Zalo nếu mẫu REORDER_REMINDER_REFILL đã gắn mã mẫu ZNS được Zalo duyệt. Tắt thì tin chỉ nằm trong app.',
    fallback: false,
    onWarning: 'Mỗi tin qua Zalo tốn phí ZNS và tính vào trần 2 tin khuyến mãi mỗi tháng cùng trần tin chủ động mỗi ngày/tuần. Chỉ bật khi mẫu đã có mã ZNS được duyệt.',
    offWarning: 'Tin nhắc Refill chỉ còn trong app, không gửi qua Zalo.',
  },
  {
    key: 'retention.repurchase_due_card_enabled',
    label: 'Thẻ Mua lại hàng tiêu hao (Tài khoản, giỏ trống)',
    description:
      'Khách đã nhận nước rửa chén hay nước rửa rau từ 25 tới 40 ngày trước (chai có gói Refill ghép cặp: từ 21 tới 30 ngày) thấy một thẻ gọn ở đầu Tài khoản và ở giỏ trống (Mini App và web): gói Refill ghép cặp (không có thì đúng món đã mua), thêm vào giỏ một chạm. Khách chỉ quét đơn Shopee/Lazada/TikTok (không có tên món) thấy lời nhắc chung dẫn tới trang Tiết kiệm với Refill. Thẻ cũng hiện khi cờ nhắc Refill 21 ngày bật. Không gửi tin nào và không đọc cờ ZNS. Bỏ qua món đã đặt lại, đã trả hết, đang có gói định kỳ hay đã nằm trong giỏ.',
    fallback: false,
    onWarning: 'Thẻ hiện ngay ở lần mở Tài khoản hay giỏ trống kế tiếp (bộ đệm 5 phút). Khách bấm × thì món đó ẩn 14 ngày trên máy của họ.',
    offWarning: 'Thẻ biến mất ở lần tải kế tiếp. Món khách đã thêm vào giỏ vẫn còn trong giỏ.',
  },
];
