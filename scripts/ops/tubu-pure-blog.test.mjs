// node --test scripts/ops/tubu-pure-blog.test.mjs
// Chạy mu-plugin bằng PHP thật, hàm WordPress thay bằng bản giả. Không có `php` thì dùng ảnh Docker có sẵn (không tải gì).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const IMAGE = 'php:8.2-cli-alpine';
const ok = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const RUNNER = ok('php', ['-v'])
  ? (code) => spawnSync('php', ['-r', code], { cwd: ROOT, encoding: 'utf8' })
  : ok('docker', ['image', 'inspect', IMAGE])
    ? (code) => spawnSync('docker', ['run', '--rm', '--network', 'none', '-v', `${ROOT}ops/blog-wp:/w/ops/blog-wp:ro`, '-w', '/w', IMAGE, 'php', '-r', code], { encoding: 'utf8' })
    : null;
if (process.env.CI && !RUNNER) throw new Error('CI phải có php để kiểm mu-plugin blog thuần');
const skip = !RUNNER;

const STUBS = `
define('ABSPATH', '/');
$HOOKS = [];
function add_filter($h, $f, $p = 10, $n = 1) { global $HOOKS; $HOOKS[$h][] = $f; }
function add_action($h, $f, $p = 10, $n = 1) { add_filter($h, $f, $p, $n); }
function __return_false() { return false; }
function __return_zero() { return 0; }
function __return_empty_string() { return ''; }
function home_url($p = '') { return 'https://blog.tubutree.com' . $p; }
function wp_parse_url($u, $c = -1) { return parse_url($u, $c); }
function f($h, $v, ...$a) { global $HOOKS; foreach ($HOOKS[$h] ?? [] as $cb) { $v = $cb($v, ...$a); } return $v; }
`;

/** `flags` là các conditional tag của WordPress trả true; `expr` là biểu thức PHP, kết quả in ra JSON. */
function run(expr, { on = true, flags = [] } = {}) {
  const tags = ['is_cart', 'is_checkout', 'is_account_page', 'is_shop', 'is_product', 'is_product_category', 'is_product_tag', 'is_front_page', 'is_home',
    'is_search', 'is_admin', 'is_customize_preview'];
  const stubs = tags
    .map((t) => `function ${t}() { return ${flags.includes(t) ? 'true' : 'false'}; }`)
    .concat(`function is_page($s = '') { return $s === 'home' && ${flags.includes('is_page_home') ? 'true' : 'false'}; }`)
    .concat(
      `function current_user_can($c) { return ${flags.includes('can_edit_pages')}; }`,
      `function get_search_form($echo = true) { return '<form>bài viết</form>'; }`,
    )
    .join('\n');
  const code = `${STUBS}${stubs}\ndefine('TUBU_PURE_BLOG', ${on});\nrequire 'ops/blog-wp/tubu-pure-blog.php';\necho json_encode(${expr});`;
  const r = RUNNER(code);
  assert.equal(r.status, 0, `${r.stderr}${r.stdout}`);
  return JSON.parse(r.stdout);
}

test('hằng tắt: không đăng ký hook nào', { skip }, () => {
  assert.equal(run('count($HOOKS)', { on: false }), 0);
});

test('đầu trang bỏ giỏ và tài khoản ở mọi khối của Flatsome, giữ phần tử khác', { skip }, () => {
  const mods = ['header_elements_left', 'header_elements_right', 'header_elements_top_left', 'header_elements_top_right', 'header_elements_bottom_left',
    'header_elements_bottom_center', 'header_elements_bottom_right', 'header_mobile_elements_left', 'header_mobile_elements_right', 'header_mobile_elements_top',
    'header_mobile_elements_bottom', 'mobile_sidebar'];
  for (const mod of mods) {
    assert.deepEqual(run(`f('theme_mod_${mod}', ['nav', 'account', 'divider', 'cart', 'wishlist', 'search'])`), ['nav', 'divider', 'search'], mod);
  }
  assert.equal(run("f('theme_mod_header_elements_right', false)"), false);
});

