'use client';

import type { ArticleQualityIssue, ArticleQualityReport } from '@tubutree/shared-types';
import { Notice } from './ui';

const Items = ({ items }: { items: readonly ArticleQualityIssue[] }) => (
  <ul className="mt-1 list-disc pl-4">
    {items.map((i) => (
      <li key={i.code}>{i.message}</li>
    ))}
  </ul>
);

/**
 * Báo cáo chất lượng ngay dưới khối báo chữ. Đỏ: phải sửa mới đăng được. Vàng: quản trị viên tích từng mục, mã của mục đi chung `warnAck` với từ cảnh báo.
 * Bài đang đăng (`live`) chỉ xem: cổng không chặn sửa.
 */
export function ArticleQualityPanel({
  report,
  failed,
  acked,
  canAck,
  live,
  onToggle,
  onRetry,
}: {
  report: ArticleQualityReport | undefined;
  failed: boolean;
  acked: ReadonlySet<string>;
  canAck: boolean;
  live: boolean;
  onToggle: (code: string, on: boolean) => void;
  onRetry: () => void;
}) {
  if (!report) {
    return (
      <p data-testid="article-quality" className="text-xs text-stone-600">
        {failed ? 'Chưa kiểm được chất lượng bài. Máy chủ sẽ kiểm lại khi đăng. ' : 'Đang kiểm chất lượng bài…'}
        {failed && (
          <button type="button" onClick={onRetry} className="min-h-[44px] font-semibold underline sm:min-h-[32px]">
            Kiểm lại
          </button>
        )}
      </p>
    );
  }
  const { block, warn, stats } = report;
  return (
    <div className="flex flex-col gap-2" data-testid="article-quality">
      <p className="text-xs text-stone-600">
        Chất lượng bài: {stats.words} chữ · {stats.sources} nguồn · {stats.internalLinks} liên kết · {stats.images} ảnh · giống bài khác nhiều nhất {Math.round(stats.similarity * 100)}%
      </p>
      {live && block.length + warn.length > 0 && (
        <Notice tone="info" role="status">
          <p className="font-semibold">Bài đang đăng vẫn lưu được. Nên bổ sung:</p>
          <Items items={[...block, ...warn]} />
        </Notice>
      )}
      {!live && block.length > 0 && (
        <Notice tone="danger" role="status">
          <p className="font-semibold">Chưa đăng được. Sửa các mục sau:</p>
          <Items items={block} />
        </Notice>
      )}
      {!live && warn.length > 0 && (
        <Notice tone="warning" role="status">
          <p className="font-semibold">{canAck ? 'Nên sửa. Nếu vẫn đăng, tích từng mục để xác nhận:' : 'Nên sửa trước khi gửi duyệt:'}</p>
          {canAck ? (
            <ul className="mt-1 flex flex-col">
              {warn.map((w) => (
                <li key={w.code}>
                  <label className="inline-flex min-h-[44px] items-center gap-2 sm:min-h-[32px]">
                    <input type="checkbox" checked={acked.has(w.code)} onChange={(e) => onToggle(w.code, e.target.checked)} />
                    <span>{w.message}</span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <Items items={warn} />
          )}
        </Notice>
      )}
    </div>
  );
}
