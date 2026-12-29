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

/** Quản trị và màn Tuỳ biến phải thấy cấu hình thật: nếu lọc ở đó, bấm Đăng sẽ ghi bản đã lọc vào cơ sở dữ liệu. */
function tubu_pure_blog_in_admin()
{
    return (function_exists('is_admin') && is_admin()) || (function_exists('is_customize_preview') && is_customize_preview());
}

/** Trang mua hàng cũ của WooCommerce -> đích cố định trên web mới (không chép đường dẫn hay query của request vào địa chỉ đích). */
function tubu_pure_blog_target()
{
    // Trang chủ WordPress (và bản trùng /home/) là kệ hàng. Trang chủ đang là danh sách bài thì giữ, chuyển sẽ vòng.
    // Trang kết quả tìm kiếm có post_type=product cũng là is_shop(): phải ở lại blog.
    if (function_exists('is_search') && is_search()) {
        return null;
    }
    if ((function_exists('is_front_page') && is_front_page() || function_exists('is_page') && is_page('home'))
        && !(function_exists('is_home') && is_home()) && !(function_exists('current_user_can') && current_user_can('edit_pages'))) {
        return home_url('/blog/');
    }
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

// 2b) Bỏ giỏ và "Đăng nhập / Đăng ký" khỏi đầu trang Flatsome: gỡ phần tử chứ không chỉ che, để HTML không còn đường dẫn /cart/.
foreach (['header_elements_left', 'header_elements_right', 'header_elements_top_left', 'header_elements_top_right', 'header_elements_bottom_left',
    'header_elements_bottom_center', 'header_elements_bottom_right', 'header_mobile_elements_left', 'header_mobile_elements_right',
    'header_mobile_elements_top', 'header_mobile_elements_bottom', 'topbar_elements_left', 'topbar_elements_center', 'topbar_elements_right',
    'mobile_sidebar'] as $tubu_mod) {
    add_filter('theme_mod_' . $tubu_mod, function ($elements) {
        return is_array($elements) && !tubu_pure_blog_in_admin() ? array_values(array_diff($elements, ['cart', 'account', 'wishlist'])) : $elements;
    });
}
// Kiểu "lightbox" in cả khung đăng nhập ẩn (có link /my-account/) ở mọi trang.
add_filter('theme_mod_account_login_style', function ($style) {
    return tubu_pure_blog_in_admin() ? $style : 'link';
});

// Ô tìm kiếm của giao diện tìm sản phẩm: đổi sang tìm bài viết.
add_filter('get_product_search_form', function () {
    return get_search_form(false);
}, 99);
add_filter('request', function ($vars) {
    if (isset($vars['s']) && !tubu_pure_blog_in_admin()) {
        $vars['post_type'] = 'post';
        unset($vars['product_cat']);
    }
    return $vars;
});

// 2c) Không in giá, nút mua, kệ hàng (kể cả shortcode nằm trong bài và trang), widget WooCommerce.
add_filter('woocommerce_get_price_html', function ($html) {
    return tubu_pure_blog_in_admin() ? $html : '';
}, 99);
add_filter('woocommerce_loop_add_to_cart_link', '__return_empty_string', 99);
add_filter('pre_do_shortcode_tag', function ($output, $tag) {
    $shop = '/^(ux_(\w+_)?products|ux_product_categories|products|product_page|product_category|(featured|sale|best_selling|recent|top_rated)_products|add_to_cart(_url)?)$/';
    return preg_match($shop, $tag) ? '' : $output;
}, 10, 2);
add_filter('widget_display_callback', function ($instance, $widget) {
    return strpos((string) $widget->id_base, 'woocommerce_') === 0 ? false : $instance;
}, 10, 2);

// 2d) Mục menu "Sản phẩm" và các đường mua hàng khác trên chính blog. Link sàn ngoài (tên miền khác) giữ nguyên.
add_filter('wp_nav_menu_objects', function ($items) {
    $host = wp_parse_url(home_url(), PHP_URL_HOST);
    return array_values(array_filter($items, function ($item) use ($host) {
        $to = wp_parse_url($item->url);
        if (isset($to['host']) && $to['host'] !== $host) {
            return true;
        }
        return !preg_match('#^/(shop|cua-hang|cart|gio-hang|checkout|thanh-toan|my-account|tai-khoan|product|product-category|product-tag)(/|$)#', $to['path'] ?? '');
    }));
}, 99);

// 2e) Lưới đỡ cho chỗ giao diện tự in mà không qua các bộ lọc trên.
add_action('wp_head', function () {
    echo '<style>.cart-item,.account-item,.header-cart-link,.widget_shopping_cart,.add_to_cart_button,.single_add_to_cart_button,.woocommerce-Price-amount{display:none!important}</style>';
}, 99);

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
