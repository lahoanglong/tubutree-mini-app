'use client';

import type { ArticleClaimProblem } from '@tubutree/shared-types';
import { Notice } from './ui';

const FIELD_NAME: Record<ArticleClaimProblem['field'], string> = {
  title: 'Tiêu đề',
  description: 'Mô tả SEO',
  body: 'Nội dung',
  coverAlt: 'Chữ thay thế ảnh',
  faq: 'Câu hỏi thường gặp',
};

const SHOWN_MAX = 10;

/**
 * Vùng báo chữ của bài. Đỏ (CHẶN): câu nêu công dụng y tế, chứng nhận, con số hay lời hứa tuyệt đối, phải sửa mới đăng được.
 * Vàng (CẢNH BÁO): từ dễ gây hiểu lầm ("tự nhiên", "an toàn"...) cho đăng nếu người duyệt tích xác nhận từng từ (`warnAck`);
 * nhân viên chỉ xem, quản trị viên tích.
 */
export function ClaimsPanel({
  block,
  warn,
  acked,
  canAck,
  onToggle,
}: {
  block: readonly ArticleClaimProblem[];
  warn: readonly string[];
  acked: ReadonlySet<string>;
  canAck: boolean;
  onToggle: (word: string, on: boolean) => void;
}) {
  if (block.length === 0 && warn.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="article-claims">
      {block.length > 0 && (
        <Notice tone="danger" role="status">
          <p className="font-semibold">Chưa đăng được. Các câu dưới nêu công dụng y tế, chứng nhận, con số hoặc lời hứa tuyệt đối. Sửa hoặc bỏ câu đó:</p>
          <ul className="mt-1 list-disc pl-4" data-testid="article-claims-block">
            {block.slice(0, SHOWN_MAX).map((p, i) => (
              <li key={i}>
                {FIELD_NAME[p.field]}: &quot;{p.sentence}&quot;
              </li>
            ))}
          </ul>
          {block.length > SHOWN_MAX && <p className="mt-1">Còn {block.length - SHOWN_MAX} câu nữa.</p>}
        </Notice>
      )}
      {warn.length > 0 && (
        <Notice tone="warning" role="status">
          <p className="font-semibold">
            {canAck
              ? 'Các từ dưới dễ gây hiểu lầm. Đọc lại câu có từ đó, rồi tích từng từ để xác nhận trước khi đăng:'
              : 'Các từ dưới dễ gây hiểu lầm. Quản trị viên sẽ đọc lại và xác nhận khi duyệt:'}
          </p>
          <ul className="mt-1 flex flex-col" data-testid="article-claims-warn">
            {warn.map((w) => (
              <li key={w}>
                {canAck ? (
                  <label className="inline-flex min-h-[44px] items-center gap-2 sm:min-h-[32px]">
                    <input type="checkbox" checked={acked.has(w.trim().toLowerCase())} onChange={(e) => onToggle(w, e.target.checked)} />
                    <span>
                      Đã xem lại từ &quot;{w}&quot;
                    </span>
                  </label>
                ) : (
                  <span className="list-item ml-4 list-disc">&quot;{w}&quot;</span>
                )}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}
