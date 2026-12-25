import Link from 'next/link';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/**
 * Dãy số trang của hai khu (đặt trong thanh phân trang). Đủ mọi số, không rút gọn bằng "…": chỉ có "Trang sau" thì món ở trang cuối cách trang gốc
 * hơn 20 lượt đi, máy tìm kiếm ít khi lần tới. Điện thoại ẩn bằng CSS (thanh trước/sau đã đủ cho khách), liên kết vẫn có trong HTML.
 */
export function ZonePageNumbers({ page, pages, hrefFor }: { page: number; pages: number; hrefFor: (n: number) => string }) {
  return (
    <ol className="m-0 hidden w-full list-none flex-wrap justify-center gap-1 p-0 lg:flex">
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <li key={n}>
          <Link
            href={hrefFor(n)}
            prefetch={false}
            aria-label={fillWebCopy('browse.pageN', { n })}
            aria-current={n === page ? 'page' : undefined}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-control ${n === page ? 'border border-current font-bold' : ''}`}
          >
            {n}
          </Link>
        </li>
      ))}
    </ol>
  );
}
