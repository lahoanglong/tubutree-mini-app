import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ImportExternalReviewItemDto } from './review.dto';

const base = { source: 'LAZADA', externalReviewId: 'r1', productSku: 'SKU1', rating: 5 };
const snErrors = async (sn: unknown) =>
  (await validate(plainToInstance(ImportExternalReviewItemDto, { ...base, externalOrderSn: sn }))).filter((e) => e.property === 'externalOrderSn');

describe('ImportExternalReviewItemDto.externalOrderSn', () => {
  it('nhận mã đơn dạng số JSON (Lazada/TikTok) và đổi sang chuỗi', async () => {
    expect(await snErrors(1234567890123456)).toEqual([]);
    expect(plainToInstance(ImportExternalReviewItemDto, { ...base, externalOrderSn: 1234567890123456 }).externalOrderSn).toBe('1234567890123456');
  });
  it('nhận chuỗi như cũ', async () => {
    expect(await snErrors('ABC12345')).toEqual([]);
  });
  it('số vượt ngưỡng an toàn (đã mất chữ số khi parse JSON) vẫn bị từ chối', async () => {
    expect((await snErrors(1e30)).length).toBeGreaterThan(0);
  });
});
