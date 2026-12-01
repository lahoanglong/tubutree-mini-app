'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postDailyCheckIn, type CheckInStatusResponse } from '@tubutree/app-core/api/loyalty';
import { checkInSuccessText } from '@tubutree/app-core/daily-check-in-copy';
import { checkInView } from '@tubutree/app-core/loyalty-copy';
import { checkInQuery, loyaltyQuery, pointsTxnQuery } from '@tubutree/app-core/queries/loyalty';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from './error-text';
import { serverRejectedState } from './server-rejected-state';
import { settleWithin } from './settle-within';

const errText = loadErrorText;

/**
 * Điểm danh dùng chung cho Trang chủ, Ưu đãi và trang Điểm Xanh: cùng khoá ['loyalty-checkin'], cùng POST /me/daily-check-in
 * (một lần bấm cộng cả Điểm Xanh và giọt nước Vườn Xanh). Web không có snackbar nên kết quả trả ở `message` để thẻ tự
 * in một dòng `role="status"`.
 */
export function useCheckIn(enabled: boolean) {
  const qc = useQueryClient();
  const statusQ = useQuery({ ...checkInQuery(coreHttp), enabled, staleTime: 60_000 });
  // Khoá đồng bộ chống chạm đúp: `isPending` chỉ có hiệu lực sau lần render kế; backend đã unique theo ngày.
  const busy = useRef(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const mut = useMutation({
    mutationFn: () => postDailyCheckIn(coreHttp),
    onSuccess: (res) => {
      // Thiếu một phần cũng báo kiểu lỗi, giống Vườn Xanh: khách phải thấy là cần bấm lại.
      setMessage({ text: checkInSuccessText(res), error: res.pending.length > 0 });
      if (res.pending.length === 0) {
        qc.setQueryData<CheckInStatusResponse>(checkInQuery(coreHttp).queryKey, (old) => (old ? { ...old, checkedInToday: true } : old));
      }
      // Trả lời hứa tải lại: TanStack Query đợi nó trước `onSettled`, nên khoá `busy` còn giữ tới khi trạng thái điểm danh và số dư mới về
      // (nhả sớm hơn thì nút còn "Điểm danh" theo số cũ và bấm được lần hai, nhất là sau lần chỉ nhận một phần). Có hạn 4 giây: mạng chậm không giữ nút lâu hơn lệnh đã xong.
      return settleWithin(
        Promise.all([
          qc.invalidateQueries({ queryKey: loyaltyQuery(coreHttp).queryKey }),
          qc.invalidateQueries({ queryKey: ['game'] }),
          qc.invalidateQueries({ queryKey: checkInQuery(coreHttp).queryKey }),
          qc.invalidateQueries({ queryKey: pointsTxnQuery(coreHttp).queryKey }),
        ]),
      );
    },
    // Máy chủ từ chối vì trạng thái đã đổi ("đã điểm danh rồi" ở máy khác): tải lại để thẻ theo số thật, khoá giữ tới lúc đó (tối đa 4 giây).
    // Mất mạng, 401/403 và 5xx không nói gì về trạng thái thật: không tải lại, nhả khoá ngay.
    onError: (e) => {
      setMessage({ text: errText(e), error: true });
      return serverRejectedState(e) ? settleWithin(qc.invalidateQueries({ queryKey: checkInQuery(coreHttp).queryKey })) : undefined;
    },
    onSettled: () => {
      busy.current = false;
    },
  });
  // `onDone(true)` khi đã nhận đủ phần hôm nay (thẻ cây thông Noel mở hộp quà theo kết quả này, không đoán qua `pending`).
  // `opened` = lần gọi này mới nhận quà (không phải `alreadyDone` vì đã nhận từ trước ở máy hay trang khác): sự kiện `gift_open` chỉ ghi khi true.
  const checkIn = (onDone?: (ok: boolean, opened: boolean) => void) => {
    if (busy.current) return;
    busy.current = true;
    setMessage(null);
    mut.mutate(undefined, onDone && { onSuccess: (res) => onDone(res.pending.length === 0, !res.alreadyDone), onError: () => onDone(false, false) });
  };
  const view = statusQ.data ? checkInView(statusQ.data) : null;
  return { status: statusQ.data, statusQ, view, pending: mut.isPending, checkIn, message };
}
