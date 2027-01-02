/**
 * Seed dev DB:
 *  - SystemConfig: toàn bộ key từ Build Spec Section 15.2 (single source of truth).
 *  - MembershipTier: 4 hạng loyalty (Mầm Xanh → Cổ Thụ).
 *  - DealerTier: 4 bậc đại lý.
 * Catalog (~50 sản phẩm) sẽ seed từ Pancake ở Phase 1, không nằm ở đây.
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { seedGameQuiz } from './seed-game-quiz';
import { assertPoints1dApplied } from './seed-reference';
import { configSeedUpsertArgs, type ConfigSeed } from '../src/modules/system-config/config-seed';
import { assertSeedAllowed } from '../src/modules/system-config/seed-guard';
import {
  COMMUNITY_CATEGORIES,
  communityCategoryUpsertArgs,
  retireCommunityCategoriesArgs,
} from '../src/modules/feed/community-categories-seed';
import { assertWasteConfigSeedRows } from '../src/modules/waste-exchange/waste-config.keys';
import { WASTE_SEED_GIFTS, WASTE_SEED_ITEMS, wasteGiftUpsertArgs, wasteItemUpsertArgs } from '../src/modules/waste-exchange/waste-seed-data';
import { COMMUNITY_GOAL_SEED, SEASON_SEED } from './reference-data/garden';

const prisma = new PrismaClient();

export const SYSTEM_CONFIGS: ConfigSeed[] = [
  // Loyalty
  { key: 'loyalty.earn_pct', value: 2, category: 'loyalty', description: 'Đơn đặt trong Mini App: tích 2% tiền hàng (sau giảm giá, không tính ship) thành Điểm Xanh, rồi nhân hệ số hạng. 1 điểm = 1đ' },
  { key: 'loyalty.vnd_per_point_redeem', value: 1, category: 'loyalty', description: '1 điểm = 1đ khi áp', createOnly: true },
  { key: 'loyalty.max_redeem_pct', value: 0.2, category: 'loyalty', description: 'Tối đa 20% giá trị đơn được trừ điểm' },
  { key: 'loyalty.point_expire_months', value: 12, category: 'loyalty', description: 'Điểm hết hạn sau 12 tháng' },
  { key: 'loyalty.point_expiry_reminder_days', value: 7, category: 'loyalty', description: 'Nhắc trước khi điểm hết hạn (số ngày)' },
  { key: 'loyalty.tier_grace_days', value: 30, category: 'loyalty', description: 'Grace period giữ hạng khi rớt' },
  { key: 'loyalty.tier_drop_notice_days', value: 14, category: 'loyalty', description: 'Báo khách trước khi hạ hạng (số ngày còn lại của hạn giữ hạng; 0 = không báo)', createOnly: true },
  { key: 'loyalty.tier_drop_zns_template_id', value: '', category: 'loyalty', description: 'Mã mẫu ZNS báo trước khi hạ hạng (biến tier, date, need); để trống = chỉ báo trong app', createOnly: true },
  // Điểm danh hằng ngày + tích điểm tại quầy (POS) — loyalty.service. createOnly: admin chỉnh rồi thì seed không reset.
  { key: 'loyalty.checkin_points', value: [1000, 1000, 1000, 1000, 1000, 1000, 2000], category: 'loyalty', description: 'Điểm Xanh điểm danh theo ngày 1..7 của vòng 7 ngày', createOnly: true },
  { key: 'loyalty.pos_credit_enabled', value: false, category: 'loyalty', description: 'Bật tích điểm tại quầy (POS) do nhân viên nhập', createOnly: true },
  { key: 'loyalty.pos_max_order_total', value: 5000000, category: 'loyalty', description: 'Giá trị hoá đơn tối đa (đ) mỗi lần tích điểm POS', createOnly: true },
  { key: 'loyalty.pos_staff_daily_points_cap', value: 3_000_000, category: 'loyalty', description: 'Tổng điểm tối đa một nhân viên được tích POS mỗi ngày', createOnly: true },
  { key: 'loyalty.pos_member_daily_points_cap', value: 1_000_000, category: 'loyalty', description: 'Tổng điểm POS tối đa một thành viên nhận mỗi ngày', createOnly: true },

  // Mã giảm giá tự động (VouchersService) — mặc định trùng đúng giá trị code dùng khi khoá chưa có, seed chỉ để
  // admin THẤY và sửa được ở tab Cấu hình. createOnly: deploy lại không reset giá trị admin đã chỉnh.
  { key: 'voucher.welcome_amount', value: 30000, category: 'voucher', description: 'Mã giảm giá chào mừng khách mới (đ)', createOnly: true },
  { key: 'voucher.welcome_min_order', value: 199000, category: 'voucher', description: 'Đơn tối thiểu (đ) để dùng mã giảm giá chào mừng', createOnly: true },
  { key: 'voucher.birthday_amount', value: 50000, category: 'voucher', description: 'Mã giảm giá sinh nhật mặc định (đ) cho hạng chưa có mức riêng (mức riêng theo hạng nằm ở bảng hạng thành viên)', createOnly: true },
  { key: 'voucher.winback_days', value: 60, category: 'voucher', description: 'Khách từng mua nhưng quá số ngày này chưa đặt lại thì nhận mã giảm giá quay lại', createOnly: true },
  { key: 'voucher.winback_amount', value: 50000, category: 'voucher', description: 'Mã giảm giá quay lại (đ)', createOnly: true },
  { key: 'coupon.staff_max_percent', value: 30, category: 'voucher', description: 'Mã giảm % do nhân viên (không phải quản trị viên) tạo hoặc sửa: mức giảm tối đa (%, số nguyên 1–100)', createOnly: true },
  { key: 'coupon.staff_max_amount_vnd', value: 100000, category: 'voucher', description: 'Mã do nhân viên tạo hoặc sửa: số tiền giảm tối đa (đ) của mã giảm tiền, và Giảm tối đa bắt buộc của mã giảm %', createOnly: true },
  { key: 'coupon.staff_max_usage', value: 1000, category: 'voucher', description: 'Mã do nhân viên tạo hoặc sửa: tổng lượt dùng tối đa của một mã (số nguyên 1–100.000)', createOnly: true },
  { key: 'coupon.staff_daily_budget_vnd', value: 10000000, category: 'voucher', description: 'Ngân sách mã của mỗi nhân viên trong một ngày (đ): tổng mức giảm tối đa × tổng lượt của mọi mã, lô người đó tạo trong ngày. 0 = nhân viên không tạo được mã', createOnly: true },
  {
    key: 'voucher.milestones',
    value: [
      { spend: 1000000, reward: 30000 },
      { spend: 3000000, reward: 100000 },
      { spend: 5000000, reward: 200000 },
    ],
    category: 'voucher',
    description: 'Mốc chi tiêu trong tháng (đ) → mã giảm giá tri ân (đ); khách nhận mốc cao nhất đạt được',
    createOnly: true,
  },

  // Affiliate
  { key: 'affiliate.hold_days', value: 10, category: 'affiliate', description: 'Hold ngày sau DELIVERED trước khi APPROVED' },
  // Q-31: cửa sổ ghi nhận "chạm" giới thiệu CTV (AffiliateService.recordTouch). createOnly: admin chỉnh rồi thì seed không reset.
  { key: 'affiliate.attribution_days', value: 7, category: 'affiliate', description: 'Số ngày giữ ghi nhận giới thiệu (chạm link CTV/nhãn) cho đơn đặt sau đó', createOnly: true },

  // Cashback
  { key: 'cashback.merchant_user_share', value: 0.7, category: 'cashback', description: 'User nhận 70% commission' },
  { key: 'cashback.hold_days', value: 30, category: 'cashback', description: 'Hold sau khi AT confirm' },
  { key: 'cashback.click_rate_limit_seconds', value: 30, category: 'cashback', description: '1 click/merchant/user/30s' },
  { key: 'cashback.reconcile_lookback_days', value: 45, category: 'cashback', description: 'Reconcile cron kéo giao dịch từ provider trong N ngày gần nhất (phủ hold window + biên)' },

  // PD-3: thưởng giới thiệu bằng Điểm Xanh (khoá xu coins.* đã chết). createOnly: migration
  // pd3_points_config_keys chép giá trị DB cũ bằng CEIL(xu/1000); seed không đè.
  { key: 'referral.referrer_reward_points', value: 5000, category: 'referral', description: 'Điểm Xanh thưởng người giới thiệu khi bạn được mời có đơn thứ 2 giao thành công trong referral.window_days ngày (thu hồi nếu trả hàng; CTV không nhận)', createOnly: true },
  { key: 'referral.window_days', value: 30, category: 'referral', description: 'Đơn thứ 2 phải đặt trong số ngày này kể từ đơn đầu thì người mời mới được thưởng Điểm Xanh', createOnly: true },
  { key: 'referral.min_order_amount', value: 200000, category: 'referral', description: 'Chỉ đơn có tổng tiền từ mức này mới được tính là đơn đầu/đơn thứ 2 của chương trình giới thiệu', createOnly: true },
  // Q-17: liên hệ hiển thị ở trang Về Tubu Tree (GET /config/public). Để trống thì miniapp ẩn dòng đó.
  { key: 'support.hotline', value: '0984 606 774', category: 'support', description: 'Hotline CSKH hiển thị cho khách', createOnly: true },
  { key: 'support.email', value: 'tubutree@gmail.com', category: 'support', description: 'Email CSKH hiển thị cho khách', createOnly: true },
  { key: 'support.zalo_oa_name', value: '', category: 'support', description: 'Tên Zalo OA hiển thị cho khách (để trống khi chưa có OA)', createOnly: true },
  // Đơn vị vận hành hiển thị ở chân trang, trang Về Tubu Tree và các trang chính sách. Để trống thì ẩn; go-live:check FAIL khi tên/MST/địa chỉ còn trống.
  { key: 'company.legal_name', value: '', category: 'company', description: 'Tên pháp lý của đơn vị vận hành (theo giấy đăng ký kinh doanh), hiển thị cho khách', createOnly: true },
  { key: 'company.tax_code', value: '', category: 'company', description: 'Mã số thuế của đơn vị vận hành, hiển thị cho khách', createOnly: true },
  { key: 'company.address', value: '', category: 'company', description: 'Địa chỉ trụ sở đã đăng ký, hiển thị cho khách', createOnly: true },
  { key: 'company.bct_notice_url', value: '', category: 'company', description: 'Link https do cổng online.gov.vn cấp sau khi Bộ Công Thương duyệt thông báo (host online.gov.vn hoặc *.gov.vn). Để trống = ẩn huy hiệu "Đã thông báo Bộ Công Thương"; chỉ điền khi hồ sơ đã được duyệt', createOnly: true },
  { key: 'company.bct_notice_label', value: '', category: 'company', description: 'Chữ ở ô huy hiệu Bộ Công Thương (tối đa 80 ký tự, một dòng). Để trống thì dùng chữ hiện tại "Đã thông báo Bộ Công Thương".', createOnly: true },
  { key: 'company.bct_badge_image_url', value: '', category: 'company', description: 'Địa chỉ ảnh huy hiệu Bộ Công Thương: https tới online.gov.vn hoặc *.gov.vn, hoặc đường dẫn trong site bắt đầu bằng /. Chỉ hiện khi cờ legal.bct_badge_image_enabled bật và company.bct_notice_url là link xác nhận.', createOnly: true },
  { key: 'legal.bct_badge_image_enabled', value: false, category: 'legal', description: 'Bật ảnh huy hiệu Bộ Công Thương ở chân trang, trang Về Tubu Tree và Mini App. Chỉ hiện khi company.bct_notice_url là link xác nhận (trang chi tiết website trên online.gov.vn) và có địa chỉ ảnh. Tắt thì không đổi gì.' },
  { key: 'company.representative', value: '', category: 'company', description: 'Họ tên người đại diện theo pháp luật, hiển thị ở chân trang web và trang Về Tubu Tree. Để trống = ẩn dòng', createOnly: true },
  { key: 'company.business_registration_number', value: '', category: 'company', description: 'Số Giấy chứng nhận đăng ký doanh nghiệp, hiển thị ở chân trang. Để trống: doanh nghiệp có mã số thuế 10 số thì hiện số đó (mã số doanh nghiệp theo Luật Doanh nghiệp 2020), hộ kinh doanh thì ẩn', createOnly: true },
  { key: 'company.business_registration_date', value: '', category: 'company', description: 'Ngày cấp Giấy chứng nhận đăng ký doanh nghiệp, dạng dd/mm/yyyy. Sai định dạng hoặc ngày không có thật thì chân trang ẩn dòng', createOnly: true },
  { key: 'company.business_registration_place', value: '', category: 'company', description: 'Nơi cấp Giấy chứng nhận đăng ký doanh nghiệp (vd Sở Tài chính Thành phố Hồ Chí Minh), hiển thị ở chân trang. Để trống = ẩn', createOnly: true },
  {
    key: 'referral.milestones_points',
    value: [
      { count: 3, bonusPoints: 20_000 },
      { count: 5, bonusPoints: 40_000 },
      { count: 10, bonusPoints: 100_000 },
    ],
    category: 'referral',
    description: 'Mốc số bạn giới thiệu thành công → thưởng thêm Điểm Xanh (1 lần/mốc)',
    createOnly: true,
  },
  // Thưởng cộng đồng bằng Điểm Xanh (PD-3, OQ-6): đăng bài 1 điểm ≤ 1/ngày, trả lời tắt (0), hay nhất 1 điểm ≤ 3/ngày.
  { key: 'community.post_reward_points', value: 1000, category: 'community', description: 'Điểm Xanh thưởng khi bài cộng đồng được đăng (0 = tắt)', createOnly: true },
  { key: 'community.daily_post_reward_cap', value: 1, category: 'community', description: 'Số bài được thưởng tối đa mỗi ngày/người', createOnly: true },
  { key: 'community.answer_reward_points', value: 0, category: 'community', description: 'Điểm Xanh thưởng người trả lời bài của người khác (0 = tắt)', createOnly: true },
  { key: 'community.daily_answer_reward_cap', value: 10, category: 'community', description: 'Số câu trả lời được thưởng tối đa mỗi ngày/người', createOnly: true },
  { key: 'community.best_answer_reward_points', value: 1000, category: 'community', description: 'Điểm Xanh thưởng câu trả lời được chọn hay nhất (0 = tắt)', createOnly: true },
  { key: 'community.zalo_group_url', value: '', category: 'community', description: 'Link nhóm Zalo cộng đồng (https://zalo.me/...), để trống = ẩn nút', createOnly: true },
  { key: 'community.facebook_url', value: 'https://www.facebook.com/tubutree', category: 'community', description: 'Link fanpage Facebook (facebook.com hoặc fb.com), để trống = ẩn nút', createOnly: true },
  { key: 'community.tiktok_url', value: 'https://www.tiktok.com/@tubutree.com', category: 'community', description: 'Link kênh TikTok (tiktok.com), để trống = ẩn nút', createOnly: true },
  { key: 'community.banned_keywords', value: ['lua dao', 'lua tien', 'casino', 'vay nong', 'vay lai', 'tin dung den', 'da cap', 'rua tien', 'hang nhai', 'khieu dam', 'sex', 'ma tuy', 'vu khi', 'lam bang gia', 'chiem doat tai san', 'ca do bong da', 'ca cuoc bong da', 'cá độ', 'cá cược', 'hàng giả', 'cờ bạc'], category: 'community', description: 'Từ/cụm từ cấm trong bài cộng đồng (khớp → bài chờ duyệt). Cụm không dấu khớp cả có dấu; cụm có dấu chỉ khớp khi gõ đúng dấu', createOnly: true },
  { key: 'community.daily_best_answer_cap', value: 3, category: 'community', description: 'Số lần được thưởng câu trả lời hay nhất tối đa mỗi ngày/người', createOnly: true },
  { key: 'community.author_notify_interval_minutes', value: 60, category: 'community', description: 'Gộp tin "bài của bạn có người thích/bình luận" và "câu hỏi của bạn có câu trả lời mới": tối đa 1 tin mỗi bài trong chừng này phút. 0 = tắt tin thích/bình luận; tin câu trả lời mới vẫn gửi nhưng không gộp', createOnly: true },
  { key: 'community.unanswered_alert_hours', value: 24, category: 'community', description: 'Câu hỏi cộng đồng chưa ai trả lời quá chừng này giờ thì hiện ở "Việc cần xử lý" của CSKH', createOnly: true },
  // createOnly: migration 20261012120000_pd3_points_config_keys đã chép CEIL(game.tree_xu_price/1000) nếu DB có giá cũ.
  { key: 'game.tree_points_price', value: 50_000, category: 'game', description: 'Điểm Xanh cho 1 lượt góp quỹ trồng cây', createOnly: true },

  // Subscribe & Save — chiết khấu định kỳ theo thang bậc (kiểu Amazon).
  { key: 'subscribe.discount_pct', value: 0.12, category: 'subscribe', description: 'Chiết khấu cơ bản Subscribe & Save (fallback bậc minActive:1)' },
  { key: 'wishlist.price_drop_min_pct', value: 0.05, category: 'wishlist', description: 'Giảm dưới mức này (phân số, 0.05 = 5%) thì không báo user đã yêu thích sản phẩm' },
  { key: 'wishlist.price_drop_cooldown_days', value: 7, category: 'wishlist', description: 'Số ngày tối thiểu giữa hai thông báo giảm giá cùng sản phẩm cho một user (0 = tắt)' },
  { key: 'subscribe.stock_retry_days', value: 3, category: 'subscribe', description: 'Số đêm cron thử lại kỳ định kỳ khi hết hàng/lỗi tạm thời trước khi bỏ kỳ (0 = không thử lại)' },
  {
    key: 'subscribe.discount_tiers',
    value: [
      { minActive: 1, pct: 0.12 },
      { minActive: 3, pct: 0.14 },
      { minActive: 5, pct: 0.15 },
    ],
    category: 'subscribe',
    description: 'Chiết khấu Subscribe&Save theo số subscription đang chạy (chọn bậc cao nhất đạt)',
  },

  // Flash Sale
  { key: 'flashsale.default_per_user_limit', value: 5, category: 'flashsale', description: 'Giới hạn mua mặc định/user/item flash' },
  { key: 'flashsale.min_discount_pct', value: 0, category: 'flashsale', description: 'Mức giảm tối thiểu để tạo item flash (0 = tắt validate)' },
  { key: 'flashsale.max_discount_pct', value: 0.9, category: 'flashsale', description: 'Mức giảm tối đa của giá flash so với giá đang bán (phân số; 0.9 = giá flash ≥ 10% giá bán, 1 = không chặn)', createOnly: true },
  { key: 'flashsale.max_duration_days', value: 31, category: 'flashsale', description: 'Số ngày tối đa của một đợt flash sale', createOnly: true },
  { key: 'flashsale.slots', value: ['12:00', '20:00'], category: 'flashsale', description: 'Khung giờ mặc định của Giờ vàng (giờ Việt Nam, "HH:MM", 1 đến 6 mốc tăng dần). Nút "Tạo khung giờ" ở tab Giờ vàng sinh đợt rỗng 2 giờ từ các mốc này; đợt tạo tay giờ khác vẫn hiện bình thường', createOnly: true },
  { key: 'catalog.loved_min_rating', value: 4.8, category: 'catalog', description: 'Nhãn "Được yêu thích" trên thẻ sản phẩm: điểm đánh giá trung bình tối thiểu (0 đến 5; mặc định 4.8). Sản phẩm phải đạt cả ba ngưỡng catalog.loved_*', createOnly: true },
  { key: 'catalog.loved_min_reviews', value: 20, category: 'catalog', description: 'Nhãn "Được yêu thích": số đánh giá tối thiểu (số nguyên, mặc định 20)', createOnly: true },
  { key: 'catalog.hygiene_scan_enabled', value: false, category: 'catalog', description: 'Quét dữ liệu sản phẩm mỗi đêm (4:20): mọi sản phẩm đang bán của Tubu Tree, Thực phẩm, Hoa và đối tác, tìm ảnh vỡ (tải thử link ảnh), giá 0đ hoặc từ 1.000đ trở xuống, thiếu phân loại, mô tả ngắn dưới 80 ký tự. Kết quả ở tab Kiểm tra catalog; nút "Quét ngay" chạy được cả khi cờ tắt. Không sửa dữ liệu sản phẩm.', createOnly: true },
  { key: 'catalog.merchant_feed_enabled', value: false, category: 'catalog', description: 'Trang web /feed/san-pham.xml: danh sách sản phẩm theo khuôn Google Merchant (Meta đọc được) cho quảng cáo mua sắm. Chỉ hàng Tubu; bỏ khu Thực phẩm, khu Hoa, bia rượu, món có chữ "lên men" trong tên, món thiếu ảnh hay giá. Tắt thì trang này là 404.', createOnly: true },
  { key: 'catalog.loved_min_sold', value: 50, category: 'catalog', description: 'Nhãn "Được yêu thích": tổng đã bán tối thiểu, gồm cả số nhập tay từ sàn ngoài (số nguyên, mặc định 50)', createOnly: true },
  { key: 'checkout.ordering_paused', value: false, category: 'checkout', description: 'Tạm ngưng đặt hàng: web và Mini App chỉ mời nhận tư vấn, máy chủ từ chối tạo đơn của khách, đại lý, CTV và không tự tạo đơn định kỳ. Đơn đã đặt, đơn nhân viên tạo, đồng bộ Pancake không đổi. Tắt thì như cũ.', createOnly: true },
  { key: 'checkout.tiktokshop_url_tubu', value: '', category: 'checkout', description: 'Link gian TikTok Shop của Tubu Tree, dùng cho ngăn "Chọn nơi mua" khi món chưa có link riêng. Để trống thì ẩn dòng TikTok Shop.', createOnly: true },
  { key: 'checkout.tiktokshop_url_fuwa3e', value: '', category: 'checkout', description: 'Link gian TikTok Shop của Fuwa3e, dùng cho món Fuwa3e chưa có link riêng. Để trống thì ẩn dòng TikTok Shop.', createOnly: true },
  { key: 'checkout.transfer_preview_enabled', value: false, category: 'checkout', description: 'Màn thanh toán: khi khách chọn Chuyển khoản, hiện thẻ gọn có tên ngân hàng, tên chủ tài khoản và số tiền sẽ chuyển (chưa có mã QR; QR hiện sau khi bấm Đặt hàng). Thiếu một trong bốn khoá payment.bank_* thì thẻ ẩn. Tắt thì màn thanh toán như cũ trên Mini App và web.', createOnly: true },
  { key: 'checkout.partner_transfer_enabled', value: false, category: 'checkout', description: 'Đơn chỉ gồm hàng của MỘT đối tác trong checkout.partner_transfer_slugs được chuyển khoản trước vào tài khoản Tubu. Tiệm chỉ được báo và thấy đơn khi admin hoặc Kế toán bấm "Đã nhận tiền"; hạn trả sớm hơn khung giờ giao, quá hạn thì đơn tự huỷ. Đơn nhiều nơi giao vẫn chặn. Tắt thì đơn đối tác chỉ nhận COD hoặc Ví như cũ; đơn đã đặt vẫn trả, giao và hoàn bình thường.', createOnly: true },
  { key: 'checkout.partner_transfer_slugs', value: ['la-vie-est-belle'], category: 'checkout', description: 'Gian hàng đối tác được nhận chuyển khoản trước khi checkout.partner_transfer_enabled bật (hiện chỉ hỗ trợ la-vie-est-belle; danh sách rỗng là không gian hàng nào)', createOnly: true },
  { key: 'checkout.return_packaging_nudge_enabled', value: false, category: 'checkout', description: 'Đổi rác kèm đơn (Mini App và web): thẻ ở thanh toán điền sẵn thùng carton và vỏ chai/hộp Tubu Tree (món có nhãn "Trả vỏ đổi điểm") của tối đa 5 đơn Tubu đã giao tới cùng địa chỉ trong 60 ngày, sau lần gửi rác gần nhất. Đủ ngưỡng điểm thì bật công tắc là áp luôn (miễn phí giao kiện Tubu, Điểm Xanh cộng khi kho nhận); thiếu điểm thì mở ngăn chọn món đã điền sẵn. Chi tiết đơn đã giao nêu đúng bao bì của đơn và màn tạo yêu cầu điền sẵn số lượng. Tắt thì thẻ như cũ.', createOnly: true },
  { key: 'reviews.green_corner_enabled', value: false, category: 'reviews', description: 'Góc Sống Xanh: đánh giá có ảnh hoặc video chờ admin duyệt (tab Đánh giá) rồi mới hiện công khai; duyệt xong cộng reviews.photo_reward_points Điểm Xanh, mỗi dòng đơn một lần, mỗi khách tối đa reviews.photo_reward_daily_cap đánh giá được thưởng cho các đánh giá viết cùng một ngày. Khi bật, bảng thưởng cũ lúc gửi (chỉ chữ 5.000, ảnh 10.000, video 15.000) NGỪNG: đánh giá chỉ chữ hiện ngay nhưng không cộng điểm. Khách chọn thêm tối đa 3 thẻ cảm nhận, tối đa 3 ảnh; Trang chủ hiện dải "Khách hàng sống xanh cùng TubuTree" khi có từ 3 đánh giá ảnh đã duyệt. Tắt thì mọi thứ như cũ; đánh giá đang chờ vẫn duyệt và thưởng được.', createOnly: true },
  { key: 'reviews.post_delivery_loop_enabled', value: false, category: 'reviews', description: 'Vòng sau giao: đơn còn món chờ đánh giá nhận tin "Đã giao" kèm lời mời đánh giá (ORDER_DELIVERED_REVIEW) THAY cho tin "Đã giao" thường, và không nhận tin mời 48 giờ sau nữa: mỗi đơn một tin. Góc Sống Xanh bật thì tin nêu +reviews.photo_reward_points Điểm Xanh cho ảnh thật được duyệt. Chi tiết tin có nút "Viết đánh giá" và "Mua lại đơn này" (một chạm thêm cả đơn vào giỏ). Tắt thì như cũ.', createOnly: true },
  { key: 'reviews.guest_order_enabled', value: false, category: 'reviews', description: 'Khách đặt hàng không đăng nhập đánh giá món ở trang theo dõi đơn (/don/<mã>) khi đơn đã giao. Mỗi món một đánh giá, không cộng Điểm Xanh, có ảnh thì chờ duyệt ở tab Đánh giá. Tắt thì trang theo dõi như cũ; đánh giá đã gửi vẫn giữ.', createOnly: true },
  { key: 'reviews.photo_reward_points', value: 50, category: 'reviews', description: 'Điểm Xanh (1 điểm = 1đ) cộng khi admin duyệt một đánh giá có ảnh/video thật ở Góc Sống Xanh. 0 = duyệt không cộng điểm.', createOnly: true },
  { key: 'reviews.photo_reward_daily_cap', value: 3, category: 'reviews', description: 'Số đánh giá Góc Sống Xanh tối đa được thưởng của một khách cho các đánh giá viết trong cùng một ngày (giờ VN). Vượt trần thì vẫn duyệt và hiện, không cộng điểm.', createOnly: true },
  { key: 'commerce.green_box_enabled', value: false, category: 'commerce', description: 'Hộp Xanh: giỏ có đủ số món Tubu giao khác nhau (giá thường, không Giờ vàng, không thuộc combo đang áp, còn hàng) thì giảm theo bậc ở commerce.green_box_tiers, mỗi dòng tối đa 2 đơn vị. Khoản giảm đi chung đường với giảm combo (hoàn trả, hoa hồng CTV, điểm tích tính trên số sau giảm). Tắt thì giỏ, thanh toán và đơn như cũ; trang /hop-xanh báo chưa mở.', createOnly: true },
  { key: 'commerce.green_box_tiers', value: [{ minItems: 3, pct: 3 }, { minItems: 5, pct: 5 }, { minItems: 7, pct: 7 }], category: 'commerce', description: 'Bậc Hộp Xanh: số sản phẩm khác nhau tối thiểu (minItems, từ 2) và phần trăm giảm (pct). Mã kẹp pct ở 10% và ở bundle.max_pct; sai dạng (thiếu trường, minItems trùng, bậc sau giảm ít hơn bậc trước) thì không giảm.', createOnly: true },
  { key: 'b2b.gifting_enabled', value: false, category: 'b2b', description: 'Trang Quà tặng doanh nghiệp (Mini App /corporate-gifts, web /qua-tang-doanh-nghiep): doanh nghiệp nhập tên công ty, SĐT, số phần quà, xem mức chiết khấu theo bảng bậc và gửi yêu cầu báo giá; ADMIN nhận thông báo và xử lý ở Quản trị › Quà doanh nghiệp. Tắt thì trang và lối vào ẩn, API từ chối yêu cầu mới.', createOnly: true },
  { key: 'b2b.gifting_tiers', value: [{ minQty: 20, discountPct: 5 }, { minQty: 50, discountPct: 8 }, { minQty: 100, discountPct: 12 }, { minQty: 300, discountPct: 15 }], category: 'b2b', description: 'Bảng chiết khấu quà tặng doanh nghiệp theo số phần quà (1–5 bậc, minQty 10–100.000 tăng dần, discountPct 1–30 tăng dần). Bậc đầu là số phần ít nhất nhận báo giá.', createOnly: true },
  { key: 'commerce.freeship_booster_enabled', value: false, category: 'commerce', description: 'Giỏ hàng (Mini App và web): dải gợi ý dưới thanh Miễn phí giao hàng đổi thành "Thêm 1 món nhỏ để đủ Miễn phí giao hàng": món Tubu giao còn hàng, chưa có trong giỏ, giá từ số còn thiếu tới số còn thiếu + 45.000đ xếp bán chạy 30 ngày trước, thiếu món thì bù bằng món bán chạy rẻ hơn. Mỗi món một chạm "+ Thêm", không rời giỏ. Tắt thì dải lấy từ kệ Bán chạy nhất như cũ.', createOnly: true },
  { key: 'commerce.gift_trial_enabled', value: false, category: 'commerce', description: 'Quà tặng dùng thử 0đ: tạm tính phần hàng Tubu Tree giao đạt mốc thì giỏ và thanh toán hiện "Chọn quà tặng 0đ", đơn có thêm một dòng quà 0đ đi cùng kiện Tubu (trừ kho quà, không đổi tiền, điểm, hoa hồng). Cần ít nhất một quà còn hàng trong commerce.gift_trial_options. Chỉ bật khi Mini App bản có ô chọn quà đã lên Zalo. Tắt thì giỏ, thanh toán và đơn như cũ.', createOnly: true },
  { key: 'commerce.gift_trial_min_order', value: 299000, category: 'commerce', description: 'Mốc mở quà tặng dùng thử 0đ (đồng, luật A6 mặc định 299.000đ): đơn có tạm tính phần hàng Tubu Tree giao từ mức này được chọn một quà. Quà nào có mốc riêng thấp hơn mức này cũng bị nâng lên mức này.', createOnly: true },
  { key: 'commerce.gift_trial_options', value: [], category: 'commerce', description: 'Danh sách quà tặng dùng thử, tối đa 6: [{"variationId":"<id biến thể>","minOrder":499000}]. minOrder bỏ trống thì theo commerce.gift_trial_min_order. Biến thể phải đang bán, kho Tubu giao, còn hàng; mục sai dạng hoặc trùng bị bỏ qua.', createOnly: true },
  { key: 'flashsale.admission_enabled', value: true, category: 'flashsale', description: 'Cổng vào Giờ vàng: hết suất thì báo khách ngay mà không mở giao dịch DB, và giới hạn số lượt đặt cùng lúc cho mỗi suất (xem flashsale.admission_inflight_cap). Redis lỗi thì tự cho qua. Tắt khi cần chẩn đoán.', createOnly: true },
  { key: 'flashsale.admission_inflight_cap', value: 6, category: 'flashsale', description: 'Số lượt đặt cùng lúc tối đa cho MỘT suất Giờ vàng; lượt vượt nhận "Hệ thống đang bận, bạn thử lại sau ít giây". 0 = không giới hạn, tối đa 200.', createOnly: true },
  { key: 'flashsale.green_hour_enabled', value: false, category: 'flashsale', description: 'Giờ Xanh Ưu Đãi: khối Giờ vàng ở Trang chủ và Ưu đãi đổi tên thành "Giờ Xanh Ưu Đãi", màu xanh, và mỗi thẻ có nút ＋ thêm một chạm vào giỏ (giá, suất, giới hạn mua giữ nguyên của Giờ vàng). Tắt thì khối như cũ.', createOnly: true },
  { key: 'subscriptions.smart_interval_enabled', value: false, category: 'subscriptions', description: 'Gợi ý giao định kỳ theo nhịp mua: món khách đã nhận ít nhất 2 lần trong một năm, chu kỳ là trung vị khoảng cách làm tròn về 4/6/8/10 tuần. Hiện một dòng trong sheet Mua lại và ở tab Định kỳ khi khách chưa có gói. Không đổi giá, không phát điểm. Tắt thì không hiện.', createOnly: true },
  { key: 'theme.seasonal', value: 'christmas', category: 'theme', description: 'Giao diện mùa của Trang chủ Mini App và web: "none" (mặc định), "christmas" (Noel Xanh: cây thông rung quà, lịch quà 12 ngày, tuyết rơi), "tet" (để dành, chưa có giao diện). Đổi ở Trung tâm tăng trưởng, không cần dựng lại app.', createOnly: true },
  { key: 'perf.rum_enabled', value: false, category: 'perf', description: 'Đo tốc độ trên máy khách thật: web gửi LCP, CLS, INP, FCP, TTFB, Mini App gửi LCP, CLS và thời gian tới màn đầu bấm được, mỗi lượt xem trang một gói, chỉ mẫu route và nhóm khung nhìn (không URL thật, không mã khách). Tắt thì app không gửi gì và máy chủ bỏ mọi số đo.', createOnly: true },
  { key: 'perf.rum_sample_pct', value: 100, category: 'perf', description: 'Phần trăm lượt xem trang được đo khi perf.rum_enabled bật (0–100). Lưu lượng còn thấp nên để 100; hạ xuống khi bảng sự kiện phình.', createOnly: true },
  { key: 'catalog.pdp_compare_enabled', value: false, category: 'catalog', description: 'Trang sản phẩm hiện bảng "So với món tương tự": tối đa 2 món cùng phân khúc và cùng loại hàng (theo tên), còn hàng, kèm giá, dung tích và giá trên 100ml/100g. Tắt thì khối này ẩn trên Mini App và web.', createOnly: true },
  { key: 'catalog.pdp_eco_swap_enabled', value: false, category: 'catalog', description: 'Trang sản phẩm (Mini App và web): thẻ "Đổi xanh" ở món có sự thật Giảm nhựa đã duyệt, gồm lượng nhựa bớt được, số chai tương đương, nguồn và tối đa hai thành phần chính. Cần bật cả cờ nhãn xanh (eco.product_badges_enabled). Chữ cần PO duyệt trước khi bật. Tắt thì trang như cũ.', createOnly: true },
  { key: 'catalog.pdp_nature_compare_enabled', value: false, category: 'catalog', description: 'Trang sản phẩm web (không có trên Mini App): bảng "Enzyme tự nhiên so với hoá chất tổng hợp" ở món có enzyme, bồ hòn hoặc vỏ dứa trong tên hay thành phần. Chữ cần PO và pháp lý duyệt trước khi bật. Tắt thì trang như cũ.', createOnly: true },
  { key: 'catalog.green_starter_quiz_enabled', value: false, category: 'catalog', description: 'Trang Bộ quà tặng web: hỏi 3 câu (khu vực cần, số người) rồi xếp combo đang bán hợp nhất lên đầu, số Tiết kiệm là số thật của combo. Mặc định tắt; bảng từ khoá khu vực chờ PO duyệt.', createOnly: true },
  { key: 'catalog.eco_home_quiz_enabled', value: false, category: 'catalog', description: 'Mini App + web: bài hỏi 3 câu chạm (nhà có trẻ nhỏ, da nhạy cảm, hay nấu ăn) gợi ý bộ 3 món còn hàng do Tubu giao, thêm cả bộ vào giỏ một chạm. Mặc định tắt.', createOnly: true },
  { key: 'catalog.unit_price_enabled', value: false, category: 'catalog', description: 'Trang sản phẩm (Mini App và web): dòng giá theo đơn vị dưới giá ("≈ 12.300đ / 100ml", "/ 100g" hay "/ viên"), giá theo đơn vị trong chip từng cỡ và nhãn "Lợi hơn X% mỗi 100ml" ở cỡ còn hàng rẻ nhất (rẻ hơn cỡ đang chọn từ 5%). Lượng đọc từ tên phân loại (tên phân loại không có số thì từ tên sản phẩm); một phân loại không đọc chắc thì cả sản phẩm không hiện. Tắt thì trang như cũ.', createOnly: true },
  { key: 'catalog.sold_by_size_enabled', value: false, category: 'catalog', description: 'Món trộn nhiều dung tích: "Đã bán" đổi theo dung tích đang chọn (số nhập theo gian cộng đơn trong app), thẻ trong danh sách không nói số. Số nhập tay cũ không chia được nên bị ẩn cho tới khi nhập theo gian. Tắt thì như cũ.', createOnly: true },
  { key: 'shipping.pdp_eta_enabled', value: false, category: 'shipping', description: 'Trang sản phẩm (Mini App và web), dòng Vận chuyển: "Dự kiến nhận T6 20/11 – T3 24/11 · Đặt trước 15:00 giao sớm hơn" theo lịch kho shipping.warehouse_schedule (thanh toán cũng tính ngày theo lịch này và tỉnh của địa chỉ; chỉ hàng kho Tubu còn hàng) và câu còn thiếu để Miễn phí giao hàng theo giỏ hiện có cộng món đang xem (ngưỡng theo hạng của khách). Tắt thì dòng Vận chuyển như cũ.', createOnly: true },
  { key: 'catalog.refill_first_enabled', value: false, category: 'catalog', description: 'Gợi ý gói Refill cho khách đã có chai (Mini App và web): ở giỏ, dưới dòng chai khách từng nhận trong một đơn bán lẻ đã giao, có liên kết "Đã có chai? Đổi sang Refill …" ghi giá đầy đủ (giá tăng thì ghi mức tăng và hỏi lại trước khi đổi, đổi xong có Hoàn tác); kệ "Mua lại món quen" hiện gói Refill thay cho chai. Cặp chai ↔ refill ghép theo tên (cùng thương hiệu, cùng công thức, đúng một gói refill, gói lớn hơn chai và không quá 3 lần chai), sửa ở thẻ admin Cặp Refill (catalog.refill_pairs_override, catalog.refill_pairs_block). Không đổi giá, không phát điểm. Tắt thì giỏ và kệ như cũ.', createOnly: true },
  { key: 'catalog.refill_pairs_override', value: [], category: 'catalog', description: 'Cặp chai ↔ gói Refill ghép tay, thắng luật ghép theo tên: [{"bottleSlug":"<slug chai>","refillSlug":"<slug gói refill>"}]. Mục sai dạng bị bỏ qua.', createOnly: true },
  { key: 'catalog.refill_pairs_block', value: [], category: 'catalog', description: 'Slug sản phẩm không bao giờ được ghép chai ↔ gói Refill (chai hay gói refill đều được): ["<slug>"].', createOnly: true },
  { key: 'retention.refill_21d_reminder_enabled', value: false, category: 'retention', description: 'Nhắc đổi sang gói Refill: 21 ngày sau khi giao một đơn có chai đã ghép cặp Refill (thẻ admin Cặp Refill), khách nhận một tin "Nhắc mua lại" trong chuông thông báo, chạm mở trang gói Refill của chai đó. Mỗi đơn tối đa một tin; bỏ qua khách tắt tin khuyến mãi, bị khoá hay đã từ chối tin Zalo, khách đã đặt lại gói Refill đó trong 21 ngày; mỗi khách tối đa một tin mỗi 7 ngày, tối đa 300 đơn mỗi lượt (09:30 hằng ngày). Chỉ xét đơn giao từ 21 tới 28 ngày trước. Tắt thì không gửi tin nào.', createOnly: true },
  { key: 'retention.refill_21d_zns_enabled', value: false, category: 'retention', description: 'Gửi thêm tin nhắc đổi sang gói Refill qua Zalo (ZNS) khi mẫu REORDER_REMINDER_REFILL đã gắn mã ZNS được Zalo duyệt; trần tin chủ động mỗi ngày/tuần và trần tin khuyến mãi mỗi tháng vẫn áp. Tắt thì tin chỉ vào chuông thông báo trong app.', createOnly: true },
  { key: 'retention.smart_reorder_cycle_enabled', value: false, category: 'retention', description: 'Nhắc châm lại Refill theo chu kỳ dùng hết thật của từng chai: chai 500ml khoảng 21 ngày, can 3,8L khoảng 45 ngày (nội suy ở giữa, tối đa 60 ngày), thay cho mốc cố định 21 ngày. Chỉ có tác dụng khi retention.refill_21d_reminder_enabled bật. Tin ghi đúng số ngày và nút Đặt lại 1 chạm mở sheet mua lại chai khách đã mua. Tắt thì giữ đúng 21–28 ngày như cũ.', createOnly: true },
  { key: 'retention.reorder_cycle_enabled', value: false, category: 'retention', description: 'Nhắc mua lại theo chu kỳ dùng hết của từng nhóm hàng (10:00 hằng ngày): thực phẩm gian Chợ Deli 7 ngày, nước rửa chén 30 ngày, nước giặt 45 ngày, món khác theo reorder.default_cycle_days; nhắc ở reorder.remind_ratio của chu kỳ. Mỗi khách một tin mỗi lượt, cách nhau ít nhất 3 ngày. Bật thì thay tin nhắc mua lại 04:00 cũ. Tắt thì giữ tin cũ.', createOnly: true },
  { key: 'retention.reorder_cycle_zns_enabled', value: false, category: 'retention', description: 'Gửi thêm tin nhắc mua lại theo chu kỳ qua Zalo (ZNS) khi mẫu REORDER_REMINDER đã gắn mã ZNS được Zalo duyệt; giờ yên tĩnh, cổng đồng ý, trần tin chủ động và trần tin khuyến mãi vẫn áp. Tắt thì tin chỉ vào chuông thông báo trong app.', createOnly: true },
  { key: 'retention.reorder_cycle_food_days', value: 7, category: 'retention', description: 'Số ngày khách dùng hết một lần mua thực phẩm (hàng gian Chợ Deli), 1–120.', createOnly: true },
  { key: 'retention.reorder_cycle_dish_days', value: 30, category: 'retention', description: 'Số ngày khách dùng hết một chai nước rửa chén, 1–120. Can lớn tự kéo dài theo dung tích.', createOnly: true },
  { key: 'retention.reorder_cycle_laundry_days', value: 45, category: 'retention', description: 'Số ngày khách dùng hết một chai/túi nước giặt, bột giặt, viên giặt, 1–120. Can lớn tự kéo dài theo dung tích.', createOnly: true },
  { key: 'loyalty.refill_swap_points_enabled', value: false, category: 'loyalty', description: 'Thưởng Điểm Xanh khi khách châm lại bằng gói Refill: đơn đã giao 3–14 ngày trước có gói Refill mà khách đã nhận chai ghép cặp ở đơn trước, chưa trả hàng; mỗi đơn một lần, mỗi khách tối đa 3 lần trong 30 ngày (job 10:15 hằng ngày). Số điểm ở loyalty.refill_swap_points. Tắt thì không thưởng.', createOnly: true },
  { key: 'loyalty.vip_perks_enabled', value: false, category: 'loyalty', description: 'Quà hạng thành viên: lên hạng được tặng một mã theo loyalty.tier_upgrade_gifts (mỗi hạng một lần trong đời tài khoản, một tin thay tin chúc mừng), quà sinh nhật kèm mã miễn phí giao hàng cho khách mà hạng chưa freeship mọi đơn, và dòng Quà sinh nhật ở trang Điểm Xanh. Tắt thì sinh nhật chỉ có mã giảm tiền như cũ.', createOnly: true },
  { key: 'loyalty.tier_upgrade_gifts', value: { LOC_BIEC: { type: 'FREESHIP', value: 0, minOrder: null, validDays: 30 }, DAI_THU: { type: 'AMOUNT', value: 50000, minOrder: 300000, validDays: 30 }, CO_THU: { type: 'AMOUNT', value: 100000, minOrder: 500000, validDays: 30 } }, category: 'loyalty', description: 'Quà lên hạng theo mã hạng: { HẠNG: { type: "AMOUNT" | "FREESHIP", value (đồng, 0 với FREESHIP), minOrder (đồng hoặc null), validDays (1–90) } }. Hạng không có dòng thì lên hạng chỉ có tin chúc mừng. Chỉ có tác dụng khi loyalty.vip_perks_enabled bật.', createOnly: true },
  { key: 'loyalty.refill_swap_points', value: 1000, category: 'loyalty', description: 'Số Điểm Xanh thưởng mỗi đơn châm lại Refill đủ điều kiện (0 đến 20.000). Chỉ có tác dụng khi loyalty.refill_swap_points_enabled bật.', createOnly: true },
  { key: 'retention.repurchase_due_card_enabled', value: false, category: 'retention', description: 'Thẻ "Mua lại" ở trang Tài khoản và giỏ trống (Mini App và web): nước rửa chén, nước rửa rau khách nhận 25–40 ngày trước, chưa đặt lại, chưa có gói định kỳ. Một chạm thêm gói Refill (còn hàng) hoặc đúng phân loại cũ vào giỏ. Tắt thì không hiện thẻ.', createOnly: true },
  { key: 'retention.repurchase_due_repeat_only', value: false, category: 'retention', description: 'Thẻ "Mua lại" chỉ mời món khách đã nhận ở từ 2 đơn khác nhau trở lên (chai và gói Refill ghép cặp tính chung), lời thẻ "Sắp hết rồi, đặt lại nhé". Không tự mở thẻ: thẻ vẫn cần cờ thẻ Mua lại hoặc cờ nhắc Refill 21 ngày. Tắt thì thẻ như cũ.', createOnly: true },
  { key: 'catalog.search_fuzzy_enabled', value: false, category: 'catalog', description: 'Ô tìm chịu gõ sai: từ đồng nghĩa (bảng search_synonyms) và bước tìm gần đúng khi tìm chính xác ra dưới 3 món. Tắt thì kết quả tìm như cũ.', createOnly: true },
  { key: 'catalog.search_popular_enabled', value: false, category: 'catalog', description: 'Ô tìm trống hiện hàng "Tìm phổ biến": cụm khách tìm ra hàng trong 14 ngày (từ 3 người trở lên), thiếu thì bù bằng catalog.search_popular_terms.', createOnly: true },
  { key: 'articles.places_enabled', value: false, category: 'articles', description: 'Địa điểm trong bài Cẩm nang: thẻ {{place:slug}} hiện tên, ghi chú, giờ mở cửa Tubu tự kiểm và nút mở Google Maps. Không có điểm sao hay đánh giá của Google. Tắt thì thẻ bị bỏ khỏi bài và bảng Địa điểm ở quản trị ẩn.', createOnly: true },
  { key: 'catalog.discover_search_enabled', value: false, category: 'catalog', description: 'Tìm theo nhu cầu liên khu: ô tìm chung (Mini App và web) hiện kệ ngang Hoa tươi, Thực phẩm Chợ Deli, Hộp quà xanh trên lưới kết quả ("quà sinh nhật" ra hoa và hộp quà, "bữa tối nhanh" ra thực phẩm, "hoa hồng" ra hoa La Vie). Chỉ khu có cờ công khai bật mới có kệ. Tắt thì trang tìm như cũ.', createOnly: true },
  { key: 'event_wheel.entry_enabled', value: false, category: 'event_wheel', description: 'Lối vào vòng quay và Túi quà: một dòng ở Tài khoản và một dòng ở màn Đặt hàng thành công (Mini App và web), chỉ hiện khi có sự kiện đang mở hoặc khách còn quà. Tắt thì hai dòng ẩn; trang /quay-qua không đổi.', createOnly: true },
  { key: 'merch.shelves_enabled', value: false, category: 'merch', description: 'Xếp kệ: món admin ghim ở tab "Xếp kệ" đứng đầu danh sách mặc định (Gợi ý hôm nay ở Trang chủ, Danh mục chưa lọc), đầu trang từng danh mục và, khi chưa đủ số bán (merch.best_seller_min_products, merch.best_seller_min_sold), thay bảng Bán chạy nhất bằng kệ "Tubu chọn cho bạn". Chỉ món đang bán, còn hàng, trong khung giờ ghim. Tắt, hoặc bật mà chưa ghim món nào, thì mọi kệ như cũ.', createOnly: true },
  { key: 'merch.best_seller_min_products', value: 6, category: 'merch', description: 'Số sản phẩm tối thiểu có lượt bán 30 ngày từ merch.best_seller_min_sold trở lên để bảng Bán chạy nhất xếp theo số bán thật. Ít hơn mức này và kệ best_sellers có món ghim thì khách thấy "Tubu chọn cho bạn" (cần merch.shelves_enabled bật).', createOnly: true },
  { key: 'merch.best_seller_min_sold', value: 3, category: 'merch', description: 'Lượt bán 30 ngày (đơn đã giao trên app) để một sản phẩm được tính là "có số bán" khi xét ngưỡng merch.best_seller_min_products.', createOnly: true },
  { key: 'catalog.search_popular_terms', value: ['nước giặt', 'nước rửa chén', 'nước lau sàn', 'rửa tay', 'cho bé', 'granola', 'cà phê', 'đông trùng hạ thảo'], category: 'catalog', description: 'Từ khoá dự phòng cho hàng "Tìm phổ biến" (tối đa 12 cụm, mỗi cụm 2–40 ký tự), dùng khi dữ liệu tìm kiếm chưa đủ 4 cụm.', createOnly: true },
  { key: 'eco.product_badges_enabled', value: false, category: 'eco', description: 'Nhãn xanh có nguồn: thẻ sản phẩm mang tối đa 1 nhãn (Can refill, Giảm ~g nhựa, Trả vỏ đổi điểm) và trang sản phẩm có khối "Điểm cộng xanh" kèm link Nguồn. Chỉ sự thật đã duyệt ở admin "Sự thật xanh" mới hiện. Tắt thì thẻ và trang sản phẩm như cũ.', createOnly: true },
  { key: 'eco.passport_enabled', value: false, category: 'eco', description: 'Hộ chiếu Xanh (chỉ web): GET /me/eco-passport tính tác động của khách từ đơn đã giao, Đổi rác và cây đã cam kết; lối vào ở Điểm Xanh và trang sản phẩm web. Không phát điểm, không huy hiệu. Tắt thì API trả 404 và lối vào ẩn.', createOnly: true },
  { key: 'orders.timeline_v2_enabled', value: false, category: 'orders', description: 'Chi tiết đơn (Mini App và web) gộp thanh tiến trình và hành trình thành một dòng thời gian: 4 bước kèm giờ, mốc hãng vận chuyển gập dưới "Đang giao hàng", dòng "Đã báo qua Zalo" khi tin đã tới khách. Tắt thì giữ hai khối cũ.', createOnly: true },
  { key: 'orders.tracking_stale_hours', value: 72, category: 'orders', description: 'Đơn đang giao quá số giờ này mà hãng vận chuyển không có mốc mới thì chi tiết đơn ghi "Đang chờ hãng vận chuyển cập nhật" (chỉ khi bật dòng thời gian mới). 1 đến 720 giờ.', createOnly: true },
  { key: 'orders.admin_delete_enabled', value: false, category: 'orders', description: 'Quản trị viên xoá đơn đã huỷ, chưa thu tiền khỏi danh sách và trên Pancake; khôi phục được trong 30 ngày ở mục Đã xoá. Tắt thì ẩn nút Xoá; đơn đã xoá vẫn ẩn.', createOnly: true },
  { key: 'orders.customer_self_edit_enabled', value: false,category: 'orders', description: 'Khách đăng nhập tự sửa người nhận, SĐT, phường/xã, số nhà (chỉ trong tỉnh của đơn) và ghi chú khi đơn còn Chờ thanh toán hoặc Đã xác nhận, tối đa 3 lần mỗi đơn, không đổi tiền. Đơn đã lên Pancake thì hỏi Pancake trước (chưa đóng gói mới cho sửa) rồi sửa đơn Pancake theo. Tắt thì khách nhắn Zalo OA hoặc gọi hotline để đổi.', createOnly: true },
  { key: 'referral.share_card_enabled', value: false, category: 'referral', description: 'Link "Mời bạn sống xanh" trỏ trang đích tubutree.com/moi/<mã> có ảnh xem trước riêng, và khối mời hiện tiến độ (số bạn đã nhận mã, đã mua đơn đầu, đã đủ điều kiện). Không đổi thưởng. Tắt thì giữ link cũ và trang đích trả 404.', createOnly: true },
  { key: 'catalog.restock_alert_enabled', value: false, category: 'catalog', description: 'Trang sản phẩm có nút "Báo tôi khi có hàng" khi biến thể hết hàng, và gửi một tin cho mỗi đăng ký khi hàng về. Tắt thì nút xám "Tạm hết hàng" như cũ, không gửi tin.', createOnly: true },
  { key: 'catalog.restock_guest_enabled', value: false, category: 'catalog', description: 'Khách chưa đăng nhập trên web để lại số điện thoại ở món Tubu hết hàng (cần bật kèm catalog.restock_alert_enabled), kèm tối đa 3 món tương tự còn hàng. Chưa gửi tin nào tới số đã lưu. Số tự xoá sau 90 ngày kể cả khi tắt.', createOnly: true },
  { key: 'cart.share_enabled', value: false, category: 'cart', description: 'Nút "Gửi giỏ này" ở giỏ hàng (web và Mini App) tạo link tubutree.com/gio/<mã> để gửi qua Zalo; người nhận xem món, giá hôm nay và đưa vào giỏ của mình. Link không mang tên, số, địa chỉ hay mã giảm giá của người gửi, tự xoá sau 14 ngày. Tắt thì ẩn nút và link đã gửi không mở được.', createOnly: true },
  { key: 'catalog.pancake_ignore_zero_stock', value: false, category: 'catalog', description: 'Pancake báo tồn 0 mà Tubu còn tồn dương thì giữ nguyên tồn Tubu (áp cho đồng bộ 15 phút, đồng bộ ghi đè tồn của admin, webhook tồn kho và tồn MSS đẩy sang); số dương từ Pancake vẫn áp như thường, đơn app vẫn trừ tồn. Tắt (mặc định) = Pancake báo 0 là hết hàng như cũ', createOnly: true },

  // Orders — PendingPaymentExpiryCron. createOnly: không ghi đè giá trị admin đã chỉnh.
  { key: 'orders.pending_payment_ttl_hours', value: 24, category: 'orders', description: 'Đơn trả trước (khách lẻ/CTV) chờ thanh toán quá số giờ này thì tự huỷ (hoàn kho, coupon). Đơn chuyển khoản có hạn từ 20:30 tới 08:00 được giữ tới 12:00 trưa. Tối thiểu 1, tối đa 720; đơn đại lý dùng orders.dealer_pending_payment_ttl_hours', createOnly: true },
  // Gói p8-seller (createOnly): đối tác tự giao (D4), cách ly định danh gian hàng (SELLER-5), đơn đại lý trả trước (SELLER-7), thuế TNCN hoa hồng (SELLER-11).
  { key: 'merchant.default_shipping_fee', value: 30000, category: 'merchant', description: 'Phí giao một kiện của gian hàng đối tác tự giao khi gian hàng chưa đặt phí riêng (đồng)', createOnly: true },
  { key: 'merchant.commission_pct', value: 0.15, category: 'merchant', description: 'Phí sàn Tubu thu trên tiền hàng đơn đối tác tự giao khi gian hàng chưa có mức riêng (phân số, 0.15 = 15%)', createOnly: true },
  { key: 'merchant.settlement_hold_days', value: 7, category: 'merchant', description: 'Số ngày sau khi giao đơn đối tác mới đưa vào bảng kê đối soát (nên bằng hạn đổi/trả)', createOnly: true },
  { key: 'merchant.confirm_sla_hours', value: 24, category: 'merchant', description: 'Đối tác phải xác nhận đơn tự giao trong chừng này giờ, quá hạn thì nhắc và hiện ở trang quản trị', createOnly: true },
  { key: 'merchant.ship_sla_hours', value: 48, category: 'merchant', description: 'Đối tác phải gửi hàng (nhập mã vận đơn) trong chừng này giờ kể từ khi đơn vào danh sách của gian hàng', createOnly: true },
  { key: 'merchant.deliver_sla_days', value: 7, category: 'merchant', description: 'Đơn đối tác đang giao quá chừng này ngày chưa xác nhận đã giao thì hiện ở danh sách quá hạn', createOnly: true },
  { key: 'merchant.negative_payout_due_days', value: 7, category: 'merchant', description: 'Số ngày đối tác phải nộp lại Tubu khoản của phiếu đối soát âm (đơn COD đối tác đã tự thu tiền), tính từ ngày lập phiếu', createOnly: true },
  // Ngưỡng báo động sức khoẻ vận hành (PLATFORM-5, ops-health.service). createOnly: admin chỉnh rồi thì seed không reset.
  { key: 'ops.alert_unsynced_minutes', value: 30, category: 'ops', description: 'Đơn còn ở kho mà quá số phút này chưa lên Pancake thì tính là đơn kẹt', createOnly: true },
  { key: 'ops.alert_stuck_orders', value: 1, category: 'ops', description: 'Báo động khi số đơn kẹt chưa lên Pancake từ mức này trở lên', createOnly: true },
  { key: 'ops.alert_webhook_failed', value: 1, category: 'ops', description: 'Báo động khi số webhook Pancake/Gomdon lỗi chưa ai xử lý từ mức này trở lên', createOnly: true },
  { key: 'ops.alert_queue_failed_1h', value: 5, category: 'ops', description: 'Báo động khi một hàng đợi có từ chừng này job lỗi trong 1 giờ qua', createOnly: true },
  { key: 'ops.alert_repeat_hours', value: 6, category: 'ops', description: 'Sự cố chưa hết thì nhắc lại admin sau chừng này giờ', createOnly: true },
  { key: 'ops.alert_gomdon_backlog_minutes', value: 15, category: 'ops', description: 'Đơn thu gom đã thanh toán được mà quá số phút này chưa có vận đơn Gomdon thì báo động', createOnly: true },
  { key: 'ops.webhook_reject_alert_per_hour', value: 10, category: 'ops', description: 'Tab "Theo dõi 72h" báo đỏ khi một nguồn webhook (Pancake hoặc Gomdon) bị từ chối 401 từ chừng này lần trở lên trong 1 giờ (số nguyên 1 đến 100000; sai thì dùng 10)', createOnly: true },
  { key: 'storefront.identifier_cooldown_days', value: 90, category: 'storefront', description: 'Subdomain/tên miền gian hàng vừa đổi hoặc gỡ chỉ gian hàng khác dùng lại sau chừng này ngày', createOnly: true },
  { key: 'orders.flash_hold_minutes', value: 15, category: 'orders', description: 'Đơn trả trước có suất Giờ vàng chỉ giữ hàng chừng này phút; quá hạn chưa thanh toán thì tự huỷ, trả tồn và suất cho khách khác. Đơn chuyển khoản có hạn từ 20:30 tới 08:00 được giữ tới 12:00 trưa. 0 = tắt (chờ như đơn thường), khác 0 thì 5–240. Chỉ áp cho đơn đặt sau khi đổi.', createOnly: true },
  { key: 'orders.stuck_days', value: 3, category: 'orders', description: 'Đơn đã xác nhận hoặc đóng gói mà không đổi trạng thái quá số ngày này thì vào ô "chưa xử lý" ở tab Đơn hàng và bản tin sáng. Chỉ nhắc nội bộ, không huỷ đơn, không nhắn khách. Tối thiểu 1, tối đa 60', createOnly: true },
  { key: 'orders.waybill_reminder_hours', value: 12, category: 'orders', description: 'Đơn đã xác nhận quá số giờ làm việc này (8:00 tới 17:00 các ngày kho mở) mà chưa có vận đơn thì nhắc quản trị và nhân viên kho, mỗi ngày một tin gộp cho tới khi có vận đơn hoặc huỷ. Không nhắn khách. Số nguyên 1 đến 200', createOnly: true },
  { key: 'orders.dealer_pending_payment_ttl_hours', value: 72, category: 'orders', description: 'Đơn đại lý trả trước chờ chuyển khoản quá số giờ này thì tự huỷ (hoàn kho). Đơn chuyển khoản có hạn từ 20:30 tới 08:00 được giữ tới 12:00 trưa. Tối thiểu 1, tối đa 720', createOnly: true },
  { key: 'affiliate.pit_withhold_pct', value: 0.1, category: 'affiliate', description: 'Thuế TNCN khấu trừ khi trả hoa hồng CTV (phân số, 0.1 = 10%; 0 = tắt)', createOnly: true },
  { key: 'affiliate.pit_withhold_threshold', value: 5000000, category: 'affiliate', description: 'Tổng hoa hồng chuyển vào Ví trong tháng (giờ VN) từ số tiền này trở lên thì khấu trừ thuế TNCN (đồng)', createOnly: true },

  // Dealer
  { key: 'dealer.max_discount_pct', value: 0.45, category: 'dealer', description: 'Chiết khấu tối đa hard cap' },
  // Hạn gửi yêu cầu nhận thưởng mốc sau khi kỳ kết thúc (dealer.service). createOnly: không ghi đè giá trị admin.
  { key: 'dealer.reward_claim_grace_days', value: 30, category: 'dealer', description: 'Số ngày sau khi kỳ (quý/năm) kết thúc mà đại lý vẫn được gửi yêu cầu nhận thưởng mốc đã đạt trong kỳ đó', createOnly: true },
  // Luật đơn sỉ đã chốt (nhóm C): tối thiểu 3 triệu, miễn phí giao từ 5 triệu, khoá mua chịu khi quá hạn (dealer.service placeOrder).
  { key: 'dealer.min_order_value_vnd', value: 3_000_000, category: 'dealer', description: 'Đơn đại lý tối thiểu (đ, tính trên tiền hàng, chưa gồm phí giao). 0 = không chặn', createOnly: true },
  { key: 'dealer.free_ship_threshold_vnd', value: 5_000_000, category: 'dealer', description: 'Đơn đại lý từ mức tiền hàng này (đ) thì miễn phí giao; dưới mức này thu phí giao', createOnly: true },
  { key: 'dealer.shipping_fee_below_threshold_vnd', value: 19_000, category: 'dealer', description: 'Phí giao (đ) của đơn đại lý dưới ngưỡng miễn phí giao. Mặc định bằng phí giao phẳng của đơn lẻ (shipping.flat_fee_below_threshold)', createOnly: true },
  { key: 'dealer.block_credit_when_overdue', value: true, category: 'dealer', description: 'true = đại lý còn nợ đơn quá hạn theo điều kiện thanh toán của bậc (NET n ngày) không đặt được đơn ghi công nợ, vẫn đặt được đơn trả trước. false = không khoá', createOnly: true },
  { key: 'dealer.bonus_topup_window_days', value: 60, category: 'dealer', description: 'Số ngày sau ngày cuối quý mà đơn của quý chốt muộn hơn ngày chốt thưởng 10 vẫn được trả bù thưởng quý (ghi vào công nợ đại lý). 0 hoặc dưới 10 = không trả bù (ngày chốt thưởng là ngày 10)', createOnly: true },
  // Bảng bậc thưởng doanh số quý, bằng mặc định cứng trong DealerService.bonusTiers. createOnly: giá trị admin đã đổi không bị seed chạy lại ghi đè.
  { key: 'dealer.quarterly_bonus_tiers', value: [{ min: 50_000_000, pct: 2 }, { min: 100_000_000, pct: 3 }, { min: 200_000_000, pct: 4 }], category: 'dealer', description: 'Bậc thưởng doanh số quý cho đại lý: danh sách {min: doanh số đã chốt của quý (đồng), pct: phần trăm thưởng}, ít nhất một bậc (tối đa 10 bậc), ngưỡng min tăng dần, pct lớn hơn 0 và tối đa 10 (3 nghĩa là 3%), pct của bậc sau bằng hoặc cao hơn bậc trước (không giảm), pct tối đa 1 chữ số thập phân (2,5 được; 2,55 không). Đổi bậc có hiệu lực cho quý CHƯA trả thưởng (từ lần trả ngày 10 kế tiếp); quý đã trả thưởng giữ bảng bậc đã chụp lúc trả (bảng dealer_quarter_bonus_tiers) cho trả bù và thu hồi, không đổi theo', createOnly: true },

  // Game
  { key: 'game.streak_7_bonus', value: { seeds: 30 }, category: 'game', description: 'Bonus chuỗi 7 ngày' },
  { key: 'game.spin_buy_cost_points', value: 10_000, category: 'game', description: 'Điểm Xanh đổi 1 lượt quay' },
  { key: 'game.spin_buy_daily_limit', value: 5, category: 'game', description: 'Max mua lượt/ngày' },
  { key: 'game.quiz_daily_count', value: 5, category: 'game', description: 'Số quiz/ngày' },
  { key: 'game.daily_login_seeds', value: 15, category: 'game', description: '💧 khi mở app/check-in' },
  { key: 'game.tank_capacity', value: 1000, category: 'game', description: 'Sức chứa bình nước (💧)' },
  { key: 'game.harvest_coupon_daily_cap', value: 1, category: 'game', description: 'Trần số coupon thu hoạch/ngày/user — chống farm nước→coupon (P0-1)' },
  { key: 'game.spin_voucher_min_order_multiplier', value: 6, category: 'game', description: 'Voucher trúng vòng quay dùng cho đơn từ (giá trị × hệ số này); 6 = như quà đổi điểm 50.000đ/300.000đ', createOnly: true },
  { key: 'game.harvest_coupon_min_order', value: 199000, category: 'game', description: 'Đơn tối thiểu (đ) để dùng coupon thu hoạch (lô nhà + lô phụ); không bao giờ thấp hơn giá trị coupon', createOnly: true },
  { key: 'game.dew_seeds', value: 15, category: 'game', description: '💧 giọt sương sáng/ngày' },
  { key: 'game.streak_freeze_cost', value: 40, category: 'game', description: '💧 mua 1 vé giữ lửa (streak-freeze)' },
  { key: 'game.streak_repair_cost', value: 50, category: 'game', description: 'Giá 💧 hồi sinh chuỗi đã mất' },
  { key: 'game.streak_repair_window_hours', value: 48, category: 'game', description: 'Cửa sổ (giờ) được hồi sinh sau khi mất chuỗi' },
  { key: 'game.streak_repair_cooldown_days', value: 30, category: 'game', description: 'Số ngày giữa 2 lần hồi sinh chuỗi' },
  { key: 'game.max_plots', value: 5, category: 'game', description: 'Số lô đất tối đa/user (gồm lô nhà)' },
  { key: 'game.plot_unlock_seed_base', value: 100, category: 'game', description: '💧 mở lô đất (giá = base × số thứ tự lô)' },
  { key: 'game.plot_target', value: 600, category: 'game', description: '💧 cần để thu hoạch 1 cây ở lô phụ' },
  { key: 'game.tree_target_ladder', value: [60, 300, 600], category: 'game', description: '💧 cần để thu hoạch cây nhà thứ 1, 2, 3+ (quá độ dài dùng phần tử cuối); lô phụ dùng game.plot_target' },
  { key: 'game.first_harvest_points', value: 2000, category: 'game', description: 'Điểm Xanh thưởng lần thu hoạch cây đầu tiên (cây mầm, không mã, khách vãng lai không nhận)', createOnly: true },
  { key: 'game.first_checkin_bonus', value: 50, category: 'game', description: '💧 quà một lần cho lần điểm danh đầu tiên' },
  { key: 'game.comeback_gap_days', value: 7, category: 'game', description: 'Số ngày vắng tối thiểu để nhận quà quay lại' },
  { key: 'game.comeback_seeds', value: 60, category: 'game', description: '💧 quà quay lại khi điểm danh sau khi vắng từ game.comeback_gap_days ngày' },
  { key: 'game.order_seeds', value: 100, category: 'game', description: '💧 thưởng mỗi đơn giao thành công (0 = tắt thưởng nước theo đơn)' },
  { key: 'game.order_seeds_pending_days', value: 30, category: 'game', description: 'Đơn giao khi khách chưa mở game chỉ được cộng 💧 nếu giao trong chừng này ngày tính tới lúc mở game đầu tiên (0 = không cộng đơn chờ)' },
  { key: 'game.order_seeds_weekly_cap', value: 300, category: 'game', description: 'Tối đa 💧 nhận từ đơn hàng mỗi tuần giờ VN, thứ Hai đến Chủ nhật (0 = tắt)' },
  { key: 'game.harvest_coupon_monthly_cap', value: 4, category: 'game', description: 'Trần số mã thu hoạch/tháng/user (lô nhà + lô phụ, tính từ đầu tháng giờ VN)' },
  { key: 'game.quiz_wrong_seeds', value: 2, category: 'game', description: '💧 khi trả lời sai câu đố' },
  // 5 game mini (game/mini): cờ mặc định TẮT, trần theo tài khoản/thiết bị/toàn hệ thống. createOnly: deploy lại không đổi giá trị admin đã đặt.
  // Trùng dòng INSERT của migration 20261117083000_game_mini_core; máy chủ kẹp biên khi đọc (game-mini.settings.ts).
  { key: 'game.mini.enabled', value: false, category: 'game', description: 'Bật 5 game mini có thưởng (Đúng Thùng, Đố Xanh, Ghép Cặp, Đoán Xuất Xứ, Giỏ Đúng Việc). Tắt thì API trả 404 GAME_DISABLED và lối vào ẩn.', createOnly: true },
  { key: 'game.mini.sort.enabled', value: false, category: 'game', description: 'Bật game Đúng Thùng (phân loại rác); cần thêm game.mini.enabled.', createOnly: true },
  { key: 'game.mini.daily_quiz.enabled', value: false, category: 'game', description: 'Bật game Đố Xanh Mỗi Ngày; làm xong tính là điểm danh của ngày. Cần thêm game.mini.enabled.', createOnly: true },
  { key: 'game.mini.match.enabled', value: false, category: 'game', description: 'Bật game Ghép Cặp Nguyên Liệu – Công Dụng; cần thêm game.mini.enabled.', createOnly: true },
  { key: 'game.mini.origin.enabled', value: false, category: 'game', description: 'Bật game Đoán Xuất Xứ; cần thêm game.mini.enabled.', createOnly: true },
  { key: 'game.mini.basket.enabled', value: false, category: 'game', description: 'Bật game Giỏ Đúng Việc; cần thêm game.mini.enabled.', createOnly: true },
  { key: 'game.mini.kitchen_swap.enabled', value: false, category: 'game', description: 'Bật game Căn Bếp Xanh (đổi đồ ở 3 góc nhà sang sản phẩm Tubu trong 45 giây, chỉ trên web); cần thêm game.mini.enabled và ít nhất 10 món đã bật trong admin, trải trên ít nhất 3 góc nhà có đủ sản phẩm còn hàng.', createOnly: true },
  { key: 'game.mini.eco_merge.enabled', value: true, category: 'game', description: 'Bật game Ghép Mầm Xanh (ghép ô cây 4×4 tới Rừng Tubu trong 3 phút); cần thêm game.mini.enabled. Không cần mục nội dung.', createOnly: true },
  { key: 'game.mini.green_conveyor.enabled', value: true, category: 'game', description: 'Bật game Băng Chuyền Xanh (phân 24 món vào Tái chế, Hữu cơ, Refill trong 30 giây); cần thêm game.mini.enabled. Không cần mục nội dung.', createOnly: true },
  { key: 'game.mini.rounds_per_game_per_day', value: 2, category: 'game', description: 'Số ván có thưởng mỗi game mỗi ngày (Đố Xanh tối đa 1 vì cùng bộ câu cả ngày); chơi tiếp vẫn được, không thưởng. 0–10.', createOnly: true },
  { key: 'game.mini.water_daily_cap', value: 40, category: 'game', description: 'Tổng 💧 từ 5 game mini mỗi tài khoản mỗi ngày. 0–200.', createOnly: true },
  { key: 'game.mini.points_daily_cap', value: 100, category: 'game', description: 'Tổng Điểm Xanh từ 5 game mini mỗi tài khoản mỗi ngày (1 điểm = 1đ). 0–500.', createOnly: true },
  { key: 'game.mini.accounts_per_device_per_day', value: 2, category: 'game', description: 'Số tài khoản được thưởng game mini trên cùng một thiết bị mỗi ngày (lớp ma sát: mã thiết bị do ứng dụng gửi). 1–10.', createOnly: true },
  { key: 'game.mini.global_points_daily_budget', value: 200_000, category: 'game', description: 'Tổng Điểm Xanh game mini phát cho mọi tài khoản mỗi ngày; chạm trần thì các ván sau chỉ nhận 💧. 0–1.000.000.', createOnly: true },
  { key: 'game.mini.min_account_age_hours', value: 0, category: 'game', description: 'Tài khoản tạo chưa đủ số giờ này thì chơi game mini không có thưởng (0 = không chặn). 0–720.', createOnly: true },
  { key: 'game.album_enabled', value: false, category: 'game', description: 'Sổ tay Xanh trong Vườn Xanh: mỗi kiến thức đã gặp trong game mini thành một thẻ có nguồn, chế độ "Ôn 5 thẻ" không thưởng, 3 huy hiệu thuộc bài (0 điểm). Cần thêm game.mini.enabled. Tắt thì API sổ trả 404 và dòng lối vào ẩn.', createOnly: true },
  { key: 'game.matcher_enabled', value: false, category: 'game', description: 'Bật Chọn Chuẩn Xanh: 3 câu nhu cầu + 2 câu đố có nguồn, ra bộ 2–4 món còn hàng để thêm cả bộ vào giỏ (chỉ trên web; Mini hiện một dòng dẫn sang web). Cần bật nội dung matcher trong admin. Tắt thì API trả 404 và lối vào ẩn.', createOnly: true },
  // Nhịp hằng ngày (game/missions): cờ mặc định TẮT, trùng dòng INSERT của migration 20261117120000_engagement_daily_badges.
  { key: 'engagement.daily_missions_enabled', value: false, category: 'engagement', description: 'Bật 3 nhiệm vụ hằng ngày ở thẻ Nhiệm vụ (Vườn Xanh) và chấm nhắc ở thanh đáy. Chỉ chạy khi game.mini.enabled cũng bật: thưởng 💧 và Điểm Xanh tính chung trần, tuổi tài khoản tối thiểu và công tắc tổng của game mini.', createOnly: true },
  { key: 'engagement.badges_enabled', value: false, category: 'engagement', description: 'Bật hàng 8 huy hiệu ở màn Cá nhân (0 điểm, chỉ ghi nhận). Tắt thì không cấp huy hiệu mới và không hiện hàng.', createOnly: true },
  { key: 'seasonpass.checkin_xp', value: 10, category: 'game', description: 'XP season pass mỗi lần điểm danh' },
  {
    key: 'seasonpass.tiers',
    value: [
      { xp: 30, free: { type: 'SEEDS', amount: 20 }, premium: { type: 'POINTS', amount: 5000 } },
      { xp: 70, free: { type: 'SEEDS', amount: 30 }, premium: { type: 'POINTS', amount: 8000 } },
      { xp: 120, free: { type: 'SEEDS', amount: 40 }, premium: { type: 'POINTS', amount: 12_000 } },
      { xp: 200, free: { type: 'SEEDS', amount: 60 }, premium: { type: 'POINTS', amount: 20_000 } },
      { xp: 300, free: { type: 'SEEDS', amount: 80 }, premium: { type: 'POINTS', amount: 30_000 } },
    ],
    category: 'game',
    description: 'Bậc Season Pass',
  },
  { key: 'groupbuy.discount_pct', value: 15, category: 'groupbuy', description: '% giảm giá khi mua chung đủ người' },
  { key: 'groupbuy.target_size', value: 3, category: 'groupbuy', description: 'Số người cần để nhóm mua chung thành công' },
  { key: 'groupbuy.window_hours', value: 48, category: 'groupbuy', description: 'Số giờ nhóm mua chung mở trước khi hết hạn' },
  { key: 'groupbuy.max_open_per_user', value: 3, category: 'groupbuy', description: 'Trần số nhóm mua chung OPEN cùng lúc/user — chống spam mở nhóm (P0-2)' },
  { key: 'notifications.zns_quiet_start_hour', value: 21, category: 'notifications', description: 'Giờ VN (0-23) bắt đầu giờ nghỉ Zalo, đi cùng notifications.zns_quiet_start_minute: tin ZNS tới trong giờ nghỉ được hoãn tới hết giờ nghỉ, không bỏ. Giờ và phút bắt đầu bằng giờ và phút kết thúc = tắt giờ nghỉ' },
  { key: 'notifications.zns_quiet_start_minute', value: 30, category: 'notifications', description: 'Phút (0-59) bắt đầu giờ nghỉ Zalo, đi cùng notifications.zns_quiet_start_hour (21 và 30 = từ 21:30). Tin ZNS trong giờ nghỉ được hoãn tới hết giờ nghỉ, không bỏ; tin Zalo OA báo tặng thiện chí thì bỏ (tin trong app vẫn có)' },
  { key: 'notifications.zns_quiet_end_hour', value: 7, category: 'notifications', description: 'Giờ VN (0-23) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_minute (7 và 30: không gửi tin Zalo từ 21:30 tới 07:30)' },
  { key: 'notifications.zns_quiet_end_minute', value: 30, category: 'notifications', description: 'Phút (0-59) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_hour (7 và 30 = tới 07:30). Giờ và phút bắt đầu bằng giờ và phút kết thúc = tắt giờ nghỉ' },
  { key: 'notifications.zns_promo_monthly_cap', value: 2, category: 'notifications', description: 'Số tin ZNS khuyến mãi/hậu mãi tối đa mỗi khách mỗi tháng (giờ VN); đủ thì bỏ kênh ZNS, tin trong app vẫn gửi. 0 = không giới hạn' },
  { key: 'notify.promo_require_confirmed_enabled', value: false, category: 'notify', description: 'Cổng đồng ý tin khuyến mãi: bật thì tin khuyến mãi qua ZNS và nhắc mua lại chỉ gửi cho khách đã có mốc đồng ý (notifyPromoAt). Tin khuyến mãi trong app (ngoài nhắc mua lại) và tin đơn hàng không bị ảnh hưởng; nhắc mua lại ngừng hẳn (cả trong app) với khách chưa có mốc. Cũng áp cho nhắc giỏ qua MSS. Tắt (mặc định) = gửi như cũ cho khách bật nhận khuyến mãi. Xem số khách bị ảnh hưởng ở GET /admin/notifications/promo-consent-gap trước khi bật.', createOnly: true },
  { key: 'notify.review_notice_enabled', value: false, category: 'notify', description: 'Tin trong app khi mã quét của khách chuyển sang chờ nhân viên kiểm tra (REVIEW): bật thì khách nhận một tin xác nhận đã nhận mã, không hứa số ngày hay số điểm. Mỗi lượt gửi mã chỉ một tin. Tắt (mặc định) = không gửi tin này.', createOnly: true },
  { key: 'notify.cards_enabled', value: false, category: 'notify', description: 'Thẻ dữ liệu trong tin điểm và tin đơn: bật thì payload tin trong app có thêm khoá card (loại, trạng thái, số điểm, ngày dự kiến cộng điểm, mã đơn) để app vẽ thẻ; không có tên, SĐT, địa chỉ. Tắt (mặc định) = payload như cũ.', createOnly: true },
  { key: 'notify.proactive_cap_enabled', value: false, category: 'notify', description: 'Trần tin chủ động mỗi khách trên kênh ngoài app (ZNS): nhắc giỏ, mua lại, điểm sắp hết hạn, nhắc chuỗi, hàng về, khuyến mãi. Tin đơn hàng, thanh toán, đổi trả, đổi rác, bảo mật không bao giờ bị trần. Tắt thì gửi như cũ.', createOnly: true },
  { key: 'notify.proactive_per_day', value: 2, category: 'notify', description: 'Số tin chủ động ngoài app tối đa mỗi khách mỗi ngày (giờ Việt Nam) khi trần tin chủ động bật. Số nguyên từ 1.', createOnly: true },
  { key: 'notify.proactive_per_week', value: 4, category: 'notify', description: 'Số tin chủ động ngoài app tối đa mỗi khách trong 7 ngày gần nhất khi trần tin chủ động bật. Số nguyên từ 1.', createOnly: true },
  { key: 'notify.order_email_fallback_enabled', value: false, category: 'notify', description: 'Gửi email xác nhận đơn (mã đơn, món, tổng tiền, link xem đơn, lời mời kết bạn Zalo Tubu Tree) khi tin Zalo của MSS không tới khách và không có ZNS nào đi: tối đa một email mỗi đơn, tới email tài khoản hoặc email xuất hoá đơn VAT. Cần cấu hình SMTP của email báo động. Tắt thì không gửi.', createOnly: true },
  { key: 'payment.bank_bin', value: '970407', category: 'payment', description: 'Mã ngân hàng Napas (BIN) nhận chuyển khoản — 970407 = Techcombank' },
  { key: 'payment.bank_account_no', value: '8386790906', category: 'payment', description: 'Số tài khoản nhận chuyển khoản (VietQR)' },
  { key: 'payment.bank_account_name', value: 'CONG TY TNHH TUBU TREE', category: 'payment', description: 'Tên chủ tài khoản (hiển thị; in hoa không dấu)' },
  { key: 'payment.bank_name', value: 'Ngân hàng TMCP Kỹ Thương Việt Nam', category: 'payment', description: 'Tên ngân hàng (hiển thị)' },
  {
    key: 'game.spin_prizes',
    value: [
      { id: 'p1', name: '5.000 điểm Xanh', weight: 30, rewardType: 'POINTS', value: 5000 },
      { id: 'p2', name: '10.000 điểm Xanh', weight: 22, rewardType: 'POINTS', value: 10_000 },
      { id: 'p3', name: '20.000 điểm Xanh', weight: 12, rewardType: 'POINTS', value: 20_000 },
      { id: 'p4', name: 'Voucher 20k', weight: 10, rewardType: 'COUPON', value: 20000 },
      { id: 'p5', name: '30 💧', weight: 15, rewardType: 'SEEDS', value: 30 },
      { id: 'p6', name: 'Voucher 50k', weight: 4, rewardType: 'COUPON', value: 50000 },
      { id: 'p7', name: '50.000 điểm Xanh', weight: 5, rewardType: 'POINTS', value: 50_000 },
      { id: 'p8', name: 'Chúc may mắn lần sau', weight: 2, rewardType: 'NONE', value: 0 },
    ],
    category: 'game',
    description: 'Bảng giải vòng quay + trọng số xác suất',
    // Admin chỉnh bảng giải ở tab Cấu hình: deploy lại không đặt lại về bảng này.
    createOnly: true,
  },

  // Shipping
  { key: 'shipping.free_threshold', value: 199000, category: 'shipping', description: 'Đơn ≥ 199k được freeship' },
  { key: 'shipping.flat_fee_below_threshold', value: 19000, category: 'shipping', description: 'Phí cố định khi đơn < 199k' },
  // null = chưa đặt: app ẩn dòng "Giao dự kiến" thay vì hứa số ngày chủ shop chưa chốt. Khoá phải CÓ dòng để admin
  // bật được từ tab Cấu hình (tab chỉ liệt kê dòng đã tồn tại). createOnly: deploy lại không xoá số admin đã đặt.
  { key: 'shipping.eta_min_days', value: Prisma.JsonNull, category: 'shipping', description: 'Giao dự kiến: số ngày tối thiểu (0-60). Để null thì app ẩn dòng "Giao dự kiến"', createOnly: true },
  { key: 'shipping.eta_max_days', value: Prisma.JsonNull, category: 'shipping', description: 'Giao dự kiến: số ngày tối đa (0-60, không nhỏ hơn mức tối thiểu). Để null thì app ẩn dòng "Giao dự kiến"', createOnly: true },
  { key: 'shipping.warehouse_schedule', value: { cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], holidays: [], hcmDays: [1, 2], provinceDays: [2, 4] }, category: 'shipping', description: 'Lịch kho Tubu HCM cho ngày nhận dự kiến ở trang sản phẩm và thanh toán (khi bật shipping.pdp_eta_enabled): cutoff = giờ cắt đơn theo giờ VN (HH:mm), workDays = ngày kho làm (0 = Chủ nhật, 1 = Thứ 2 … 6 = Thứ 7), holidays = ngày nghỉ lễ (YYYY-MM-DD), hcmDays / provinceDays = [ít nhất, nhiều nhất] ngày làm việc giao tới TP.HCM / tỉnh khác. Đặt trước giờ cắt vào ngày kho làm thì xuất kho trong ngày, sau đó dời sang ngày làm việc kế tiếp.', createOnly: true },
  { key: 'shipping.zone_days_off', value: { food: { dates: [], weekdays: [] }, flower: { dates: [], weekdays: [] } }, category: 'shipping', description: 'Ngày nghỉ giao của khu Thực phẩm (food) và Hoa (flower): dates = ngày nghỉ (YYYY-MM-DD), weekdays = thứ nghỉ hằng tuần (0 = Chủ nhật, 1 = Thứ 2 … 6 = Thứ 7). Đơn Thực phẩm và đơn định kỳ nhảy sang ngày giao được kế tiếp, khách không chọn được ngày nghỉ cho hoa; đơn đã đặt giữ nguyên ngày. Nghỉ liền tối đa 12 ngày với Thực phẩm, 28 ngày với Hoa. Để trống thì giao mọi ngày.', createOnly: true },
  { key: 'shipping.tier_freeship_overrides', value: { LOC_BIEC: 99000, DAI_THU: 0, CO_THU: 0 }, category: 'shipping', description: 'Hạng được freeship trước ngưỡng' },
  // Gomdon (thu gom tái chế): createOnly — admin sửa kho/cân nặng/công tắc, deploy chạy lại seed KHÔNG
  // được reset. Tài khoản Gomdon (phone/password) KHÔNG nằm ở đây: đặt qua env GOMDON_PHONE/
  // GOMDON_PASSWORD (không lộ mật khẩu ở GET /admin/config + lịch sử config).
  {
    key: 'shipping.gomdon.config',
    value: {
      defaultWarehouse: {
        name: 'Fuwa3e Tubu HCM',
        phone: '0899149229',
        address: 'Golf Park, 1 đường số 2',
        ward: 'Phường Long Bình',
        district: 'Thành phố Thủ Đức',
        province: 'Thành phố Hồ Chí Minh',
      },
      defaultWeightFallback: 500,
    },
    category: 'shipping',
    description: 'Gomdon (đơn đổi hàng thu gom tái chế): kho lấy hàng + cân nặng mặc định (gram). Tài khoản đặt qua env GOMDON_PHONE/GOMDON_PASSWORD.',
    createOnly: true,
  },
  {
    key: 'shipping.gomdon.recycling_enabled',
    value: false,
    category: 'shipping',
    description: 'Công tắc kỹ thuật Gomdon. Khách chỉ thấy Thu kèm đơn khi bật thêm waste.enabled và waste.lane_pickup_enabled (cần Gomdon đã cấu hình env).',
    createOnly: true,
  },

  // Return
  // Khoá code đọc là 'returns.window_days' (orders.service + affiliate.service). Bản cũ seed nhầm
  // 'return.window_days' = 15 (không ai đọc) → hiệu lực thật luôn là mặc định 7, khớp chính sách đang
  // công bố trên app ("đổi/trả trong 7 ngày"). createOnly: admin chỉnh rồi thì seed không reset.
  { key: 'returns.window_days', value: 7, category: 'return', description: 'Số ngày từ khi giao (DELIVERED) được yêu cầu đổi/trả', createOnly: true },

  // Trang /chinh-sach/:loai của web (legal-config.controller). Rỗng = web dùng bản nháp mặc định "chờ duyệt"; admin dán nội
  // dung đã duyệt (markdown) vào đây là thay thế. createOnly: nội dung đã duyệt không bị seed ghi đè.
  { key: 'legal.dieu-khoan', value: '', category: 'legal', description: 'Nội dung trang Điều khoản sử dụng (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.bao-mat', value: '', category: 'legal', description: 'Nội dung trang Chính sách bảo mật (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.doi-tra', value: '', category: 'legal', description: 'Nội dung trang Chính sách đổi trả (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.van-chuyen', value: '', category: 'legal', description: 'Nội dung trang Chính sách vận chuyển (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.thanh-toan', value: '', category: 'legal', description: 'Nội dung trang Chính sách và hình thức thanh toán (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.gia', value: '', category: 'legal', description: 'Nội dung trang Chính sách giá (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.khieu-nai', value: '', category: 'legal', description: 'Nội dung trang Phương thức tiếp nhận và giải quyết phản ánh, khiếu nại (markdown). Để trống = bản nháp mặc định', createOnly: true },
  { key: 'legal.dieu-kien-cung-cap', value: '', category: 'legal', description: 'Nội dung trang Điều kiện và hạn chế cung cấp hàng hoá (markdown). Để trống = bản nháp mặc định', createOnly: true },

  // Remarketing — nhắc giỏ bỏ quên + voucher sắp hết hạn (cron RemarketingService).
  { key: 'remarketing.cart_abandon_min_hours', value: 6, category: 'remarketing', description: 'Giỏ bỏ quên ít nhất N giờ mới nhắc' },
  { key: 'remarketing.cart_abandon_max_hours', value: 72, category: 'remarketing', description: 'Không nhắc giỏ cũ quá N giờ' },
  { key: 'remarketing.voucher_expiry_days', value: 3, category: 'remarketing', description: 'Nhắc voucher cá nhân sắp hết hạn trong N ngày tới' },

  // Reorder reminder (§6.14.7, cron LifecycleService.sendReorderReminders) — trước đây 2 số này
  // hardcode fallback 60/0.85 (≈51 ngày), TRỄ HƠN cửa sổ north-star "đơn thứ 2 trong 30 ngày".
  // createOnly: admin tự tinh chỉnh theo tốc độ tiêu dùng thật của ngành hàng — deploy lại KHÔNG
  // được reset về mặc định. Mặc định mới 30×0.8 = nhắc ở ngày 24, còn dư ~6 ngày để khách đặt lại
  // trước khi hết cửa sổ 30 ngày (thay vì trễ 21 ngày như trước).
  { key: 'reorder.default_cycle_days', value: 30, category: 'reorder', description: 'Số ngày chu kỳ tiêu dùng mặc định (mọi SKU) dùng để tính hạn nhắc mua lại', createOnly: true },
  { key: 'reorder.remind_ratio', value: 0.8, category: 'reorder', description: 'Tỉ lệ của chu kỳ tại đó gửi nhắc (0.8 × cycle_days = ngày nhắc)', createOnly: true },

  // Chấm công (Phase C) — nhập IP/toạ độ công ty thật qua hub/DB trước khi dùng.
  { key: 'attendance.office_ips', value: [], category: 'attendance', description: 'Danh sách IP/CIDR nội bộ được phép checkin' },
  // office_lat / office_lng: KHÔNG seed (để null mặc định) — admin nhập toạ độ thật qua config.
  { key: 'attendance.radius_m', value: 150, category: 'attendance', description: 'Bán kính GPS cho phép (m)' },
  { key: 'attendance.late_grace_min', value: 30, category: 'attendance', description: 'Trễ quá X phút thì phạt' },
  { key: 'attendance.checkin_early_min', value: 60, category: 'attendance', description: 'Cho checkin sớm nhất X phút trước giờ vào ca (chặn checkin vào ca của ngày khác)' },
  { key: 'attendance.late_fine', value: 10000, category: 'attendance', description: 'Tiền phạt đi trễ (VND)' },
  { key: 'attendance.cancel_notice_days', value: 3, category: 'attendance', description: 'Huỷ ca báo trước X ngày' },
  { key: 'attendance.emergency_cap_month', value: 3, category: 'attendance', description: 'Số lần huỷ đột xuất miễn phạt/tháng' },
  // CHƯA ĐƯỢC DÙNG: cron chỉ đóng phiên khi quá giờ hết ca, cố ý không cắt theo heartbeat (cất
  // điện thoại vào túi là bình thường, cắt theo heartbeat sẽ cắt nhầm về ~0 giờ công). Mô tả cũ
  // ghi "→ auto checkout" khiến admin tưởng đang bật chống gian lận.
  { key: 'attendance.heartbeat_stale_min', value: 10, category: 'attendance', description: 'Ngưỡng coi heartbeat là cũ (hiện CHƯA dùng để tự checkout)' },
  { key: 'attendance.enforce_ip', value: true, category: 'attendance', description: 'Bật kiểm IP (tắt nếu chưa có IP tĩnh)' },
  // C-056: GPS nhảy một nhịp không được tự chấm ra. createOnly: admin chỉnh theo độ ổn định GPS thực tế
  // của văn phòng, deploy lại không được reset.
  { key: 'attendance.out_of_range_max_count', value: 3, category: 'attendance', description: 'Tự checkout (OUT_OF_RANGE) sau X heartbeat ngoài vùng LIÊN TIẾP (miniapp gửi 3 phút/nhịp; tối thiểu 1)', createOnly: true },
  { key: 'attendance.out_of_range_max_min', value: 15, category: 'attendance', description: 'Hoặc tự checkout khi chuỗi ngoài vùng kéo dài quá X phút (heartbeat thưa vì app bị cất đi)', createOnly: true },
  // Job dọn log theo lô (data-retention.service.ts, C-046/Q-21). createOnly: admin chỉnh rồi thì seed không reset.
  { key: 'retention.analytics_events_days', value: 395, category: 'retention', description: 'Giữ analytics_events thô bao nhiêu ngày (13 tháng; sàn 90)', createOnly: true },
  { key: 'retention.notification_logs_days', value: 180, category: 'retention', description: 'Giữ notification_logs bao nhiêu ngày (sàn 30)', createOnly: true },
  { key: 'retention.webhook_events_days', value: 90, category: 'retention', description: 'Giữ log webhook Pancake/Gomdon/tin nhắn OA bao nhiêu ngày (sàn 14)', createOnly: true },
  { key: 'retention.refresh_sessions_days', value: 30, category: 'retention', description: 'Xoá refresh token đã thu hồi/hết hạn quá bao nhiêu ngày (sàn 7)', createOnly: true },
  { key: 'retention.cashback_clicks_days', value: 180, category: 'retention', description: 'Giữ lượt bấm hoàn tiền mua sắm (cashback_clicks) bao nhiêu ngày (sàn 60)', createOnly: true },
  // Chat CSKH qua nhóm Zalo. createOnly: admin chỉnh rồi thì seed không reset; migration 20261023100000_support_chat tạo cùng các dòng cho PROD.
  { key: 'chat.enabled', value: false, category: 'chat', description: 'Bật chat CSKH trong Mini App và web. Tắt thì khách không gửi được tin mới, lịch sử vẫn xem được.', createOnly: true },
  { key: 'chat.zalo_group_id', value: '', category: 'chat', description: 'Mã nhóm Zalo nhận tin chuyển từ khách (chọn ở tab Chat CSKH, không gõ tay).', createOnly: true },
  { key: 'chat.hours', value: { start: '08:00', end: '21:00' }, category: 'chat', description: 'Giờ nhân viên trả lời chat (giờ VN, dạng HH:MM). Ngoài giờ khách nhận lời nhắn tự động một lần mỗi ngày.', createOnly: true },
  { key: 'chat.off_hours_text', value: 'Tubu Tree trả lời từ 8:00 đến 21:00 mỗi ngày. Tin của bạn đã được ghi lại, nhân viên sẽ trả lời khi vào giờ.', category: 'chat', description: 'Lời nhắn tự động gửi khách khi nhắn ngoài giờ.', createOnly: true },
  { key: 'retention.support_chat_days', value: 365, category: 'retention', description: 'Giữ tin chat CSKH và lần chuyển sang Zalo bao nhiêu ngày (sàn 90)', createOnly: true },
  // Giỏ khách trên web. createOnly: admin bật rồi thì seed không tắt lại; migration 20261117030000_web_guest_cart_flag tạo cùng dòng cho PROD.
  { key: 'web.guest_cart_enabled', value: false, category: 'web', description: 'Khách chưa đăng nhập trên web được thêm món vào giỏ và xem giỏ (giá, tạm tính, Miễn phí giao hàng); đăng nhập vẫn bắt buộc ở bước đặt hàng. Tắt thì khách bấm mua là sang trang đăng nhập như cũ.', createOnly: true },
  { key: 'web.guest_checkout_enabled', value: false, category: 'web', description: 'Khách chưa đăng nhập trên web đặt hàng bằng số điện thoại (không cần Zalo), theo dõi đơn bằng đường dẫn riêng. Không dùng mã giảm giá, Điểm Xanh, giá Giờ vàng; không tích điểm. Tắt thì trang thanh toán bắt đăng nhập như cũ.', createOnly: true },
  { key: 'checkout.guest_blocked_phones', value: [], category: 'checkout', description: 'Danh sách SĐT (dạng 0xxxxxxxxx) không được đặt hàng khi chưa đăng nhập. Khách nhận lời mời đăng nhập Zalo, không biết mình bị chặn.', createOnly: true },
  { key: 'waste.enabled', value: false, category: 'waste', description: 'Cờ tổng của chương trình Đổi rác lấy quà, tắt thì khách không tạo được yêu cầu mới và bàn đại lý bị chặn, kho vẫn xử lý yêu cầu đã có.', createOnly: true },
  { key: 'waste.lane_dropoff_enabled', value: true, category: 'waste', description: 'Bật cách giao Mang tới điểm nhận cho yêu cầu mới.', createOnly: true },
  { key: 'waste.lane_mailin_enabled', value: true, category: 'waste', description: 'Bật cách giao Gửi về kho cho yêu cầu mới.', createOnly: true },
  { key: 'waste.lane_pickup_enabled', value: false, category: 'waste', description: 'Bật cách giao Thu kèm đơn cho yêu cầu mới, còn cần cờ Gomdon hiện có.', createOnly: true },
  { key: 'waste.mailin_min_points', value: 15_000, category: 'waste', description: 'Số Điểm Xanh tối thiểu của một gói gửi kho, không được lớn hơn trần điểm tháng của khách.', createOnly: true },
  { key: 'waste.pickup_min_points', value: 3_000, category: 'waste', description: 'Số Điểm Xanh tối thiểu của một gói thu kèm đơn, không được lớn hơn trần điểm tháng của khách.', createOnly: true },
  { key: 'waste.customer_monthly_cap_points', value: 60_000, category: 'waste', description: 'Trần Điểm Xanh mỗi khách được cộng từ đổi rác trong một tháng.', createOnly: true },
  { key: 'waste.max_open_requests', value: 2, category: 'waste', description: 'Số yêu cầu đổi rác một khách được mở cùng lúc.', createOnly: true },
  { key: 'waste.request_hold_days', value: 7, category: 'waste', description: 'Số ngày giữ chỗ một yêu cầu và chờ khách nhập mã vận đơn.', createOnly: true },
  { key: 'waste.pickup_wait_days', value: 14, category: 'waste', description: 'Số ngày chờ hàng thu kèm về kho sau khi đơn mua đã giao.', createOnly: true },
  { key: 'waste.in_transit_review_days', value: 30, category: 'waste', description: 'Yêu cầu gửi kho đang vận chuyển quá ngần này ngày thì vào danh sách admin xem lại.', createOnly: true },
  { key: 'waste.mailin_max_weight_kg', value: 20, category: 'waste', description: 'Khối lượng tối đa của mỗi kiện gửi kho, tính bằng kg, theo giới hạn của hãng chuyển phát.', createOnly: true },
  { key: 'waste.mailin_max_edge_cm', value: 50, category: 'waste', description: 'Cạnh dài tối đa của mỗi kiện gửi kho, tính bằng cm.', createOnly: true },
  { key: 'waste.shortfall_lock_pct', value: 50, category: 'waste', description: 'Yêu cầu hoàn tất mà điểm cộng chưa tới (100 trừ ngần này) phần trăm điểm ước tính thì tính là một lần nhận thiếu.', createOnly: true },
  { key: 'waste.shortfall_lock_streak', value: 2, category: 'waste', description: 'Số lần nhận thiếu liền nhau thì khoá đường gửi kho và thu kèm đơn của khách.', createOnly: true },
  { key: 'waste.staff_daily_cap_points', value: 1_000_000, category: 'waste', description: 'Trần Điểm Xanh mỗi nhân viên kho hoặc điểm nhận được xác nhận trong một ngày.', createOnly: true },
  { key: 'waste.gift_claim_days', value: 60, category: 'waste', description: 'Số ngày nhận quà bằng mã. Hết hạn thì quà tự huỷ và hoàn điểm, trừ khách bị khoá, bị thu hồi hoặc đã xoá tài khoản: admin xử lý.', createOnly: true },
  { key: 'waste.point_inactive_days', value: 60, category: 'waste', description: 'Điểm nhận đối tác không có lượt xác nhận nào quá ngần này ngày kể từ lần xác nhận cuối hoặc lần kích hoạt thì bị ẩn khỏi danh sách khách.', createOnly: true },
  { key: 'waste.mailin_fee_table', value: { zones: [], defaultZone: { name: 'Toàn quốc', low: 30_000, high: 85_000 } }, category: 'waste', description: 'Bảng ước tính phí ship gửi kho theo vùng tỉnh, mỗi vùng có phí thấp và phí cao, cộng một vùng mặc định cho tỉnh chưa xếp.', createOnly: true },
  { key: 'waste.alert_thresholds', value: { quotaPacePct: 60, quotaPaceDays: 10, fullMatchPct: 95, fullMatchMinSample: 10, repeatCustomerCount: 3, repeatCustomerDays: 7, avgUnitsFactor: 2, lookupMissCount: 10, lookupMissDays: 1, staffDirectCount: 5, staffDirectDays: 7 }, category: 'waste', description: 'Ngưỡng cảnh báo bất thường về điểm nhận và người xác nhận, chỉ để admin xem, không tự khoá ai.', createOnly: true },
  { key: 'waste.rules_text', value: '', category: 'waste', description: 'Thể lệ công khai của chương trình, tối đa 8000 ký tự, để trống thì mục Thể lệ hiện ghi chú sắp có.', createOnly: true },
  { key: 'waste.rules_version', value: '2026-10-17.1', category: 'waste', description: 'Số phiên bản thể lệ, tối đa 32 ký tự. Đổi số này khi sửa nội dung thể lệ để khách đồng ý lại.', createOnly: true },
  { key: 'waste.home_pickup_bank_transfer_enabled', value: false, category: 'waste', description: 'Bật cách chuyển khoản VietQR cho phần phí lấy rác tận nhà còn thiếu sau khi trừ Điểm Xanh, xác nhận tay bởi kế toán.', createOnly: true },
  { key: 'waste.fee_payment_ttl_hours', value: 24, category: 'waste', description: 'Số giờ giữ yêu cầu lấy rác tận nhà chờ khách chuyển khoản phí còn thiếu, quá hạn thì tự đóng.', createOnly: true },
  { key: 'mss.catalog_enrichment_enabled', value: false, category: 'mss', description: 'Lấy mô tả, ảnh, thành phần sản phẩm từ MSS. Tắt thì giữ nguồn hiện tại.', createOnly: true },
  { key: 'mss.order_events_enabled', value: false, category: 'mss', description: 'Gửi sự kiện đơn sang MSS để MSS nhắn tin Zalo cho khách đã đồng ý. Tắt thì không gửi gì.', createOnly: true },
  { key: 'mss.order_events_rollout_pct', value: 0, category: 'mss', description: 'Phần trăm đơn mới (0 đến 100) được gửi sự kiện tin Zalo khi cờ gửi sự kiện đơn bật.', createOnly: true },
  { key: 'mss.order_consent_prechecked', value: false, category: 'mss', description: 'Ô đồng ý nhận tin đơn qua Zalo có được tick sẵn ở bước đặt hàng không.', createOnly: true },
  { key: 'mss.order_recipient_enabled', value: false, category: 'mss', description: 'Gửi thêm tin giao hàng (không kèm giá) cho số người nhận khi khách bật ở bước đặt hàng.', createOnly: true },
  { key: 'mss.cart_abandoned_zalo_enabled', value: false, category: 'mss', description: 'Gửi giỏ bỏ quên sang MSS để nhắc khách một lần qua Zalo (chỉ khách đã đồng ý tin đơn qua Zalo và tin khuyến mãi, tối đa một lần mỗi 7 ngày). Chỉ có tác dụng khi MSS công bố năng lực cart.abandoned_zalo.', createOnly: true },
  { key: 'mss.order_bill_enabled', value: false, category: 'mss', description: 'Kèm link xem đơn + danh sách món (MSS vẽ ảnh hoá đơn) trong tin Zalo đặt đơn. Cần MSS công bố order_events.bill_v1.', createOnly: true },
  { key: 'mss.customer_sync_enabled', value: false, category: 'mss', description: 'Đồng bộ hồ sơ khách sang MSS. Tắt thì không gửi dữ liệu khách.', createOnly: true },
  { key: 'mss.order_push_enabled', value: false, category: 'mss', description: 'Đơn mới đi qua MSS thay vì đẩy thẳng Pancake. Chỉ ảnh hưởng đơn tạo sau khi bật.', createOnly: true },
  { key: 'mss.order_status_enabled', value: false, category: 'mss', description: 'Nhận trạng thái đơn từ MSS cho đơn đi đường MSS.', createOnly: true },
  { key: 'mss.invoice_enabled', value: false, category: 'mss', description: 'Yêu cầu hoá đơn điện tử qua MSS cho đơn đi đường MSS.', createOnly: true },
  { key: 'mss.catalog_shadow_enabled', value: false, category: 'mss', description: 'Đọc thử danh mục từ MSS để so với Pancake, không hiện cho khách.', createOnly: true },
  { key: 'mss.stock_sync_enabled', value: false, category: 'mss', description: 'Nhận tồn kho Pancake do MSS đẩy sang (POST /api/integrations/mss/catalog-sync) và áp ngay: hết hàng thì trang sản phẩm hiện "Báo tôi khi có hàng", về hàng thì gửi tin báo hàng về. Đồng bộ Pancake của Tubu vẫn chạy song song; số cũ hơn số đã áp bị bỏ. Tắt thì bỏ qua phần tồn MSS gửi.', createOnly: true },
  { key: 'mss.payment_rescue_cancel_enabled', value: false, category: 'mss', description: 'Huỷ đơn chuyển khoản chưa trả khi MSS báo quá hạn (webhook order-status, khối payment_rescue, hợp đồng W4-02): chỉ đơn BANK_TRANSFER đang chờ thanh toán, chưa có khoản tiền nào Pancake báo về và đã qua hạn thanh toán Tubu ghi cho khách. Hoàn kho, mã giảm giá, Điểm Xanh và báo khách một lần như cron tự huỷ. Tắt thì Tubu bỏ qua tin của MSS, cron tự huỷ vẫn chạy.', createOnly: true },
  { key: 'zones.enabled', value: false, category: 'zones', description: 'Bật các khu hàng riêng (thực phẩm, quà tặng): gian hàng khai báo ở "catalog.zone_storefronts" bị ẩn khỏi danh sách chung, tìm kiếm, bán chạy và kệ trang chủ, chỉ hiện khi khách lọc đúng gian hàng đó. Tắt, hoặc để trống danh sách gian hàng, thì danh mục y như trước.', createOnly: true },
  { key: 'zones.food_enabled', value: false, category: 'zones', description: 'Bật giao diện chợ tươi và nhãn "Giao bởi Chợ Deli" cho khu thực phẩm. Tắt mặc định trên PROD tới khi chủ bật; chỉ có tác dụng khi "zones.enabled" bật và khu thực phẩm có gian hàng mở được.', createOnly: true },
  { key: 'zones.cutoff_time', value: '21:00', category: 'zones', description: 'Giờ chốt đơn Thực phẩm (HH:MM giờ Việt Nam): đặt trước giờ này thì giao ngày mai (D+1), từ giờ này trở đi giao ngày kia. Máy chủ tính ngày giao đơn theo giờ này (không còn chỉ là chữ nhắc), cùng giá trị với dải giờ chốt ở web và Mini. Trống hoặc "zones.enabled" tắt thì dùng mặc định 21:00.', createOnly: true },
  { key: 'zones.hcm_only_enabled', value: true, category: 'zones', description: 'Thực phẩm Chợ Deli và Hoa La Vie Est Belle chỉ giao TP.HCM cũ (gồm TP. Thủ Đức): báo giá và đặt đơn từ chối địa chỉ ngoài khu. Tắt chỉ khi chủ mở rộng vùng giao.', createOnly: true },
  { key: 'zones.hcm_excluded_wards', value: [], category: 'zones', description: 'Phường/xã mang mã tỉnh TP.HCM nhưng KHÔNG thuộc TP.HCM cũ (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ): danh sách mã phường (vd "84_VN7926740") hoặc tên phường. Côn Đảo luôn bị loại. Để trống thì mọi phường của mã tỉnh 79 đều được giao.', createOnly: true },
  { key: 'catalog.zone_storefronts', value: {}, category: 'zones', description: 'Gian hàng của từng khu, dạng {"food": "<mã gian hàng>", "gifts": "<mã gian hàng>"}. Chỉ có tác dụng khi "zones.enabled" bật. Để trống thì không ẩn gì.', createOnly: true },
  { key: 'mss.external_points_zalo_enabled', value: false, category: 'mss', description: 'Báo tin tích điểm đơn sàn (chờ cộng, đã cộng, chờ duyệt, huỷ) sang MSS để MSS nhắn Zalo cho khách (POST /points-events): thân chỉ có SĐT tài khoản, số điểm, mã vận đơn đã che và ngày dự kiến. Gửi một lần, MSS lỗi thì chỉ mất tin Zalo, điểm và tin trong app không đổi. Cần MSS đã mở endpoint points-events. Tắt thì không có lời gọi MSS nào.', createOnly: true },
  { key: 'mss.refill_zalo_enabled', value: false, category: 'mss', description: 'Báo tin nhắc châm Refill (21 ngày, hoặc theo chu kỳ chai khi retention.smart_reorder_cycle_enabled bật) sang MSS để MSS nhắn Zalo cho khách (POST /refill-events), thay cho ZNS. Chỉ gửi khi tin trong app đã gửi, chỉ SĐT tài khoản đã xác minh; thân chỉ có SĐT, tên chai, tên gói Refill, số ngày và link trang gói Refill. Gửi một lần, MSS lỗi thì chỉ mất tin Zalo; lỗi 3 lần liền thì ngưng gọi MSS 10 phút. Cần MSS đã mở endpoint refill-events. Tắt thì không có lời gọi MSS nào.', createOnly: true },
  { key: 'mss.staff_signin_enabled', value: false, category: 'mss', description: 'Nút Mở MSS ở thanh đầu trang quản trị: quản trị viên vào MSS bằng vé dùng một lần, không gõ mật khẩu (POST /staff-signin). Cần MSS bật PARTNER_STAFF_SIGNIN_ENABLED. Tắt thì ẩn nút; người bị gỡ quyền vẫn được thu hồi ở MSS.', createOnly: true },
  { key: 'mss.staff_order_zalo_enabled', value: false, category: 'mss', description: 'Báo đơn mới và đơn khách tự huỷ qua Zalo cho người phụ trách (MSS nhắn, POST /staff-events). Cần khai mss.staff_order_zalo_recipient và MSS đã mở endpoint. Tin chỉ có mã đơn, tổng tiền, cách trả, đường dẫn quản trị. Tắt thì không gửi gì, tin trong app vẫn như cũ.', createOnly: true },
  { key: 'mss.staff_order_late_zalo_enabled', value: false, category: 'mss', description: 'Báo vào cùng nơi nhận mss.staff_order_zalo_recipient đơn quá 24 giờ chưa rời kho và đơn lệch tổng tiền Pancake, nhắc lại mỗi 24 giờ, chỉ 8 giờ tới 20 giờ. Cần MSS đã nhận loại tin staff.order_late. Tắt thì không gửi gì.', createOnly: true },
  { key: 'mss.staff_order_zalo_recipient',value: '', category: 'mss', description: 'Nơi nhận tin Zalo báo đơn mới: mã nhóm Zalo (15 tới 25 chữ số) hoặc số di động của một người (0xxxxxxxxx). Để trống thì không gửi.', createOnly: true },
  { key: 'mss.order_mirror_enabled', value: false, category: 'mss', description: 'Phản chiếu đơn Tubu sang MSS để nhân viên xem cạnh đơn khác (PUT /orders/{mã}/mirror, hợp đồng orders-console v1): mỗi lần đơn được đặt/đổi trạng thái/nhận tiền, Tubu ghi một dòng vào mss_order_mirror_outbox SAU khi giao dịch commit rồi gửi bản sao chỉ-xem (mã đơn, trạng thái, số tiền, món, SĐT và tên người mua, địa chỉ giao) sang MSS. Không gửi ghi chú của khách. Cần MSS đã bật ORDERS_MIRROR_ENABLED. Tắt thì không có dòng mới và không gửi gì; dòng đã có được giữ nguyên.', createOnly: true },
  { key: 'mss.admin_commands_enabled', value: false, category: 'mss', description: 'Nhận lệnh quản trị từ MSS (POST /api/integrations/mss/admin-command/order.status và order.staff_note, hợp đồng orders-console v1): đổi trạng thái đơn sang Đã xác nhận, Đã đóng gói, Đang giao, Đã giao và lưu ghi chú nội bộ, bằng tài khoản nhân viên Tubu đã ánh xạ, qua đúng hàm nghiệp vụ và quyền của admin Tubu; ngoài ra xác nhận ĐÃ NHẬN TIỀN đơn chuyển khoản (order.confirm_payment, số tiền phải bằng tổng đơn, cần KE_TOAN hoặc ADMIN). Huỷ/trả hàng không nhận qua đường này. Chỉ tài khoản có trong mss.admin_command_actors mới được MSS hành động thay (rỗng = từ chối hết); chỉ thêm tài khoản cá nhân 1-1, không thêm tài khoản ADMIN dùng chung. Tắt thì mọi lệnh bị từ chối 403.', createOnly: true },
  { key: 'mss.admin_commands_payment_enabled', value: false, category: 'mss', description: 'Cho phép MSS gửi lệnh order.confirm_payment: ghi nhận ĐÃ NHẬN TIỀN đơn chuyển khoản lẻ (số tiền phải bằng tổng đơn, cần tài khoản KE_TOAN hoặc ADMIN trong mss.admin_command_actors). Cần BẬT CẢ mss.admin_commands_enabled. Tắt thì lệnh này bị từ chối 403, đổi trạng thái và ghi chú nội bộ vẫn theo cờ chung.', createOnly: true },
  { key: 'mss.admin_command_actors', value: [], category: 'mss', description: 'Danh sách id tài khoản Tubu mà MSS được hành động thay khi gửi lệnh quản trị (actor.tubu_user_id). Rỗng = từ chối mọi lệnh. Chỉ thêm tài khoản nhân viên/quản trị đã được chủ duyệt cho việc này.', createOnly: true },
  { key: 'food.sync.schedule_enabled', value: false, category: 'food', description: 'Cho lịch 19:40 tự chạy đồng bộ thực đơn Chodeli. Cần cả food.sync.enabled; tắt (mặc định) thì chỉ chạy tay.', createOnly: true },
  { key: 'food.muaho.enabled', value: false, category: 'food', description: 'Cho đồng bộ hàng Mua hộ (đặt trước) từ danh mục B2C của Chợ Deli (lệnh chodeli:muaho-sync --apply và lượt 19:40). Cần cả food.sync.enabled. Đơn có món Mua hộ chưa gửi được sang ERP: hệ thống báo admin/CSKH để KAM đặt tay.', createOnly: true },
  { key: 'food.sync.enabled', value: false, category: 'food', description: 'Cho phép đồng bộ thực đơn Chodeli vào gian hàng đối tác (lệnh chodeli:sync --apply): tạo sản phẩm mới ở trạng thái chờ duyệt, cập nhật giá và tên, tắt món đã rời thực đơn. Tắt thì --apply bị từ chối; chạy thử (không --apply) không ghi gì và không cần bật.', createOnly: true },
  { key: 'food.chodeli_storefront_id', value: '', category: 'food', description: 'Mã gian hàng đối tác (loại MERCHANT) nhận sản phẩm Chodeli. Để trống thì đồng bộ dừng với lỗi rõ.', createOnly: true },
  { key: 'catalog.partner_sync.enabled', value: false, category: 'food', description: 'Cho đồng bộ định kỳ danh mục đối tác GHI vào Tubu: Chợ Deli (danh mục B2C của ERP, 19:50) và Hoa La Vie Est Belle (web lavieestbelle.vn, 05:30). Chỉ khớp giá món đã có, trừ khi catalog.partner_sync.full_enabled cũng bật; không ghi đè tên, mô tả, ảnh. Tắt (mặc định) thì chỉ xem thử được.', createOnly: true },
  { key: 'catalog.partner_sync.full_enabled', value: false, category: 'food', description: 'Cho đồng bộ đối tác làm cả phần ngoài giá: đổi tồn, thêm món mới (chờ duyệt), ẩn món vắng ở nguồn và hiện lại món chính nó đã ẩn, nhận SKU cũ. Cần cả catalog.partner_sync.enabled. Tắt (mặc định) thì chỉ khớp giá món đã có.', createOnly: true },
  { key: 'catalog.partner_sync.stock_level', value: 50, category: 'food', description: 'Tồn đặt lại cho món đối tác còn hàng sau mỗi lượt đồng bộ (nguồn không có số tồn thật). Món hết hàng ở nguồn về 0. Tồn đang cao hơn mức này giữ nguyên.', createOnly: true },
  { key: 'food.chodeli.default_stock', value: 0, category: 'food', description: 'Tồn ban đầu của mỗi sản phẩm Chodeli mới (thực đơn Chodeli không có tồn). 0 = chưa bán được tới khi chủ đặt mức trần.', createOnly: true },
  { key: 'mss.catalog_source', value: 'pancake', category: 'mss', description: 'Nguồn SKU, giá, tồn kho: pancake (hiện tại) hoặc mss.', createOnly: true },
];
assertWasteConfigSeedRows(SYSTEM_CONFIGS);

export const TIERS = [
  {
    id: 'MAM_XANH',
    name: 'Mầm Xanh',
    minPoints: 0,
    minSpending: null,
    pointMultiplier: new Prisma.Decimal(1),
    discountPct: new Prisma.Decimal(0),
    perks: ['Tích Điểm Xanh x1'],
    birthdayVoucherAmount: null,
    sortOrder: 0,
  },
  {
    id: 'LOC_BIEC',
    name: 'Lộc Biếc',
    minPoints: 30_000,
    minSpending: 1_500_000,
    pointMultiplier: new Prisma.Decimal(1.2),
    discountPct: new Prisma.Decimal(0),
    perks: ['Tích Điểm Xanh x1.2', 'Miễn phí giao hàng đơn từ 99k', 'Mã giảm giá sinh nhật 50k'],
    birthdayVoucherAmount: 50000,
    sortOrder: 1,
  },
  {
    id: 'DAI_THU',
    name: 'Đại Thụ',
    minPoints: 400_000,
    minSpending: 20000000,
    pointMultiplier: new Prisma.Decimal(1.5),
    discountPct: new Prisma.Decimal(0),
    perks: ['Tích Điểm Xanh x1.5', 'Miễn phí giao hàng mọi đơn', 'Mã giảm giá sinh nhật 150k'],
    birthdayVoucherAmount: 150000,
    sortOrder: 2,
  },
  {
    id: 'CO_THU',
    name: 'Cổ Thụ',
    minPoints: 1_000_000,
    minSpending: 50000000,
    pointMultiplier: new Prisma.Decimal(2),
    discountPct: new Prisma.Decimal(0.05),
    perks: ['Tích Điểm Xanh x2', 'Miễn phí giao hàng và giảm 5% mọi đơn', 'Mã giảm giá sinh nhật 300k'],
    birthdayVoucherAmount: 300000,
    sortOrder: 3,
  },
];

export const DEALER_TIERS = [
  { id: 'DEALER_1', name: 'Đại lý Cấp 1', minOrderVolume: 10000000, discountRules: { default: 0.2 }, creditLimit: 0, paymentTerms: 'PREPAID' },
  { id: 'DEALER_2', name: 'Đại lý Cấp 2', minOrderVolume: 30000000, discountRules: { default: 0.3 }, creditLimit: 20000000, paymentTerms: 'NET 15' },
  { id: 'DEALER_3', name: 'Đại lý Cấp 3', minOrderVolume: 80000000, discountRules: { default: 0.38 }, creditLimit: 50000000, paymentTerms: 'NET 30' },
  { id: 'DEALER_VIP', name: 'Đại lý VIP', minOrderVolume: 200000000, discountRules: { default: 0.45 }, creditLimit: 150000000, paymentTerms: 'NET 30' },
];

const CATEGORIES = [
  { id: 'cat-skincare', name: 'Mỹ phẩm thiên nhiên', slug: 'my-pham-thien-nhien', sortOrder: 1 },
  { id: 'cat-cleaning', name: 'Tẩy rửa sinh học', slug: 'tay-rua-sinh-hoc', sortOrder: 2 },
  { id: 'cat-baby', name: 'Cho bé', slug: 'cho-be', sortOrder: 3 },
  { id: 'cat-mom', name: 'Cho mẹ bầu', slug: 'cho-me-bau', sortOrder: 4 },
  { id: 'cat-personal', name: 'Chăm sóc cá nhân', slug: 'cham-soc-ca-nhan', sortOrder: 5 },
  { id: 'cat-coffee', name: 'Cà phê & Đồ uống', slug: 'ca-phe-do-uong', sortOrder: 6 },
  { id: 'cat-food', name: 'Nông sản & Thực phẩm', slug: 'nong-san-thuc-pham', sortOrder: 7 },
];

export type SeedProduct = {
  id: string;
  brand: string;
  slug: string;
  name: string;
  shortDesc: string;
  basePrice: number;
  salePrice?: number;
  categoryIds: string[];
  forSegment: string[];
  certifications: string[];
  isFeatured?: boolean;
  ingredients?: { name: string; percentage?: string; benefit: string }[];
  storyConfig?: Prisma.InputJsonObject;
  variations: { sku: string; name: string; attributes: Record<string, string>; retailPrice: number; salePrice?: number; stock: number; weight: number }[];
};

// Catalog mẫu đa thương hiệu (8 brand đại diện hệ sinh thái tubutree.com): Visante, Pơ Lang,
// Fuwa3e, Cobote, Le Plateau Coffee, BH.Nong, Sokfarm, Hector. KHÔNG dùng ảnh demo picsum
// (trông giả/rẻ tiền) — để rỗng cho FE hiện placeholder lá; Pancake sync ghi đè ảnh THẬT khi có.
// ≥40 SP để demo "đa thương hiệu".
export const PRODUCTS: SeedProduct[] = [
  // ── Visante — mỹ phẩm thiên nhiên ─────────────────────────────
  {
    id: 'p-visante-serum', brand: 'Visante', slug: 'serum-duong-am-visante', name: 'Serum dưỡng ẩm Visante',
    shortDesc: 'Cấp ẩm chuyên sâu chiết xuất rau má.', basePrice: 320000, salePrice: 289000, categoryIds: ['cat-skincare'],
    forSegment: ['sensitive_skin', 'skincare'], certifications: ['USDA Organic', 'Vegan'], isFeatured: true,
    ingredients: [
      { name: 'Chiết xuất rau má', percentage: '5%', benefit: 'Phục hồi, làm dịu da nhạy cảm' },
      { name: 'Hyaluronic Acid', percentage: '2%', benefit: 'Cấp ẩm sâu, căng mịn' },
      { name: 'Chiết xuất lô hội', benefit: 'Làm dịu, chống kích ứng' },
    ],
    variations: [
      { sku: 'VIS-SR-30', name: '30ml', attributes: { size: '30ml' }, retailPrice: 320000, salePrice: 289000, stock: 60, weight: 90 },
      { sku: 'VIS-SR-50', name: '50ml', attributes: { size: '50ml' }, retailPrice: 460000, stock: 30, weight: 130 },
    ],
  },
  {
    id: 'p-visante-cream', brand: 'Visante', slug: 'kem-duong-ba-bau-visante', name: 'Kem dưỡng cho mẹ bầu Visante',
    shortDesc: 'Ngừa rạn da, lành tính cho thai kỳ.', basePrice: 290000, categoryIds: ['cat-mom'],
    forSegment: ['mom_baby'], certifications: ['USDA Organic'],
    ingredients: [
      { name: 'Bơ hạt mỡ (Shea)', percentage: '8%', benefit: 'Tăng đàn hồi, ngừa rạn da' },
      { name: 'Dầu jojoba', benefit: 'Dưỡng ẩm sâu, thẩm thấu nhanh' },
    ],
    variations: [
      { sku: 'VIS-CR-100', name: '100ml', attributes: { size: '100ml' }, retailPrice: 290000, stock: 45, weight: 160 },
    ],
  },
  {
    id: 'p-visante-cleanser', brand: 'Visante', slug: 'nuoc-tay-trang-rau-ma-visante', name: 'Nước tẩy trang rau má Visante',
    shortDesc: 'Làm sạch dịu nhẹ, không lưu cồn.', basePrice: 180000, salePrice: 155000, categoryIds: ['cat-skincare'],
    forSegment: ['sensitive_skin', 'skincare'], certifications: ['Vegan'], isFeatured: true,
    variations: [{ sku: 'VIS-CL-300', name: '300ml', attributes: { size: '300ml' }, retailPrice: 180000, salePrice: 155000, stock: 110, weight: 330 }],
  },
  {
    id: 'p-visante-sunscreen', brand: 'Visante', slug: 'kem-chong-nang-khoang-visante', name: 'Kem chống nắng khoáng Visante SPF50',
    shortDesc: 'Chống nắng vật lý, không gây bí da.', basePrice: 345000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Reef-safe'],
    variations: [{ sku: 'VIS-SUN-50', name: '50ml', attributes: { size: '50ml', spf: 'SPF50+' }, retailPrice: 345000, stock: 70, weight: 95 }],
  },
  {
    id: 'p-visante-mask', brand: 'Visante', slug: 'mat-na-rau-ma-visante', name: 'Mặt nạ rau má phục hồi Visante',
    shortDesc: 'Làm dịu da sau nắng, cấp ẩm tức thì.', basePrice: 25000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'VIS-MASK-1', name: '1 miếng', attributes: { type: 'sheet' }, retailPrice: 25000, stock: 400, weight: 30 }],
  },
  {
    id: 'p-visante-lipbalm', brand: 'Visante', slug: 'son-duong-gac-visante', name: 'Son dưỡng gấc Visante',
    shortDesc: 'Dưỡng môi mềm mịn từ tinh dầu gấc.', basePrice: 95000, salePrice: 79000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'VIS-LIP-4', name: '4g', attributes: { size: '4g' }, retailPrice: 95000, salePrice: 79000, stock: 180, weight: 20 }],
  },

  // ── Pơ Lang — dược liệu Tây Nguyên ───────────────────────────
  {
    id: 'p-polang-shampoo', brand: 'Pơ Lang', slug: 'dau-goi-buoi-po-lang', name: 'Dầu gội bưởi Pơ Lang',
    shortDesc: 'Dầu gội thảo dược tinh dầu bưởi, giảm rụng tóc.', basePrice: 165000, categoryIds: ['cat-skincare', 'cat-personal'],
    forSegment: ['sensitive_skin', 'skincare'], certifications: ['Vegan'], isFeatured: true,
    ingredients: [
      { name: 'Tinh dầu bưởi', percentage: '2%', benefit: 'Kích thích mọc tóc, giảm gãy rụng' },
      { name: 'Bồ kết', benefit: 'Làm sạch dịu nhẹ, sạch gàu tự nhiên' },
      { name: 'Hương nhu', benefit: 'Thư giãn da đầu, mượt tóc' },
    ],
    storyConfig: {
      version: 1,
      enabled: true,
      scenes: [
        {
          kind: 'ingredient_assembly',
          steps: [
            { part: 'what', title: 'Món là gì', body: 'Dầu gội thảo dược hương bưởi.', layers: [], photoUrl: 'https://cdn.example.com/dau-goi-1.jpg' },
            { part: 'made', title: 'Làm từ gì', body: 'Tinh dầu bưởi, bồ kết và hương nhu.', layers: [], photoUrl: 'https://cdn.example.com/dau-goi-2.jpg' },
            { part: 'use', title: 'Dùng thế nào', body: 'Làm ướt tóc, xoa đều rồi xả sạch.', layers: [], photoUrl: 'https://cdn.example.com/dau-goi-3.jpg' },
            { part: 'size', title: 'Cỡ và hạn dùng', body: 'Chai 300ml hoặc 500ml.', layers: [], photoUrl: 'https://cdn.example.com/dau-goi-4.jpg' },
            { part: 'who', title: 'Ai nên mua', body: 'Hợp người thích gội bằng bồ kết.', layers: [], photoUrl: 'https://cdn.example.com/dau-goi-5.jpg' },
          ],
        },
      ],
    },
    variations: [
      { sku: 'POLANG-SP-300', name: '300ml', attributes: { size: '300ml' }, retailPrice: 165000, stock: 120, weight: 350 },
      { sku: 'POLANG-SP-500', name: '500ml', attributes: { size: '500ml' }, retailPrice: 245000, salePrice: 219000, stock: 80, weight: 560 },
    ],
  },
  {
    id: 'p-polang-bodywash', brand: 'Pơ Lang', slug: 'sua-tam-sa-po-lang', name: 'Sữa tắm sả chanh Pơ Lang',
    shortDesc: 'Hương sả chanh thư giãn, dưỡng ẩm.', basePrice: 175000, categoryIds: ['cat-skincare', 'cat-personal'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'POLANG-BW-500', name: '500ml', attributes: { size: '500ml', scent: 'sả chanh' }, retailPrice: 175000, stock: 90, weight: 560 }],
  },
  {
    id: 'p-polang-ginger', brand: 'Pơ Lang', slug: 'dau-gung-po-lang', name: 'Dầu gừng massage Pơ Lang',
    shortDesc: 'Làm ấm, thư giãn cơ sau ngày dài.', basePrice: 135000, salePrice: 115000, categoryIds: ['cat-personal'],
    forSegment: ['eco'], certifications: ['Handmade'], isFeatured: true,
    variations: [{ sku: 'POLANG-GG-100', name: '100ml', attributes: { size: '100ml' }, retailPrice: 135000, salePrice: 115000, stock: 140, weight: 150 }],
  },
  {
    id: 'p-polang-lemongrass', brand: 'Pơ Lang', slug: 'tinh-dau-sa-chanh-po-lang', name: 'Tinh dầu sả chanh Pơ Lang',
    shortDesc: 'Đuổi muỗi, khử mùi, thư giãn không gian.', basePrice: 110000, categoryIds: ['cat-personal'],
    forSegment: ['eco', 'home_clean'], certifications: ['Nguyên chất'],
    variations: [{ sku: 'POLANG-LG-10', name: '10ml', attributes: { size: '10ml' }, retailPrice: 110000, stock: 220, weight: 40 }],
  },
  {
    id: 'p-polang-facemist', brand: 'Pơ Lang', slug: 'xit-khoang-hoa-hong-po-lang', name: 'Xịt khoáng hoa hồng Pơ Lang',
    shortDesc: 'Cấp ẩm tức thì, làm dịu da căng thẳng.', basePrice: 145000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'POLANG-FM-150', name: '150ml', attributes: { size: '150ml' }, retailPrice: 145000, stock: 95, weight: 200 }],
  },

  // ── Fuwa3e — tẩy rửa sinh học ────────────────────────────────
  {
    id: 'p-fuwa-dishwash', brand: 'Fuwa3e', slug: 'nuoc-rua-chen-fuwa3e', name: 'Nước rửa chén sinh học Fuwa3e',
    shortDesc: 'Lên men enzyme dứa, an toàn cho da tay.', basePrice: 120000, categoryIds: ['cat-cleaning'],
    forSegment: ['home_clean'], certifications: ['Eco'], isFeatured: true,
    ingredients: [
      { name: 'Enzyme dứa lên men', percentage: '15%', benefit: 'Phân giải dầu mỡ, không hại da tay' },
      { name: 'Tinh dầu sả', benefit: 'Khử mùi tanh, kháng khuẩn tự nhiên' },
      { name: 'Nước cất', benefit: 'Dung môi an toàn, phân huỷ sinh học' },
    ],
    variations: [
      { sku: 'FUWA-DW-1L', name: '1L', attributes: { size: '1L' }, retailPrice: 120000, stock: 200, weight: 1050 },
      { sku: 'FUWA-DW-5L', name: 'Can 5L', attributes: { size: '5L' }, retailPrice: 480000, salePrice: 430000, stock: 40, weight: 5200 },
    ],
  },
  {
    id: 'p-fuwa-laundry', brand: 'Fuwa3e', slug: 'nuoc-giat-fuwa3e', name: 'Nước giặt sinh học Fuwa3e',
    shortDesc: 'Sạch sâu, dịu nhẹ cho đồ em bé.', basePrice: 210000, categoryIds: ['cat-cleaning', 'cat-baby'],
    forSegment: ['mom_baby', 'home_clean'], certifications: ['Eco'], isFeatured: true,
    variations: [{ sku: 'FUWA-LD-2L', name: '2L', attributes: { size: '2L' }, retailPrice: 210000, stock: 150, weight: 2100 }],
  },
  {
    id: 'p-fuwa-floor', brand: 'Fuwa3e', slug: 'nuoc-lau-san-fuwa3e', name: 'Nước lau sàn enzyme Fuwa3e',
    shortDesc: 'Sàn sạch bóng, hương thảo mộc dịu.', basePrice: 165000, salePrice: 139000, categoryIds: ['cat-cleaning'],
    forSegment: ['home_clean'], certifications: ['Eco'],
    variations: [{ sku: 'FUWA-FL-2L', name: '2L', attributes: { size: '2L' }, retailPrice: 165000, salePrice: 139000, stock: 120, weight: 2100 }],
  },
  {
    id: 'p-fuwa-handwash', brand: 'Fuwa3e', slug: 'nuoc-rua-tay-fuwa3e', name: 'Nước rửa tay sinh học Fuwa3e',
    shortDesc: 'Sạch khuẩn dịu nhẹ, dưỡng ẩm da tay.', basePrice: 89000, categoryIds: ['cat-cleaning'],
    forSegment: ['home_clean', 'mom_baby'], certifications: ['Eco'],
    variations: [{ sku: 'FUWA-HW-500', name: '500ml', attributes: { size: '500ml' }, retailPrice: 89000, stock: 260, weight: 540 }],
  },
  {
    id: 'p-fuwa-bottle', brand: 'Fuwa3e', slug: 'nuoc-rua-binh-sua-fuwa3e', name: 'Nước rửa bình sữa Fuwa3e',
    shortDesc: 'An toàn cho bé, sạch cặn sữa, không mùi.', basePrice: 135000, categoryIds: ['cat-cleaning', 'cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Eco', 'Food-grade'],
    variations: [{ sku: 'FUWA-BT-500', name: '500ml', attributes: { size: '500ml' }, retailPrice: 135000, stock: 130, weight: 540 }],
  },

  // ── Cobote — chăm sóc cho bé ─────────────────────────────────
  {
    id: 'p-cobote-tram', brand: 'Cobote', slug: 'dau-tram-be-cobote', name: 'Dầu tràm cho bé Cobote',
    shortDesc: 'Giữ ấm, phòng ho cảm cho bé sơ sinh.', basePrice: 89000, categoryIds: ['cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Nguyên chất'], isFeatured: true,
    ingredients: [{ name: 'Tinh dầu tràm Huế', percentage: '100%', benefit: 'Giữ ấm, kháng khuẩn đường hô hấp' }],
    variations: [{ sku: 'COBOTE-TR-50', name: '50ml', attributes: { size: '50ml' }, retailPrice: 89000, stock: 300, weight: 80 }],
  },
  {
    id: 'p-cobote-wash', brand: 'Cobote', slug: 'nuoc-tam-goi-be-cobote', name: 'Nước tắm gội thảo dược cho bé Cobote',
    shortDesc: 'Tắm gội 2 trong 1, không cay mắt bé.', basePrice: 155000, salePrice: 132000, categoryIds: ['cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Vegan'],
    variations: [{ sku: 'COBOTE-WS-250', name: '250ml', attributes: { size: '250ml' }, retailPrice: 155000, salePrice: 132000, stock: 110, weight: 290 }],
  },
  {
    id: 'p-cobote-powder', brand: 'Cobote', slug: 'phan-rom-thao-duoc-cobote', name: 'Phấn rôm thảo dược Cobote',
    shortDesc: 'Hút ẩm, ngừa hăm, không bột talc.', basePrice: 79000, categoryIds: ['cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Talc-free'],
    variations: [{ sku: 'COBOTE-PW-100', name: '100g', attributes: { size: '100g' }, retailPrice: 79000, stock: 160, weight: 130 }],
  },
  {
    id: 'p-cobote-diapercream', brand: 'Cobote', slug: 'kem-chong-ham-cobote', name: 'Kem chống hăm Cobote',
    shortDesc: 'Làm dịu, phục hồi vùng da hăm của bé.', basePrice: 119000, categoryIds: ['cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Vegan'],
    variations: [{ sku: 'COBOTE-DC-50', name: '50g', attributes: { size: '50g' }, retailPrice: 119000, stock: 140, weight: 70 }],
  },

  // ── Le Plateau Coffee — cà phê đặc sản ───────────────────────
  {
    id: 'p-leplateau-arabica', brand: 'Le Plateau Coffee', slug: 'arabica-cau-dat-le-plateau', name: 'Cà phê Arabica Cầu Đất Le Plateau',
    shortDesc: 'Hạt rang specialty, hậu vị trái cây, chua thanh.', basePrice: 185000, categoryIds: ['cat-coffee', 'cat-food'],
    forSegment: ['eco'], certifications: ['Specialty', 'Rainforest Alliance'], isFeatured: true,
    ingredients: [{ name: 'Arabica Cầu Đất 1.650m', percentage: '100%', benefit: 'Hương hoa, hậu vị cam quýt' }],
    variations: [
      { sku: 'LP-ARA-250', name: '250g · nguyên hạt', attributes: { weight: '250g', grind: 'nguyên hạt' }, retailPrice: 185000, stock: 90, weight: 270 },
      { sku: 'LP-ARA-250-F', name: '250g · xay pha phin', attributes: { weight: '250g', grind: 'pha phin' }, retailPrice: 185000, stock: 70, weight: 270 },
    ],
  },
  {
    id: 'p-leplateau-robusta', brand: 'Le Plateau Coffee', slug: 'robusta-honey-le-plateau', name: 'Cà phê Robusta Honey Le Plateau',
    shortDesc: 'Sơ chế honey, đậm vị, ít đắng gắt.', basePrice: 145000, salePrice: 125000, categoryIds: ['cat-coffee', 'cat-food'],
    forSegment: ['eco'], certifications: ['Honey process'], isFeatured: true,
    variations: [{ sku: 'LP-ROB-250', name: '250g', attributes: { weight: '250g' }, retailPrice: 145000, salePrice: 125000, stock: 120, weight: 270 }],
  },
  {
    id: 'p-leplateau-drip', brand: 'Le Plateau Coffee', slug: 'ca-phe-phin-giay-le-plateau', name: 'Cà phê phin giấy Le Plateau (hộp 10)',
    shortDesc: 'Pha nhanh tại bàn, tiện mang đi.', basePrice: 95000, categoryIds: ['cat-coffee'],
    forSegment: ['eco'], certifications: [],
    variations: [{ sku: 'LP-DRIP-10', name: 'Hộp 10 gói', attributes: { count: '10' }, retailPrice: 95000, stock: 200, weight: 130 }],
  },
  {
    id: 'p-leplateau-coldbrew', brand: 'Le Plateau Coffee', slug: 'cold-brew-tui-loc-le-plateau', name: 'Cold Brew túi lọc Le Plateau',
    shortDesc: 'Ủ lạnh 12h, ngọt dịu, ít axit.', basePrice: 120000, categoryIds: ['cat-coffee'],
    forSegment: ['eco'], certifications: [],
    variations: [{ sku: 'LP-CB-5', name: 'Hộp 5 túi', attributes: { count: '5' }, retailPrice: 120000, stock: 85, weight: 180 }],
  },

  // ── BH.Nong — nông sản & thực phẩm sạch ──────────────────────
  {
    id: 'p-bhnong-honey', brand: 'BH.Nong', slug: 'mat-ong-rung-bhnong', name: 'Mật ong rừng nguyên chất BH.Nong',
    shortDesc: 'Mật ong rừng tự nhiên, không pha đường.', basePrice: 260000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Nguyên chất'], isFeatured: true,
    variations: [{ sku: 'BHN-HN-500', name: 'Chai 500ml', attributes: { size: '500ml' }, retailPrice: 260000, stock: 80, weight: 720 }],
  },
  {
    id: 'p-bhnong-cashew', brand: 'BH.Nong', slug: 'hat-dieu-rang-moc-bhnong', name: 'Hạt điều rang mộc BH.Nong',
    shortDesc: 'Điều Bình Phước rang mộc, giòn bùi.', basePrice: 180000, salePrice: 159000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['OCOP'],
    variations: [{ sku: 'BHN-CW-500', name: '500g', attributes: { weight: '500g' }, retailPrice: 180000, salePrice: 159000, stock: 150, weight: 540 }],
  },
  {
    id: 'p-bhnong-pepper', brand: 'BH.Nong', slug: 'tieu-den-bhnong', name: 'Tiêu đen Chư Sê BH.Nong',
    shortDesc: 'Tiêu Tây Nguyên thơm nồng, hạt chắc.', basePrice: 95000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['OCOP'],
    variations: [{ sku: 'BHN-PP-200', name: '200g', attributes: { weight: '200g' }, retailPrice: 95000, stock: 200, weight: 230 }],
  },
  {
    id: 'p-bhnong-tea', brand: 'BH.Nong', slug: 'tra-thao-moc-bhnong', name: 'Trà thảo mộc thanh nhiệt BH.Nong',
    shortDesc: 'Atiso, cúc, cam thảo — thanh mát mỗi ngày.', basePrice: 85000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Vegan'],
    variations: [{ sku: 'BHN-TEA-20', name: 'Hộp 20 túi', attributes: { count: '20' }, retailPrice: 85000, stock: 180, weight: 80 }],
  },

  // ── Sokfarm — thực phẩm organic (id và slug giữ chính tả cũ "sokfram": link và tham chiếu đã chia sẻ) ──
  {
    id: 'p-sokfram-rice', brand: 'Sokfarm', slug: 'gao-lut-huyet-rong-sokfram', name: 'Gạo lứt huyết rồng Sokfarm',
    shortDesc: 'Gạo lứt đỏ giàu chất xơ, dẻo thơm.', basePrice: 75000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Organic'], isFeatured: true,
    variations: [{ sku: 'SOK-RC-1KG', name: '1kg', attributes: { weight: '1kg' }, retailPrice: 75000, stock: 220, weight: 1050 }],
  },
  {
    id: 'p-sokfram-coconut', brand: 'Sokfarm', slug: 'dau-dua-ep-lanh-sokfram', name: 'Dầu dừa ép lạnh Sokfarm',
    shortDesc: 'Ép lạnh nguyên chất, dùng ăn & dưỡng.', basePrice: 130000, salePrice: 110000, categoryIds: ['cat-food', 'cat-skincare'],
    forSegment: ['eco', 'skincare'], certifications: ['Organic', 'Ép lạnh'],
    variations: [{ sku: 'SOK-CO-500', name: '500ml', attributes: { size: '500ml' }, retailPrice: 130000, salePrice: 110000, stock: 140, weight: 560 }],
  },
  {
    id: 'p-sokfram-centella', brand: 'Sokfarm', slug: 'bot-rau-ma-sokfram', name: 'Bột rau má nguyên chất Sokfarm',
    shortDesc: 'Sấy lạnh giữ dưỡng chất, pha uống tiện lợi.', basePrice: 99000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Organic'],
    variations: [{ sku: 'SOK-CT-150', name: '150g', attributes: { weight: '150g' }, retailPrice: 99000, stock: 160, weight: 180 }],
  },
  {
    id: 'p-sokfram-granola', brand: 'Sokfarm', slug: 'granola-hat-sokfram', name: 'Granola ngũ cốc hạt Sokfarm',
    shortDesc: 'Ăn sáng healthy, ngọt nhẹ từ mật ong.', basePrice: 140000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Không đường tinh luyện'],
    variations: [{ sku: 'SOK-GR-400', name: '400g', attributes: { weight: '400g' }, retailPrice: 140000, stock: 120, weight: 440 }],
  },

  // ── Hector — chăm sóc cá nhân cho nam ────────────────────────
  {
    id: 'p-hector-clay', brand: 'Hector', slug: 'sap-vuot-toc-hector', name: 'Sáp vuốt tóc Hector Matte',
    shortDesc: 'Giữ nếp tự nhiên cả ngày, không bóng nhờn.', basePrice: 160000, categoryIds: ['cat-personal'],
    forSegment: ['skincare'], certifications: [], isFeatured: true,
    variations: [{ sku: 'HEC-CL-80', name: '80g', attributes: { size: '80g' }, retailPrice: 160000, stock: 130, weight: 110 }],
  },
  {
    id: 'p-hector-facewash', brand: 'Hector', slug: 'sua-rua-mat-than-tre-hector', name: 'Sữa rửa mặt than tre Hector',
    shortDesc: 'Sạch nhờn, sạch bụi mịn cho da nam.', basePrice: 145000, salePrice: 119000, categoryIds: ['cat-personal', 'cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'HEC-FW-120', name: '120ml', attributes: { size: '120ml' }, retailPrice: 145000, salePrice: 119000, stock: 150, weight: 150 }],
  },
  {
    id: 'p-hector-shampoo', brand: 'Hector', slug: 'dau-goi-bac-ha-hector', name: 'Dầu gội bạc hà mát lạnh Hector',
    shortDesc: 'Sảng khoái, sạch gàu, mát da đầu.', basePrice: 135000, categoryIds: ['cat-personal'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'HEC-SH-300', name: '300ml', attributes: { size: '300ml' }, retailPrice: 135000, stock: 140, weight: 330 }],
  },
  {
    id: 'p-hector-deo', brand: 'Hector', slug: 'lan-khu-mui-hector', name: 'Lăn khử mùi thiên nhiên Hector',
    shortDesc: 'Khử mùi 24h, không cồn, không nhôm.', basePrice: 99000, categoryIds: ['cat-personal'],
    forSegment: ['skincare'], certifications: ['Aluminum-free'],
    variations: [{ sku: 'HEC-DEO-50', name: '50ml', attributes: { size: '50ml' }, retailPrice: 99000, stock: 200, weight: 70 }],
  },

  // ── Bổ sung đợt 2 (làm dày catalog đa thương hiệu) ───────────
  {
    id: 'p-visante-vitc', brand: 'Visante', slug: 'tinh-chat-vitamin-c-visante', name: 'Tinh chất Vitamin C Visante',
    shortDesc: 'Làm sáng, mờ thâm từ Vitamin C tự nhiên.', basePrice: 380000, salePrice: 329000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'], isFeatured: true,
    variations: [{ sku: 'VIS-VITC-20', name: '20ml', attributes: { size: '20ml' }, retailPrice: 380000, salePrice: 329000, stock: 55, weight: 70 }],
  },
  {
    id: 'p-visante-eye', brand: 'Visante', slug: 'kem-mat-rau-ma-visante', name: 'Kem mắt rau má Visante',
    shortDesc: 'Giảm bọng, mờ quầng thâm vùng mắt.', basePrice: 295000, categoryIds: ['cat-skincare'],
    forSegment: ['skincare'], certifications: ['Vegan'],
    variations: [{ sku: 'VIS-EYE-15', name: '15ml', attributes: { size: '15ml' }, retailPrice: 295000, stock: 60, weight: 50 }],
  },
  {
    id: 'p-polang-hairoil', brand: 'Pơ Lang', slug: 'dau-duong-toc-bo-ket-po-lang', name: 'Dầu dưỡng tóc bồ kết Pơ Lang',
    shortDesc: 'Phục hồi tóc khô xơ, vào nếp mượt.', basePrice: 125000, categoryIds: ['cat-personal'],
    forSegment: ['skincare'], certifications: ['Handmade'],
    variations: [{ sku: 'POLANG-HO-50', name: '50ml', attributes: { size: '50ml' }, retailPrice: 125000, stock: 110, weight: 80 }],
  },
  {
    id: 'p-fuwa-glass', brand: 'Fuwa3e', slug: 'nuoc-lau-kinh-fuwa3e', name: 'Nước lau kính enzyme Fuwa3e',
    shortDesc: 'Sáng bóng không vệt, không amoniac.', basePrice: 79000, categoryIds: ['cat-cleaning'],
    forSegment: ['home_clean'], certifications: ['Eco'],
    variations: [{ sku: 'FUWA-GL-500', name: '500ml', attributes: { size: '500ml' }, retailPrice: 79000, stock: 170, weight: 540 }],
  },
  {
    id: 'p-cobote-massage', brand: 'Cobote', slug: 'dau-massage-be-cobote', name: 'Dầu massage cho bé Cobote',
    shortDesc: 'Dưỡng da bé mềm mại, hỗ trợ giấc ngủ.', basePrice: 109000, categoryIds: ['cat-baby'],
    forSegment: ['mom_baby'], certifications: ['Vegan'],
    variations: [{ sku: 'COBOTE-MS-100', name: '100ml', attributes: { size: '100ml' }, retailPrice: 109000, stock: 120, weight: 130 }],
  },
  {
    id: 'p-leplateau-instant', brand: 'Le Plateau Coffee', slug: 'ca-phe-sua-hoa-tan-le-plateau', name: 'Cà phê sữa hoà tan Le Plateau (hộp 12)',
    shortDesc: 'Cà phê sữa 3in1 từ hạt thật, tiện lợi.', basePrice: 89000, salePrice: 75000, categoryIds: ['cat-coffee'],
    forSegment: ['eco'], certifications: [],
    variations: [{ sku: 'LP-INS-12', name: 'Hộp 12 gói', attributes: { count: '12' }, retailPrice: 89000, salePrice: 75000, stock: 190, weight: 320 }],
  },
  {
    id: 'p-bhnong-cagaileo', brand: 'BH.Nong', slug: 'cao-ca-gai-leo-bhnong', name: 'Cao cà gai leo BH.Nong',
    shortDesc: 'Hỗ trợ mát gan, giải độc tự nhiên.', basePrice: 220000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['OCOP'],
    variations: [{ sku: 'BHN-CGL-100', name: 'Hũ 100g', attributes: { size: '100g' }, retailPrice: 220000, stock: 70, weight: 160 }],
  },
  {
    id: 'p-sokfram-chia', brand: 'Sokfarm', slug: 'hat-chia-uc-sokfram', name: 'Hạt chia Úc Sokfarm',
    shortDesc: 'Giàu Omega-3 & chất xơ, pha uống tiện.', basePrice: 115000, categoryIds: ['cat-food'],
    forSegment: ['eco'], certifications: ['Organic'],
    variations: [{ sku: 'SOK-CH-500', name: '500g', attributes: { weight: '500g' }, retailPrice: 115000, stock: 150, weight: 540 }],
  },
];

export const NOTIFICATION_TEMPLATES = [
  // ORDER_CONFIRMED/ORDER_SHIPPING mang kênh ZNS nhưng chưa có zaloTemplateId (cần Zalo duyệt mẫu, không tự điền được):
  // NotificationsService chỉ gửi ZNS khi có mã mẫu, nên hiện khách nhận bản INAPP.
  { id: 'nt-confirmed', code: 'ORDER_CONFIRMED', channel: 'ZNS', bodyTemplate: 'Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm.' },
  { id: 'nt-shipping', code: 'ORDER_SHIPPING', channel: 'ZNS', bodyTemplate: 'Đơn {{order_code}} đã được gửi đi và đang trên đường tới bạn.' },
  // {{points_note}} do OrderStatusService điền khi đơn thật sự có tích điểm (đơn không tích điểm thì rỗng).
  { id: 'nt-delivered', code: 'ORDER_DELIVERED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã giao thành công.{{points_note}} Cảm ơn bạn đã mua sắm cùng Tubu Tree.' },
  // Cờ reviews.post_delivery_loop_enabled: thay ORDER_DELIVERED cho đơn còn món chờ đánh giá (một tin mỗi đơn). {{review_note}} do DeliveredReviewInvite
  // điền: nêu +điểm ảnh thật khi Góc Sống Xanh bật, không thì một câu mời ngắn. Nút "Viết đánh giá" và "Mua lại đơn này" nằm ở chi tiết tin.
  { id: 'nt-delivered-review', code: 'ORDER_DELIVERED_REVIEW', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã giao.{{points_note}}{{review_note}}', createOnly: true },
  // {{refund_note}}: tiền hoàn bao nhiêu, về đâu (Ví Tubu / tài khoản ngân hàng) — rỗng khi đơn chưa thanh toán.
  { id: 'nt-cancelled', code: 'ORDER_CANCELLED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã huỷ.{{refund_note}}' },
  { id: 'nt-invoice', code: 'INVOICE_ISSUED', channel: 'INAPP', bodyTemplate: 'Hoá đơn VAT cho đơn {{order_code}} đã được phát hành.' },
  { id: 'nt-packed', code: 'ORDER_PACKED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã đóng gói, sắp gửi đi.' },
  // {{refund_note}}: tiền hoàn bao nhiêu, về đâu — rỗng khi đơn không có tiền để hoàn.
  { id: 'nt-returned', code: 'ORDER_RETURNED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã được hoàn trả.{{refund_note}}' },
  // Báo động vận hành (chỉ gửi tài khoản ADMIN) — vận đơn thu gom Gomdon cần người xử lý.
  { id: 'nt-ops-gomdon', code: 'OPS_GOMDON_ALERT', channel: 'INAPP', bodyTemplate: '⚠️ Vận đơn thu gom đơn {{order_code}}: {{message}}' },
  { id: 'nt-ops-health', code: 'OPS_HEALTH_ALERT', channel: 'INAPP', bodyTemplate: '{{title}}: {{summary}}' },
  { id: 'nt-ops-pancake', code: 'OPS_PANCAKE_ALERT', channel: 'INAPP', bodyTemplate: '⚠️ Đơn {{order_code}} cần xử lý (Pancake): {{message}}' },
  { id: 'nt-return-req', code: 'RETURN_REQUESTED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận yêu cầu đổi/trả đơn {{order_code}} và sẽ phản hồi bạn trong 24 giờ.' },
  { id: 'nt-return-ok', code: 'RETURN_APPROVED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu của bạn.' },
  // A6-06 (docs/audit-2026-09/06-web.md, phần thông báo): dùng khi admin.reviewReturn duyệt trả
  // hàng nhưng reverseFinancials KHÔNG thực sự chi khoản hoàn nào (vd đơn chưa từng thanh toán
  // thật dù đã DELIVERED, hoặc đã được hoàn bởi một đường khác trước đó) — KHÔNG được nói "đã hoàn
  // tiền" trong trường hợp này. createOnly: thêm sau lần seed đầu, không ghi đè nếu admin đã sửa.
  { id: 'nt-return-ok-no-refund', code: 'RETURN_APPROVED_NO_REFUND', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}.', createOnly: true },
  // PD-3: đơn XU cũ và phần điểm quy đổi hoàn bằng Điểm Xanh (không vào Ví); {{points}} là tổng điểm khách nhận lại.
  // Cùng mã/nội dung với migration 20261012140000_pd3_review_b1_return_templates.
  { id: 'nt-return-ok-points', code: 'RETURN_APPROVED_POINTS', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}} và hoàn {{points}} Điểm Xanh vào tài khoản của bạn.', createOnly: true },
  { id: 'nt-return-ok-wallet-points', code: 'RETURN_APPROVED_WALLET_POINTS', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu và {{points}} Điểm Xanh đã hoàn vào tài khoản của bạn.', createOnly: true },
  // P5 (D2/D3): đơn trả trước chờ tiền, trả hàng theo dòng, hàng đợi hoàn tiền chuyển khoản. Cùng lời với migration
  // 20261014091000_p5_refunds_returns_notification_templates (ORDER_AWAITING_PAYMENT đổi lời ở 20261102200000_customer_templates_voice).
  { id: 'nt-order-awaiting-payment', code: 'ORDER_AWAITING_PAYMENT', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đang chờ thanh toán {{amount}}. Bạn thanh toán trước {{deadline}}, quá hạn đơn sẽ tự huỷ.', createOnly: true },
  { id: 'nt-order-payment-expired', code: 'ORDER_PAYMENT_EXPIRED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ báo bạn cách nhận lại tiền. Bạn có thể đặt lại trong mục Đơn hàng.', createOnly: true },
  // Nhắc ~2 giờ trước hạn tự huỷ (PendingPaymentExpiryCron, khoá pay_remind:<mã đơn>). Không có migration: PROD nhận mẫu qua prisma:seed:reference lúc deploy, cron bỏ lượt khi chưa có mẫu.
  { id: 'nt-order-payment-reminder', code: 'ORDER_PAYMENT_REMINDER', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn trên website để thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.', createOnly: true },
  { id: 'nt-return-ok-detail', code: 'RETURN_APPROVED_DETAIL', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}.{{refund_note}}', createOnly: true },
  { id: 'nt-return-rejected', code: 'RETURN_REJECTED', channel: 'INAPP', bodyTemplate: 'Tubu Tree chưa thể chấp nhận yêu cầu đổi/trả đơn {{order_code}}. Lý do: "{{reason}}". Cần hỗ trợ thêm, bạn nhắn Zalo Tubu Tree nhé.', createOnly: true },
  { id: 'nt-return-received', code: 'RETURN_RECEIVED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận lại hàng trả của đơn {{order_code}}. Cảm ơn bạn.', createOnly: true },
  { id: 'nt-refund-bank-requested', code: 'REFUND_BANK_REQUESTED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc{{since_note}}, không mất phí.', createOnly: true },
  { id: 'nt-refund-bank-completed', code: 'REFUND_BANK_COMPLETED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã chuyển hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}} (mã giao dịch {{bank_ref}}).', createOnly: true },
  { id: 'nt-refund-late-payment', code: 'REFUND_LATE_PAYMENT', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận {{amount}} cho đơn {{order_code}}, nhưng đơn đã huỷ. Bạn vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (7 ngày làm việc, không mất phí).', createOnly: true },
  { id: 'nt-refund-overpayment', code: 'REFUND_OVERPAYMENT', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Bạn vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (7 ngày làm việc, không mất phí).', createOnly: true },
  { id: 'nt-refund-wallet-credited', code: 'REFUND_WALLET_CREDITED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã hoàn {{amount}} của đơn {{order_code}} vào Ví Tubu của bạn.', createOnly: true },
  { id: 'nt-ops-refund', code: 'OPS_REFUND_ALERT', channel: 'INAPP', bodyTemplate: '💸 Hoàn tiền đơn {{order_code}}: {{message}}', createOnly: true },
  // Q1 (R2-MONEY-4, R2-LIFECYCLE-3): tiền khách trả không khớp đơn. Cùng lời với migration 20261014160100_q1_money_refunds_templates (ORDER_UNDERPAID đổi lời ở 20261102200000_customer_templates_voice).
  { id: 'nt-ops-payment', code: 'OPS_PAYMENT_ALERT', channel: 'INAPP', bodyTemplate: '⚠️ Thanh toán đơn {{order_code}}: {{message}}', createOnly: true },
  { id: 'nt-order-underpaid', code: 'ORDER_UNDERPAID', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận {{paid}} cho đơn {{order_code}}, còn thiếu {{missing}} (tổng {{total}}). Bạn chuyển thêm phần còn thiếu với nội dung {{order_code}}. Nếu đơn bị huỷ, Tubu Tree sẽ hoàn lại số tiền đã nhận.', createOnly: true },
  { id: 'nt-cashback-paid', code: 'CASHBACK_PAID', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã hoàn {{amount}}đ từ mua sắm sàn ngoài vào Ví Tubu của bạn.' },
  { id: 'nt-reorder', code: 'REORDER_REMINDER', channel: 'INAPP', bodyTemplate: '{{product}} của bạn dự kiến sắp hết. Đặt lại ngay để không gián đoạn nhé! 🛒' },
  // Bản tin nhãn đã theo dõi (cờ brands.follow_digest_enabled): một tin mỗi ngày gom món mới và món đang giảm giá của các nhãn khách theo dõi; chỉ trong app. Nội dung không lặp tiêu đề "Thương hiệu bạn theo dõi" mà app đã hiện ở mỗi hàng tin (trình đọc màn hình đọc lặp).
  { id: 'nt-brand-digest', code: 'BRAND_FOLLOW_DIGEST', channel: 'INAPP', bodyTemplate: '{{summary}}. Xem ngay nhé 💚' },
  // Báo giá món chỉ xem (cờ catalog.viewed_price_notice_enabled): một tin mỗi ngày về món khách vừa xem (không để yêu thích, chưa mua) đang giảm giá; chỉ trong app. Nội dung không lặp tiêu đề "Món bạn vừa xem" mà app đã hiện ở mỗi hàng tin.
  { id: 'nt-viewed-price', code: 'VIEWED_PRICE_NOTICE', channel: 'INAPP', bodyTemplate: '{{product}} đang giảm {{percent}}%. Xem lại nhé 💚' },
  { id: 'nt-pricedrop', code: 'PRICE_DROP_ALERT', channel: 'INAPP', bodyTemplate: '{{product}} bạn yêu thích đang giảm giá{{price_note}}! Xem ngay 💚' },
  { id: 'nt-sub-order', code: 'SUBSCRIPTION_ORDER', channel: 'INAPP', bodyTemplate: 'Đơn định kỳ {{order_code}} đã được tạo tự động. Cảm ơn bạn đã đồng hành 🌿' },
  // Mọi nhánh tạm dừng (SP ngừng bán, địa chỉ hỏng, Ví Tubu không đủ — C-015) đều truyền {{reason}}. Prod nhận lời này
  // và mẫu chuyển khoản dưới qua migration 20261010191000_subscription_second_order_templates_fix, lời hiện tại ở
  // 20261102200000_customer_templates_voice.
  { id: 'nt-sub-pause', code: 'SUBSCRIPTION_PAUSED', channel: 'INAPP', bodyTemplate: 'Lịch đặt định kỳ đã tạm dừng: {{reason}}. Bạn kiểm tra lại rồi bật lại lịch nhé 🌿' },
  // Gói trả bằng chuyển khoản (C-015, Q-13): đơn kỳ chờ tiền, quá hạn thì cron huỷ đơn như đơn trả trước thường.
  { id: 'nt-sub-order-awaiting-payment', code: 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT', channel: 'INAPP', bodyTemplate: 'Đơn định kỳ {{order_code}} đã được tạo. Bạn thanh toán {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.' },
  // Thiếu mẫu này thì notify() rơi về fallback = in NGUYÊN VĂN mã code cho khách
  // ("SUBSCRIPTION_ORDER_FAILED"), và biến {{reason}} không bao giờ hiển thị.
  { id: 'nt-sub-order-failed', code: 'SUBSCRIPTION_ORDER_FAILED', channel: 'INAPP', bodyTemplate: 'Đơn định kỳ kỳ này chưa đặt được: {{reason}}. {{retry}} 🌿' },
  // Hộp định kỳ (W209): món hết hàng. Mẫu riêng, không dùng SUBSCRIPTION_ORDER_FAILED ("chưa đặt được" mâu thuẫn với tin "đã đặt" khi phần còn lại của hộp vẫn ra đơn).
  { id: 'nt-sub-box-skipped', code: 'SUBSCRIPTION_BOX_SKIPPED', channel: 'INAPP', bodyTemplate: '{{items}} hết hàng nên chưa có trong hộp định kỳ kỳ này. {{note}} 🌿' },
  // Nhắc 09:00 hôm trước kỳ giao (SubscriptionUpcomingService). Không có migration: PROD nhận mẫu qua prisma:seed:reference lúc deploy, cron bỏ lượt khi chưa có mẫu.
  { id: 'nt-sub-upcoming', code: 'SUBSCRIPTION_UPCOMING', channel: 'INAPP', bodyTemplate: 'Ngày mai ({{date}}) Tubu Tree sẽ tự đặt đơn định kỳ {{product}}. Muốn đổi số lượng, dời ngày hay bỏ qua kỳ này, bạn sửa gói trước 3 giờ sáng mai nhé', createOnly: true },
  { id: 'nt-welcome', code: 'WELCOME_VOUCHER', channel: 'INAPP', bodyTemplate: 'Chào mừng bạn đến Tubu Tree. Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng trước {{expires}}.' },
  { id: 'nt-birthday', code: 'BIRTHDAY_VOUCHER', channel: 'INAPP', bodyTemplate: 'Tubu Tree chúc mừng sinh nhật bạn. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ, dùng trước {{expires}}.' },
  { id: 'nt-birthday-freeship', code: 'BIRTHDAY_VOUCHER_FREESHIP', channel: 'INAPP', bodyTemplate: 'Tubu Tree chúc mừng sinh nhật bạn. Tặng bạn mã giảm {{value}}đ {{code}} và mã miễn phí giao hàng {{companion_code}}, dùng trước {{expires}}.', createOnly: true },
  { id: 'nt-winback', code: 'WINBACK_VOUCHER', channel: 'INAPP', bodyTemplate: 'Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ khi quay lại mua sắm, dùng trước {{expires}}.' },
  // C-017: cùng mã/nội dung với migration 20261010190500_order_review_invite_second_order (lời sửa ở 20261010191000).
  { id: 'nt-second-order', code: 'SECOND_ORDER_VOUCHER', channel: 'INAPP', bodyTemplate: 'Cảm ơn bạn đã tin dùng Tubu Tree. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}} cho lần mua tiếp theo, dùng trước {{expires}}.', createOnly: true },
  // Phản hồi của shop với đánh giá của khách (cờ reviews.shop_reply_enabled): một tin trong app cho mỗi đánh giá, lần đầu. Không lặp tiêu đề "Phản hồi đánh giá".
  { id: 'nt-review-shop-reply', code: 'REVIEW_SHOP_REPLY', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã phản hồi đánh giá của bạn về {{product}} 💚' },
  { id: 'nt-review-request', code: 'REVIEW_REQUEST', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Đánh giá lần đầu cho mỗi sản phẩm sẽ được cộng Điểm Xanh.', createOnly: true },
  { id: 'nt-milestone', code: 'MILESTONE_VOUCHER', channel: 'INAPP', bodyTemplate: 'Tubu Tree gửi tặng bạn mã giảm giá tri ân {{code}} giảm {{value}}đ, dùng trước {{expires}}.' },
  // Báo người mời khi thưởng giới thiệu được cấp/thu lại (gửi sau khi sổ điểm commit, mỗi dòng sổ một tin).
  { id: 'nt-referral-reward-paid', code: 'REFERRAL_REWARD_PAID', channel: 'INAPP', bodyTemplate: 'Bạn nhận {{points}} Điểm Xanh vì {{friend}} đã mua đơn thứ hai. Cảm ơn bạn đã giới thiệu Tubu Tree 🌿', createOnly: true },
  { id: 'nt-referral-milestone-paid', code: 'REFERRAL_MILESTONE_PAID', channel: 'INAPP', bodyTemplate: 'Bạn đã giới thiệu thành công {{count}} người bạn và nhận thêm {{points}} Điểm Xanh thưởng mốc 🌿', createOnly: true },
  { id: 'nt-referral-reward-revoked', code: 'REFERRAL_REWARD_REVOKED', channel: 'INAPP', bodyTemplate: 'Thưởng giới thiệu từ {{friend}} được thu lại vì {{cause}}: {{detail}}.', createOnly: true },
  // Điểm đơn mua ngoài app (extclaim): báo khi ghi nhận, cộng, huỷ/thu hồi và khi không tìm thấy đơn.
  { id: 'nt-external-points-pending', code: 'EXTERNAL_POINTS_PENDING', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã ghi nhận {{points}} Điểm Xanh cho đơn {{code}}. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm.', createOnly: true },
  { id: 'nt-external-points-review', code: 'EXTERNAL_POINTS_REVIEW', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã nhận mã {{code}} của bạn. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn trong ứng dụng 🌿', createOnly: true },
  { id: 'nt-external-points-credited', code: 'EXTERNAL_POINTS_CREDITED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn {{code}} mua ngoài ứng dụng. Cảm ơn bạn đã ủng hộ.', createOnly: true },
  { id: 'nt-external-points-voided', code: 'EXTERNAL_POINTS_VOIDED', channel: 'INAPP', bodyTemplate: 'Điểm từ đơn {{code}} không được tích: {{detail}}.', createOnly: true },
  { id: 'nt-external-points-claim-not-found', code: 'EXTERNAL_POINTS_CLAIM_NOT_FOUND', channel: 'INAPP', bodyTemplate: 'Tubu Tree chưa tích được điểm cho mã {{code}}: {{detail}}. Bạn có thể kiểm tra lại mã hoặc liên hệ hỗ trợ.', createOnly: true },
  { id: 'nt-chat-order-points-credited', code: 'CHAT_ORDER_POINTS_CREDITED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn đặt qua tư vấn viên. Cảm ơn bạn.', createOnly: true },
  { id: 'nt-chat-order-points-linked', code: 'CHAT_ORDER_POINTS_LINKED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đang giữ {{points}} Điểm Xanh cho bạn từ {{count}} đơn đặt qua tư vấn viên. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm.', createOnly: true },
  // Tặng thiện chí (w76-03): quản trị viên tặng Điểm Xanh hoặc tiền Ví để bù sự cố. {{order_note}} là " cho đơn <mã>" hoặc rỗng. Chỉ tin trong
  // app (không ZNS); khách đang quan tâm Zalo OA nhận thêm tin OA cùng lời. Lý do nội bộ của quản trị viên không đi vào tin.
  { id: 'nt-goodwill-points', code: 'GOODWILL_POINTS_CREDITED', channel: 'INAPP', bodyTemplate: 'Tubu Tree tặng bạn {{points}} Điểm Xanh{{order_note}}. Điểm đã vào tài khoản, dùng được khi mua hàng. Cảm ơn bạn đã thông cảm 🌿', createOnly: true },
  { id: 'nt-goodwill-wallet', code: 'GOODWILL_WALLET_CREDITED', channel: 'INAPP', bodyTemplate: 'Tubu Tree tặng bạn {{amount}} vào Ví Tubu{{order_note}}. Khi số dư Ví đủ, bạn trả cả đơn bằng Ví. Cảm ơn bạn đã thông cảm 🌿', createOnly: true },
  { id: 'nt-game-checkin', code: 'GAME_CHECKIN_REMINDER', channel: 'INAPP', bodyTemplate: '🔥 Chuỗi {{streak}} ngày của bạn sắp lỡ! Điểm danh Vườn Xanh hôm nay để giữ lửa nhé 🌿' },
  { id: 'nt-game-thirsty', code: 'GAME_TREE_THIRSTY', channel: 'INAPP', bodyTemplate: '🥀 Cây của bạn đang khát! Tưới nước hôm nay để cây không héo và mất tiến trình nhé 💧' },
  { id: 'nt-game-gift', code: 'GAME_WATER_GIFT', channel: 'INAPP', bodyTemplate: '🎁 Một người bạn vừa tặng bạn {{amount}}💧 cho Vườn Xanh! Vào tưới cây ngay nhé 🌿' },
  { id: 'nt-groupbuy-ok', code: 'GROUP_BUY_SUCCESS', channel: 'INAPP', bodyTemplate: '🎉 Nhóm mua chung đã đủ người! Bạn nhận mã giảm {{discount}} để mua với giá nhóm. Đặt hàng ngay nhé 🛒' },
  { id: 'nt-groupbuy-failed', code: 'GROUP_BUY_FAILED', channel: 'INAPP', bodyTemplate: 'Nhóm mua chung "{{product}}" chưa đủ người trước hạn nên đã đóng. Bạn vẫn mua được với giá thường hoặc mở nhóm mới để rủ thêm bạn bè nhé 🌿', createOnly: true },
  { id: 'nt-comm-event-winner', code: 'COMMUNITY_EVENT_WINNER', channel: 'INAPP', bodyTemplate: 'Chúc mừng! Bạn là người thắng sự kiện "{{title}}" của cộng đồng Tubu.{{reward}}', createOnly: true },
  { id: 'nt-dealer-bonus', code: 'DEALER_BONUS_PAID', channel: 'INAPP', bodyTemplate: '🎁 Thưởng doanh số {{quarter}}: bạn được cộng {{amount}}đ vào công nợ đại lý (doanh số {{revenue}}đ). Cảm ơn bạn đã đồng hành cùng Tubu Tree 🌿' },
  // Yêu cầu nhận thưởng mốc đại lý — cùng mã/nội dung với migration 20260926130000_dealer_reward_claims.
  { id: 'nt-dealer-reward-claim-new', code: 'DEALER_REWARD_CLAIM_NEW', channel: 'INAPP', bodyTemplate: '📥 Đại lý {{dealer}} yêu cầu nhận thưởng "{{reward}}" ({{period}}, doanh số đã chốt {{volume}}đ). Vào trang quản trị để duyệt.' },
  { id: 'nt-dealer-reward-claim-approved', code: 'DEALER_REWARD_CLAIM_APPROVED', channel: 'INAPP', bodyTemplate: '✅ Yêu cầu nhận thưởng "{{reward}}" ({{period}}) đã được duyệt. Tubu Tree sẽ liên hệ để trao thưởng cho bạn 🌿' },
  { id: 'nt-dealer-reward-claim-rejected', code: 'DEALER_REWARD_CLAIM_REJECTED', channel: 'INAPP', bodyTemplate: 'Yêu cầu nhận thưởng "{{reward}}" ({{period}}) chưa được duyệt. Lý do: {{reason}}. Cần hỗ trợ, bạn nhắn Zalo OA Tubu Tree nhé.' },
  { id: 'nt-dealer-reward-claim-paid', code: 'DEALER_REWARD_CLAIM_PAID', channel: 'INAPP', bodyTemplate: '🎁 Tubu Tree đã trao thưởng "{{reward}}" ({{period}}) cho bạn. Cảm ơn bạn đã đồng hành 🌿' },
  // Thu hồi thưởng doanh số quý khi đơn đại lý bị huỷ/trả (dealer.service clawbackQuarterBonusForOrder) —
  // cùng mã/nội dung với migration 20260927100000_dealer_bonus_adjusted_template. createOnly: admin sửa nội
  // dung rồi thì chạy lại seed KHÔNG ghi đè.
  { id: 'nt-dealer-bonus-adjusted', code: 'DEALER_BONUS_ADJUSTED', channel: 'INAPP', bodyTemplate: 'Thưởng doanh số {{quarter}} đã được điều chỉnh do đơn {{order_code}} bị huỷ/trả: thu hồi {{amount}}đ (cộng lại vào công nợ đại lý). Thưởng {{quarter}} còn lại: {{remaining}}đ. Cần hỗ trợ, bạn nhắn Zalo OA Tubu Tree nhé.', createOnly: true },
  { id: 'nt-dealer-bonus-topup', code: 'DEALER_BONUS_TOPUP', channel: 'INAPP', bodyTemplate: 'Trả bù thưởng doanh số {{quarter}}: có đơn của quý chốt sau ngày chốt thưởng, công nợ đại lý của bạn được giảm {{amount}}đ (doanh số đã chốt {{revenue}}đ). Cảm ơn bạn đã đồng hành cùng Tubu Tree 🌿', createOnly: true },
  // A5-09 (docs/audit-2026-09/05-ctv-dealer-staff.md): đại lý "Báo đã CK" giờ CHỈ tạo thông báo cho
  // admin xác nhận, không tự trừ nợ (DealerService.reportCreditPayment/adminRecordCreditPayment).
  { id: 'nt-dealer-credit-reported', code: 'DEALER_CREDIT_PAYMENT_REPORTED', channel: 'INAPP', bodyTemplate: '📥 Đại lý {{dealer}} báo đã chuyển khoản {{amount}}đ trả nợ. Vào trang quản trị (Đại lý → Công nợ) để kiểm tra sao kê và xác nhận.', createOnly: true },
  { id: 'nt-dealer-credit-confirmed', code: 'DEALER_CREDIT_PAYMENT_CONFIRMED', channel: 'INAPP', bodyTemplate: '✅ Tubu Tree đã xác nhận nhận {{amount}}đ trả nợ của bạn — công nợ đã được cập nhật. Cảm ơn bạn 🌿', createOnly: true },
  // W156: lần thu tiền kèm chiết khấu thanh toán (xoá nợ vào TK 635). Cùng lời với migration 20261114190000_w156_dealer_credit_payment_discount_template.
  { id: 'nt-dealer-credit-confirmed-discount', code: 'DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT', channel: 'INAPP', bodyTemplate: '✅ Tubu Tree đã xác nhận nhận {{amount}}đ tiền thực thu trả nợ của bạn, kèm {{discount}}đ chiết khấu thanh toán được xoá nợ. Tổng công nợ giảm {{cleared}}đ. Cảm ơn bạn 🌿', createOnly: true },
  // Chat CSKH: cùng mã/nội dung với migration 20261023100000_support_chat. createOnly: admin sửa nội dung rồi thì seed không ghi đè.
  { id: 'nt-support-chat-reply', code: 'SUPPORT_CHAT_REPLY', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã trả lời bạn: {{preview}}', createOnly: true },
  { id: 'nt-ops-zalo-bridge-down', code: 'OPS_ZALO_BRIDGE_DOWN', channel: 'INAPP', bodyTemplate: 'Cầu nối Zalo của chat CSKH mất kết nối từ {{since}} ({{state}}). Vào tab Chat CSKH để kết nối lại.', createOnly: true },
  { id: 'nt-ops-zalo-bridge-alert', code: 'OPS_ZALO_BRIDGE_ALERT', channel: 'INAPP', bodyTemplate: '{{message}}', createOnly: true },
  { id: 'nt-ops-external-claims-daily', code: 'OPS_EXTERNAL_CLAIMS_DAILY', channel: 'INAPP', bodyTemplate: 'Tích điểm đơn sàn: {{count}} việc đang chờ duyệt ({{detail}}), chờ lâu nhất từ {{oldest}}. Mở tab Tích điểm đơn sàn để kiểm và tích điểm cho khách.', createOnly: true },
  { id: 'nt-ops-cron-failed', code: 'OPS_CRON_FAILED', channel: 'INAPP', bodyTemplate: 'Tác vụ nền "{{job}}" lỗi {{count}} lần chạy liên tiếp. Lỗi gần nhất: {{error}}. Xem mục Tác vụ nền ở màn Sức khoẻ hệ thống.', createOnly: true },
  { id: 'nt-comm-answer', code: 'COMMUNITY_NEW_ANSWER', channel: 'INAPP', bodyTemplate: '{{author}} vừa trả lời câu hỏi "{{title}}" của bạn.' },
  { id: 'nt-comm-expert', code: 'COMMUNITY_EXPERT_REPLIED', channel: 'INAPP', bodyTemplate: 'Chuyên gia Tubu Tree vừa trả lời câu hỏi "{{title}}" của bạn.' },
  // PD-3 OQ-10: báo khách có xu đã quy sang Điểm Xanh (1.000 xu = 1 điểm, làm tròn lên). Cùng mã/nội dung với migration
  // 20261012160000_pd3_xu_converted_notice, nơi tạo luôn thông báo cho từng user đã quy đổi.
  { id: 'nt-xu-converted', code: 'XU_CONVERTED', channel: 'INAPP', bodyTemplate: '{{xu}} xu cũ của bạn đã thành {{points}} Điểm Xanh không hết hạn, dùng trả tới 100% giá trị hàng.', createOnly: true },
  { id: 'nt-comm-best', code: 'COMMUNITY_BEST_ANSWER', channel: 'INAPP', bodyTemplate: 'Câu trả lời của bạn được chọn là hay nhất!{{reward_note}}' },
  { id: 'nt-comm-approved', code: 'COMMUNITY_POST_APPROVED', channel: 'INAPP', bodyTemplate: 'Bài viết của bạn đã được duyệt và hiển thị trong cộng đồng.' },
  { id: 'nt-comm-rejected', code: 'COMMUNITY_POST_REJECTED', channel: 'INAPP', bodyTemplate: 'Bài viết "{{title}}" của bạn chưa được đăng vì {{reason}}. Bạn có thể chỉnh lại nội dung rồi đăng bài mới nhé.' },
  { id: 'nt-comm-post-liked', code: 'COMMUNITY_POST_LIKED', channel: 'INAPP', bodyTemplate: 'Bài viết "{{title}}" của bạn vừa được thả tim.', createOnly: true },
  { id: 'nt-comm-post-commented', code: 'COMMUNITY_POST_COMMENTED', channel: 'INAPP', bodyTemplate: '{{author}} vừa bình luận bài viết "{{title}}" của bạn.', createOnly: true },
  { id: 'nt-comm-post-hidden', code: 'COMMUNITY_POST_HIDDEN', channel: 'INAPP', bodyTemplate: 'Bài viết "{{title}}" của bạn đã được ẩn khỏi cộng đồng vì {{reason}}. Cần hỗ trợ, bạn nhắn Tubu Tree nhé.', createOnly: true },
  { id: 'nt-cart-abandon', code: 'CART_ABANDONED', channel: 'INAPP', bodyTemplate: '🛒 Bạn còn {{item_count}} món trong giỏ (có {{product}})! Hoàn tất đơn ngay trước khi hết hàng nhé.' },
  { id: 'nt-voucher-expiring', code: 'VOUCHER_EXPIRING', channel: 'INAPP', bodyTemplate: 'Mã giảm giá {{code}} của bạn sẽ hết hạn vào {{expires}}.' },
  { id: 'nt-flash-starting', code: 'FLASH_STARTING', channel: 'INAPP', bodyTemplate: '⚡ Giờ vàng {{product}} đã bắt đầu! Vào săn ưu đãi ngay trước khi hết suất nhé.' },
  // Báo hàng về (cờ catalog.restock_alert_enabled): khách tự bấm "Báo tôi khi có hàng" nên không thuộc nhóm khuyến mãi; vẫn là tin chủ động (chịu trần tin ngoài app).
  { id: 'nt-restock', code: 'RESTOCK_AVAILABLE', channel: 'INAPP', bodyTemplate: 'Hàng về rồi: {{product}} đã có hàng trở lại. Đặt sớm kẻo hết nhé 🌿' },
  { id: 'nt-reorder-refill', code: 'REORDER_REMINDER_REFILL', channel: 'INAPP', bodyTemplate: 'Đã {{days}} ngày từ khi bạn nhận {{bottle}}. Châm lại bằng {{product}} để tiết kiệm hơn và bớt một chai nhựa dùng một lần 🌿' },
  { id: 'nt-tier-upgraded', code: 'TIER_UPGRADED', channel: 'INAPP', bodyTemplate: 'Chúc mừng bạn đã lên hạng {{tier}} tại Tubu Tree.', createOnly: true },
  { id: 'nt-tier-upgrade-gift', code: 'TIER_UPGRADE_GIFT', channel: 'INAPP', bodyTemplate: 'Chúc mừng bạn lên hạng {{tier}}. Tubu Tree tặng bạn {{gift}}: {{code}}, dùng trước {{expires}}.', createOnly: true },
  { id: 'nt-tier-drop-notice', code: 'TIER_DROP_NOTICE', channel: 'INAPP', bodyTemplate: 'Hạng {{tier}} của bạn được giữ đến {{date}}. {{need}} trước ngày đó để giữ hạng nhé.' },
  { id: 'nt-points-expiring', code: 'POINTS_EXPIRING', channel: 'INAPP', bodyTemplate: 'Bạn có {{points}} Điểm Xanh hết hạn trong {{days}} ngày tới, sớm nhất vào {{date}}.' },
  { id: 'nt-storefront-trending', code: 'STOREFRONT_TRENDING_PRODUCTS', channel: 'INAPP', bodyTemplate: '✨ Có {{count}} sản phẩm nổi bật (như {{sample}}) bạn chưa thêm vào gian hàng — thêm ngay để không bỏ lỡ khách quan tâm!' },
  // C-029: CTV biết kết quả công việc — đơn mới từ link của mình, hoa hồng được duyệt, lệnh rút đã chi.
  // Không dùng {{order_code}} ở COMMISSION_NEW: đó là đơn của khách, app sẽ hiện nút "Xem đơn" mà CTV không xem được.
  { id: 'nt-ctv-commission-new', code: 'COMMISSION_NEW', channel: 'INAPP', bodyTemplate: '💰 Có đơn mới từ link của bạn! Hoa hồng dự kiến {{amount}}. Khoản này được chốt sau khi khách nhận hàng và hết thời gian đổi/trả.', createOnly: true },
  { id: 'nt-ctv-commission-approved', code: 'COMMISSION_APPROVED', channel: 'INAPP', bodyTemplate: '✅ Tubu Tree đã duyệt hoa hồng của {{count}} đơn (tổng {{amount}}). Bạn vào mục Hoa hồng, bấm Chuyển vào Ví để nhận tiền nhé.', createOnly: true },
  { id: 'nt-ctv-wallet-credited', code: 'COMMISSION_WALLET_CREDITED', channel: 'INAPP', bodyTemplate: '💰 Tubu Tree đã chuyển {{amount}} hoa hồng ({{count}} đơn) vào Ví của bạn{{tax_note}}. Bạn dùng được ngay khi thanh toán.', createOnly: true },
  { id: 'nt-ctv-wallet-tax-only', code: 'COMMISSION_WALLET_TAX_ONLY', channel: 'INAPP', bodyTemplate: '💰 Đã xử lý {{amount}} hoa hồng của bạn: toàn bộ được khấu trừ thuế TNCN ({{tax}}) nên chưa có tiền cộng vào Ví Tubu.', createOnly: true },
  { id: 'nt-ctv-payout-paid', code: 'COMMISSION_PAYOUT_PAID', channel: 'INAPP', bodyTemplate: '🏦 Lệnh rút {{amount}} của bạn đã được chuyển khoản{{ref}}. Kiểm tra tài khoản ngân hàng nhé!', createOnly: true },
  // Gói p8-seller: rút hoa hồng (SELLER-10), đối tác tự giao (D4), duyệt hồ sơ/sản phẩm (SELLER-12). Cùng nội dung với migration p8_seller_config_templates.
  { id: 'nt-ctv-payout-approved', code: 'COMMISSION_PAYOUT_APPROVED', channel: 'INAPP', bodyTemplate: 'Lệnh rút {{amount}} của bạn đã được duyệt, Tubu Tree sẽ chuyển khoản trong thời gian sớm nhất.', createOnly: true },
  { id: 'nt-ctv-payout-rejected', code: 'COMMISSION_PAYOUT_REJECTED', channel: 'INAPP', bodyTemplate: 'Lệnh rút {{amount}} chưa được duyệt: {{reason}}. Hoa hồng đã trả lại số dư khả dụng, bạn có thể chuyển vào Ví Tubu trong mục CTV.', createOnly: true },
  { id: 'nt-ctv-commission-reversed', code: 'COMMISSION_REVERSED', channel: 'INAPP', bodyTemplate: 'Khoản hoa hồng {{amount}} đã bị thu hồi vì đơn của khách bị huỷ hoặc trả hàng. Phần đã vào Ví Tubu (nếu có) đã được trừ, xem chi tiết ở lịch sử Ví.', createOnly: true },
  { id: 'nt-ctv-milestone-revoked', code: 'COMMISSION_MILESTONE_REVOKED', channel: 'INAPP', bodyTemplate: 'Doanh số đã chốt tháng {{month}} của bạn không còn đạt {{milestone}} vì có đơn bị trả hoặc huỷ, nên {{taken_note}}{{debt_note}}.{{reclaim_note}}', createOnly: true },
  { id: 'nt-ctv-tax-id-needed', code: 'COMMISSION_TAX_ID_NEEDED', channel: 'INAPP', bodyTemplate: 'Hoa hồng {{amount}} của bạn chưa tự vào Ví được: tổng hoa hồng tháng {{month}} đã tới mức khấu trừ thuế TNCN nên cần mã số thuế cá nhân hoặc số CCCD. Bạn mở mục Hoa hồng, nhập mã số thuế rồi bấm Chuyển vào Ví nhé.', createOnly: true },
  { id: 'nt-merchant-order-new', code: 'MERCHANT_ORDER_NEW', channel: 'INAPP', bodyTemplate: '🛒 Gian hàng của bạn có đơn mới {{order_code}} ({{total}}đ). Vào Cổng người bán → Đơn cần giao để xác nhận và gửi hàng.', createOnly: true },
  { id: 'nt-merchant-return-approved', code: 'MERCHANT_RETURN_APPROVED', channel: 'INAPP', bodyTemplate: 'Khách trả hàng đơn {{order_code}} ({{items}}) đã được duyệt. Khi nhận được hàng, hãy bấm "Đã nhận hàng trả" trong Cổng người bán để cộng lại tồn kho.', createOnly: true },
  { id: 'nt-merchant-order-cancelled', code: 'MERCHANT_ORDER_CANCELLED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} đã bị huỷ ({{reason}}). Bạn không cần gửi hàng cho đơn này nữa.', createOnly: true },
  { id: 'nt-merchant-order-overdue', code: 'MERCHANT_ORDER_OVERDUE', channel: 'INAPP', bodyTemplate: '⏰ Đơn {{order_code}} đã quá hạn {{step}}. Vào Cổng người bán → Đơn cần giao để xử lý ngay, tránh khách phải chờ.', createOnly: true },
  { id: 'nt-merchant-cancelled-by-seller', code: 'MERCHANT_ORDER_CANCELLED_BY_SELLER', channel: 'INAPP', bodyTemplate: 'Rất tiếc, {{store}} đã huỷ đơn {{order_code}}: {{reason}}. Tiền bạn đã trả trước (nếu có) được hoàn theo chính sách của Tubu Tree.', createOnly: true },
  { id: 'nt-merchant-payout-created', code: 'MERCHANT_PAYOUT_CREATED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã lập phiếu đối soát {{amount}}đ cho {{count}} đơn của gian hàng. Xem chi tiết ở Cổng người bán → Đối soát.', createOnly: true },
  { id: 'nt-merchant-payout-paid', code: 'MERCHANT_PAYOUT_PAID', channel: 'INAPP', bodyTemplate: 'Phiếu đối soát {{amount}}đ của gian hàng đã được tất toán (mã giao dịch {{bank_ref}}).', createOnly: true },
  { id: 'nt-merchant-payout-created-to-tubu', code: 'MERCHANT_PAYOUT_CREATED_TO_TUBU', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã lập phiếu đối soát cho {{count}} đơn của gian hàng: bạn cần chuyển cho Tubu Tree {{amount}}đ trước {{due_date}}, nội dung chuyển khoản "{{memo}}". Xem tài khoản nhận và các khoản trong phiếu ở Cổng người bán → Đối soát.', createOnly: true },
  { id: 'nt-merchant-payout-cancelled', code: 'MERCHANT_PAYOUT_CANCELLED', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã huỷ phiếu đối soát {{amount}}đ lập ngày {{created}}: {{reason}}. Các đơn trong phiếu quay lại bảng kê và sẽ vào phiếu mới; xem lại các khoản của phiếu đã huỷ ở Cổng người bán → Đối soát.', createOnly: true },
  { id: 'nt-merchant-payout-cancelled-to-tubu', code: 'MERCHANT_PAYOUT_CANCELLED_TO_TUBU', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã huỷ phiếu đối soát lập ngày {{created}} (bạn phải nộp {{amount}}đ): {{reason}}. Bạn chưa cần chuyển khoản cho phiếu này; nếu đã chuyển, liên hệ Tubu Tree để đối chiếu. Các đơn trong phiếu quay lại bảng kê và sẽ vào phiếu mới.', createOnly: true },
  { id: 'nt-storefront-taken-down', code: 'STOREFRONT_TAKEN_DOWN', channel: 'INAPP', bodyTemplate: 'Tubu Tree đã gỡ gian hàng "{{store}}" khỏi trang công khai: {{reason}}. Bạn vẫn xem và sửa được gian hàng trong ứng dụng; liên hệ CSKH nếu cần được xem xét lại.', createOnly: true },
  { id: 'nt-storefront-reinstated', code: 'STOREFRONT_REINSTATED', channel: 'INAPP', bodyTemplate: 'Gian hàng "{{store}}" của bạn đã được Tubu Tree xem xét và hiển thị lại với khách.', createOnly: true },
  { id: 'nt-storefront-owner-assigned', code: 'STOREFRONT_OWNER_ASSIGNED', channel: 'INAPP', bodyTemplate: 'Bạn vừa được giao làm chủ gian hàng "{{store}}". Vào Cổng người bán để xem đơn hàng và sản phẩm của gian hàng.', createOnly: true },
  { id: 'nt-storefront-owner-removed', code: 'STOREFRONT_OWNER_REMOVED', channel: 'INAPP', bodyTemplate: 'Gian hàng "{{store}}" đã được Tubu Tree giao cho người phụ trách khác. Bạn không còn quản lý gian hàng này.', createOnly: true },
  { id: 'nt-storefront-approved', code: 'STOREFRONT_APPROVED', channel: 'INAPP', bodyTemplate: 'Gian hàng "{{store}}" của bạn đã được Tubu Tree duyệt: trang công khai có dấu tích xanh và nhãn "CTV tuyển chọn".', createOnly: true },
  { id: 'nt-merchant-return-requested', code: 'MERCHANT_RETURN_REQUESTED', channel: 'INAPP', bodyTemplate: 'Khách gửi yêu cầu trả hàng đơn {{order_code}} ({{items}}): "{{reason}}". Tubu đang xem xét; xem ảnh khách gửi ở Cổng người bán → Hàng trả về.', createOnly: true },
  { id: 'nt-order-merchant-delayed', code: 'ORDER_MERCHANT_DELAYED', channel: 'INAPP', bodyTemplate: 'Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu Tree đã nhắc nhà cung cấp. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ.', createOnly: true },
  { id: 'nt-merchant-product-unlinked', code: 'MERCHANT_PRODUCT_UNLINKED', channel: 'INAPP', bodyTemplate: 'Sản phẩm "{{product_name}}" đã gỡ liên kết mã Pancake (Tubu giao hộ) và tạm ngừng bán: {{reason}}. Liên hệ Tubu nếu bạn cần liên kết lại.', createOnly: true },
  { id: 'nt-merchant-product-approved', code: 'MERCHANT_PRODUCT_APPROVED', channel: 'INAPP', bodyTemplate: '✅ Sản phẩm "{{product_name}}" đã được duyệt và đang bán trên Tubu Tree.', createOnly: true },
  { id: 'nt-merchant-product-rejected', code: 'MERCHANT_PRODUCT_REJECTED', channel: 'INAPP', bodyTemplate: 'Sản phẩm "{{product_name}}" chưa được duyệt: {{reason}}. Sửa lại trong Cổng người bán để gửi duyệt lại.', createOnly: true },
  { id: 'nt-ops-merchant-product', code: 'OPS_MERCHANT_PRODUCT_PENDING', channel: 'INAPP', bodyTemplate: '📦 {{store}} gửi sản phẩm "{{product_name}}" ({{mode}}) chờ duyệt. Vào trang quản trị → Duyệt sản phẩm đối tác.', createOnly: true },
  { id: 'nt-ops-merchant-product-edit', code: 'OPS_MERCHANT_PRODUCT_EDIT_PENDING', channel: 'INAPP', bodyTemplate: '📝 {{store}} sửa nội dung sản phẩm "{{product_name}}" ({{mode}}). Sản phẩm vẫn bán với nội dung cũ. Vào trang quản trị → Duyệt sản phẩm đối tác để duyệt bản sửa.', createOnly: true },
  { id: 'nt-merchant-product-edit-approved', code: 'MERCHANT_PRODUCT_EDIT_APPROVED', channel: 'INAPP', bodyTemplate: '✅ Bản sửa của sản phẩm "{{product_name}}" đã được duyệt và đang hiển thị trên Tubu Tree.', createOnly: true },
  { id: 'nt-merchant-product-edit-rejected', code: 'MERCHANT_PRODUCT_EDIT_REJECTED', channel: 'INAPP', bodyTemplate: 'Bản sửa của sản phẩm "{{product_name}}" chưa được duyệt: {{reason}}. Sản phẩm vẫn bán với nội dung cũ; bạn sửa lại trong Cổng người bán để gửi duyệt lại.', createOnly: true },
  { id: 'nt-ops-dealer-application', code: 'OPS_DEALER_APPLICATION_PENDING', channel: 'INAPP', bodyTemplate: '📝 Hồ sơ đại lý mới: {{business}} ({{owner}}, {{phone}}). Vào trang quản trị → Đại lý để duyệt.', createOnly: true },
  { id: 'nt-ops-order-new', code: 'OPS_ORDER_NEW', channel: 'INAPP', bodyTemplate: '🛒 Đơn mới {{order_code}}: {{total}}đ, {{payment}}.{{stock_note}} Vào trang quản trị → Đơn hàng để chuẩn bị hàng.', createOnly: true },
  { id: 'nt-ops-order-overdue', code: 'OPS_ORDER_OVERDUE', channel: 'INAPP', bodyTemplate: '⏰ Đơn {{order_code}} của gian {{store}} quá hạn {{step}}. Vào trang quản trị → Đơn hàng để xử lý.', createOnly: true },
  { id: 'nt-ops-orders-no-waybill', code: 'OPS_ORDERS_NO_WAYBILL', channel: 'INAPP', bodyTemplate: '⏰ {{count}} đơn đã xác nhận quá {{hours}} giờ làm việc mà chưa có vận đơn: {{orders}}. Vào trang quản trị → Đơn hàng để gửi hàng hoặc huỷ đơn.', createOnly: true },
  { id: 'nt-ops-order-cancelled-by-customer', code: 'OPS_ORDER_CANCELLED_BY_CUSTOMER', channel: 'INAPP', bodyTemplate: '🚫 Khách huỷ đơn {{order_code}}: {{total}}đ, {{payment}}.{{reason_note}} Nếu đang soạn hàng thì dừng lại. Vào trang quản trị → Đơn hàng để xem.', createOnly: true },
  { id: 'nt-ops-b2b-inquiry', code: 'OPS_B2B_INQUIRY', channel: 'INAPP', bodyTemplate: '🎁 Yêu cầu quà doanh nghiệp: {{company}}, {{quantity}} phần (giảm {{pct}}%), SĐT {{phone}}. Vào trang quản trị → Quà doanh nghiệp để gọi lại.', createOnly: true },
  { id: 'nt-dealer-app-approved', code: 'DEALER_APPLICATION_APPROVED', channel: 'INAPP', bodyTemplate: '🎉 Hồ sơ đại lý của bạn đã được duyệt, bậc {{tier}}. Vào mục Đại lý để xem bảng giá sỉ và đặt hàng.', createOnly: true },
  { id: 'nt-dealer-app-rejected', code: 'DEALER_APPLICATION_REJECTED', channel: 'INAPP', bodyTemplate: 'Hồ sơ đại lý của bạn chưa được duyệt: {{reason}}. Bạn có thể bổ sung thông tin và nộp lại.', createOnly: true },
  // A1-03 (docs/audit-2026-09/01-ia-navigation.md): báo admin khi khách gửi yêu cầu xoá tài khoản
  // (UsersService.requestAccountDeletion) — mirror nt-dealer-credit-reported (chỉ gửi ADMIN).
  // tubu-r60 (R63): tài khoản Email mất số liên hệ tự gõ vì chủ số xác minh số đó bằng mã ở tài khoản khác. {{phone}} là số đã che.
  { id: 'nt-phone-link-removed', code: 'PHONE_LINK_REMOVED', channel: 'INAPP', bodyTemplate: 'Số liên hệ {{phone}} đã được gỡ khỏi tài khoản này vì chủ số vừa xác minh số đó bằng mã ở một tài khoản khác. Nếu đây là số của bạn, bạn nhắn Tubu Tree để được hỗ trợ nhé.', createOnly: true },
  { id: 'nt-account-deletion-requested', code: 'ACCOUNT_DELETION_REQUESTED', channel: 'INAPP', bodyTemplate: '🗑️ Khách {{user}} (SĐT {{phone}}) yêu cầu xoá tài khoản. Vào trang quản trị (Tài khoản → Yêu cầu xoá) để xử lý.', createOnly: true },
  { id: 'nt-waste-parcel-received', code: 'WASTE_PARCEL_RECEIVED', channel: 'INAPP', bodyTemplate: 'Kho Tubu đã nhận kiện của yêu cầu {{code}}. Tubu sẽ đếm và báo bạn kết quả cộng Điểm Xanh.', createOnly: true },
  { id: 'nt-waste-points-credited', code: 'WASTE_POINTS_CREDITED', channel: 'INAPP', bodyTemplate: 'Yêu cầu {{code}} đã đếm xong. {{result}}.', createOnly: true },
  { id: 'nt-waste-request-rejected', code: 'WASTE_REQUEST_REJECTED', channel: 'INAPP', bodyTemplate: 'Yêu cầu {{code}} chưa được nhận: {{reason}}. Bạn xem chi tiết trong mục Đổi rác.', createOnly: true },
  { id: 'nt-waste-request-expired', code: 'WASTE_REQUEST_EXPIRED', channel: 'INAPP', bodyTemplate: 'Yêu cầu {{code}} đã đóng: {{detail}}.', createOnly: true },
  { id: 'nt-waste-pickup-started', code: 'WASTE_PICKUP_STARTED', channel: 'INAPP', bodyTemplate: 'Đơn mua của bạn đã giao. Nếu bưu tá đã nhận túi rác của yêu cầu {{code}}, túi sẽ về kho Tubu. Tubu chờ túi tới khoảng ngày {{until}}.', createOnly: true },
  { id: 'nt-waste-pickup-cancelled', code: 'WASTE_PICKUP_CANCELLED', channel: 'INAPP', bodyTemplate: 'Đơn mua bị huỷ nên yêu cầu thu kèm rác {{code}} cũng đã đóng. Bạn tạo yêu cầu mới trong mục Đổi rác khi cần.', createOnly: true },
  { id: 'nt-waste-points-reversed', code: 'WASTE_POINTS_REVERSED', channel: 'INAPP', bodyTemplate: 'Tubu đã thu hồi {{points}} Điểm Xanh của yêu cầu {{code}}. Lý do: {{reason}}.', createOnly: true },
  { id: 'nt-waste-ship-locked', code: 'WASTE_SHIP_LOCKED', channel: 'INAPP', bodyTemplate: 'Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn. Bạn vẫn mang rác tới điểm nhận được. Yêu cầu thu kèm chưa gắn đơn (nếu có) sẽ được huỷ. Cần hỗ trợ, liên hệ Tubu Tree.', createOnly: true },
  { id: 'nt-waste-gift-cancelled', code: 'WASTE_GIFT_CANCELLED', channel: 'INAPP', bodyTemplate: 'Lượt đổi quà {{gift}} đã bị huỷ.{{points_note}}', createOnly: true },
  { id: 'nt-waste-perk-reviewed', code: 'WASTE_PERK_REVIEWED', channel: 'INAPP', bodyTemplate: 'Ưu đãi riêng của điểm nhận {{point}}: {{result}}.', createOnly: true },
  { id: 'nt-waste-gift-expired', code: 'WASTE_GIFT_EXPIRED', channel: 'INAPP', bodyTemplate: 'Quà {{gift_name}} đã quá hạn nhận nên Tubu Tree đã huỷ và hoàn {{points}} điểm vào tài khoản của bạn.', createOnly: true },
  { id: 'nt-waste-request-expiring', code: 'WASTE_REQUEST_EXPIRING', channel: 'INAPP', bodyTemplate: 'Yêu cầu {{code}} sắp hết hạn giữ chỗ, hạn chót là hết ngày {{until}}. Bạn nhớ {{next_step}} đến hết ngày đó nhé.', createOnly: true },
];

const QUIZZES = [
  { id: 'q1', question: 'Sản phẩm Fuwa3e được lên men từ nguyên liệu nào?', options: ['Dứa', 'Táo', 'Nho', 'Cam'], correct: 0, rewardPts: 3, brand: 'Fuwa3e' },
  { id: 'q2', question: 'Bao bì xanh nên được xử lý thế nào?', options: ['Vứt chung', 'Tái chế', 'Đốt', 'Chôn'], correct: 1, rewardPts: 3 },
  { id: 'q3', question: 'Vùng nguyên liệu của Pơ Lang ở đâu?', options: ['Đắk Lắk', 'Hà Nội', 'Cà Mau', 'Huế'], correct: 0, rewardPts: 3, brand: 'Pơ Lang' },
  { id: 'q4', question: 'Chứng nhận hữu cơ quốc tế phổ biến là?', options: ['ISO', 'USDA Organic', 'CE', 'FDA'], correct: 1, rewardPts: 3 },
  { id: 'q5', question: '"Sống xanh An Lành" là slogan của?', options: ['Tubu Tree', 'Shopee', 'Lazada', 'Tiki'], correct: 0, rewardPts: 3 },
  { id: 'q6', question: 'Khi thu hoạch cây ảo, giọt nước bạn đã tưới được góp vào đâu?', options: ['Hồ nước chung của cộng đồng', 'Ví Tubu của bạn', 'Kho hàng của đại lý', 'Quỹ khuyến mãi'], correct: 0, rewardPts: 3 },
];

export const MISSIONS = [
  { id: 'm1', code: 'FIRST_ORDER', title: 'Đơn hàng đầu tiên', description: 'Nhận thành công đơn hàng đầu tiên', rewardPoints: 20_000, goal: 1, isRepeatable: false },
  { id: 'm2', code: 'CHECKIN_7', title: 'Chăm chỉ 7 ngày', description: 'Điểm danh Vườn Xanh 7 ngày liên tiếp (nhận một lần)', rewardPoints: 30_000, goal: 7, isRepeatable: false },
  { id: 'm3', code: 'REVIEW_3', title: 'Nhà phê bình', description: 'Viết 3 đánh giá có ảnh', rewardPoints: 15_000, goal: 3, isRepeatable: false },
  { id: 'm4', code: 'INVITE_3', title: 'Lan toả sống xanh', description: 'Mời 3 bạn mua hàng thành công qua mã giới thiệu', rewardPoints: 50_000, goal: 3, isRepeatable: false },
];

/**
 * Dòng mẫu nhiệm vụ hằng ngày, trùng migration 20261117120000_engagement_daily_badges (mọi DB đã migrate đều có, nên seed-reference
 * không nạp lại và chúng không thuộc nhóm giá trị kinh doanh MISSIONS). Luôn có disabledAt để image cũ không vẽ chúng; bật bằng cờ
 * engagement.daily_missions_enabled, thưởng đi qua sổ ngày game mini nên rewardPoints = 0.
 */
