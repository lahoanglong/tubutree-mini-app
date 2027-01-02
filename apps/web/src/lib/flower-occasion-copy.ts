import { CARD_MESSAGE_MAX, FLOWER_DELIVERY_SLOTS, FLOWER_LEAD_MINUTES, FLOWER_MAX_DAYS_AHEAD, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { FLOWER_EXPRESS_CLOSE, FLOWER_EXPRESS_OPEN, FLOWER_LEAD_HOURS, zoneScopeNote } from '@tubutree/shared-types';
import { formatVnd } from '@/lib/format-vnd';

/**
 * Chữ các trang `/hoa-tuoi/<dịp>`. BẢN NHÁP CHỜ CHỦ DUYỆT. Số giờ, số ngày, độ dài thiệp và phạm vi giao lấy từ cấu hình, không viết cứng.
 * `solemn`: trang chia buồn, giọng trang nghiêm; chữ của trang này không có lời chúc, khuyến mãi hay đếm ngược (page.spec.tsx giữ luật).
 */
export interface OccasionCopy {
  /** <title>, chưa gồm hậu tố thương hiệu. */
  title: string;
  /** Phần đầu của meta description; khoảng giá thật nối vào sau. */
  description: string;
  h1: string;
  intro: string;
  /** Dùng khi tạm ngưng đặt hàng: không hứa giao, không mời đặt. */
  paused: { title?: string; description: string };
  solemn?: true;
}

export const OCCASION_COPY: Readonly<Record<FlowerOccasionKey, OccasionCopy>> = {
  'sinh-nhat': {
    title: 'Hoa sinh nhật giao tận nơi tại TP.HCM',
    description: 'Chọn hoa sinh nhật, viết lời chúc in thiệp, hẹn khung giờ giao tại TP.HCM.',
    h1: 'Hoa sinh nhật',
    paused: { title: 'Hoa sinh nhật tại TP.HCM', description: 'Xem các mẫu hoa sinh nhật của La Vie Est Belle trên Tubu Tree.' },
    intro: 'Chọn mẫu hoa hợp người nhận, viết lời chúc và hẹn giờ. Tiệm hoa giao tận tay.',
  },
  'khai-truong': {
    title: 'Hoa khai trương, hẹn giờ giao tại TP.HCM',
    description: 'Hoa mừng khai trương cho cửa hàng, văn phòng. Hẹn khung giờ giao tại TP.HCM, kèm thiệp in lời chúc.',
    h1: 'Hoa khai trương',
    paused: { title: 'Hoa khai trương tại TP.HCM', description: 'Xem các mẫu hoa mừng khai trương của La Vie Est Belle trên Tubu Tree.' },
    intro: 'Hoa mừng cửa hàng, văn phòng mới. Hẹn khung giờ trước buổi lễ, lời chúc in sẵn trên thiệp.',
  },
  tet: {
    title: 'Hoa Tết giao tận nhà tại TP.HCM',
    description: 'Hoa chưng Tết và hoa biếu gia đình, đối tác. Hẹn ngày giờ giao tại TP.HCM, kèm thiệp chúc.',
    h1: 'Hoa Tết',
    paused: { title: 'Hoa Tết tại TP.HCM', description: 'Xem các mẫu hoa chưng Tết và hoa biếu gia đình, đối tác.' },
    intro: 'Hoa chưng nhà và hoa biếu ngày Tết. Chọn mẫu, viết lời chúc và hẹn ngày giao.',
  },
  'chia-buon': {
    title: 'Hoa chia buồn, hoa viếng tại TP.HCM',
    description: 'Hoa viếng tang lễ, kèm thiệp ghi lời chia buồn. Giao theo khung giờ tại TP.HCM.',
    h1: 'Hoa chia buồn',
    paused: { description: 'Xem các mẫu hoa viếng tang lễ và hoa chia buồn của La Vie Est Belle.' },
    intro: 'Gửi lời tiễn biệt và sẻ chia cùng gia đình. Chọn mẫu hoa, ghi lời chia buồn và khung giờ giao.',
    solemn: true,
  },
  noel: {
    title: 'Hoa Noel, quà Giáng Sinh tại TP.HCM',
    description: 'Hoa trang trí và làm quà Noel. Viết lời chúc in thiệp, hẹn khung giờ giao tại TP.HCM.',
    h1: 'Hoa Noel',
    paused: { description: 'Xem các mẫu hoa trang trí và làm quà Noel của La Vie Est Belle.' },
    intro: 'Hoa trang trí và làm quà mùa Giáng Sinh. Viết lời chúc, hẹn giờ giao.',
  },
};

export const priceRangeText = (r: { min: number; max: number } | null): string => (r === null ? '' : r.min === r.max ? `Giá ${formatVnd(r.min)}` : `Giá từ ${formatVnd(r.min)} đến ${formatVnd(r.max)}`);

/** Giờ đặt muộn nhất để còn kịp khung cuối cùng trong ngày. */
function lastOrderTime(): string {
  const [h, m] = FLOWER_DELIVERY_SLOTS[FLOWER_DELIVERY_SLOTS.length - 1]!.slice(0, 5).split(':').map(Number) as [number, number];
  const t = h * 60 + m - FLOWER_LEAD_MINUTES;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function occasionFaq(copy: OccasionCopy): { q: string; a: string }[] {
  return [
    {
      q: 'Hoa giao vào giờ nào?',
      a: `Từ ${FLOWER_EXPRESS_OPEN} đến ${FLOWER_EXPRESS_CLOSE}, chia theo khung giờ bạn chọn. Muốn nhận trong ngày, đặt trước giờ bắt đầu khung ít nhất ${FLOWER_LEAD_HOURS} giờ, muộn nhất ${lastOrderTime()}. Có thể hẹn trước tối đa ${FLOWER_MAX_DAYS_AHEAD} ngày.`,
    },
    {
      q: 'Có kèm thiệp không?',
      a: copy.solemn
        ? `Có. Ghi lời chia buồn tối đa ${CARD_MESSAGE_MAX} ký tự khi đặt hàng, tiệm in lên thiệp. Có thể chọn không ghi tên người gửi.`
        : `Có. Viết lời chúc tối đa ${CARD_MESSAGE_MAX} ký tự khi đặt hàng, tiệm in lên thiệp. Có thể chọn không ghi tên người tặng.`,
    },
    { q: 'Hoa giao tới đâu?', a: zoneScopeNote(['flower'])! },
  ];
}
