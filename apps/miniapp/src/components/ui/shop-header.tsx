import { Fragment, useId, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';
import { CheckCircle2, Sprout } from 'lucide-react';
import { shopStatLine, type ShopStat } from '@tubutree/app-core/commerce/shop-stats';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Heading, Text } from './text';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

export interface ShopHeaderProps {
  /** Tên shop (Fraunces); tối đa 2 dòng. */
  title: string;
  /** Thẻ của tên shop, mặc định `h1`. Đầu xem trước trong trình dựng truyền `h2` vì trang đã có tiêu đề riêng. */
  titleAs?: ElementType;
  /** Thiếu thì bìa phẳng `--color-bg-cover`; ở kiểu `compact` thì không vẽ bìa. */
  coverUrl?: string | null;
  /** Thiếu thì nền chủ đạo + biểu tượng lá, một kiểu cho cả hai app. */
  avatarUrl?: string | null;
  /** Dấu tích ở góc avatar: gian hàng đã được Tubu Tree duyệt. */
  verified?: boolean;
  /** Hàng huy hiệu dưới tên. */
  badges?: ReactNode;
  /** Nút bên phải hàng avatar (Theo dõi của thương hiệu, Chia sẻ của chủ shop). */
  action?: ReactNode;
  /** Lời nhắn của shop / khẩu hiệu thương hiệu: cắt 2 dòng, "Xem thêm" mở hết. */
  note?: string | null;
  /** Đầu shop thấp để món lên trước: bìa chỉ khi có ảnh, avatar cạnh tên, số liệu thành một dòng chữ. */
  compact?: boolean;
  /** Chỉ dùng ở kiểu `compact`: nút ngang hàng tên, lời nhắn trọn bề ngang (thương hiệu: nút Theo dõi rộng, đứng riêng một hàng thì trống nửa trái). */
  actionInNameRow?: boolean;
  /** Chỉ dùng ở kiểu `compact`: số liệu nối vào hàng huy hiệu (`shopStatLine`). */
  stats?: readonly ShopStat[];
}

export const SHOP_COVER_HEIGHT = 120;
export const SHOP_COVER_HEIGHT_COMPACT = 80;
const AVATAR = 56;
/** ~2 dòng ở 375px; ngắn hơn thì không cần nút "Xem thêm". */
const NOTE_FOLD_CHARS = 90;
/** Ở kiểu gọn lời nhắn đứng cạnh nút (còn ~160px): khẩu hiệu tới 60 ký tự hiện đủ, dài hơn thì cắt 3 dòng. */
const NOTE_FOLD_CHARS_COMPACT = 60;

const clamp = (lines: number): CSSProperties => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' });
const CLAMP_2 = clamp(2);

// Ngoặc kép quanh URL + mã hoá ký tự phá chuỗi (", \, xuống dòng) để URL lạ không thoát khỏi url().
const coverImage = (url: string) => `url("${url.replace(/["\\\r\n]/g, encodeURIComponent)}") center/cover`;

