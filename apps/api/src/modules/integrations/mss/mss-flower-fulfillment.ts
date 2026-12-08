import { parseStoredFlower, type FlowerFulfillmentPayload } from '@tubutree/shared-types';

/**
 * Phần `fulfillment` của đơn hoa gửi MSS (`fulfillmentPartner = 'LAVIEESTBELLE'`, lời chúc in thiệp, người nhận, ngày + khung giờ giao,
 * cờ ảnh trước khi giao) để nhân viên MSS chuyển một chạm sang POS Pancake của tiệm hoa.
 *
 * Đọc từ `Order.shippingAddress.flower` do checkout ghi lúc đặt. Đơn không phải đơn hoa, hoặc dữ liệu lưu sai khuôn, trả null (không đoán, không bịa).
 * `MssBackend.pushOrder` (PUT /orders/{code}) chưa hiện thực nên chưa có đường gọi; hàm này là mảnh dựng sẵn và đã kiểm cho wave đẩy đơn qua MSS.
 */
export function mssFlowerFulfillment(order: { code: string; shippingAddress: unknown }): FlowerFulfillmentPayload | null {
  const stored = parseStoredFlower(order.shippingAddress);
  const code = order.code.trim();
  if (!stored || code === '') return null;
  return { ...stored, orderCode: code };
}
