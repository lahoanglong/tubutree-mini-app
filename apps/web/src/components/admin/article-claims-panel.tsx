'use client';

import { ARTICLE_UNVERIFIED_MARK } from '@tubutree/shared-types';
import { Notice } from './ui';

/** Tên ô theo `field` của câu bị chặn: ô của bài (`ArticleClaimProblem['field']`) và ô của chủ đề (`name`, `intro`). */
const FIELD_NAME: Record<string, string> = {
  title: 'Tiêu đề',
  description: 'Mô tả SEO',
  body: 'Nội dung',
  coverAlt: 'Chữ thay thế ảnh',
  faq: 'Câu hỏi thường gặp',
  byline: 'Tên người viết',
  expert: 'Chuyên gia',
  source: 'Nguồn tham khảo',
  name: 'Tên chủ đề',
  intro: 'Đoạn mở',
  placeName: 'Tên địa điểm',
  area: 'Khu vực',
  kind: 'Loại',
  note: 'Ghi chú',
  openingHours: 'Giờ mở cửa',
};

const SHOWN_MAX = 10;

type Problem = { field: string; sentence: string; reason?: 'unverified' };

function ProblemList({ problems, title, testId }: { problems: readonly Problem[]; title: string; testId: string }) {
  if (problems.length === 0) return null;
  return (
    <Notice tone="danger" role="status">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 list-disc pl-4" data-testid={testId}>
        {problems.slice(0, SHOWN_MAX).map((p, i) => (
          <li key={i}>
            {FIELD_NAME[p.field] ?? p.field}: &quot;{p.sentence}&quot;
          </li>
        ))}
      </ul>
      {problems.length > SHOWN_MAX && <p className="mt-1">Còn {problems.length - SHOWN_MAX} câu nữa.</p>}
    </Notice>
  );
}

/**
 * Vùng báo chữ của bài (và của chủ đề). Đỏ (CHẶN): câu nêu công dụng y tế, chứng nhận, con số hay lời hứa tuyệt đối, và câu còn dấu [CẦN KIỂM]; phải sửa mới lưu hay đăng được.
 * Vàng (CẢNH BÁO): từ dễ gây hiểu lầm ("tự nhiên", "an toàn"...) cho qua nếu người duyệt tích xác nhận từng từ (`warnAck`);
 * nhân viên chỉ xem, quản trị viên tích. `verb` là việc đang chờ: "đăng" (mặc định) hay "lưu" (sửa bài đang đăng, chủ đề).
 */
export function ClaimsPanel({
  block,
  warn,
  acked,
  canAck,
  onToggle,
  verb = 'đăng',
}: {
  block: readonly Problem[];
  warn: readonly string[];
  acked: ReadonlySet<string>;
  canAck: boolean;
  onToggle: (word: string, on: boolean) => void;
  verb?: 'đăng' | 'lưu';
}) {
  if (block.length === 0 && warn.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="article-claims">
      <ProblemList
        problems={block.filter((p) => p.reason !== 'unverified')}
        title={`Chưa ${verb} được. Các câu dưới nêu công dụng y tế, chứng nhận, con số hoặc lời hứa tuyệt đối. Sửa hoặc bỏ câu đó:`}
        testId="article-claims-block"
      />
      <ProblemList
        problems={block.filter((p) => p.reason === 'unverified')}
        title={`Chưa ${verb} được. Các câu dưới chưa có căn cứ. Kiểm lại rồi xoá dấu ${ARTICLE_UNVERIFIED_MARK}, hoặc bỏ câu đó:`}
        testId="article-claims-unverified"
      />
      {warn.length > 0 && (
        <Notice tone="warning" role="status">
          <p className="font-semibold">
            {canAck
              ? `Các từ dưới dễ gây hiểu lầm. Đọc lại câu có từ đó, rồi tích từng từ để xác nhận trước khi ${verb}:`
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