export const DAILY_MISSION_TEMPLATES = [
  ...(
    [
      ['daily-quiz', 'DAILY_QUIZ', 'Hôm nay: Đố Xanh', 'Làm xong Đố Xanh hôm nay'],
      ['daily-play', 'DAILY_PLAY', 'Hôm nay: chơi một trò', 'Chơi xong một trò bất kỳ ở Vườn Xanh hôm nay'],
      ['daily-story', 'DAILY_STORY', 'Hôm nay: xem một sản phẩm', 'Mở trang một sản phẩm bất kỳ hôm nay'],
      ['daily-wishlist', 'DAILY_WISHLIST', 'Hôm nay: thêm vào yêu thích', 'Thêm một món vào Yêu thích hôm nay'],
      ['daily-water', 'DAILY_WATER', 'Hôm nay: tưới cây', 'Tưới cây ở Vườn Xanh hôm nay'],
      ['daily-bonus', 'DAILY_BONUS', 'Hôm nay: xong cả 3 nhiệm vụ', 'Thưởng thêm khi nhận đủ 3 nhiệm vụ của ngày'],
    ] as const
  ).map(([id, code, title, description]) => ({
    id,
    code,
    title,
    description,
    rewardPoints: 0,
    goal: 1,
    isRepeatable: true,
    kind: code,
    disabledAt: new Date('2026-11-17T00:00:00Z'),
  })),
];

