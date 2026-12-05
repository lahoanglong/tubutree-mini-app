import type { MetadataRoute } from 'next';

/**
 * Manifest của web (W347): tên, lối vào, ngôn ngữ và màu thương hiệu để "Thêm vào màn hình chính" và thanh trình duyệt có đúng nhận diện.
 * Không có service worker (không hứa dùng ngoại tuyến). `display: 'browser'` giữ cách mở như trang web thường (không đổi sang khung ứng dụng riêng).
 * KHÔNG khai `icons`: manifest chỉ nên nêu biểu tượng khi đủ 192×192 và 512×512, mà `icon.png` hiện chỉ 512×512 và `apple-icon.png` 180×180; trình duyệt vẫn lấy
 * biểu tượng từ thẻ <link rel="icon"> do Next dựng từ `icon.png`/`apple-icon.png`. Thêm bản 192×192 thì khai cả hai ở đây.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Tubu Tree — Sống xanh An Lành',
    short_name: 'Tubu Tree',
    description: 'Mỹ phẩm và đồ tiêu dùng thiên nhiên Tubu Tree: sống xanh an lành cùng các thương hiệu Việt.',
    lang: 'vi',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    id: '/',
    display: 'browser',
    background_color: '#FFFFFF',
    theme_color: '#245E3E',
  };
}