test('không in giá, không in nút mua, kể cả shortcode kệ hàng trong bài và trang', { skip }, () => {
  assert.equal(run("f('woocommerce_get_price_html', '<span>10.000</span>')"), '');
  assert.equal(run("f('woocommerce_loop_add_to_cart_link', '<a class=\"add_to_cart_button\">Mua</a>')"), '');
  for (const tag of ['ux_products', 'ux_bestseller_products', 'ux_featured_products', 'ux_sale_products', 'ux_latest_products', 'ux_custom_products', 'ux_product_categories',
    'products', 'product_page', 'product_category', 'featured_products', 'sale_products', 'best_selling_products', 'recent_products', 'top_rated_products', 'add_to_cart', 'add_to_cart_url']) {
    assert.equal(run(`f('pre_do_shortcode_tag', false, '${tag}')`), '', tag);
  }
  assert.equal(run("f('pre_do_shortcode_tag', false, 'gallery')"), false);
});

test('widget WooCommerce (đám mây thẻ sản phẩm, giỏ) bị ẩn, widget khác còn', { skip }, () => {
  assert.equal(run("f('widget_display_callback', ['a' => 1], (object) ['id_base' => 'woocommerce_product_tag_cloud'])"), false);
  assert.deepEqual(run("f('widget_display_callback', ['a' => 1], (object) ['id_base' => 'recent-posts'])"), { a: 1 });
});

test('mục menu trỏ tới trang mua hàng bị bỏ; bài viết, trang thường và sàn ngoài còn', { skip }, () => {
  const urls = ['https://blog.tubutree.com/shop/', 'https://blog.tubutree.com/cart/', '/my-account/', 'https://blog.tubutree.com/product-category/a/',
    'https://blog.tubutree.com/product-tag/b/', 'https://blog.tubutree.com/blog/', 'https://blog.tubutree.com/cau-chuyen-fuwa-3e/', 'https://www.lazada.vn/shop/tubu-tree', '#'];
  const items = urls.map((u) => `(object) ['url' => '${u}']`).join(',');
  assert.deepEqual(run(`array_map(function ($i) { return $i->url; }, f('wp_nav_menu_objects', [${items}]))`), urls.slice(5));
});

test('tìm kiếm ở lại blog và chỉ ra bài viết', { skip }, () => {
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_search', 'is_shop'] }), null);
  assert.deepEqual(run("f('request', ['s' => 'fuwa', 'post_type' => 'product', 'product_cat' => 'fuwa3e'])"), { s: 'fuwa', post_type: 'post' });
  assert.deepEqual(run("f('request', ['name' => 'bai-viet'])"), { name: 'bai-viet' });
  assert.deepEqual(run("f('request', ['s' => 'x', 'post_type' => 'product'])", { flags: ['is_admin'] }), { s: 'x', post_type: 'product' });
  assert.equal(run("f('get_product_search_form', '<form>sản phẩm</form>')"), '<form>bài viết</form>');
});

test('khung đăng nhập bật lên không còn in ra', { skip }, () => {
  assert.equal(run("f('theme_mod_account_login_style', 'lightbox')"), 'link');
});

test('thanh trên cùng cũng bỏ giỏ và tài khoản', { skip }, () => {
  for (const mod of ['topbar_elements_left', 'topbar_elements_center', 'topbar_elements_right']) {
    assert.deepEqual(run(`f('theme_mod_${mod}', ['html', 'cart'])`), ['html'], mod);
  }
});

test('quản trị không bị đổi: tuỳ biến giao diện, giá, xem trang chủ', { skip }, () => {
  for (const flag of ['is_admin', 'is_customize_preview']) {
    assert.deepEqual(run("f('theme_mod_header_elements_right', ['cart'])", { flags: [flag] }), ['cart'], flag);
  }
  assert.equal(run("f('woocommerce_get_price_html', 'x')", { flags: ['is_admin'] }), 'x');
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_front_page', 'can_edit_pages'] }), null);
});

test('trang chủ kệ hàng (và /home/) về /blog/; trang chủ là trang bài viết thì không chuyển vòng', { skip }, () => {
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_front_page'] }), 'https://blog.tubutree.com/blog/');
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_page_home'] }), 'https://blog.tubutree.com/blog/');
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_front_page', 'is_home'] }), null);
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_home'] }), null);
  assert.equal(run('tubu_pure_blog_target()', { flags: ['is_cart'] }), 'https://tubutree.com/gio-hang');
});
