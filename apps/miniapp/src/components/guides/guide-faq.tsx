import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ArticleFaq } from '@tubutree/app-core/api/articles';
import { haptic } from '../../utils/haptic';
import { Icon } from '../ui/icon';
import { Text } from '../ui/text';
import '../../css/guides.css';

/** Câu hỏi thường gặp cuối bài: mở một câu tại một thời điểm. Câu trả lời là chữ thường (không HTML, không link). */
export function GuideFaq({ items, idPrefix = 'guide-faq' }: { items: readonly ArticleFaq[]; idPrefix?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <ul className="tubu-guide-faq">
      {items.map((item, i) => {
        const expanded = open === i;
        return (
          <li key={`${i}-${item.q}`}>
            <button
              type="button"
              className="tubu-guide-faq__q tubu-press"
              aria-expanded={expanded}
              aria-controls={`${idPrefix}-${i}`}
              onClick={() => {
                haptic('light');
                setOpen(expanded ? null : i);
              }}
            >
              <Text variant="body-sm" as="span" style={{ flex: 1, fontWeight: 600 }}>
                {item.q}
              </Text>
              <Icon icon={ChevronDown} size="sm" tone="muted" style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform var(--motion-enter)', flexShrink: 0 }} />
            </button>
            {expanded && (
              <p id={`${idPrefix}-${i}`} className="tubu-guide-faq__a">
                <Text variant="body-sm" tone="secondary" as="span">
                  {item.a}
                </Text>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
