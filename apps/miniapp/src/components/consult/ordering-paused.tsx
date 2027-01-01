import { createContext, useContext } from 'react';

/**
 * Context chứ không đọc cấu hình tại chỗ: thành phần dùng chung (thẻ sản phẩm, hàng mua kèm) không cần QueryClient,
 * không có provider thì coi như đang bán bình thường.
 */
export const OrderingPausedContext = createContext(false);

export const useOrderingPaused = () => useContext(OrderingPausedContext);
