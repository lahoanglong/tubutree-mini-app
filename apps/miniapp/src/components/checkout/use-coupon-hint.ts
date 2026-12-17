import { useEffect, useMemo, useRef, useState } from 'react';
import { useSnackbar } from 'zmp-ui';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CouponPreviewDTO, CouponPreviewRequest } from '@tubutree/shared-types';
import { couponHint, type CouponHint } from '@tubutree/app-core/coupon-use';
import { autoCouponMemory, explainBestCoupon, type BestCouponWhy } from '@tubutree/app-core/coupon-auto';
import { getCoupons, type CouponDTO } from '../../services/account-api';
import { applyCoupon, getCouponPreviews, removeCoupon } from '../../services/shop-api';
import { getErrorMessage, isStaleStateError } from '../../services/api';
import { cartKey } from '../../services/cart-key';
import { useLockedMutation } from '../game/use-locked-mutation';
import { PREVIEW_DEBOUNCE_MS, useDebounced } from '../../utils/use-debounced';
import { settleWithin } from '../../utils/settle-within';

/**
 * Khoá mutation của mọi lệnh áp/gỡ mã trong tấm chọn mã. Trang thanh toán đọc nó bằng `useIsMutating` để khoá nút Đặt hàng: khách có thể
 * đóng tấm khi lệnh còn chạy rồi chạm Đặt hàng ở chân trang, đơn khi đó đi với giỏ chưa có mã mà lệnh áp mã vẫn đang tới máy chủ.
 */
export const COUPON_CHANGE_KEY = ['coupon-change'] as const;

/**
 * Máy chủ từ chối lệnh áp/gỡ mã vì màn đã cũ (400/404/409: mã hết lượt, bị tắt, giỏ vừa đổi): đọc lại số xem trước, ví mã, giỏ và báo giá, rồi chờ chúng về
 * (tối đa `settleWithin`) để nút áp/gỡ giữ khoá tới lúc đó. Bấm lại trên số cũ nhận đúng lỗi đó. Lỗi khác trả undefined: nhả khoá ngay.
 */
export function holdForCouponReload(queryClient: QueryClient, error: unknown): Promise<void> | undefined {
  if (!isStaleStateError(error)) return undefined;
  return settleWithin(
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['coupon-previews'] }),
      queryClient.invalidateQueries({ queryKey: ['coupons'] }),
      queryClient.invalidateQueries({ queryKey: ['cart'] }),
      queryClient.invalidateQueries({ queryKey: ['quote'] }),
    ]),
  );
}

/**
 * Số xem trước từng mã của ví cho giỏ chưa có mã. Cùng khoá truy vấn và nhịp debounce với VoucherSheet nên khi khách
 * mở tấm chọn mã, số xem trước đã nằm sẵn trong bộ nhớ đệm và không phải hỏi lại. `enabled` tắt khi giỏ đã có mã: lúc đó
 * không ai cần số nên không gọi máy chủ. Ví không có mã nào thì cũng không hỏi: xem trước tính cả giỏ trên máy chủ để rồi
 * trả rỗng, còn ví thì đọc rẻ và dùng chung bộ nhớ đệm `['coupons']` với tấm chọn mã.
 * Số chỉ đúng cho đúng giỏ đã hỏi: giỏ vừa đổi hoặc đang tải lại thì trả null; lỗi cũng null.
 */
export function useCouponPreviews(
  enabled: boolean,
  previewParams: CouponPreviewRequest | undefined,
  previewKey: string,
): { previews: CouponPreviewDTO[]; wallet: CouponDTO[] } | null {
  const sig = enabled && previewParams ? JSON.stringify([previewParams, previewKey]) : null;
  const settled = useDebounced(sig, PREVIEW_DEBOUNCE_MS);
  const settledNow = !!sig && settled === sig;
  const walletQ = useQuery({ queryKey: ['coupons'], queryFn: getCoupons, enabled });
  const hasCoupons = (walletQ.data?.length ?? 0) > 0;
  const q = useQuery({
    queryKey: ['coupon-previews', settled],
    queryFn: () => getCouponPreviews((JSON.parse(settled!) as [CouponPreviewRequest, string])[0]),
    enabled: settledNow && hasCoupons,
    retry: false,
  });
  return settledNow && hasCoupons && q.isSuccess && !q.isFetching ? { previews: q.data, wallet: walletQ.data! } : null;
}

/** Dòng gợi ý "Bạn có N mã dùng được" cho giỏ chưa có mã (sau khi khách gỡ mã tự áp, hoặc khi tự áp không được). */
export function useCouponHint(enabled: boolean, previewParams: CouponPreviewRequest | undefined, previewKey: string): CouponHint | null {
  const data = useCouponPreviews(enabled, previewParams, previewKey);
  return data ? couponHint(data.previews) : null;
}

