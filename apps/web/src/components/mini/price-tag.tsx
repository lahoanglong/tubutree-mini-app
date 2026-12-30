'use client';

// Nguồn: apps/miniapp/src/components/ui/price-tag.tsx
import type { CSSProperties } from 'react';
import { TILE_COPY } from '@tubutree/app-core/commerce/tile-copy';
import { formatVndShort } from '@/lib/browse-text';
import { useShowStrikePrice } from '@/lib/use-show-strike-price';

const POINTS_FORMAT = new Intl.NumberFormat('vi-VN');
// Giá thiếu hiện "—", không phải "0đ" (0đ nghĩa là miễn phí); khớp formatVnd của Mini App.
const MISSING_AMOUNT = '—';
const toAmount = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const formatVnd = (v: number | null | undefined): string => {
  const n = toAmount(v);
  return n === null ? MISSING_AMOUNT : `${POINTS_FORMAT.format(n)}đ`;
};

const SIZE_VARIANT = { sm: 'price-sm', md: 'price-md', lg: 'price-lg', xl: 'price-xl', tile: 'price-tile' } as const;

// Phần chữ đứng trước số trong mẫu chữ đọc ("Giá {price}" → "Giá "): số hiển thị nằm ở phần tử riêng nên chỉ cần phần dẫn.
const lead = (template: string) => template.replace('{price}', '');
const SPOKEN_PRICE = lead(TILE_COPY['price.spoken']);
const SPOKEN_FLASH = lead(TILE_COPY['price.flashSpoken']);
const SPOKEN_COMPARE = lead(TILE_COPY['price.compareSpoken']);

export interface PriceTagProps {
  value: number | null | undefined;
  compareAt?: number | null;
  flash?: { price: number } | null;
  /** `compareAt` là chênh giá bán thường trực (giá niêm yết → giá đang bán): việc hiện hay ẩn theo `useShowStrikePrice` để chỉ có một nơi quyết định. Không đặt = giá tham chiếu (combo, gói mua kèm, phí ship...) luôn hiện. */
  standing?: boolean;
  size?: keyof typeof SIZE_VARIANT;
  /** `deal`: giá đang giảm (Giờ vàng hoặc giá sale) màu cam đậm; `flash` tự là `deal`. */
  tone?: 'default' | 'deal' | 'inverse';
  /** `stack`: giá gạch xuống dòng dưới (thẻ hẹp 128/148px). */
  layout?: 'inline' | 'stack';
  style?: CSSProperties;
  'data-testid'?: string;
}

/** Giá — thay 60 kiểu trình bày / 134 lần render rải rác (audit A4-10). Giá giờ vàng LUÔN thắng
 * khi có (đúng quy tắc flash > sale > base BE đã dùng ở giỏ hàng — không tự tính lại ở đây).
 * Trình đọc màn hình không đọc gạch ngang, nên chữ đọc "Giá …, giá gốc …" nằm trong phần tử ẩn (a11y A1). */
export function PriceTag({ value, compareAt, flash, standing = false, size = 'md', tone = 'default', layout = 'inline', style, ...rest }: PriceTagProps) {
  const displayValue = flash ? flash.price : value;
  const shown = toAmount(displayValue);
  const strikeAllowed = useShowStrikePrice();
  // Chỉ giá gạch thường trực theo quy tắc chung; Giờ vàng (đợt có thời hạn) và giá tham chiếu không phụ thuộc quy tắc đó.
  const showCompare = typeof compareAt === 'number' && shown !== null && compareAt > shown && (Boolean(flash) || !standing || strikeAllowed);
  const variant = SIZE_VARIANT[size];
  const deal = Boolean(flash) || tone === 'deal';
  const color = tone === 'inverse' ? 'var(--color-text-inverse)' : deal ? 'var(--color-text-price-deal)' : 'var(--color-text-price)';
  const stack = layout === 'stack';
  return (
    <span
      style={{
        display: 'inline-flex',
        // Hàng ngang: giá gạch không vừa thì xuống dòng thứ hai và dòng đó bị cắt nguyên cả khối (chiều cao tối đa bằng dòng giá = cỡ chữ × hệ số dòng: `--type-*-lh` là số không đơn vị nên không đứng một mình làm chiều cao), nên khách thấy giá đủ số hoặc không thấy giá gạch, không bao giờ thấy "1.285.…".
        ...(stack ? { flexDirection: 'column', alignItems: 'flex-start', gap: 0 } : { alignItems: 'baseline', gap: 6, minWidth: 0, flexWrap: 'wrap', overflow: 'hidden', maxHeight: `calc(var(--type-${variant}-size) * var(--type-${variant}-lh))` }),
        ...style,
      }}
      {...rest}
    >
      {shown !== null && <span className="sr-only">{flash ? SPOKEN_FLASH : SPOKEN_PRICE}</span>}
      <span style={{ fontFamily: 'var(--font-ui)', color, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', ...typeStyleFor(variant) }}>
        {formatVnd(displayValue)}
      </span>
      {showCompare && (
        <>
          <span className="sr-only">{SPOKEN_COMPARE}</span>
          <span
            style={{
              color: 'var(--color-text-price-compare)',
              textDecoration: 'line-through',
              // Web bật số thay thế của Inter (cv02-04) cho cả trang; giá gạch có số tabular như giá thật thì rộng bằng nhau ở Mini và web.
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
              // Dòng 16 để căn baseline không làm hàng giá cao quá dòng giá; không cắt chữ giữa số (xem chú thích ở vỏ).
              ...(stack ? { fontSize: 'var(--type-label-size)', lineHeight: '16px' } : { fontSize: 'var(--type-caption-size)', lineHeight: '16px' }),
            }}
          >
            {formatVnd(compareAt)}
          </span>
        </>
      )}
    </span>
  );
}

function typeStyleFor(variant: string): CSSProperties {
  return {
    fontSize: `var(--type-${variant}-size)`,
    lineHeight: `var(--type-${variant}-lh)`,
    fontWeight: `var(--type-${variant}-weight)` as unknown as number,
  };
}

/** `short`: dùng `formatVndShort` (50000 → "50k") cho câu chữ marketing thay vì số đầy đủ. */
export function Money({ amount, short }: { amount: number | null | undefined; short?: boolean }) {
  return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{short && toAmount(amount) !== null ? formatVndShort(amount as number) : formatVnd(amount)}</span>;
}


export function Points({ value }: { value: number | null | undefined }) {
  return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{`${POINTS_FORMAT.format(toAmount(value) ?? 0)} điểm`}</span>;
}
