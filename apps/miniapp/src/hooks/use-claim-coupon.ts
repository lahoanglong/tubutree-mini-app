import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { freshCollectableCouponsQuery } from '@tubutree/app-core/queries/loyalty';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { claimCoupon } from '../services/coupon-claim';
import { getErrorMessage, isStaleStateError } from '../services/api';
import { coreHttp } from '../services/core-http';
import { useAuthStore } from '../store/auth';
import { haptic } from '../utils/haptic';
import { settleWithin } from '../utils/settle-within';
import { useNotify } from './use-notify';

/**
 * "Lưu mã" ở kho mã: nhận mã vào ví qua `POST /coupons/claim` (đường duy nhất, đã khoá theo mã ở máy chủ). Chưa đăng nhập thì mở
 * đăng nhập chứ không gọi máy chủ (khỏi 401); tài khoản khách chưa liên kết bị máy chủ từ chối và câu từ chối được báo nguyên văn.
 * Lỗi nào cũng tải lại kho, nhưng bằng `freshCollectableCouponsQuery` chứ không invalidate thường: route kho có `Cache-Control: public, max-age=15`
 * nên lần tải lại ngay sau lỗi dễ lấy đúng bản cũ trong cache trình duyệt, thẻ vẫn "Lưu mã" thêm chục giây và khách bấm ra cùng một lỗi.
 * Khoá chỉ giữ tới khi kho về khi máy chủ từ chối vì kho đã cũ (400/404/409); mất mạng, quá hạn, 401, 5xx vẫn tải lại ở nền (mã có thể đã vào ví) nhưng nhả khoá ngay.
 */
export function useClaimCoupon() {
  const qc = useQueryClient();
  const { notify } = useNotify();
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  // Khoá đồng bộ: setState chưa kịp cập nhật giữa hai lần chạm sát nhau.
  const busy = useRef(false);

  const claim = useCallback(
    async (code: string): Promise<boolean> => {
      if (busy.current) return false;
      const auth = useAuthStore.getState();
      busy.current = true;
      try {
        if (auth.status !== 'authenticated') {
          haptic('light');
          // Chạm lúc app còn đang khôi phục phiên: chờ phiên rồi lưu tiếp đúng mã đó, thay vì nuốt lần chạm.
          const wasRestoring = auth.status === 'loading';
          if (wasRestoring) setPendingCode(code);
          await auth.login();
          const { status, error } = useAuthStore.getState();
          // Tài khoản bị khoá, mất mạng: im lặng thì khách tưởng nút hỏng (cùng luật với use-login-notice).
          if ((status === 'idle' || status === 'error') && error) notify({ text: error, type: 'error' });
          if (!(wasRestoring && status === 'authenticated')) return false;
        }
        setPendingCode(code);
        await claimCoupon(code);
        haptic('light');
        notify({ text: fillCopy('coupon.savedToast'), type: 'success' });
        // Ví trước, phần còn lại sau: nếu "đã nhận" (mine) về trước ví thì mã vừa lưu nháy "Đã dùng" cho tới khi ví về.
        await qc.invalidateQueries({ queryKey: ['coupons'], exact: true });
        await qc.invalidateQueries({ queryKey: ['coupons'], predicate: (q) => q.queryKey.length > 1 });
        return true;
      } catch (e) {
        notify({ text: getErrorMessage(e), type: 'error' });
        const refresh = Promise.all([
          qc.fetchQuery(freshCollectableCouponsQuery(coreHttp)).catch(() => undefined),
          qc.invalidateQueries({ queryKey: ['coupons', 'collectable', 'mine'] }),
          qc.invalidateQueries({ queryKey: ['coupons'], exact: true }),
        ]);
        // Khoá giữ tới khi cả ba lần tải lại xong: thẻ còn cũ (vẫn "Lưu mã") chạm tiếp lúc này chỉ ra lại đúng lỗi vừa báo.
        // Có hạn chờ: mạng chết thì lần tải lại tốn cả chục giây, không để một khoá chung giữ mọi thẻ lâu thế.
        // Lỗi không nói gì về kho (mất mạng, quá hạn, 401, 5xx): tải lại ở nền, nhả khoá ngay.
        if (isStaleStateError(e)) await settleWithin(refresh);
        return false;
      } finally {
        busy.current = false;
        setPendingCode(null);
      }
    },
    [notify, qc],
  );

  return { claim, pendingCode };
}
