import type { CouponPreviewDTO } from '@tubutree/shared-types';
import { vnd } from './commerce/money';
import { couponAutoCopy, rankCouponCandidates } from './coupon-use';

/** Vì sao mã này được tự áp: `saving` là số tiền khách tiết kiệm thật (theo máy chủ), `beaten` là số mã khác cũng dùng được nhưng giảm ít hơn hoặc bằng. */
export interface BestCouponWhy {
  code: string;
  saving: number;
  beaten: number;
}

/** Cùng thứ tự với `pickBestCoupon` (nó chỉ lấy `code`), kèm số tiền tiết kiệm và số mã bị vượt để giải thích cho khách. Null khi không mã nào giảm được. */
export function explainBestCoupon(
  previews: readonly CouponPreviewDTO[] | null | undefined,
  wallet: readonly { code: string; endAt?: string | null }[] | null | undefined,
): BestCouponWhy | null {
  const { ranked, saving } = rankCouponCandidates(previews, wallet);
  const best = ranked[0];
  return best ? { code: best.code, saving: saving(best), beaten: ranked.length - 1 } : null;
}

/**
 * Chữ dưới dòng mã đã tự áp. `saving` là số mã đang giảm THẬT trên báo giá hiện tại (không phải số lúc tự áp: giỏ đổi thì số đổi).
 * Chưa chắc số (báo giá chưa về, đang tính lại, lỗi, 0đ; mã freeship không có số trên báo giá) thì không ghi số, chỉ nói đã tự áp mã
 * tốt nhất. `beaten` (số mã bị vượt lúc tự áp) chỉ đi kèm một con số đúng.
 * Hai câu có số viết thẳng ở đây, không qua shop-copy: shop-copy nằm trong gói đầu của mọi trang web, mà chỉ thanh toán dùng hai câu này.
 */
export function couponAutoLabel(saving: number | null | undefined, beaten = 0): string {
  if (typeof saving !== 'number' || !Number.isFinite(saving) || !(saving > 0)) return couponAutoCopy.applied;
  return beaten > 0 ? `Tốt nhất trong ${beaten + 1} mã, tiết kiệm ${vnd(saving)}` : `Mã tốt nhất, tiết kiệm ${vnd(saving)}`;
}

type MemoryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Trí nhớ theo phiên (sessionStorage) của mã tự áp ở thanh toán, khoá theo khách: tải lại trang hay đi sang màn khác rồi
 * quay lại vẫn nhớ khách đã gỡ mã (không áp lại) và mã nào đang nằm trên giỏ là mã đã tự áp (còn nhãn "Đã tự áp").
 * Mọi thao tác nuốt lỗi: trình duyệt chặn lưu trữ thì chỉ mất trí nhớ, không hỏng màn.
 */
export function autoCouponMemory(storage: MemoryStorage | null | undefined, userId: string | null | undefined) {
  const uid = userId ?? '';
  const appliedKey = `tubu.autocoupon.applied:${uid}`;
  const offKey = `tubu.autocoupon.off:${uid}`;
  const whyKey = `tubu.autocoupon.why:${uid}`;
  const read = (k: string) => {
    try {
      return storage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const write = (k: string, v: string | null) => {
    try {
      if (v == null) storage?.removeItem(k);
      else storage?.setItem(k, v);
    } catch {
      /* không lưu được thì thôi */
    }
  };
  return {
    /** Mã đã được tự áp (viết hoa) và chưa bị khách đổi/gỡ. */
    applied: () => read(appliedKey),
    /** Khách đã gỡ hoặc đổi mã tự áp: không tự áp nữa trong phiên này. */
    off: () => read(offKey) === '1',
    markApplied: (code: string, beaten = 0) => {
      write(appliedKey, code.toUpperCase());
      write(whyKey, beaten > 0 ? JSON.stringify({ code: code.toUpperCase(), beaten }) : null);
    },
    /** Số mã bị vượt lúc tự áp (0 nếu không nhớ), chỉ khi còn khớp mã đang được nhớ là tự áp; xem trước biến mất sau khi áp nên phải nhớ lại. Số tiền thì lấy từ báo giá hiện tại, không nhớ. */
    beaten: (): number => {
      const raw = read(whyKey);
      if (!raw) return 0;
      try {
        const v = JSON.parse(raw) as { code?: unknown; beaten?: unknown };
        return v.code === read(appliedKey) && typeof v.beaten === 'number' && v.beaten > 0 ? v.beaten : 0;
      } catch {
        return 0;
      }
    },
    /** Khách gỡ hoặc đổi mã: quên mã đã tự áp và không tự áp lại. */
    markOff: () => {
      write(appliedKey, null);
      write(whyKey, null);
      write(offKey, '1');
    },
    /** Đặt đơn xong: lượt thanh toán sau bắt đầu lại từ đầu. */
    clear: () => {
      write(appliedKey, null);
      write(whyKey, null);
      write(offKey, null);
    },
  };
}
