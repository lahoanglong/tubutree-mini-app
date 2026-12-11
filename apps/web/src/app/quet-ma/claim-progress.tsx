import { Check } from 'lucide-react';

/** Câu bước 2: số ngày giữ lấy từ cấu hình công khai (`loyalty.externalPendingDays`); API cũ chưa gửi thì không hứa con số. */
export function claimProgressSteps(pendingDays: number | null | undefined): readonly [string, string, string] {
  const days = typeof pendingDays === 'number' && Number.isInteger(pendingDays) && pendingDays > 0 ? pendingDays : null;
  return ['Gửi mã', days ? `Chờ giao + giữ ${days} ngày` : 'Chờ giao + đối soát', 'Cộng Điểm Xanh'];
}

/**
 * Tiến trình 3 bước của một yêu cầu tích điểm đơn sàn, hiện trong thẻ kết quả sau khi gửi mã: bước 1 xong, bước 2 đang chờ (`aria-current`).
 * Chỉ chữ, không nút: không thêm vùng chạm nào vào màn quét.
 */
export function ClaimProgress({ pendingDays }: { pendingDays: number | null | undefined }) {
  const steps = claimProgressSteps(pendingDays);
  return (
    <ol data-testid="claim-progress" aria-label="Tiến trình tích điểm" className="mt-3 grid grid-cols-3 gap-1.5 text-caption">
      {steps.map((label, i) => {
        const done = i === 0;
        const current = i === 1;
        return (
          <li key={label} aria-current={current ? 'step' : undefined} className="flex min-w-0 flex-col items-center gap-1 text-center">
            <span
              aria-hidden="true"
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                done ? 'bg-forest-600 text-stone-0' : current ? 'border-2 border-forest-600 bg-stone-0 text-forest-700' : 'border border-stone-300 bg-stone-0 text-stone-500'
              }`}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
            </span>
            <span className={`break-words leading-tight ${current ? 'font-semibold text-stone-900' : done ? 'text-stone-700' : 'text-stone-600'}`}>
              {done ? <span className="sr-only">Đã xong: </span> : null}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
