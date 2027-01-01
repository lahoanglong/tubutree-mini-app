/** Tách riêng khỏi `geo-provinces` để dòng địa chỉ trong gói nạp đầu của Mini App không kéo theo bảng tỉnh. */
const HUE = /^(tinh )?thua thien hue$/;

const plain = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Chữ cho khách đọc; Pancake vẫn ghi Huế theo tên cũ nên dữ liệu lưu và gửi đi giữ nguyên tên đó. */
export const displayProvinceName = (name: string): string => (HUE.test(plain(name)) ? 'Huế' : name);