const CASHBACK_MERCHANTS = [
  { id: 'cb-shopee', slug: 'shopee', provider: 'accesstrade', name: 'Shopee', logoUrl: '', category: 'ecommerce', baseRate: new Prisma.Decimal(0.035), fullRate: new Prisma.Decimal(0.05), deeplinkTemplate: 'https://gostore.accesstrade.vn/deep_link/shopee?utm_content={{clickId}}' },
  { id: 'cb-lazada', slug: 'lazada', provider: 'accesstrade', name: 'Lazada', logoUrl: '', category: 'ecommerce', baseRate: new Prisma.Decimal(0.042), fullRate: new Prisma.Decimal(0.06), deeplinkTemplate: 'https://gostore.accesstrade.vn/deep_link/lazada?utm_content={{clickId}}' },
  { id: 'cb-tiktok', slug: 'tiktokshop', provider: 'accesstrade', name: 'TikTok Shop', logoUrl: '', category: 'ecommerce', baseRate: new Prisma.Decimal(0.049), fullRate: new Prisma.Decimal(0.07), deeplinkTemplate: 'https://gostore.accesstrade.vn/deep_link/tiktok?utm_content={{clickId}}' },
];

async function seedWasteReferenceData() {
  for (const item of WASTE_SEED_ITEMS) await prisma.wasteItem.upsert(wasteItemUpsertArgs(item));
  for (const gift of WASTE_SEED_GIFTS) await prisma.wasteGift.upsert(wasteGiftUpsertArgs(gift));
}

