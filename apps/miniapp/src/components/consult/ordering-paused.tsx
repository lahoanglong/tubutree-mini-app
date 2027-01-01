import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isOrderTester, ORDER_TEST_MODE_NOTICE } from '@tubutree/app-core/commerce/ordering-pause';
import { getPublicConfig, type PublicConfig } from '../../services/shop-api';
import { useAuthStore } from '../../store/auth';
import { Badge } from '../ui/badge';

/**
 * Context chứ không đọc cấu hình tại chỗ: thành phần dùng chung (thẻ sản phẩm, hàng mua kèm) không cần QueryClient,
 * không có provider thì coi như đang bán bình thường.
 */
export const OrderingPausedContext = createContext(false);

export const useOrderingPaused = () => useContext(OrderingPausedContext);

export const ORDERING_PAUSED_FALLBACK_MS = 4_000;
const ORDERING_PAUSED_FALLBACK_TRIES = 5;

/**
 * Chỉ đọc bộ đệm, không đặt observer ở gốc app: observer thường trực ở gốc làm đổi nhịp tải của màn đầu
 * (trang gian hàng đọc lại giỏ sau khi đã hiện nút).
 */
export function OrderingPausedProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const config = useSyncExternalStore(
    (notify) => client.getQueryCache().subscribe(notify),
    () => client.getQueryData<PublicConfig>(['public-config']),
  );
  // Đường lùi cho màn không tự đọc cấu hình. Chờ để màn đầu tự hỏi trước: tải sớm ở gốc làm đổi nhịp tải của nó.
  // Đăng xuất xoá cả bộ đệm nên xét lại mỗi khi cấu hình vắng mặt. Xét theo dữ liệu, không theo mục bộ đệm: observer đang tắt
  // (cổng nhận mã ở gốc app) cũng tạo mục rỗng. Lỗi mạng thì thử lại giãn dần, có trần.
  useEffect(() => {
    if (config) return undefined;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = () => {
      const state = client.getQueryState(['public-config']);
      if (state?.data === undefined && state?.fetchStatus !== 'fetching') {
        void client.prefetchQuery({ queryKey: ['public-config'], queryFn: () => getPublicConfig() });
      }
      tries += 1;
      if (tries < ORDERING_PAUSED_FALLBACK_TRIES) timer = setTimeout(attempt, ORDERING_PAUSED_FALLBACK_MS * 2 ** tries);
    };
    timer = setTimeout(attempt, ORDERING_PAUSED_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [client, config]);
  const tester = useAuthStore((s) => isOrderTester(s.user?.role));
  const switchOn = config?.orderingPaused === true;
  return (
    <OrderingPausedContext.Provider value={switchOn && !tester}>
      {children}
      {switchOn && tester && (
        // Không nhận chạm để dải không che mất nút bên dưới.
        <div
          role="status"
          data-testid="order-test-mode"
          style={{ position: 'fixed', top: 'var(--safe-top)', left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 'var(--z-back)' }}
        >
          <Badge tone="warning" size="sm">
            {ORDER_TEST_MODE_NOTICE}
          </Badge>
        </div>
      )}
    </OrderingPausedContext.Provider>
  );
}
