import { hideFlowerCardInNote } from '../../common/mask-pii';
import { composeFlowerNote } from '@tubutree/shared-types';
import { maskOrderPhones } from './admin.service';

const FLOWER = {
  fulfillmentPartner: 'LAVIEESTBELLE',
  cardMessage: 'Chúc mẹ khoẻ, gọi con 0912345678 nhé',
  recipient: { name: 'Nguyễn Thị Lan', phone: '0987654321' },
  delivery: { date: '2026-12-08', slot: '10:00-12:00' },
  photoBeforeDelivery: false,
};
const ORDER = {
  user: { phone: '0911222333' },
  shippingAddress: { recipient: 'A', phone: '0911222333', street: 'S', flower: FLOWER },
  note: '[HOA] Giao 2026-12-08 khung 10:00–12:00; người nhận Nguyễn Thị Lan 0987654321; thiệp: «Chúc mẹ khoẻ, gọi con 0912345678 nhé»; gửi ảnh hoa trước khi giao',
};

describe('maskOrderPhones: đơn hoa (shippingAddress.flower)', () => {
  const masked = maskOrderPhones(ORDER);
  const flower = (masked.shippingAddress as { flower: typeof FLOWER }).flower;

  it('che SĐT người nhận hoa, giữ tên, ngày và khung giờ giao để vẫn xử lý được đơn', () => {
    expect(flower.recipient.phone).not.toBe('0987654321');
    expect(flower.recipient.phone).toMatch(/\*/);
    expect(flower.recipient.phone.endsWith('321')).toBe(true);
    expect(flower.recipient.name).toBe('Nguyễn Thị Lan');
    expect(flower.delivery).toEqual({ date: '2026-12-08', slot: '10:00-12:00' });
  });

  it('ẩn lời chúc riêng tư, cả ở khoá flower lẫn trong dòng ghi chú', () => {
    expect(flower.cardMessage).toBe('[đã ẩn]');
    expect(masked.note).toContain('thiệp: «đã ẩn»');
    expect(JSON.stringify(masked)).not.toContain('Chúc mẹ khoẻ');
  });

  it('không còn SĐT thô nào trong kết quả', () => {
    expect(JSON.stringify(masked)).not.toMatch(/0987654321|0912345678|0911222333/);
  });

  it('đơn không có khoá flower và lời chúc rỗng: không thêm khoá, không bịa dữ liệu', () => {
    const plain = maskOrderPhones({ shippingAddress: { recipient: 'A', phone: '0911222333' } });
    expect(plain.shippingAddress).not.toHaveProperty('flower');
    const noCard = maskOrderPhones({ shippingAddress: { flower: { ...FLOWER, cardMessage: null } } });
    expect((noCard.shippingAddress as { flower: { cardMessage: unknown } }).flower.cardMessage).toBeNull();
  });

  it('lời chúc có dấu » (đơn cũ): ẩn cả phần sau dấu » đầu tiên, dùng chung helper với CSV xuất', () => {
    const note = '[HOA] Giao 2026-12-08; thiệp: «Gửi mẹ » yêu mẹ nhiều»; gửi ảnh hoa trước khi giao';
    expect(hideFlowerCardInNote(note)).toBe('[HOA] Giao 2026-12-08; thiệp: «đã ẩn»; gửi ảnh hoa trước khi giao');
    expect(hideFlowerCardInNote('[HOA] x; thiệp: «Chúc » mẹ»')).toBe('[HOA] x; thiệp: «đã ẩn»');
    const m = maskOrderPhones({ note });
    expect(m.note).not.toContain('yêu mẹ nhiều');
  });

  it('composeFlowerNote: dấu « » trong lời chúc đổi thành nháy kép nên không phá khuôn ghi chú', () => {
    const v = { cardMessage: 'A » B « C', recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00' as const, deliveryDate: '2026-12-08', photoBeforeDelivery: false, hideSender: false };
    expect(composeFlowerNote(v)).toContain('thiệp: «A " B " C»');
    expect(hideFlowerCardInNote(composeFlowerNote(v))).not.toContain('A "');
  });

  it('hồi quy PII: ảnh trước khi giao = false (thiệp là mục cuối của dòng hoa) rồi tới ghi chú của khách ở dòng sau: ẩn thiệp, GIỮ nguyên ghi chú khách', () => {
    const note = '[HOA] Giao 2026-12-08 khung 10:00–12:00; người nhận Lan 0987654321; thiệp: «Chúc mẹ»\nGiao giờ hành chính, tòa nhà A » cổng sau';
    const hidden = hideFlowerCardInNote(note);
    expect(hidden).toContain('thiệp: «đã ẩn»\nGiao giờ hành chính, tòa nhà A » cổng sau');
    expect(hidden).not.toContain('Chúc mẹ');
    const m = maskOrderPhones({ note });
    expect(m.note).toContain('Giao giờ hành chính, tòa nhà A » cổng sau');
    expect(m.note).not.toContain('Chúc mẹ');
  });

  it('thiệp có » nằm giữa và có ghi chú khách xuống dòng: chỉ ẩn trong dòng của thiệp', () => {
    const note = '[HOA] x; thiệp: «Gửi mẹ » yêu mẹ nhiều»\nĐể ở lễ tân « cảm ơn »';
    expect(hideFlowerCardInNote(note)).toBe('[HOA] x; thiệp: «đã ẩn»\nĐể ở lễ tân « cảm ơn »');
  });
});
