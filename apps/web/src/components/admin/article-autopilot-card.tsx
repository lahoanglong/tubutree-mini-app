'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { dowLabel, isoToVnHHMM, shortDayLabel, vnDateKey } from '@/lib/week';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_XS_PRIMARY, BTN_XS_SECONDARY, LoadError, Notice } from '@/components/admin/ui';
import { AUTOPILOT_KEY, fetchAutopilot, type AutopilotItem } from './article-autopilot-api';
import { ARTICLES_KEY, publishArticle, unpublishArticle } from './articles-api';

const slotText = (iso: string): string => {
  const day = vnDateKey(new Date(iso));
  return `${isoToVnHHMM(iso)} ${dowLabel(day)} ${shortDayLabel(day)}`;
};
const usd = (n: number): string => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

/** Bài máy tự soạn đang chờ duyệt, đứng trên lịch đăng. Cờ tắt và không còn bài chờ thì không vẽ gì. */
export function ArticleAutopilotCard({ role, onOpen }: { role: 'ADMIN' | 'STAFF'; onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: AUTOPILOT_KEY, queryFn: fetchAutopilot, staleTime: 0 });
  if (q.isPending) return null;
  if (q.isError) return <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  const { enabled, items, notice, spentUsd, budgetUsd, perWeek } = q.data;
  if (!enabled && items.length === 0) return null;
  return (
    <section aria-label="Bài máy soạn chờ duyệt" className="mb-3 rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{`Bài máy soạn chờ duyệt (${items.length})`}</h2>
        <p className="text-xs text-stone-600">{enabled ? `${perWeek} bài mỗi tuần · AI tháng này ${usd(spentUsd)}/${usd(budgetUsd)} USD` : 'Đang tắt soạn bài mới'}</p>
      </div>
      {notice && (
        <div className="mt-2">
          <Notice tone="warning" role="status">
            {notice}
          </Notice>
        </div>
      )}
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-stone-600">Chưa có bài nào chờ duyệt.</p>
      ) : (
        <ul className="mt-1 divide-y divide-stone-100">
          {items.map((a) => (
            <WaitingRow key={a.id} a={a} canApprove={role === 'ADMIN'} onOpen={() => onOpen(a.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function WaitingRow({ a, canApprove, onOpen }: { a: AutopilotItem; canApprove: boolean; onOpen: () => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const run = useMutation({
    mutationFn: (approve: boolean) => (approve ? publishArticle(a.id, a.warnAck, a.updatedAt, a.slot) : unpublishArticle(a.id)),
    // Cả khi lỗi: bài vừa bị sửa hay giờ gợi ý đã qua thì phải hiện bản mới.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: AUTOPILOT_KEY }), qc.invalidateQueries({ queryKey: ARTICLES_KEY })]),
  });
  const approve = async () => {
    const notes = a.warnings.length > 0 ? `\n\nCần xem trước:\n${a.warnings.map((w) => `• ${w}`).join('\n')}` : '';
    if (await confirm({ title: 'Duyệt bài này?', message: `"${a.title}" tự lên web lúc ${slotText(a.slot)}.${notes}`, confirmLabel: 'Duyệt' })) run.mutate(true);
  };
  const drop = async () => {
    if (await confirm({ title: 'Bỏ bài này?', message: 'Bài về nháp, không lên web. Bạn vẫn mở lại được ở mục Bài viết.', confirmLabel: 'Bỏ bài' })) run.mutate(false);
  };
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        {a.coverImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={a.coverImage} alt="" loading="lazy" onError={hideBrokenImage} className="h-14 w-14 shrink-0 rounded-control object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium text-stone-900">{a.title}</p>
          <p className="mt-0.5 line-clamp-2 break-words text-xs text-stone-600">{a.description}</p>
          <p className="mt-0.5 break-words text-xs text-stone-600">{`Món: ${a.products.join(', ')}`}</p>
        </div>
      </div>
      {a.blocks.map((b) => (
        <p key={b} className="mt-1 break-words text-xs text-danger-fg">
          {b}
        </p>
      ))}
      {canApprove ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className={BTN_XS_PRIMARY} disabled={run.isPending || a.blocks.length > 0} aria-label={`Duyệt bài ${a.title}`} onClick={() => void approve()}>
            {run.isPending ? 'Đang lưu…' : 'Duyệt'}
          </button>
          <button type="button" className={BTN_XS_SECONDARY} disabled={run.isPending} aria-label={`Đọc bài ${a.title}`} onClick={onOpen}>
            Đọc và sửa
          </button>
          <button type="button" className={BTN_XS_SECONDARY} disabled={run.isPending} aria-label={`Bỏ bài ${a.title}`} onClick={() => void drop()}>
            Bỏ
          </button>
          {a.blocks.length === 0 && <span className="text-xs text-stone-600">{`Lên web ${slotText(a.slot)}`}</span>}
        </div>
      ) : (
        <button type="button" className={`${BTN_XS_SECONDARY} mt-2`} aria-label={`Đọc bài ${a.title}`} onClick={onOpen}>
          Đọc và sửa
        </button>
      )}
      {run.isError && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          {actionErrorText(run.error)}
        </p>
      )}
      {dialog}
    </li>
  );
}
