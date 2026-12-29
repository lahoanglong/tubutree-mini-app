import { useEffect, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CouponPreviewRequest } from '@tubutree/shared-types';
import { cartVoucherHint, type CartVoucherHint } from '@tubutree/app-core/commerce/cart-voucher-hint';
import { couponHint, type CouponHint } from '@tubutree/app-core/coupon-use';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { applyCoupon } from '../../services/shop-api';
import { getErrorMessage, isStaleStateError } from '../../services/api';
import { cartKey } from '../../services/cart-key';
import { useNotify } from '../../hooks/use-notify';
import { useLockedMutation } from '../game/use-locked-mutation';
import { haptic } from '../../utils/haptic';
import { autoCouponName } from '../../utils/coupon-name';
import { serverNow } from '../../utils/server-clock';
import { COUPON_CHANGE_KEY, holdForCouponReload, useCouponPreviews } from './use-coupon-hint';

interface ApplyVars {
  code: string;
  ahead: ReturnType<ReturnType<QueryClient['getMutationCache']>['findAll']>;
}

const settled = (qc: QueryClient, ahead: ApplyVars['ahead']) =>
  new Promise<void>((resolve) => {
    const done = () => ahead.every((m) => m.state.status !== 'pending');
    if (done()) return resolve();
    const stop = qc.getMutationCache().subscribe(() => {
      if (!done()) return;
      stop();
      resolve();
    });
  });

export interface CartVoucherHintState {
  /** Null khi chưa có xem trước của máy chủ, giỏ đã có mã, hoặc không có gì đáng nói. */
  hint: CartVoucherHint | null;
  /** Số mã dùng được và mức giảm cao nhất của chúng (chữ ngắn của hàng "Mã giảm giá"); null khi chưa có xem trước hoặc giỏ đã có mã. */
  usable: CouponHint | null;
  apply: (code: string) => void;
  applying: boolean;
  /** Lời báo áp không được: khi còn mời mã khác thì ẩn (lỗi của mã cũ); khi không còn mời mã nào (nút "Áp dụng" đã biến mất sau khi xem trước tải lại) vẫn giữ để khách biết vì sao. */
  error: string | null;
}

/**
 * Gợi ý mã giảm giá ở Giỏ: mời áp mã đã đủ điều kiện (nút "Áp dụng" ở hàng mã chân dính) và nhắc mã sắp mở khoá (dải ở đầu giỏ). Mọi nơi dùng chung cùng khoá
 * truy vấn xem trước, nên không thêm lượt gọi máy chủ. Chỉ hỏi khi giỏ chưa có mã. Mã nào, số nào do `cartVoucherHint` (app-core) quyết, giống web.
 */
export function useCartVoucherHint(opts: {
  currentCode: string | null | undefined;
  /** Tiền hàng đang chọn, đúng số bảng chọn mã dùng. */
  subtotal: number;
  productIds?: string[];
  previewParams?: CouponPreviewRequest | undefined;
  previewKey: string;
  /** Giỏ đã miễn phí giao hàng: không mời mua thêm để mở mã miễn phí giao hàng. */
  freeShipReached?: boolean;
}): CartVoucherHintState {
  const { currentCode } = opts;
  const queryClient = useQueryClient();
  const { notify } = useNotify();
  const [failed, setFailed] = useState<{ code: string; text: string } | null>(null);
  // Giỏ đã có mã (áp thành công, hoặc mã nào đó vào giỏ): lời báo lỗi cũ không còn nghĩa và không được sống lại khi mã bị gỡ sau này.
  useEffect(() => {
    if (currentCode) setFailed(null);
  }, [currentCode]);
  const data = useCouponPreviews(!currentCode, opts.previewParams, opts.previewKey);

  const hint = data
    ? cartVoucherHint(data.wallet, {
        currentCode,
        subtotal: opts.subtotal,
        productIds: opts.productIds,
        freeShipReached: opts.freeShipReached,
        previews: new Map(data.previews.map((p) => [p.code.toUpperCase(), p])),
        now: serverNow(),
        displayCode: autoCouponName,
      })
    : null;

  // Khoá ref đồng bộ: `isPending` chỉ đúng sau lần vẽ kế tiếp, hai cú chạm sát nhau vẫn đều gọi applyCoupon.
  const mut = useLockedMutation({
    // Khách chạm "Áp mã" ở giỏ rồi sang Thanh toán ngay: trang giỏ gỡ đi nhưng lệnh vẫn bay, nút Đặt hàng đọc khoá này để chờ.
    mutationKey: COUPON_CHANGE_KEY,
    // Lệnh đổi mã khác còn bay (vừa gỡ mã lúc mạng chậm, hoặc gửi từ tấm chọn mã) thì chờ nó xong rồi mới gửi, không thì trả lời về sau ghi đè giỏ.
    mutationFn: async ({ code, ahead }: ApplyVars) => {
      await settled(queryClient, ahead);
      return applyCoupon(code.trim().toUpperCase());
    },
    // Xoá lời báo cũ lúc bắt đầu: lỗi lặp lại cùng câu vẫn dựng lại lời báo.
    onMutate: () => setFailed(null),
    onSuccess: (cart) => {
      queryClient.setQueryData(cartKey(), cart);
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
      haptic('medium');
      const code = cart.couponCode ?? '';
      notify({ text: fillCopy('cart.voucherHint.applied', { code: autoCouponName(code) ?? code }), type: 'success', duration: 2000 });
    },
    onError: (e, { code }) => {
      setFailed({ code: code.trim().toUpperCase(), text: getErrorMessage(e) });
      // Máy chủ vừa từ chối mã mà xem trước còn nói dùng được (hết lượt, bị tắt giữa chừng): hỏi lại để dải không giữ câu "đủ điều kiện" đã sai.
      // Từ chối vì màn đã cũ (400/404/409) thì đọc thêm giỏ và báo giá, nút "Áp mã" giữ khoá tới khi dữ liệu về (tối đa `settleWithin`). Lỗi khác chỉ hỏi lại xem trước như trước, nhả khoá ngay.
      if (isStaleStateError(e)) return holdForCouponReload(queryClient, e);
      void queryClient.invalidateQueries({ queryKey: ['coupon-previews'] });
      void queryClient.invalidateQueries({ queryKey: ['coupons'] });
      return undefined;
    },
  });

  const offered = hint?.apply?.code ?? null;
  return {
    hint: hint && (hint.apply || hint.unlock) ? hint : null,
    usable: data ? couponHint(data.previews) : null,
    apply: (code) => mut.mutate({ code, ahead: queryClient.getMutationCache().findAll({ mutationKey: COUPON_CHANGE_KEY, status: 'pending' }) }),
    applying: mut.isPending,
    error: failed && !currentCode && (!offered || failed.code === offered.trim().toUpperCase()) ? failed.text : null,
  };
}
