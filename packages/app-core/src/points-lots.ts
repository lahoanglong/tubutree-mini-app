import { formatVnNumber } from './number-format';
import { pointsSummary } from './points-summary';

export { pointsSummary };


/** "trong đó 1.250 điểm từ đơn sàn chỉ dùng khi mua hàng" — null khi khách không có điểm sàn. */
export function marketplacePointsNote(marketplace: number | null | undefined): string | null {
  const n = Number(marketplace ?? 0);
  return n > 0 ? `trong đó ${formatVnNumber(n)} điểm từ đơn sàn chỉ dùng khi mua hàng` : null;
}

/**
 * "1.250 điểm từ đơn sàn chỉ dùng khi mua hàng" — dưới số điểm của vòng quay và quỹ trồng cây (những chỗ không tiêu lô sàn), để khách
 * hiểu vì sao số dùng được ở đó thấp hơn tổng Điểm Xanh. null khi khách không có điểm sàn.
 */
export function marketplaceExcludedNote(marketplace: number | null | undefined): string | null {
  const n = Number(marketplace ?? 0);
  return n > 0 ? `${formatVnNumber(n)} điểm từ đơn sàn chỉ dùng khi mua hàng` : null;
}

/**
 * Số điểm Vườn Xanh dùng được: vòng quay tiêu lô thường dùng được, quỹ trồng cây tiêu lô thường + lô quy đổi; điểm từ đơn sàn chỉ dùng khi
 * mua hàng nên không tính ở cả hai (W42), kèm câu giải thích. Số máy chủ tính sẵn (`redeemablePoints`, `redeemableTotal`) thắng; API cũ chưa
 * trả thì tự tính. Chưa có dữ liệu → null.
 */
export function gardenPoints(
  ov:
    | {
        pointsBalance: number;
        pointsConvertedBalance?: number;
        pointsMarketplaceBalance?: number;
        redeemablePoints?: number;
        redeemableTotal?: number;
      }
    | null
    | undefined,
): { wheel: number | null; fund: number | null; marketplaceNote: string | null } {
  if (!ov) return { wheel: null, fund: null, marketplaceNote: null };
  const lots = pointsSummary(ov);
  return {
    wheel: ov.redeemablePoints ?? lots.standard,
    fund: ov.redeemableTotal ?? lots.standard + lots.converted,
    marketplaceNote: marketplaceExcludedNote(lots.marketplace),
  };
}

/** "trong đó 1.250 điểm không hết hạn" — null khi khách không có điểm quy đổi. */
export function convertedPointsNote(converted: number | null | undefined): string | null {
  const n = Number(converted ?? 0);
  return n > 0 ? `trong đó ${formatVnNumber(n)} điểm không hết hạn` : null;
}

/**
 * Nhãn ô Điểm Xanh khi ô bị khoá theo đơn (đơn không dùng được điểm): chỉ ghi tổng số dư, không hứa "dùng được" ngay cạnh câu
 * "chưa dùng được"; phần bị giữ để `lockNote` nói. Web và Mini cùng dùng.
 */
export function lockedPointsLabel(total: number): string {
  return `Bạn đang có ${formatVnNumber(total)} điểm`;
}

/**
 * Số Điểm Xanh từ đơn sàn trong ô Điểm Xanh thanh toán (W43), cho dòng chú thích `checkout.pointsOrderOnly`. Chỉ đọc số máy chủ tính:
 * lô sàn chung trần % với lô thường còn lô quy đổi thì không (`PricingService.resolvePointsRedemptionByLot`), nên FE không suy được từ
 * số dư hay `pointsMax`.
 *  - khách đã tick và báo giá đã trừ điểm (`applied`): `pointsUsedMarketplace`;
 *  - chưa tick: `pointsMaxMarketplace` (phần lô sàn khi dùng hết điểm, đúng số máy chủ sẽ trừ khi khách tick).
 * null khi 0, khi chưa có báo giá hay API cũ chưa trả số: không hiện dòng còn hơn đoán sai. File này nằm trong gói đầu Mini App nên không
 * điền chữ ở đây.
 */
export function checkoutMarketplacePoints(input: {
  quote: { pointsMaxMarketplace?: number; pointsUsedMarketplace?: number } | null | undefined;
  applied: boolean;
}): number | null {
  const raw = input.applied ? input.quote?.pointsUsedMarketplace : input.quote?.pointsMaxMarketplace;
  if (!Number.isFinite(raw)) return null;
  const n = Math.max(0, Math.floor(raw as number));
  return n > 0 ? n : null;
}

/**
 * Điểm Xanh khách dùng được NGAY khi mua hàng (cùng luật `checkoutPoints().usable` của Mini App và màn thanh toán): lô thường trừ phần còn khoá
 * chờ đổi trả (`redeemablePoints`, API cũ thì số dư trừ `lockedPoints`), cộng nguyên lô quy đổi và lô điểm sàn. Chưa có số liệu thì null.
 */
export function usableShopPoints(
  ov: { pointsBalance: number; pointsConvertedBalance?: number; pointsMarketplaceBalance?: number; lockedPoints?: number; redeemablePoints?: number } | null | undefined,
): number | null {
  if (!ov) return null;
  const lots = pointsSummary(ov);
  const standardUsable = Math.min(lots.standard, Math.max(0, ov.redeemablePoints ?? lots.standard - (ov.lockedPoints ?? 0)));
  return standardUsable + lots.converted + lots.marketplace;
}

const DAY_MS = 864e5;
const URGENT_WITHIN_DAYS = 30;

/**
 * "70 Điểm Xanh sẽ hết hạn ngày 20/10/2026": lô điểm thường hết hạn gần nhất để khách dùng trước. Trong 30 ngày
 * tới thêm "(còn N ngày)" và `urgent` để trang tô màu cảnh báo. Thiếu dữ liệu/ngày hỏng/0 điểm → null.
 * `fmt` là cách in số và ngày của từng app (web giờ VN cố định, Mini theo `utils/format`).
 */
export function expiringPointsNote(
  expiring: { amount: number; expiresAt: string } | null | undefined,
  fmt: { count: (n: number) => string; date: (d: Date) => string },
  now: Date = new Date(),
): { text: string; urgent: boolean } | null {
  if (!expiring || !(expiring.amount > 0)) return null;
  const at = new Date(expiring.expiresAt);
  if (Number.isNaN(at.getTime())) return null;
  // Đếm theo ngày lịch VN (cùng cách nhãn voucher): lô hết 23:59:59 ngày D còn 1 ngày vào ngày D-1 và "hết hạn hôm nay" vào ngày D.
  const vnDayOf = (ms: number) => Math.floor((ms + 7 * 3_600_000) / DAY_MS);
  const daysLeft = at.getTime() > now.getTime() ? Math.max(0, vnDayOf(at.getTime() - 1) - vnDayOf(now.getTime())) : 0;
  const urgent = daysLeft <= URGENT_WITHIN_DAYS;
  const base = `${fmt.count(expiring.amount)} Điểm Xanh sẽ hết hạn ngày ${fmt.date(at)}`;
  // Ngày D (lô hết 23:59:59): "hết hạn hôm nay", cùng chữ nhãn voucher; không cho hai ngày liền cùng ghi "còn 1 ngày".
  const left = daysLeft === 0 ? 'hết hạn hôm nay' : `còn ${daysLeft} ngày`;
  return { text: urgent ? `${base} (${left})` : base, urgent };
}
