'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { smartPush } from '@/lib/root-link-guard';
import { useQueryClient } from '@tanstack/react-query';
import { couponUseCopy, couponUseOutcome, couponUseTarget } from '@tubutree/app-core/coupon-use';
import { cartKey } from '@/lib/cart-key';
import { copyText } from '@/lib/copy-text';
import { setRouteNotice } from '@/lib/route-notice';
import { applyCoupon, getCart } from '@/lib/shop-client';
import { actionErrorText } from '@/lib/error-text';
import { holdForCouponReload } from '@/lib/coupon-reload';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { useCartWrite } from '@/lib/use-cart-write';
import { useOrderingPaused } from '@/components/ordering-pause';

const errMessage = actionErrorText;

export interface CouponNotice {
  code: string;
  text: string;
  error: boolean;
  /** Lần "Dùng ngay" thất bại mà trang chọn ở lại (`stayOnFailure`): màn vẽ nút "Tới giỏ hàng" kèm câu báo. */
  cartLink?: boolean;
}

export interface CouponUseOptions {
  /**
   * Dùng ngay thất bại (không đọc được giỏ, máy chủ từ chối mã, mã chưa áp được): KHÔNG hẹn giờ sang giỏ. Câu báo ở lại trên trang kèm `cartLink`, khách
   * đọc xong tự bấm "Tới giỏ hàng". Mặc định tắt: các màn khác giữ câu báo một lúc rồi sang giỏ như cũ.
   */
  stayOnFailure?: boolean;
}

/** Thời gian giữ câu báo trên màn trước khi sang giỏ: đủ đọc một câu ngắn. */
const NOTICE_HOLD_MS = 1800;
const EMPTY_CART = 'Giỏ đang trống. Chọn món xong rồi dùng mã nhé.';

/**
 * "Sao chép" và "Dùng ngay" của thẻ mã giảm giá (cùng luật với Mini App). Web không có snackbar nên câu báo trả ở `notice`
 * để thẻ (hoặc khung đổi quà thành công) in một dòng `role="status"`/`role="alert"`. Dùng ngay: chờ giỏ tải xong rồi mới quyết;
 * giỏ có hàng thì chọn sẵn mã ở giỏ rồi tới giỏ, chưa có hàng thì tới sản phẩm. Có điều cần báo (mã chưa áp được, đã đổi mã
 * cũ, lỗi) thì giữ câu báo trên màn một lúc rồi mới sang giỏ.
 */
export function useCouponUse(opts: CouponUseOptions = {}) {
  const stayOnFailure = opts.stayOnFailure === true;
  const router = useRouter();
  const cartClosed = useOrderingPaused();
  const qc = useQueryClient();
  const cartWrite = useCartWrite();
  const [notice, setNotice] = useState<CouponNotice | null>(null);
  // Mã đang chạy "Dùng ngay", chỉ để nút báo bận (khoá thật là ref `busy`).
  const [usingCode, setUsingCode] = useState<string | null>(null);
  // Hẹn giờ sang giỏ giữ trong ref: lần "Dùng ngay" kế tiếp, lúc rời trang và `cancel` đều huỷ nó, để một hẹn giờ cũ không kéo khách sang giỏ.
  const holdTimer = useRef<number | null>(null);
  // Khoá đồng bộ chống chạm đúp: chỉ một lần "Dùng ngay" đang chạy.
  const busy = useRef(false);
  // Đổi số mỗi lần huỷ/rời trang: lần chạy đang chờ getCart/applyCoupon thấy số đã đổi thì không đặt hẹn giờ hay chuyển trang nữa.
  const epoch = useRef(0);
  const clearHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  const cancel = useCallback(() => {
    epoch.current += 1;
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const copy = async (code: string) => {
    const ok = await copyText(code);
    setNotice(ok ? { code, text: couponUseCopy.copied, error: false } : { code, text: couponUseCopy.copyFailed, error: true });
  };

  const goToCart = (onBeforeNavigate?: () => void) => {
    onBeforeNavigate?.();
    router.push(cartClosed ? '/san-pham' : '/gio-hang');
  };

  const use = async (code: string, onBeforeNavigate?: () => void) => {
    if (busy.current) return;
    busy.current = true;
    setUsingCode(code);
    clearHold();
    // Câu lỗi của lần trước đang ở lại trên trang: lần mới bắt đầu thì bỏ nó, kẻo khách đọc lỗi cũ trong lúc mã mới đang áp.
    if (stayOnFailure) setNotice(null);
    try {
      await run(code, onBeforeNavigate, epoch.current);
    } finally {
      busy.current = false;
      setUsingCode(null);
    }
  };

  const run = async (code: string, onBeforeNavigate: (() => void) | undefined, startEpoch: number) => {
    const stale = () => epoch.current !== startEpoch;
    const hold = (n: CouponNotice) => {
      if (stale()) return;
      setNotice(n);
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null;
        goToCart(onBeforeNavigate);
      }, NOTICE_HOLD_MS);
    };
    // Thất bại: ở lại trang với nút "Tới giỏ hàng" (stayOnFailure) hoặc giữ câu báo rồi sang giỏ (mặc định).
    const fail = (n: CouponNotice) => {
      if (!stayOnFailure) return hold(n);
      if (stale()) return;
      setNotice({ ...n, cartLink: true });
    };
    let before;
    try {
      before = await qc.fetchQuery({ queryKey: cartKey(), queryFn: getCart, staleTime: 15_000 });
    } catch (e) {
      // Không đọc được giỏ: không đoán là trống, đưa khách tới giỏ để thấy tình trạng thật.
      fail({ code, text: couponUseCopy.notApplied(errMessage(e)), error: true });
      return;
    }
    if (stale()) return;
    if (couponUseTarget(before.itemCount) === 'products') {
      onBeforeNavigate?.();
      setRouteNotice(EMPTY_CART);
      smartPush(router, '/san-pham');
      return;
    }
    try {
      const cart = await applyCoupon(code.trim().toUpperCase());
      qc.setQueryData(cartKey(), cart);
      void qc.invalidateQueries({ queryKey: ['quote'] });
      if (stale()) return;
      const outcome = couponUseOutcome(before.couponCode, code, cart);
      if (outcome.kind === 'ok') goToCart(onBeforeNavigate);
      else if (outcome.kind === 'notApplied') fail({ code, text: outcome.text, error: true });
      else hold({ code, text: outcome.text, error: false });
    } catch (e) {
      fail({ code, text: couponUseCopy.notApplied(errMessage(e)), error: true });
      // Máy chủ từ chối vì màn đã cũ (mã hết lượt, bị tắt, giỏ vừa đổi): câu báo đã hiện, giữ khoá tới khi giỏ, ví mã, số xem trước và báo giá mới về (xem `holdForCouponReload`);
      // nhả sớm thì chạm lần hai áp lại đúng mã vừa bị từ chối trên ví cũ. Mất mạng, 401 và 5xx: nhả ngay.
      if (serverRejectedState(e)) await holdForCouponReload(qc, cartWrite.reload());
    }
  };

  /** Tới giỏ bằng tay (nút "Tới giỏ hàng" của câu báo lỗi). */
  const toCart = () => goToCart();

  return { copy, use, notice, cancel, usingCode, toCart };
}
