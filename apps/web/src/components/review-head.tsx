'use client';

import { useState, type ReactNode } from 'react';
import type { ReviewSourceBadge } from '@tubutree/app-core/commerce/review-filter';

/**
 * Đầu một đánh giá, hai dòng: tên và các thẻ; sao và ngày. Tên dài thì cắt bằng dấu ba chấm, thẻ không xuống dòng. Bản Mini:
 * `apps/miniapp/src/components/review-head.tsx`. `badges` là thẻ "Đã mua", "Của bạn"; `source` là sàn nơi đánh giá được viết.
 */
export function ReviewHead(p: { avatar?: ReactNode; author: string; stars: ReactNode; date: string; source: ReviewSourceBadge | null; badges?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tubu-review-head">
      {p.avatar}
      <div className="tubu-review-head-body">
        <div className="tubu-review-head-row">
          <span className="tubu-review-head-name">{p.author}</span>
          {p.source && <ReviewSourceTag source={p.source} open={open} onToggle={() => setOpen((v) => !v)} />}
          {p.badges}
        </div>
        <div className="tubu-review-head-meta">
          {p.stars}
          <span>{p.date}</span>
        </div>
        {p.source && open && (
          <p data-testid="review-source-detail" className="tubu-review-source-detail">
            {p.source.detail}
          </p>
        )}
      </div>
    </div>
  );
}

/** Thẻ nhỏ tên sàn; tên gian hàng ở `title` (rê chuột), ở nhãn cho máy đọc, và hiện ra khi bấm. */
export function ReviewSourceTag({ source, open, onToggle }: { source: ReviewSourceBadge; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" data-testid="review-source-badge" className="tubu-review-source-badge" title={source.detail} aria-label={source.detail} aria-expanded={open} onClick={onToggle}>
      {source.label}
    </button>
  );
}
