'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { allowanceItemIds, flashAllowanceKey, withFlashAllowance } from '@tubutree/app-core/commerce/flash-allowance';
import { useAuthPhase } from '@/lib/auth-phase';
import { getFlashAllowance } from '@/lib/shop-client';

const STALE_MS = 15_000;
const EMPTY: readonly never[] = [];

function useAllowanceQuery(list: readonly { itemId?: string; variationId: string }[], variationIds: readonly string[]) {
  const phase = useAuthPhase();
  const ids = allowanceItemIds(list, variationIds);
  return useQuery({
    queryKey: flashAllowanceKey(ids),
    queryFn: () => getFlashAllowance(ids),
    enabled: phase === 'authenticated' && ids.length > 0,
    staleTime: STALE_MS,
    retry: false,
  });
}

/**
 * Số suất của khách đã biết chưa: khách chưa đăng nhập hoặc không có suất nào cần hỏi thì true (không có gì để chờ); đã đăng nhập thì chỉ true khi request đã về thành công.
 * Chưa về hoặc lỗi thì false: giá Giờ vàng của thẻ không được hiện khi chưa biết suất (máy chủ có thể tính giá thường). Cùng khoá truy vấn với `useFlashAllowance` nên không thêm request.
 */
export function useFlashAllowanceKnown(flash: readonly { itemId?: string; variationId: string }[] | undefined, variationIds: readonly string[]): boolean {
  const phase = useAuthPhase();
  const list = flash ?? EMPTY;
  const query = useAllowanceQuery(list, variationIds);
  return phase !== 'authenticated' || allowanceItemIds(list, variationIds).length === 0 || query.isSuccess;
}

/**
 * Trộn số suất Giờ vàng khách còn mua được (`perUserLeft`, đã trừ các đơn trước) vào danh sách Giờ vàng đang chạy, để nút, tổng và ghi chú ghi đúng số máy chủ
 * sẽ tính. Một request cho các suất của `variationIds` (một sản phẩm hoặc một bảng chọn), khoá không chứa số lượng nên đổi số lượng không gọi lại; chỉ khi đã đăng nhập.
 * Chưa về, lỗi hoặc API cũ thì trả đúng `flash` đầu vào (UI như trước: máy chủ vẫn tính đúng và giỏ báo lý do). Cùng hợp đồng với `useFlashAllowance` của Mini.
 */
export function useFlashAllowance<T extends { itemId?: string; variationId: string }>(
  flash: readonly T[] | undefined,
  variationIds: readonly string[],
): (T & { perUserLeft?: number | null })[] {
  const list = flash ?? EMPTY;
  const query = useAllowanceQuery(list, variationIds);
  return useMemo(() => withFlashAllowance(list, query.data), [list, query.data]);
}