async function main() {
  assertSeedAllowed(process.env);
  await assertPoints1dApplied(prisma);
  console.log('🌱 Seeding SystemConfig...');
  for (const cfg of SYSTEM_CONFIGS) {
    // Key createOnly (admin sở hữu giá trị) chỉ tạo khi chưa có — xem config-seed.ts.
    await prisma.systemConfig.upsert(configSeedUpsertArgs(cfg));
  }
  console.log(`   → ${SYSTEM_CONFIGS.length} config keys.`);

  // 🌱 RBAC — grant admin gán sẵn từ env SEED_ADMIN_PHONES (CSV). Idempotent.
  const seedAdminPhones = (process.env.SEED_ADMIN_PHONES ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const phone of seedAdminPhones) {
    const has = await prisma.roleGrant.findFirst({
      where: { phone, role: 'ADMIN', revokedAt: null },
    });
    if (!has) {
      await prisma.roleGrant.create({ data: { phone, role: 'ADMIN', grantedBy: 'seed' } });
    }
  }
  if (seedAdminPhones.length > 0) {
    console.log(`🌱 RoleGrant ADMIN cho ${seedAdminPhones.length} SĐT (SEED_ADMIN_PHONES).`);
  }

  console.log('🌱 Seeding MembershipTier...');
  for (const tier of TIERS) {
    await prisma.membershipTier.upsert({
      where: { id: tier.id },
      update: tier,
      create: tier,
    });
  }
  console.log(`   → ${TIERS.length} tiers.`);

  console.log('🌱 Seeding DealerTier...');
  for (const dt of DEALER_TIERS) {
    await prisma.dealerTier.upsert({
      where: { id: dt.id },
      update: dt,
      create: dt,
    });
  }
  console.log(`   → ${DEALER_TIERS.length} dealer tiers.`);

  console.log('🌱 Seeding Categories...');
  for (const c of CATEGORIES) {
    await prisma.category.upsert({ where: { id: c.id }, update: c, create: c });
  }
  console.log(`   → ${CATEGORIES.length} categories.`);

  console.log('🌱 Seeding Products (sample catalog)...');
  let variationCount = 0;
  for (const p of PRODUCTS) {
    await prisma.product.upsert({
      where: { id: p.id },
      update: {
        name: p.name, shortDesc: p.shortDesc, basePrice: p.basePrice, salePrice: p.salePrice ?? null,
        brand: p.brand, categoryIds: p.categoryIds, forSegment: p.forSegment,
        certifications: p.certifications, isFeatured: p.isFeatured ?? false,
        ingredients: p.ingredients ?? undefined,
        storyConfig: p.storyConfig ?? undefined,
        // KHÔNG đụng images/thumbnail ở update → giữ ảnh THẬT nếu Pancake sync đã ghi.
      },
      create: {
        id: p.id,
        pancakeId: `seed-${p.id}`, // placeholder; sync thật sẽ map theo pancakeId riêng
        brand: p.brand, slug: p.slug, name: p.name, shortDesc: p.shortDesc,
        description: p.shortDesc, images: [], thumbnail: null,
        categoryIds: p.categoryIds, tags: [p.brand.toLowerCase()],
        basePrice: p.basePrice, salePrice: p.salePrice ?? null,
        forSegment: p.forSegment, certifications: p.certifications, isFeatured: p.isFeatured ?? false,
        ingredients: p.ingredients ?? undefined,
        storyConfig: p.storyConfig ?? undefined,
      },
    });
    for (const v of p.variations) {
      await prisma.variation.upsert({
        where: { sku: v.sku },
        update: { retailPrice: v.retailPrice, salePrice: v.salePrice ?? null, stock: v.stock },
        create: {
          pancakeId: `seed-${v.sku}`, productId: p.id, sku: v.sku, name: v.name,
          attributes: v.attributes, retailPrice: v.retailPrice, salePrice: v.salePrice ?? null,
          stock: v.stock, weight: v.weight,
        },
      });
      variationCount++;
    }
  }
  console.log(`   → ${PRODUCTS.length} products, ${variationCount} variations.`);

  console.log('🌱 Seeding NotificationTemplates...');
  for (const { createOnly, ...t } of NOTIFICATION_TEMPLATES) {
    // createOnly: chỉ tạo khi chưa có — không ghi đè nội dung admin đã chỉnh.
    await prisma.notificationTemplate.upsert({ where: { id: t.id }, update: createOnly ? {} : t, create: t });
  }
  console.log(`   → ${NOTIFICATION_TEMPLATES.length} templates.`);

  console.log('🌱 Seeding waste reference data (items, gifts)...');
  await seedWasteReferenceData();

  console.log('🌱 Seeding sample Coupons...');
  const COUPONS: Prisma.CouponCreateInput[] = [
    { code: 'WELCOME30', type: 'AMOUNT', value: 30000, minOrder: 199000, startAt: new Date('2026-01-01'), endAt: new Date('2027-01-01'), perUserLimit: 1, scope: 'PUBLIC', newCustomerOnly: true },
    { code: 'FREESHIP', type: 'FREESHIP', value: 0, minOrder: 99000, startAt: new Date('2026-01-01'), endAt: new Date('2027-01-01'), perUserLimit: 3, scope: 'PUBLIC' },
    { code: 'XANH10', type: 'PERCENT', value: 10, minOrder: 250000, maxDiscount: 50000, startAt: new Date('2026-01-01'), endAt: new Date('2027-01-01'), perUserLimit: 2, scope: 'PUBLIC' },
  ];
  for (const c of COUPONS) {
    await prisma.coupon.upsert({ where: { code: c.code }, update: {}, create: c });
  }

  console.log('🌱 Seeding Quizzes & Missions...');
  for (const q of QUIZZES) {
    await prisma.gameQuiz.upsert({ where: { id: q.id }, update: q, create: q });
  }
  for (const m of [...MISSIONS, ...DAILY_MISSION_TEMPLATES]) {
    // Không ghi đè: admin sửa tiêu đề/điểm thưởng ở màn Nhiệm vụ & quà đổi điểm.
    await prisma.mission.upsert({ where: { id: m.id }, update: {}, create: m });
  }
  console.log(`   → ${QUIZZES.length} quizzes, ${MISSIONS.length} missions.`);

  console.log('🌱 Seeding CashbackMerchants...');
  for (const m of CASHBACK_MERCHANTS) {
    await prisma.cashbackMerchant.upsert({ where: { id: m.id }, update: m, create: m });
  }
  console.log(`   → ${CASHBACK_MERCHANTS.length} merchants.`);

  console.log('🌱 Seeding Nature Quiz questions...');
  await seedGameQuiz(prisma);

  // Vườn Xanh 2.0 Phase 2 — mốc cộng đồng góp quỹ trồng cây đang mở.
  console.log('🌳 Seeding Community Goal...');
  await prisma.communityGoal.upsert({
    where: { id: 'cg-cangio-2026' },
    update: {},
    create: COMMUNITY_GOAL_SEED,
  });

  // Vườn Xanh 2.0 Phase 3 — sổ tay loài cây Việt Nam.
  console.log('🌿 Seeding Plant Species...');
  for (const sp of PLANT_SPECIES) {
    await prisma.plantSpecies.upsert({ where: { id: sp.id }, update: sp, create: sp });
  }

  // Vườn Xanh 2.0 Phase 4 — mùa đang diễn ra.
  console.log('🍃 Seeding Season...');
  await prisma.season.upsert({
    where: { id: 'se-2026-he-cangio' },
    update: {},
    create: SEASON_SEED,
  });

  // Cộng đồng Vườn Tubu — danh mục Q&A theo ngành hàng thật (C-073). Danh mục cây cảnh của bản đầu chỉ bị ẩn,
  // không xoá: bài đã đăng giữ nguyên chỗ (xem community-categories-seed.ts).
  console.log('🌱 Seeding Community Categories...');
  for (const c of COMMUNITY_CATEGORIES) {
    await prisma.communityCategory.upsert(communityCategoryUpsertArgs(c));
  }
  const retired = await prisma.communityCategory.updateMany(retireCommunityCategoriesArgs());
  console.log(`Seeded ${COMMUNITY_CATEGORIES.length} community categories (${retired.count} danh mục cũ đã ẩn)`);

  console.log('✅ Seed done.');
}

