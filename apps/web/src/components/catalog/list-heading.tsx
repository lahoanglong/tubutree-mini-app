import { browseText } from '@/lib/browse-text';
import { Heading, Text } from '@/components/mini/text';

export interface ListHeadingProps {
  /** Tên danh mục/phân khúc đang xem; null khi đang tìm kiếm (từ khoá đã nằm trong ô tìm). */
  title: string | null;
  /** Thiếu số (lần tải đầu lỗi) thì không in "0 sản phẩm": khách sẽ hiểu nhầm cửa hàng hết hàng. */
  count: number | undefined;
  isLoading: boolean;
  /** Thẻ thương hiệu ngay dưới đã nói tên và số món: hàng này chỉ còn cho trình đọc màn hình. */
  quiet?: boolean;
}

/**
 * Một tiêu đề + số kết quả cho cả danh sách, cùng MỘT hàng (như Mini App): tên bên trái cắt một dòng, số bên phải. Không có tên
 * (đang tìm) thì chỉ còn số. Số kết quả là vùng `aria-live="polite"`: lúc đang tải chỉ có khoảng trắng không-ngắt (giữ chiều cao một
 * dòng, không phát gì), khi có số mới trình đọc màn hình đọc đúng một lần. Cỡ chữ của `p` đặt theo token body-sm vì chữ nền web 16px,
 * Mini 15px: không đặt thì hàng cao hơn Mini 1,5px.
 */
export function ListHeading({ title, count, isLoading, quiet }: ListHeadingProps) {
  return (
    <div
      data-quiet={quiet || undefined}
      className={quiet ? 'sr-only' : undefined}
      style={quiet ? undefined : { padding: '4px 0', minHeight: 28, boxSizing: 'border-box', display: 'flex', alignItems: 'baseline', gap: 8 }}
    >
      {title && (
        // Từ md tên đã là h1 của trang (ListingLayout): chỉ giữ ở điện thoại, nơi Mini App không có tiêu đề trang.
        <Heading variant="title-sm" as="h2" className="md:hidden" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </Heading>
      )}
      <p
        aria-live="polite"
        aria-atomic="true"
        data-testid="result-count"
        className="md:!ml-0"
        style={{ margin: 0, flex: '0 0 auto', whiteSpace: 'nowrap', marginLeft: title ? 'auto' : 0, fontSize: 'var(--type-body-sm-size)', lineHeight: 'var(--type-body-sm-lh)' }}
      >
        <Text variant="body-sm" tone="secondary" numeric>
          {isLoading || count === undefined ? ' ' : browseText.resultCount(count)}
        </Text>
      </p>
    </div>
  );
}