function Avatar({ url, verified }: { url?: string | null; verified?: boolean }) {
  return (
    <div style={{ position: 'relative', width: AVATAR, height: AVATAR, flex: '0 0 auto' }}>
      <div
        data-testid="shop-avatar"
        style={{
          width: '100%', height: '100%', borderRadius: '50%', background: 'var(--color-action-primary-bg)',
          border: '3px solid var(--color-bg-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        }}
      >
        {url ? (
          <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={hideBrokenImage} />
        ) : (
          <Sprout size={28} color="var(--color-text-inverse)" aria-hidden="true" />
        )}
      </div>
      {verified && (
        <span style={{ position: 'absolute', right: -4, bottom: -4, background: 'var(--color-bg-surface)', borderRadius: '50%', padding: 2, display: 'flex' }}>
          <CheckCircle2 size={20} color="var(--color-action-primary-bg)" role="img" aria-label="Đã được Tubu Tree duyệt" />
        </span>
      )}
    </div>
  );
}

function Note({ note, foldChars, lines, style }: { note: string; foldChars: number; lines: number; style?: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  const long = note.length > foldChars;
  return (
    <div id={noteId} style={style}>
      <Text data-testid="shop-note" variant="body-sm" tone="secondary" as="p" style={long && !open ? clamp(lines) : undefined}>
        {note}
      </Text>
      {long && (
        <button
          type="button"
          className="tubu-press tubu-hit-44"
          aria-expanded={open}
          aria-controls={noteId}
          onClick={() => setOpen((v) => !v)}
          style={{ border: 'none', background: 'transparent', padding: 0, font: 'inherit', cursor: 'pointer', color: 'var(--color-text-brand)', fontSize: 'var(--type-label-size)', fontWeight: 600 }}
        >
          {open ? fillCopy('shop.noteLess') : fillCopy('shop.noteMore')}
        </button>
      )}
    </div>
  );
}

function CompactHeader({ title, titleAs = 'h1', coverUrl, avatarUrl, verified, badges, action, actionInNameRow, note, stats = [] }: ShopHeaderProps) {
  const line = shopStatLine(stats);
  const heading = (
    <Heading variant="title-lg" as={titleAs} style={{ minWidth: 0, overflowWrap: 'anywhere', ...CLAMP_2 }}>
      {title}
    </Heading>
  );
  const meta = (style?: CSSProperties) =>
    (badges || line.length > 0) && (
      <div data-testid="shop-meta" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 'var(--space-inline-sm)', rowGap: 'var(--p-space-1)', ...style }}>
        {badges}
        {line.length > 0 && (
          <Text variant="caption" tone="secondary" as="span" numeric>
            {line.map((s, i) => (
              <Fragment key={s}>
                {i > 0 && ' · '}
                <span data-testid="shop-stat">{s}</span>
              </Fragment>
            ))}
          </Text>
        )}
      </div>
    );
  return (
    <div style={{ background: 'var(--color-bg-canvas)' }}>
      {coverUrl && <div data-testid="shop-cover" aria-hidden="true" style={{ height: SHOP_COVER_HEIGHT_COMPACT, background: coverImage(coverUrl) }} />}
      {/* Không có bìa thì chừa 56px: nút lùi và nút giỏ nổi cố định ở đầu màn hình sẽ đè lên tên. */}
      <div
        data-testid="shop-header-compact"
        style={{ paddingTop: coverUrl ? 'var(--space-stack-sm)' : 'calc(56px + var(--space-stack-sm))', paddingLeft: 'var(--p-space-5)', paddingRight: 'var(--p-space-5)' }}
      >
        {actionInNameRow ? (
          // Tên giữ bề ngang tự nhiên: còn chỗ thì nút đứng cạnh, tên quá dài thì nút tự xuống hàng.
          <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', alignItems: 'center', columnGap: 'var(--space-inline-md)' }}>
            <div style={{ gridArea: '1 / 1 / span 2' }}>
              <Avatar url={avatarUrl} verified={verified} />
            </div>
            <div data-testid="shop-name-row" style={{ gridArea: '1 / 2', minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 'var(--space-inline-sm)' }}>
              <div style={{ flex: '1 0 auto', maxWidth: '100%' }}>{heading}</div>
              <div data-testid="shop-name-action" style={{ flex: '0 0 auto', marginLeft: 'auto' }}>{action}</div>
            </div>
            {meta({ gridColumn: '2' })}
            {note && <Note note={note} foldChars={NOTE_FOLD_CHARS} lines={2} style={{ gridColumn: '1 / -1', minWidth: 0, marginTop: 'var(--p-space-2)' }} />}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-md)' }}>
            <Avatar url={avatarUrl} verified={verified} />
            <div style={{ flex: '1 1 0', minWidth: 0 }}>
              {heading}
              {meta()}
            </div>
          </div>
        )}
        {!actionInNameRow && (note || action) && (
          // Nút rộng (Theo dõi + Chia sẻ) xuống hàng thay vì ép lời nhắn còn ~160px; một nút biểu tượng vẫn đứng cạnh.
          <div data-testid="shop-note-row" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-inline-md)', marginTop: 'var(--p-space-2)' }}>
            {note && <Note note={note} foldChars={NOTE_FOLD_CHARS_COMPACT} lines={3} style={{ flex: '1 1 60%', minWidth: 0 }} />}
            {action && <div style={{ flex: '0 0 auto', marginLeft: 'auto' }}>{action}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Đầu trang shop dùng chung cho gian hàng CTV và thương hiệu (critique-store 3.1): bìa phẳng, avatar 56px đè mép bìa, tên, huy hiệu,
 * nút hành động ở hàng avatar (không còn thanh dính đáy). Bìa/avatar/dấu tích chỉ trang trí; tên là h1.
 */
export function ShopHeader(props: ShopHeaderProps) {
  if (props.compact) return <CompactHeader {...props} />;
  const { title, titleAs = 'h1', coverUrl, avatarUrl, verified, badges, action, note } = props;
  return (
    <div style={{ background: 'var(--color-bg-canvas)' }}>
      <div data-testid="shop-cover" aria-hidden="true" style={{ height: SHOP_COVER_HEIGHT, background: coverUrl ? coverImage(coverUrl) : 'var(--color-bg-cover)' }} />
      <div style={{ padding: '0 var(--p-space-5)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginTop: -(AVATAR / 2) }}>
          <Avatar url={avatarUrl} verified={verified} />
          {action && <div style={{ flex: '0 0 auto', paddingBottom: 2 }}>{action}</div>}
        </div>
        <Heading variant="title-lg" as={titleAs} style={{ marginTop: 8, minWidth: 0, ...CLAMP_2 }}>
          {title}
        </Heading>
        {badges && <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>{badges}</div>}
        {note && <Note note={note} foldChars={NOTE_FOLD_CHARS} lines={2} style={{ marginTop: 8 }} />}
      </div>
    </div>
  );
}
