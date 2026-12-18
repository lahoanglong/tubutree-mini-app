import { describe, expect, it } from 'vitest';
import { IMAGE_WIDTHS, WIDE_IMAGE_WIDTHS, imageVariants, pickImageWidth, resizedImageUrl } from './image-src';

const API = 'https://api.tubutree.com/api';
const decode = (url: string) => new URL(url).searchParams.get('u');

describe('pickImageWidth', () => {
  it('bề rộng nhỏ nhất đủ dùng, tối đa 960', () => {
    expect([100, 160, 161, 340, 400, 481, 640, 641, 2000].map(pickImageWidth)).toEqual([160, 160, 320, 480, 480, 640, 640, 960, 960]);
  });
});

describe('imageVariants', () => {
  it('thẻ SP 170px: 1x = 320, 2x = 480, 3x = 640 (đủ cho DPR 3), kèm srcset', () => {
    const v = imageVariants('https://content.pancake.vn/2-26/a.jpg', 170, API)!;
    expect(v.src).toBe(`${API}/img?w=320&u=${encodeURIComponent('https://content.pancake.vn/2-26/a.jpg')}`);
    expect(v.srcSet).toBe(`${v.src} 1x, ${API}/img?w=480&u=${encodeURIComponent('https://content.pancake.vn/2-26/a.jpg')} 2x, ${API}/img?w=640&u=${encodeURIComponent('https://content.pancake.vn/2-26/a.jpg')} 3x`);
  });

  it('ô nhỏ 64px: 1x và 2x cùng 160 thì không có srcset', () => {
    const v = imageVariants('https://res.cloudinary.com/x/image/upload/a.png', 64, API)!;
    expect(v.src).toContain('w=160');
    expect(v.srcSet).toBeUndefined();
  });

  it('ảnh lớn ở chi tiết SP: 2x bị chặn ở 960', () => {
    const v = imageVariants('https://content.pancake.vn/a.jpg', 600, API)!;
    expect(v.srcSet).toContain('w=640');
    expect(v.srcSet).toContain('w=960');
  });

  it('ảnh của chính API (đã ghép địa chỉ đầy đủ hoặc còn tương đối) gửi dưới dạng đường dẫn /public-image', () => {
    const own = '/public-image/product/abc123/thumb?v=0123abcd';
    expect(decode(imageVariants(`${API}${own}`, 170, API)!.src)).toBe(own);
    expect(decode(imageVariants(own, 170, API)!.src)).toBe(own);
  });

  it('ảnh món gian hàng đối tác (Chợ Deli, La Vie Est Belle) đi qua /img như ảnh Pancake', () => {
    for (const src of ['https://mmpro.vn/media/catalog/product/cache/a/4/4/442757.webp', 'https://erp.chodeli.com/u/1.jpg', 'https://cdn.lavieestbelle.vn/a.jpg']) {
      expect(decode(imageVariants(src, 170, API)!.src)).toBe(src);
    }
    expect(imageVariants('https://mmpro.vn.evil.com/a.jpg', 170, API)).toBeNull();
  });

  it('không đổi cỡ: host lạ, http thường, base64, ảnh API sai dạng, thiếu địa chỉ API, chiều rộng không hợp lệ', () => {
    expect(imageVariants('https://evil.example.com/a.jpg', 170, API)).toBeNull();
    expect(imageVariants('http://content.pancake.vn/a.jpg', 170, API)).toBeNull();
    expect(imageVariants('data:image/png;base64,AAAA', 170, API)).toBeNull();
    expect(imageVariants(`${API}/public-image/../x`, 170, API)).toBeNull();
    expect(imageVariants('https://other.com/api/public-image/product/a/0', 170, API)).toBeNull();
    expect(imageVariants('https://content.pancake.vn/a.jpg', 170, '')).toBeNull();
    expect(imageVariants('https://content.pancake.vn/a.jpg', 0, API)).toBeNull();
    expect(imageVariants(null, 170, API)).toBeNull();
  });
});

describe('resizedImageUrl và WIDE_IMAGE_WIDTHS', () => {
  it('bề rộng thêm 1280/1920 không đổi IMAGE_WIDTHS: pickImageWidth và imageVariants vẫn tối đa 960', () => {
    expect(WIDE_IMAGE_WIDTHS).toEqual([1280, 1920]);
    expect(IMAGE_WIDTHS).toEqual([160, 320, 480, 640, 960]);
    expect(pickImageWidth(2000)).toBe(960);
    expect(imageVariants('https://content.pancake.vn/a.jpg', 1000, API)!.src).toContain('w=960');
  });

  it('dựng URL /img đúng bề rộng cho ảnh đổi cỡ được (host Pancake, ảnh API)', () => {
    const url = resizedImageUrl('https://content.pancake.vn/a.jpg', 1920, API)!;
    expect(url.startsWith(`${API}/img?w=1920&u=`)).toBe(true);
    expect(decode(url)).toBe('https://content.pancake.vn/a.jpg');
    expect(decode(resizedImageUrl('/public-image/product/p1/0', 1280, API)!)).toBe('/public-image/product/p1/0');
    expect(resizedImageUrl('https://content.pancake.vn/a.jpg', 640, `${API}/`)!.startsWith(`${API}/img?w=640&`)).toBe(true);
  });

  it('null khi không đổi cỡ được hoặc bề rộng không nằm trong danh sách API', () => {
    expect(resizedImageUrl('https://img.test/a.jpg', 1280, API)).toBeNull();
    expect(resizedImageUrl('data:image/png;base64,AAAA', 1280, API)).toBeNull();
    expect(resizedImageUrl('https://content.pancake.vn/a.jpg', 1000, API)).toBeNull();
    expect(resizedImageUrl('https://content.pancake.vn/a.jpg', 2400, API)).toBeNull();
    expect(resizedImageUrl('https://content.pancake.vn/a.jpg', 1280, '')).toBeNull();
    expect(resizedImageUrl(null, 1280, API)).toBeNull();
  });
});
