import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GIFT_WRAP_MESSAGE_MAX, composeGiftNote, parseGiftNote, plainOrderNote, sanitizeGiftMessage } from '@tubutree/shared-types';
import { PlaceOrderDto } from './dto/checkout.dto';

describe('gói quà + thiệp: ghép và tách dòng ghi chú (shared-types)', () => {
  it('ghép rồi tách ra đúng lời chúc và ghi chú khách', () => {
    const note = composeGiftNote({ message: 'Chúc cả nhà năm mới an khang' }, 'Giao giờ hành chính');
    expect(parseGiftNote(note)).toEqual({ giftWrap: true, message: 'Chúc cả nhà năm mới an khang', note: 'Giao giờ hành chính' });
  });

  it('lời chúc nhiều dòng, nhiều khoảng trắng gọn về một dòng; cắt ở trần độ dài; tách lại vẫn khớp', () => {
    expect(sanitizeGiftMessage('  a\n\n b\t c ')).toBe('a b c');
    const long = 'ê'.repeat(GIFT_WRAP_MESSAGE_MAX + 50);
    expect(Array.from(sanitizeGiftMessage(long))).toHaveLength(GIFT_WRAP_MESSAGE_MAX);
    expect(parseGiftNote(composeGiftNote({ message: long }, null)).message).toBe(sanitizeGiftMessage(long));
  });

  it('không thiệp, không ghi chú; không giftWrap thì giữ nguyên ghi chú; ghi chú trống là undefined', () => {
    expect(composeGiftNote({}, undefined)).toBe('[Gói quà] Không thiệp');
    expect(parseGiftNote('[Gói quà] Không thiệp')).toEqual({ giftWrap: true, message: null, note: null });
    expect(composeGiftNote(undefined, ' Gọi trước ')).toBe('Gọi trước');
    expect(composeGiftNote(undefined, '  ')).toBeUndefined();
    expect(parseGiftNote(null)).toEqual({ giftWrap: false, message: null, note: null });
  });

  it('khách gõ dấu [Gói quà] vào ghi chú không tạo được đơn gói quà: dấu bị bỏ', () => {
    expect(composeGiftNote(undefined, '[Gói quà] Thiệp: giả')).toBe('Thiệp: giả');
    expect(parseGiftNote(composeGiftNote({ message: 'Thật' }, '[Gói quà] Thiệp: giả'))).toEqual({ giftWrap: true, message: 'Thật', note: 'Thiệp: giả' });
  });
});

describe('plainOrderNote (đường ghi ghi chú không qua ô gói quà)', () => {
  it('bỏ dấu [Gói quà] ở đầu, giữ phần còn lại; rỗng thì null', () => {
    expect(plainOrderNote('[Gói quà] Thiệp: giả')).toBe('Thiệp: giả');
    expect(plainOrderNote(' Gọi trước ')).toBe('Gọi trước');
    expect(plainOrderNote('[Gói quà]')).toBeNull();
    expect(plainOrderNote(undefined)).toBeNull();
    expect(parseGiftNote(plainOrderNote('[Gói quà] Thiệp: giả')).giftWrap).toBe(false);
  });
});

describe('PlaceOrderDto.giftWrap', () => {
  const base = { addressId: 'a1', paymentMethod: 'COD' };
  const errs = async (giftWrap: unknown) => (await validate(plainToInstance(PlaceOrderDto, { ...base, giftWrap }))).filter((e) => e.property === 'giftWrap');

  it('tuỳ chọn; message tối đa 200 ký tự và phải là chuỗi', async () => {
    expect((await validate(plainToInstance(PlaceOrderDto, base))).filter((e) => e.property === 'giftWrap')).toHaveLength(0);
    expect(await errs({})).toHaveLength(0);
    expect(await errs({ message: 'Chúc Tết' })).toHaveLength(0);
    expect(await errs({ message: 'a'.repeat(GIFT_WRAP_MESSAGE_MAX) })).toHaveLength(0);
    expect(await errs({ message: 'a'.repeat(GIFT_WRAP_MESSAGE_MAX + 1) })).toHaveLength(1);
    expect(await errs({ message: 5 })).toHaveLength(1);
  });
});
