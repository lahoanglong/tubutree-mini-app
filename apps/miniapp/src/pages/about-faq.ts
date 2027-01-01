import { ORDERING_PAUSED_NOTICE_MINI } from '@tubutree/app-core/commerce/ordering-pause';
import { api } from '../services/api';
import type { PublicConfig } from '../services/shop-api';
import { formatVnd } from '../utils/format';
import { earnPctOf, percentLabel } from '../utils/loyalty-copy';

export interface FaqItem {
  q: string;
  a: string;
  cat: string;
}

interface FaqEntryDTO {
  id: string;
  category: string | null;
  question: string;
  answer: string;
}

type FaqConfig = { loyalty?: Partial<Record<keyof NonNullable<PublicConfig['loyalty']>, unknown>>; returnWindowDays?: unknown; orderingPaused?: unknown };

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Câu trả lời "Điểm Xanh là gì": mọi con số lấy từ cấu hình công khai (admin đổi được). Thiếu hay hỏng thì bỏ riêng phần đó,
 * không điền số mặc định vì sẽ nói sai khi admin đã đổi.
 */
function pointsAnswer(loyalty: FaqConfig['loyalty']): string {
  const { earnPct, vndPerPoint, vndPerPointRedeem, maxRedeemPct, pointExpireMonths } = loyalty ?? {};
  const pct = earnPctOf({ earnPct: positive(earnPct) ? earnPct : undefined, vndPerPoint: positive(vndPerPoint) ? vndPerPoint : undefined });
  const earn = pct != null ? `Mỗi đơn đã giao tích ${percentLabel(pct)} tiền hàng thành Điểm Xanh.` : 'Mỗi đơn đã giao được tích Điểm Xanh.';
  let redeem = 'Điểm Xanh dùng để giảm giá khi thanh toán.';
  if (positive(vndPerPointRedeem)) {
    const value = formatVnd(vndPerPointRedeem);
    if (typeof maxRedeemPct !== 'number' || !Number.isFinite(maxRedeemPct) || maxRedeemPct < 0 || maxRedeemPct > 1) {
      redeem = `1 Điểm Xanh đổi ${value} khi thanh toán.`;
    } else if (maxRedeemPct === 0) {
      redeem = `1 Điểm Xanh đổi ${value} khi đổi mã giảm giá.`;
    } else {
      redeem = `1 Điểm Xanh đổi ${value} khi thanh toán, tối đa ${Math.round(maxRedeemPct * 100)}% giá trị đơn.`;
    }
  }
  const expiry = positive(pointExpireMonths) ? `Điểm có hạn ${pointExpireMonths} tháng.` : 'Điểm có hạn dùng.';
  return [earn, redeem, expiry].join(' ');
}

/**
 * Dùng khi admin chưa nhập FAQ nào hoặc gọi API lỗi, để trang không trống. `cfg` là cấu hình công khai (/config/public):
 * số trong câu trả lời đọc từ đó, chưa có (đang tải, API cũ, lỗi mạng) thì câu nói chung, không con số.
 */
export function fallbackFaq(cfg?: FaqConfig): FaqItem[] {
  const returnDays = positive(cfg?.returnWindowDays) ? `trong vòng ${cfg.returnWindowDays} ngày từ khi nhận` : 'trong thời hạn đổi/trả';
  // Hai câu trả lời nói chuyện đặt hàng, trả tiền: tạm ngưng thì báo trước.
  const lead = cfg?.orderingPaused === true ? `${ORDERING_PAUSED_NOTICE_MINI} ` : '';
  return [
    {
      cat: 'Chung',
      q: 'Tubu Tree bán những gì?',
      a: 'Tubu Tree tuyển chọn sản phẩm sống xanh từ nhiều thương hiệu Việt: mỹ phẩm thiên nhiên, tẩy rửa sinh học, đồ cho mẹ & bé — ưu tiên thành phần lành tính, bao bì thân thiện môi trường.',
    },
    { cat: 'Điểm & Vườn', q: 'Điểm Xanh là gì và dùng thế nào?', a: lead + pointsAnswer(cfg?.loyalty) },
    {
      cat: 'Mua sắm',
      q: 'Tôi thanh toán bằng cách nào?',
      a: `${lead}Bạn có thể thanh toán khi nhận hàng (COD), chuyển khoản ngân hàng, trả bằng Ví Tubu. Dùng Điểm Xanh để giảm giá ngay ở bước thanh toán.`,
    },
    {
      cat: 'Đổi trả',
      q: 'Chính sách đổi/trả thế nào?',
      a: `Chỉ đổi/trả khi sản phẩm bị lỗi nhà sản xuất (hỏng bao bì, sai hạn dùng, sai mã, không đúng mô tả) ${returnDays}. Tubu chịu phí ship 2 chiều.`,
    },
  ];
}

const DEFAULT_CAT = 'Chung';

export async function fetchFaqs(): Promise<FaqItem[]> {
  const rows = await api.get<FaqEntryDTO[]>('/faqs').then((r) => r.data);
  return rows.map((r) => ({ q: r.question, a: r.answer, cat: r.category?.trim() || DEFAULT_CAT }));
}