/**
 * Mã giảm giá ở màn thanh toán: tự áp mã giảm nhiều nhất khách đang có, đúng một lần cho mỗi lượt thanh toán. Khách gỡ (hay tự
 * đổi mã) rồi thì không tự áp lại, kể cả khi tải lại trang (nhớ theo phiên, theo khách); giỏ đã có mã thì không tự áp. Lỗi
 * khi tự áp (mạng, mã vừa hết hạn) im lặng: màn giữ như chưa áp và còn câu gợi ý. Gợi ý và tự áp dùng chung MỘT lần hỏi xem trước.
 */
export function useCheckoutCoupon(opts: {
  /** Có hỏi xem trước để gợi ý không (đã đăng nhập, giỏ có hàng và chưa có mã). */
  enabled: boolean;
  /** Được phép tự áp: luồng thanh toán không có `itemIds` và địa chỉ đã chốt (hoặc chưa có địa chỉ nào). Chưa biết khách thì chưa áp. */
  autoAllowed: boolean;
  userId: string | null | undefined;
  cartLoaded: boolean;
  currentCode: string | null | undefined;
  previewParams: CouponPreviewRequest | undefined;
  previewKey: string;
  onChanged: () => void;
}): { hint: CouponHint | null; autoCode: string | null; autoBeaten: number; busy: boolean; remove: () => void; removing: boolean; forget: () => void } {
  const { enabled, currentCode, onChanged, userId, cartLoaded } = opts;
  const queryClient = useQueryClient();
  const { openSnackbar } = useSnackbar();
  const memory = useMemo(() => autoCouponMemory(browserSession(), userId), [userId]);
  const settled = useRef(memory.off());
  const [applied, setApplied] = useState<string | null>(() => memory.applied());
  const [beaten, setBeaten] = useState(() => memory.beaten());

  // Mở nguội thẳng vào màn này thì `userId` về sau lần dựng đầu (hoặc khách đổi tài khoản): đọc lại trí nhớ của khách đó.
  useEffect(() => {
    settled.current = memory.off();
    setApplied(memory.applied());
    setBeaten(memory.beaten());
  }, [memory]);

  useEffect(() => {
    if (!cartLoaded) return;
    const stored = memory.applied();
    if (currentCode) {
      settled.current = true;
      if (stored && stored !== currentCode.toUpperCase()) {
        memory.markOff();
        setApplied(null);
        setBeaten(0);
      }
    } else if (stored) {
      memory.markOff();
      settled.current = true;
      setApplied(null);
      setBeaten(0);
    }
  }, [cartLoaded, currentCode, memory]);

  const data = useCouponPreviews(enabled, opts.previewParams, opts.previewKey);

  const applyMut = useMutation({
    mutationFn: (best: BestCouponWhy) => applyCoupon(best.code),
    onSuccess: (cart, best) => {
      memory.markApplied(best.code, best.beaten);
      setApplied(best.code.toUpperCase());
      setBeaten(memory.beaten());
      queryClient.setQueryData(cartKey(), cart);
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
      onChanged();
    },
    // Tự áp im lặng khi lỗi (màn giữ như chưa áp): chỉ khi máy chủ từ chối vì màn đã cũ thì đọc lại và giữ `busy` tới khi dữ liệu về, kẻo nút Đặt hàng sáng lại trên giỏ cũ.
    onError: (e: unknown) => holdForCouponReload(queryClient, e),
  });
  const removeMut = useLockedMutation({
    mutationFn: removeCoupon,
    onSuccess: (cart) => {
      memory.markOff();
      setApplied(null);
      setBeaten(0);
      queryClient.setQueryData(cartKey(), cart);
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
      onChanged();
    },
    onError: (e: unknown) => {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      return holdForCouponReload(queryClient, e);
    },
  });

  useEffect(() => {
    if (!data || settled.current || !opts.autoAllowed || !userId) return;
    settled.current = true;
    const best = explainBestCoupon(data.previews, data.wallet);
    if (best) applyMut.mutate(best);
  }, [data, applyMut.mutate, opts.autoAllowed, userId, memory]);

  const isAuto = !!applied && !!currentCode && currentCode.toUpperCase() === applied;
  return {
    hint: data ? couponHint(data.previews) : null,
    autoCode: isAuto ? applied : null,
    autoBeaten: isAuto ? beaten : 0,
    busy: applyMut.isPending || removeMut.isPending,
    remove: () => removeMut.mutate(),
    removing: removeMut.isPending,
    forget: () => memory.clear(),
  };
}

function browserSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
