'use client';

import { useMutation } from '@tanstack/react-query';
import { runFoodSync, type FoodSyncReport } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { useConfirm } from './confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, DlRow, Notice } from './ui';

/** Kết quả một câu: "Xem thử: sẽ tạo 3, sửa 12, ẩn 1" / "Đã ghi: …". */
export function foodSyncSummary(r: FoodSyncReport): string {
  const n = r.mode === 'apply' ? r.written : { created: r.planned.create, updated: r.planned.update, deactivated: r.planned.deactivate };
  return `${r.mode === 'apply' ? 'Đã ghi' : 'Xem thử, chưa ghi gì'}: ${r.mode === 'apply' ? 'tạo' : 'sẽ tạo'} ${n.created}, ${r.mode === 'apply' ? 'sửa' : 'sẽ sửa'} ${n.updated}, ${r.mode === 'apply' ? 'ẩn' : 'sẽ ẩn'} ${n.deactivated}.`;
}

/**
 * Đồng bộ thực đơn Chợ Deli vào khu thực phẩm (cờ food.sync.enabled; chạy tự động 19:40 mỗi ngày khi bật thêm cờ food.sync.schedule_enabled). Nút "Xem thử" không ghi gì; "Chạy đồng bộ" ghi thật
 * và chỉ chạy khi cờ đang bật. Món mới luôn vào trạng thái chờ duyệt, khách chưa thấy.
 */
export function FoodSyncCard() {
  const { confirm, dialog } = useConfirm();
  const run = useMutation({ mutationFn: (apply: boolean) => runFoodSync(apply) });
  const r = run.data;
  const go = async (apply: boolean) => {
    if (apply && !(await confirm({ title: 'Chạy đồng bộ thực đơn Chợ Deli?', message: 'Giá và ảnh món đã duyệt được cập nhật ngay theo Chợ Deli. Món không còn trong thực đơn Chợ Deli sẽ bị ẩn khỏi khu thực phẩm. Món mới vào danh sách chờ duyệt.', confirmLabel: 'Chạy đồng bộ' }))) return;
    run.mutate(apply);
  };
  return (
    <section aria-labelledby="food-sync-title" data-food-sync className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <h2 id="food-sync-title" className="font-display text-sm font-semibold text-stone-900">Đồng bộ thực đơn Chợ Deli</h2>
      <p className="mt-0.5 text-xs text-stone-600">Khu thực phẩm lấy món, ảnh và giá từ Chợ Deli. Tự chạy lúc 19:40 mỗi ngày khi cả hai cờ đồng bộ (ghi và lịch tự chạy) đang bật.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={run.isPending} aria-busy={run.isPending} onClick={() => void go(false)} className={BTN_SECONDARY}>
          Xem thử
        </button>
        <button type="button" disabled={run.isPending} aria-busy={run.isPending} onClick={() => void go(true)} className={BTN_PRIMARY}>
          Chạy đồng bộ
        </button>
      </div>
      {run.isError && <div className="mt-3"><Notice tone="danger" role="alert">{actionErrorText(run.error)}</Notice></div>}
      {r && (
        <div role="status" className="mt-3 space-y-1.5 text-sm text-stone-800">
          <p data-food-sync-result>{foodSyncSummary(r)}</p>
          <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            <DlRow label="Dòng bị từ chối">{r.planned.reject}</DlRow>
            <DlRow label="Món thiếu ảnh">{r.planned.missingImage}</DlRow>
            <DlRow label="Tên đã duyệt khác Chợ Deli">{r.planned.nameChangePending}</DlRow>
          </dl>
          {r.haltedReason && <p className="text-xs text-warning-fg">Chưa ẩn món nào vì: {r.haltedReason}. Kiểm tra thực đơn Chợ Deli rồi chạy lại.</p>}
        </div>
      )}
      {dialog}
    </section>
  );
}