export const PLANT_SPECIES = [
  { id: 'sp-tram', name: 'Cây Tràm', scientificName: 'Melaleuca cajuputi', region: 'Đồng bằng sông Cửu Long', rarity: 'COMMON', emoji: '🌿',
    story: 'Tràm phủ xanh vùng đất phèn miền Tây, cho mật ong tràm và tinh dầu kháng khuẩn.', ecoFact: 'Rừng tràm U Minh là "lá phổi" lọc nước và giữ đa dạng sinh học bậc nhất Nam Bộ.' },
  { id: 'sp-duoc', name: 'Cây Đước', scientificName: 'Rhizophora apiculata', region: 'Cần Giờ, Cà Mau', rarity: 'COMMON', emoji: '🌱',
    story: 'Đước với bộ rễ chống đỡ đặc trưng là loài chủ lực của rừng ngập mặn Việt Nam.', ecoFact: 'Rễ đước chắn sóng, giữ phù sa và lưu trữ carbon gấp ~4 lần rừng trên cạn.' },
  { id: 'sp-ban', name: 'Cây Bàng', scientificName: 'Terminalia catappa', region: 'Ven biển cả nước', rarity: 'COMMON', emoji: '🌳',
    story: 'Bàng cho bóng mát sân trường, lá đỏ rực khi sang đông.', ecoFact: 'Tán bàng rộng giúp hạ nhiệt đô thị và là nơi trú ngụ của nhiều loài chim.' },
  { id: 'sp-phuong', name: 'Phượng Vĩ', scientificName: 'Delonix regia', region: 'Hải Phòng & đô thị', rarity: 'RARE', emoji: '🌺',
    story: 'Phượng vĩ nở đỏ báo hiệu mùa hè và mùa chia tay tuổi học trò.', ecoFact: 'Hoa phượng là nguồn mật quan trọng cho ong và côn trùng thụ phấn đầu hè.' },
  { id: 'sp-lim', name: 'Cây Lim Xanh', scientificName: 'Erythrophleum fordii', region: 'Rừng Bắc & Trung Bộ', rarity: 'RARE', emoji: '🌳',
    story: 'Lim là một trong "tứ thiết" gỗ quý, sống hàng trăm năm.', ecoFact: 'Cây gỗ lớn như lim giữ đất chống xói mòn và tích trữ carbon dài hạn.' },
  { id: 'sp-sao', name: 'Cây Sao Đen', scientificName: 'Hopea odorata', region: 'Đông Nam Bộ', rarity: 'RARE', emoji: '🌲',
    story: 'Sao đen cao vút thường được trồng làm hàng cây di sản trên phố.', ecoFact: 'Tán sao đen tạo hành lang xanh, giảm bụi mịn và tiếng ồn đô thị.' },
  { id: 'sp-po-mu', name: 'Cây Pơ Mu', scientificName: 'Fokienia hodginsii', region: 'Núi cao Tây Bắc', rarity: 'LEGENDARY', emoji: '🌲',
    story: 'Pơ mu là cây gỗ quý vùng núi cao, gắn với văn hoá người Mông, Dao.', ecoFact: 'Pơ mu thuộc nhóm nguy cấp — bảo tồn giúp giữ rừng đầu nguồn và nguồn nước.' },
  { id: 'sp-bach-xanh', name: 'Bách Xanh', scientificName: 'Calocedrus macrolepis', region: 'Cao nguyên Đà Lạt', rarity: 'LEGENDARY', emoji: '🌲',
    story: 'Bách xanh cổ thụ ở Hòn Bà, Bidoup có cây hàng nghìn năm tuổi.', ecoFact: 'Là loài quý hiếm, bách xanh chỉ tin tưởng ở rừng nguyên sinh ít bị tác động.' },
  { id: 'sp-thong', name: 'Thông Ba Lá', scientificName: 'Pinus kesiya', region: 'Lâm Đồng', rarity: 'COMMON', emoji: '🌲',
    story: 'Rừng thông Đà Lạt tạo nên khí hậu mát lành và cảnh quan thơ mộng.', ecoFact: 'Thông giữ đất dốc, lá kim phân huỷ chậm nuôi tầng mùn cho rừng.' },
  { id: 'sp-gao', name: 'Cây Gạo', scientificName: 'Bombax ceiba', region: 'Đồng bằng Bắc Bộ', rarity: 'RARE', emoji: '🌺',
    story: '"Tháng ba hoa gạo" đỏ rực bến nước, đình làng Bắc Bộ.', ecoFact: 'Hoa gạo nhiều mật, là "nhà hàng" cho chào mào, sáo và nhiều loài chim mùa xuân.' },
] as const;

// Chỉ chạy khi gọi thẳng (`tsx prisma/seed.ts`); seed-reference.ts import file này để lấy hằng số mà không chạy main().
if (require.main === module) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
