import { ZoneDeliveryNotes } from '@/components/zone/zone-delivery-notes';
import Link from 'next/link';
import { FlowerThumb } from './flower-thumb';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { FLOWER_BADGE_TEXT, FLOWER_DELIVERY_WINDOW, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { FlowerPartnerBadge } from '@/components/flower/flower-partner-badge';
import { cardMetaLine } from '@tubutree/app-core/commerce/card-meta';
import { formatVnd } from '@/lib/format-vnd';
import { ZoneSearch } from '@/components/zone/zone-search';
import { FlowerOrderFields } from '@/components/flower/flower-order-fields';
import { FlowerConcierge } from '@/components/flower/flower-concierge';
import { ZoneSwitcher } from '@/components/zones/zone-switcher';
import type { ZoneTab } from '@tubutree/app-core/zone-switcher';
import { FlowerFilterBar } from '@/components/flower/flower-filter-bar';
import { flowerFilterHref, flowerFilterLabel, isFiltered, type FlowerFilter } from '@tubutree/app-core/zone-filters';

/** Cành lá nét mảnh trang trí; không mang thông tin nên ẩn khỏi trình đọc màn hình. */
function Sprig() {
  return (
    <svg className="fz-sprig" aria-hidden viewBox="0 0 160 240" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
      <path d="M80 238C78 180 84 120 100 20" />
      {[40, 70, 100, 130, 160, 190].map((y, i) => (
        <g key={y}>
          <path d={`M${88 - i * 1.5} ${y}C${60 - i * 2} ${y - 22} ${44 - i * 2} ${y - 20} ${40} ${y - 36}C${68} ${y - 40} ${86 - i * 1.5} ${y - 22} ${88 - i * 1.5} ${y}Z`} />
          <path d={`M${86 - i * 1.5} ${y - 4}C${106} ${y - 24} ${124} ${y - 22} ${128} ${y - 40}C${102} ${y - 44} ${88 - i * 1.5} ${y - 26} ${86 - i * 1.5} ${y - 4}Z`} />
        </g>
      ))}
      <circle cx="100" cy="18" r="6" />
      <circle cx="100" cy="18" r="2" />
    </svg>
  );
}

const NO_FILTER: FlowerFilter = { occasion: null, band: null, kind: null };

const pageHref = (filter: FlowerFilter, n: number) => {
  const base = flowerFilterHref(FLOWER_ZONE_PATH, filter);
  return n <= 1 ? base : `${base}${base.includes('?') ? '&' : '?'}trang=${n}`;
};

export function FlowerZoneView({ products, zoneTabs = [], filter = NO_FILTER, total = products.length, page = 1, pages = 1, counts, availableOccasions, concierge = false }: { availableOccasions?: readonly FlowerOccasionKey[]; counts?: Readonly<Record<string, number>>; products: ProductCard[]; zoneTabs?: readonly ZoneTab[]; filter?: FlowerFilter; total?: number; page?: number; pages?: number; /** Cờ `zones.ai_concierge_enabled`: vẽ khối Trợ lý chọn hoa. */ concierge?: boolean }) {
  const filtered = isFiltered(filter);
  return (
    <div className="fz-root" data-testid="flower-zone">
      <div className="fz-wrap">
        <ZoneSwitcher tabs={zoneTabs} current="flower" tone="floral" />
        <header className="fz-hero">
          <Sprig />
          <p className="fz-kicker">Hoa &amp; Quà tặng</p>
          <h1 className="fz-title">
            Hoa gửi <em>đúng lúc</em>, thiệp viết tay lời bạn
          </h1>
          <p className="fz-lede">
            Chọn bó hoa, viết lời chúc, hẹn giờ giao. Tubu Tree nhận đơn và thanh toán; tiệm hoa chuẩn bị và giao tận tay người nhận.
          </p>
          <FlowerPartnerBadge />
        </header>
        <ZoneDeliveryNotes lines={[{ flowerLine: true }]} className="mb-4" />

        <ul className="fz-promises">
          <li>
            <strong>Lời chúc in thiệp</strong>
            Viết ngay khi đặt, không cần liên hệ riêng.
          </li>
          <li>
            <strong>Hẹn khung giờ giao</strong>
            Giao trong ngày, từ {FLOWER_DELIVERY_WINDOW.from} đến {FLOWER_DELIVERY_WINDOW.to}.
          </li>
          <li>
            <strong>Ảnh hoa trước khi giao</strong>
            Tuỳ chọn: tiệm gửi ảnh bó hoa thực tế để bạn duyệt.
          </li>
        </ul>

        {concierge && <FlowerConcierge />}

        <section className="fz-compose" aria-label="Soạn thiệp và hẹn giờ giao">
          <FlowerOrderFields />
        </section>

        <ZoneSearch storefront={FLOWER_STOREFRONT_SLUG} zone="flower" />

        <div className="fz-section-head">
          <h2>{filtered ? flowerFilterLabel(filter) : 'Bộ sưu tập'}</h2>
          <span>{total > 0 ? `${total} thiết kế` : ''}</span>
        </div>
        <FlowerFilterBar base={FLOWER_ZONE_PATH} filter={filter} counts={counts} availableOccasions={availableOccasions} />

        {products.length === 0 ? (
          <p className="fz-empty">{filtered ? 'Chưa có mẫu hợp với lựa chọn này. Bạn thử bỏ bớt một bộ lọc nhé.' : 'Bộ sưu tập đang được cập nhật. Bạn quay lại sau ít phút nhé.'}</p>
        ) : (
          <ul className="fz-grid">
            {products.map((p) => (
              <li key={p.id}>
                <Link className="fz-card" href={`/san-pham/${p.slug}`}>
                  <div className="fz-frame">
                    {p.thumbnail && <FlowerThumb src={p.thumbnail} alt={p.name} />}
                  </div>
                  <h3 className="fz-name">{p.name}</h3>
                  <span className="fz-price">{formatVnd(p.salePrice ?? p.basePrice)}</span>
                  {cardMetaLine(p) && <span className="fz-meta">{cardMetaLine(p)}</span>}
                  <FlowerPartnerBadge />
                </Link>
              </li>
            ))}
          </ul>
        )}

        {pages > 1 && (
          <nav aria-label="Phân trang" data-zone-pager="" className="fz-pager">
            {page > 1 ? <Link href={pageHref(filter, page - 1)} rel="prev" prefetch={false}>← Trang trước</Link> : <span aria-hidden className="fz-pager-off">← Trang trước</span>}
            <span>Trang {page}/{pages}</span>
            {page < pages ? <Link href={pageHref(filter, page + 1)} rel="next" prefetch={false}>Trang sau →</Link> : <span aria-hidden className="fz-pager-off">Trang sau →</span>}
          </nav>
        )}

        <footer className="fz-foot">{FLOWER_BADGE_TEXT}. Đơn hoa do tiệm hoa chuẩn bị và giao; Tubu Tree thu tiền và hỗ trợ sau bán.</footer>
      </div>
    </div>
  );
}
