<?php
/**
 * Plugin Name: Tubu Pure Blog (mu-plugin dự phòng)
 * Description: Biến blog.tubutree.com thành blog thuần khi KHÔNG tắt được plugin WooCommerce (giao diện còn phụ thuộc Woo). CHỈ chạy khi wp-config.php có
 *              define('TUBU_PURE_BLOG', true); chưa đặt hằng thì tệp này không đăng ký hook nào và không đổi gì.
 *
 * Cài: chép vào wp-content/mu-plugins/tubu-pure-blog.php (tạo thư mục nếu chưa có), rồi thêm define('TUBU_PURE_BLOG', true); vào wp-config.php TRÊN dòng
 * "That's all, stop editing". Gỡ: xoá dòng define (hoặc đặt false); xoá tệp nếu muốn. Không ghi gì vào cơ sở dữ liệu, không xoá dữ liệu nào.
 * Cách ưu tiên vẫn là tắt plugin WooCommerce (README-pure-blog.md, Cách A); tệp này là dự phòng.
 */

if (!defined('ABSPATH')) {
    exit;
}

// Cổng bật: chưa đặt hằng (hoặc đặt false) thì dừng NGAY, trước mọi add_filter/add_action.
if (!defined('TUBU_PURE_BLOG') || !TUBU_PURE_BLOG) {
    return;
}

const TUBU_PURE_BLOG_APEX = 'https://tubutree.com';

/** Trang mua hàng cũ của WooCommerce -> đích cố định trên web mới (không chép đường dẫn hay query của request vào địa chỉ đích). */
function tubu_pure_blog_target()
{
    if (function_exists('is_cart') && is_cart()) {
        return TUBU_PURE_BLOG_APEX . '/gio-hang';
    }
    if (function_exists('is_checkout') && is_checkout()) {
        return TUBU_PURE_BLOG_APEX . '/thanh-toan';
    }
    if (function_exists('is_account_page') && is_account_page()) {
        return TUBU_PURE_BLOG_APEX . '/tai-khoan';
    }
    if (function_exists('is_shop') && (is_shop() || (function_exists('is_product') && is_product())
        || (function_exists('is_product_category') && is_product_category()) || (function_exists('is_product_tag') && is_product_tag()))) {
        return TUBU_PURE_BLOG_APEX . '/san-pham';
    }
    return null;
}

// 1) Trang mua hàng chuyển sang web mới bằng 302 (đổi 301 sau khi kiểm). Luật 301 ở máy chủ (ops/blog-wp/blog-purchase-redirects.*) vẫn là cơ chế chính.
add_action('template_redirect', function () {
    $to = tubu_pure_blog_target();
    if ($to !== null) {
        wp_redirect($to, 302, 'tubu-pure-blog');
        exit;
    }
}, 1);

// 2) Không mua được gì nữa, không có giỏ (dữ liệu sản phẩm, đơn, tài khoản vẫn nằm nguyên trong cơ sở dữ liệu).
add_filter('woocommerce_is_purchasable', '__return_false', 99);
add_filter('woocommerce_add_to_cart_validation', '__return_false', 99);

// 3) Tắt đăng ký tài khoản khách (My Account, thanh toán) và đăng ký WordPress mặc định.
add_filter('option_users_can_register', '__return_zero');
add_filter('option_woocommerce_enable_myaccount_registration', function () {
    return 'no';
});
add_filter('option_woocommerce_enable_signup_and_login_from_checkout', function () {
    return 'no';
});

// 4) Bề mặt tấn công không cần cho blog thuần.
add_filter('xmlrpc_enabled', '__return_false');

// 5) Thông báo xử lý dữ liệu cá nhân dưới ô bình luận (Nghị định 13/2023/NĐ-CP). Chủ sửa chữ nếu pháp lý yêu cầu.
add_filter('comment_form_defaults', function ($defaults) {
    $defaults['comment_notes_after'] = '<p class="tubu-privacy-note">Tên và email bạn nhập chỉ dùng để hiển thị và trả lời bình luận này. Xem chính sách bảo mật tại tubutree.com.</p>';
    return $defaults;
});
