'use client';

import type { CheckSource, CheckState, CompletenessRow, StoryCompleteness } from '@tubutree/app-core/commerce/story-completeness';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import type { Tone } from '@/lib/recycling';
import { Notice, ToneBadge } from './ui';

const STATE_TEXT: Record<CheckState, string> = { ok: 'Đủ', missing: 'Thiếu' };
const STATE_TONE: Record<CheckState, Tone> = { ok: 'success', missing: 'danger' };
const SOURCE_TEXT: Record<CheckSource, string> = { auto: 'Bản mẫu', custom: 'Đã chỉnh tay' };

/**
 * Trạng thái xuất bản của cấu hình đang soạn: đang bật công khai, đã bật mà thiếu phần nên khách chưa thấy, bản nháp chờ duyệt (đã có cấu hình nhưng tắt),
 * đang hiện bản mẫu (chưa lưu cấu hình riêng nhưng khách vẫn thấy), hoặc không có gì để khách thấy.
 */
export type StoryPublication = 'live' | 'incomplete' | 'draft' | 'runtime' | 'none';

/** `complete`: cấu hình đang soạn đủ 5 phần. `fallback`: bản mẫu trang khách dùng khi chưa có cấu hình riêng, đúng như `resolveStoryConfig` với `storyConfig: null`. */
export function storyPublication(
  config: Pick<ProductStoryConfig, 'enabled'> | null | undefined,
  complete: boolean,
  fallback?: Pick<ProductStoryConfig, 'enabled'> | null,
): StoryPublication {
  if (config === null || config === undefined) return fallback?.enabled ? 'runtime' : 'none';
  if (!config.enabled) return 'draft';
  return complete ? 'live' : 'incomplete';
}

const PUBLICATION: Record<StoryPublication, { tone: Tone; label: string; note: string }> = {
  live: { tone: 'success', label: 'Đang bật công khai', note: 'Theo cấu hình đang soạn: khách đang thấy câu chuyện này trên trang sản phẩm sau khi bấm Lưu sản phẩm.' },
  incomplete: { tone: 'danger', label: 'Đã bật nhưng chưa hiện', note: 'Câu chuyện còn thiếu phần nên khách chưa thấy khối này. Bổ sung đủ 5 phần rồi Lưu.' },
  draft: { tone: 'warning', label: 'Bản nháp chờ duyệt', note: 'Theo cấu hình đang soạn: bản nháp, chưa hiển thị cho khách sau khi bấm Lưu sản phẩm. Xem thử, đối chiếu chữ với bao bì, rồi bật ô "Bật câu chuyện sản phẩm" và Lưu để công bố.' },
  runtime: { tone: 'info', label: 'Đang hiện bản mẫu', note: 'Chưa lưu cấu hình riêng: khách đang thấy bản mẫu của sản phẩm này. Lưu cấu hình riêng (bật hoặc tắt) sẽ thay bản đó; tắt rồi Lưu là ẩn câu chuyện khỏi khách.' },
  none: { tone: 'neutral', label: 'Chưa có câu chuyện', note: 'Chưa lưu cấu hình riêng và chưa có bản mẫu: khách chưa thấy câu chuyện nào cho sản phẩm này.' },
};

function Row({ row }: { row: CompletenessRow }) {
  return (
    <li data-testid="story-check-row" data-key={row.part} data-state={row.state} data-source={row.source} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-xs text-stone-800">
      <ToneBadge tone={STATE_TONE[row.state]}>{STATE_TEXT[row.state]}</ToneBadge>
      <span className="font-medium text-stone-900">{row.label}</span>
      <ToneBadge tone={row.source === 'auto' ? 'info' : 'neutral'}>{SOURCE_TEXT[row.source]}</ToneBadge>
      <span className="min-w-0 basis-full break-words tabular-nums text-stone-600 sm:basis-auto">{row.note}</span>
    </li>
  );
}

/** Kiểm trước khi xuất bản: phần nào đủ câu và ảnh, phần nào còn thiếu. Chỉ báo, không chặn nút Lưu; khách chỉ thấy khối khi đủ cả 5 phần. */
export function StoryCompletenessPanel({ result, publication }: { result: StoryCompleteness; publication: StoryPublication }) {
  const pub = PUBLICATION[publication];
  const ready = result.verdict === 'ready';
  return (
    <section data-testid="story-completeness" data-verdict={result.verdict} aria-label="Kiểm tra độ hoàn thiện câu chuyện" className="space-y-2 rounded-card border border-stone-200 p-3">
      <div className="text-sm font-medium text-stone-900">Kiểm tra độ hoàn thiện</div>
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="story-status" data-status={publication}>
          <ToneBadge tone={pub.tone}>{pub.label}</ToneBadge>
        </span>
        <span data-testid="story-status-note" className="min-w-0 basis-full break-words text-xs text-stone-700 sm:basis-auto">
          {pub.note}
        </span>
      </div>
      <Notice tone={ready ? 'success' : 'danger'} role="status">
        <span data-testid="story-completeness-verdict">{ready ? 'Đủ 5 phần, mỗi phần có câu và ảnh.' : `Còn ${result.missing} phần thiếu: khách không thấy khối này cho tới khi đủ 5 phần.`}</span>
      </Notice>
      <ul className="divide-y divide-stone-100">
        {result.rows.map((r) => (
          <Row key={r.part} row={r} />
        ))}
      </ul>
    </section>
  );
}
