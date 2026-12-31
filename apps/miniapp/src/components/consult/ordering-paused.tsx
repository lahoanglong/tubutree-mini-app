import { createContext, useContext, type ReactNode } from 'react';
import { usePublicConfig } from '../../hooks/use-public-config';

/**
 * Context chứ không đọc cấu hình tại chỗ: thành phần dùng chung (thẻ sản phẩm, hàng mua kèm) không cần QueryClient,
 * không có provider thì coi như đang bán bình thường.
 */
export const OrderingPausedContext = createContext(false);

export const useOrderingPaused = () => useContext(OrderingPausedContext);

export function OrderingPausedProvider({ children }: { children: ReactNode }) {
  const paused = usePublicConfig().orderingPaused === true;
  return <OrderingPausedContext.Provider value={paused}>{children}</OrderingPausedContext.Provider>;
}
