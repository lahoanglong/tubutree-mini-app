import { useState, type CSSProperties } from 'react';
import { SOLD_WHERE } from '@tubutree/app-core/commerce/meta-copy';
import { Text } from './ui/text';

/** Chạm vào "Đã bán" thì nói số này gộp từ đâu; chạm lại thì gọn. */
export function SoldText({ text, style }: { text: string; style?: CSSProperties }) {
  const [open, setOpen] = useState(false);
  return (
    <Text
      as="button"
      className="tubu-hit-44"
      variant="caption"
      tone="tertiary"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      style={{ background: 'none', border: 0, padding: 0, textAlign: 'right', whiteSpace: open ? 'normal' : 'nowrap', ...style }}
    >
      {open ? `${text} ${SOLD_WHERE}` : text}
    </Text>
  );
}
