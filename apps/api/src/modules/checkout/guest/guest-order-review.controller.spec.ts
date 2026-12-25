import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { anonymousIpTracker } from '../../../common/throttle/throttle.config';
import { GuestOrderReviewDto, GUEST_REVIEW_IMAGE_MAX_LENGTH, GUEST_REVIEW_MAX_PHOTOS } from './dto/guest-order-review.dto';
import { GuestOrderReviewController } from './guest-order-review.controller';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const parse = (body: unknown): Promise<GuestOrderReviewDto> => pipe.transform(body, { type: 'body', metatype: GuestOrderReviewDto });
const jpeg = (length = 0) => `data:image/jpeg;base64,/9j/4AAQSkZJRgAB${'A'.repeat(length)}`;
const BASE = { slug: 'nuoc-rua-chen', rating: 5 };

describe('GuestOrderReviewDto: chỉ số sao, chữ và ảnh khách vừa chụp', () => {
  it('nhận đánh giá chỉ sao, có chữ, có ảnh; cắt khoảng trắng hai đầu', async () => {
    await expect(parse(BASE)).resolves.toMatchObject(BASE);
    await expect(parse({ ...BASE, comment: '  Sạch  ', images: [jpeg()] })).resolves.toMatchObject({ comment: 'Sạch', images: [jpeg()] });
  });

  it.each([
    ['sao 0', { ...BASE, rating: 0 }],
    ['sao 6', { ...BASE, rating: 6 }],
    ['sao lẻ', { ...BASE, rating: 4.5 }],
    ['thiếu món', { rating: 5 }],
    ['chữ quá dài', { ...BASE, comment: 'a'.repeat(2001) }],
    ['ảnh từ đường dẫn, kể cả Cloudinary', { ...BASE, images: ['https://res.cloudinary.com/x/image/upload/v1/a.jpg'] }],
    ['ảnh SVG', { ...BASE, images: ['data:image/svg+xml;base64,PHN2Zz4='] }],
    ['chuỗi không phải ảnh', { ...BASE, images: ['data:image/jpeg;base64,PGh0bWw+PGh0bWw+'] }],
    ['ảnh quá nặng', { ...BASE, images: [jpeg(GUEST_REVIEW_IMAGE_MAX_LENGTH)] }],
    ['quá số ảnh', { ...BASE, images: Array.from({ length: GUEST_REVIEW_MAX_PHOTOS + 1 }, () => jpeg()) }],
    ['trường lạ (mã đơn khác, chủ đánh giá)', { ...BASE, orderId: 'o2' }],
    ['video', { ...BASE, videoUrl: 'https://res.cloudinary.com/x/video/upload/v1/a.mp4' }],
  ])('từ chối %s', async (_name, body) => {
    await expect(parse(body)).rejects.toMatchObject({ status: 400 });
  });
});

describe('GuestOrderReviewController', () => {
  const handler = GuestOrderReviewController.prototype.create;

  it('công khai, trần lượt đếm theo IP dù request mang Bearer', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:TRACKERdefault', handler)).toBe(anonymousIpTracker);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBeLessThanOrEqual(10);
  });

  it('mã đơn sai khuôn: 404 trước khi chạm DB', () => {
    const create = jest.fn();
    const controller = new GuestOrderReviewController({ create } as never);
    expect(() => controller.create("a' OR 1=1", 'k', BASE as never)).toThrow('Không tìm thấy đơn hàng.');
    expect(create).not.toHaveBeenCalled();
  });
});
