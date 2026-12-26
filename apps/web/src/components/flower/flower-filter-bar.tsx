import Link from 'next/link';
import { FLOWER_OCCASIONS, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { FLOWER_KINDS, FLOWER_PRICE_BANDS, flowerFilterHref, isFiltered, type FlowerFilter } from '@tubutree/app-core/zone-filters';
import { FLOWER_SUBCATEGORIES } from '@tubutree/app-core/zone-subcategories';
import { flowerHref } from '@/lib/flower-occasions';

/**
 * Bộ lọc khu hoa: loại hoa (bó, giỏ, lan hồ điệp, kệ, thông Noel), dịp tặng và tầm giá. Chỉ là liên kết (máy chủ render, không JS): mỗi lựa chọn là một địa chỉ `?loai=…&dip=…&gia=…`, bấm lại
 * lựa chọn đang chọn thì bỏ lọc. Tất cả nằm trên một hàng: dịp và giá là chip, loại hoa gập trong một nút ghi loại đang chọn.
 * Kiểu dáng `.fz-filters` ở flower-zone.css (màu Editorial Floral).
 */
export function FlowerFilterBar({ base, filter, counts, availableOccasions, occasionPages }: { base: string; /** Dịp có trang riêng: chip dẫn thẳng tới đó thay vì qua một lượt 301. */ occasionPages?: readonly FlowerOccasionKey[]; filter: FlowerFilter; counts?: Readonly<Record<string, number>>; availableOccasions?: readonly FlowerOccasionKey[] }) {
  const toggleKind = (key: FlowerFilter['kind']): FlowerFilter => ({ ...filter, kind: filter.kind === key ? null : key });
  // Loại không có món nào thì ẩn; loại đang chọn luôn hiện để bấm bỏ được. Thiếu số đếm thì chỉ hiện loại đoán được theo tên.
  const kinds = FLOWER_KINDS.filter((k) => (counts ? (counts[k.key] ?? 0) > 0 : FLOWER_SUBCATEGORIES.some((s) => s.key === k.key)) || filter.kind === k.key);
  // Chip dịp chỉ hiện khi dữ liệu có ít nhất một món đang bán gắn thẻ dịp đó (trang đếm, không bật tay); dịp đang chọn luôn hiện để bấm bỏ được. Thiếu danh sách = hiện hết.
  const occasions = FLOWER_OCCASIONS.filter((o) => !availableOccasions || availableOccasions.includes(o.key) || filter.occasion === o.key);

  const toggleOcc = (key: FlowerFilter['occasion']): FlowerFilter => ({ ...filter, occasion: filter.occasion === key ? null : key });
  const toggleBand = (key: string): FlowerFilter => ({ ...filter, band: filter.band === key ? null : key });
  return (
    <section className="fz-filters" aria-label="Lọc hoa" data-testid="flower-filters">
      {kinds.length > 0 && (
        // `key` theo bộ lọc: chọn xong thì khối dựng lại ở trạng thái đóng, không che lưới của trang vừa lọc.
        <details key={flowerFilterHref(base, filter)} className="fz-kinds" data-testid="flower-kinds">
          <summary className={`fz-filter-chip${filter.kind ? ' is-on' : ''}`}>{kinds.find((k) => k.key === filter.kind)?.label ?? 'Loại hoa'}</summary>
          <nav aria-label="Loại hoa">
            <ul>
              {kinds.map((k) => (
                <li key={k.key}>
                  <Link href={flowerHref(toggleKind(k.key), occasionPages)} aria-current={filter.kind === k.key ? 'true' : undefined} className="fz-filter-chip" prefetch={false}>
                    {k.label}{counts?.[k.key] ? ` (${counts[k.key]})` : ''}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </details>
      )}
      <div className="fz-filters-scroll">
        {occasions.length > 0 && (
          <nav aria-label="Dịp tặng">
            <ul>
              {occasions.map((o) => (
                <li key={o.key}>
                  <Link href={flowerHref(toggleOcc(o.key), occasionPages)} aria-current={filter.occasion === o.key ? 'true' : undefined} className="fz-filter-chip" prefetch={false}>
                    {o.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <nav aria-label="Tầm giá">
          <ul>
            {FLOWER_PRICE_BANDS.map((b) => (
              <li key={b.key}>
                <Link href={flowerHref(toggleBand(b.key), occasionPages)} aria-current={filter.band === b.key ? 'true' : undefined} className="fz-filter-chip" prefetch={false}>
                  {b.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      {isFiltered(filter) && (
        <p className="fz-filters-clear">
          <Link href={base} prefetch={false}>Bỏ lọc</Link>
        </p>
      )}
    </section>
  );
}
