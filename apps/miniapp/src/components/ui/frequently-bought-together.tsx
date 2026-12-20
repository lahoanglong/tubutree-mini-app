import { useEffect, useRef } from 'react';
import type { FbtLine, FbtSummary } from '@tubutree/app-core/commerce/frequently-bought';
import { vnd } from '@tubutree/app-core/commerce/money';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { haptic } from '../../utils/haptic';
import { Badge } from './badge';
import { Button } from './button';
import { Checkbox } from './form';
import { PriceTag } from './price-tag';
import { ProductThumb } from './product-thumb';
import { rowKeyboardProps } from './row-keyboard';
import { SectionTitle } from './section-title';
import { Text } from './text';
import '../../css/frequently-bought.css';

export interface FrequentlyBoughtTogetherProps {
  /** Món đang xem đứng đầu rồi các món bổ trợ (`buildFrequentlyBoughtBundle`). */
  lines: readonly FbtLine[];
  /** `FbtLine.key` của các dòng đang tick. */
  picked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Tổng của các dòng đang tick (`frequentlyBoughtSummary`). */
  summary: FbtSummary;
  /** Đang thêm cả bộ vào giỏ. */
  busy?: boolean;
  onAdd: () => void;
  /** Tick lại cả bộ một chạm. Nút "Chọn tất cả" chỉ hiện khi có hàm này và khách đã bỏ tick ít nhất một món. */
  onSelectAll?: () => void;
  /** Câu miễn phí giao của các món đang tick (`frequentlyBoughtFreeship`); trống thì không vẽ dòng. */
  note?: string | null;
  /** Tiêu đề khối khi không phải trang chi tiết (vd kết quả bài hỏi "Chọn đồ sạch cho nhà bạn"); bỏ trống là "Thường được mua cùng". */
  title?: string;
}

function FbtRow({ line, on, onToggle }: { line: FbtLine; on: boolean; onToggle: () => void }) {
  return (
    <div
      role="checkbox"
      aria-checked={on}
      aria-label={fillCopy('fbt.pickSpoken', { name: line.name, price: vnd(line.price) })}
      data-testid="fbt-row"
      data-variation-id={line.variationId}
      {...rowKeyboardProps()}
      className="tubu-press tubu-fbt-row"
      onClick={() => {
        haptic('light');
        onToggle();
      }}
    >
      <Checkbox checked={on} onChange={() => {}} />
      <ProductThumb src={line.thumbnail} alt="" size={48} />
      <div className="tubu-fbt-body">
        {line.isCurrent && (
          <span className="tubu-fbt-tag">
            <Badge tone="brand" size="sm">{fillCopy('fbt.current')}</Badge>
          </span>
        )}
        <Text variant="body-sm" as="span" className="tubu-fbt-name">
          {line.name}
        </Text>
        <PriceTag value={line.price} compareAt={line.compareAt} size="md" tone={line.compareAt && line.compareAt > line.price ? 'deal' : 'default'} />
      </div>
    </div>
  );
}

/**
 * "Gợi ý mua kèm hợp vị" ở trang chi tiết: món đang xem và tối đa 2 món bổ trợ, mỗi dòng tick chọn, một nút "Thêm n món vào giỏ · tổng".
 * Chỉ vẽ: chọn món, giá và tổng là việc của `buildFrequentlyBoughtBundle` / `frequentlyBoughtSummary` ở app-core (dùng chung với web). Không có
 * khuyến mãi riêng của bộ nên dòng "Tiết kiệm" chỉ là phần Giờ vàng và giá bán đã giảm của từng món, và để trống khi không có.
 */
export function FrequentlyBoughtTogether({ lines, picked, onToggle, summary, busy = false, onAdd, onSelectAll, note, title: titleProp }: FrequentlyBoughtTogetherProps) {
  const root = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  const showSelectAll = onSelectAll !== undefined && picked.size < lines.length;
  // Nút tự gỡ khi bộ đã chọn đủ: đưa tiêu điểm sang nút Thêm để bàn phím và trình đọc màn hình không rơi về đầu trang, và nghe luôn số món, tổng mới.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (!showSelectAll) root.current?.querySelector<HTMLElement>('[data-testid="fbt-add"]')?.focus();
  });
  if (lines.length === 0) return null;
  const title = titleProp ?? fillCopy('fbt.title');
  return (
    <section ref={root} aria-label={title} data-testid="fbt" className="tubu-fbt">
      {onSelectAll ? (
        <div className="tubu-fbt-head">
          <SectionTitle block>{title}</SectionTitle>
          {showSelectAll && (
            <button
              type="button"
              data-testid="fbt-select-all"
              aria-label={fillCopy('fbt.selectAllSpoken', { title })}
              className="tubu-press tubu-fbt-select-all"
              onClick={() => {
                haptic('light');
                refocus.current = true;
                onSelectAll();
              }}
            >
              {fillCopy('fbt.selectAll')}
            </button>
          )}
        </div>
      ) : (
        <SectionTitle block>{title}</SectionTitle>
      )}
      <div role="group" aria-label={title} className="tubu-fbt-list">
        {lines.map((l) => (
          <FbtRow key={l.key} line={l} on={picked.has(l.key)} onToggle={() => onToggle(l.key)} />
        ))}
      </div>
      {/* Là vùng đọc để trình đọc màn hình nghe số tiền tiết kiệm khi khách tick hay bỏ tick. */}
      <div data-testid="fbt-save" aria-live="polite" className="tubu-fbt-save">
        {summary.count > 0 && summary.bundleSavings > 0 ? fillCopy('combo.save', { save: vnd(summary.bundleSavings) }) : null}
      </div>
      {note && (
        <p data-testid="fbt-freeship" aria-live="polite" className="tubu-fbt-ship">
          {note}
        </p>
      )}
      <Button
        fullWidth
        data-testid="fbt-add"
        variant="primary"
        loading={busy}
        disabled={summary.count === 0}
        onPress={onAdd}
      >
        {summary.count > 0 ? fillCopy('fbt.add', { n: summary.count, total: vnd(summary.bundleTotal) }) : fillCopy('fbt.pickHint')}
      </Button>
    </section>
  );
}
