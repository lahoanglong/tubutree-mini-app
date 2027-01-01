import { ZoneDeliveryNotes } from '@/components/zone/zone-delivery-notes';
import Link from 'next/link';
import { FlowerGrid } from './flower-grid';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { FLOWER_BADGE_TEXT, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { flowerExpressPolicy } from '@tubutree/shared-types';
import { FlowerPartnerBadge } from '@/components/flower/flower-partner-badge';
import { flowerHref } from '@/lib/flower-occasions';
import { ZonePageNumbers } from '@/components/zone/zone-page-numbers';
import { FlowerTop } from '@/components/flower/flower-top';
import { ZoneTop } from '@/components/zone/zone-top';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { ZoneSearchResults } from '@/components/zone/zone-search-results';
import { FlowerOrderFields } from '@/components/flower/flower-order-fields';
import { FlowerConcierge } from '@/components/flower/flower-concierge';
import { ZoneSwitcher } from '@/components/zones/zone-switcher';
import type { ZoneTab } from '@tubutree/app-core/zone-switcher';
import { FlowerFilterBar } from '@/components/flower/flower-filter-bar';
import { flowerFilterHref, flowerFilterLabel, isFiltered, type FlowerFilter } from '@tubutree/app-core/zone-filters';
import { OrderingPausedNotice } from '@/components/ordering-pause';

const NO_FILTER: FlowerFilter = { occasion: null, band: null, kind: null };

const pageHref = (filter: FlowerFilter, n: number, occasionPages: readonly FlowerOccasionKey[]) => {
  const base = flowerFilterHref(FLOWER_ZONE_PATH, filter);
  return n <= 1 ? flowerHref(filter, occasionPages) : `${base}${base.includes('?') ? '&' : '?'}trang=${n}`;
};

/** Trang khu mở bằng `?q=`: chỉ ô tìm và kết quả trong khu, bỏ phần giới thiệu, soạn thiệp và bộ lọc để mẫu khớp hiện ngay màn đầu. */
export function FlowerZoneSearchView({ q, config }: { q: string; config?: PublicConfig }) {
  return (
    <div className="fz-root" data-testid="flower-zone">
      <div className="fz-wrap">
        <ZoneTop className="fz-top pb-3" title="Hoa & Quà tặng" delivery={<ZoneDeliveryNotes lines={[{ flowerLine: true }]} initialConfig={config} lead={FLOWER_BADGE_TEXT} plain />} />
        <ZoneSearchResults zone="flower" storefront={FLOWER_STOREFRONT_SLUG} base={FLOWER_ZONE_PATH} q={q} />
      </div>
    </div>
  );
}

export function FlowerZoneView({ config, products, zoneTabs = [], filter = NO_FILTER, total = products.length, page = 1, pages = 1, counts, availableOccasions, occasionPages = [], concierge = false }: { /** Cấu hình máy chủ đã đọc: dòng phạm vi và giờ giao có ngay trong HTML, lưới hoa không bị đẩy xuống sau khi tải. */ config?: PublicConfig; availableOccasions?: readonly FlowerOccasionKey[]; /** Dịp có trang riêng `/hoa-tuoi/<dịp>`. */ occasionPages?: readonly FlowerOccasionKey[]; counts?: Readonly<Record<string, number>>; products: ProductCard[]; zoneTabs?: readonly ZoneTab[]; filter?: FlowerFilter; total?: number; page?: number; pages?: number; /** Cờ `zones.ai_concierge_enabled`: vẽ khối Trợ lý chọn hoa. */ concierge?: boolean }) {
  const filtered = isFiltered(filter);
  const paused = config?.orderingPaused === true;
  return (
    <div className="fz-root" data-testid="flower-zone">
      <div className="fz-wrap">
        <FlowerTop title="Hoa & Quà tặng" count={total > 0 ? `${total} thiết kế` : ''} config={config} />
        <FlowerFilterBar base={FLOWER_ZONE_PATH} filter={filter} counts={counts} availableOccasions={availableOccasions} occasionPages={occasionPages} />

        <h2 className="sr-only">{filtered ? flowerFilterLabel(filter) : 'Bộ sưu tập'}</h2>
        {products.length === 0 ? (
          <p className="fz-empty">{filtered ? 'Chưa có mẫu hợp với lựa chọn này. Bạn thử bỏ bớt một bộ lọc nhé.' : 'Bộ sưu tập đang được cập nhật. Bạn quay lại sau ít phút nhé.'}</p>
        ) : (
          <FlowerGrid products={products} />
        )}

        {pages > 1 && (
          <nav aria-label="Phân trang" data-zone-pager="" className="fz-pager">
            {page > 1 ? <Link href={pageHref(filter, page - 1, occasionPages)} rel="prev" prefetch={false}>← Trang trước</Link> : <span aria-hidden className="fz-pager-off">← Trang trước</span>}
            <span>Trang {page}/{pages}</span>
            {page < pages ? <Link href={pageHref(filter, page + 1, occasionPages)} rel="next" prefetch={false}>Trang sau →</Link> : <span aria-hidden className="fz-pager-off">Trang sau →</span>}
            {!filtered && <ZonePageNumbers page={page} pages={pages} hrefFor={(n) => pageHref(filter, n, occasionPages)} />}
          </nav>
        )}

        <section className="fz-story" aria-labelledby="fz-story-h">
          <h2 id="fz-story-h">
            Hoa gửi <em>đúng lúc</em>, thiệp viết tay lời bạn
          </h2>
          {paused ? <OrderingPausedNotice /> : <p className="fz-lede">Chọn bó hoa, viết lời chúc, hẹn giờ giao.</p>}
          <FlowerPartnerBadge />
          {!paused && (
            <ul className="fz-promises">
              <li>
                <strong>Lời chúc in thiệp</strong>
                Viết ngay khi đặt, không cần liên hệ riêng.
              </li>
              <li>
                <strong>Hẹn khung giờ giao</strong>
                {flowerExpressPolicy('long')}.
              </li>
              <li>
                <strong>Ảnh hoa trước khi giao</strong>
                Tuỳ chọn: tiệm gửi ảnh bó hoa thực tế để bạn duyệt.
              </li>
            </ul>
          )}
        </section>

        {concierge && <FlowerConcierge occasions={availableOccasions ?? []} />}

        <section className="fz-compose" aria-label="Soạn thiệp và hẹn giờ giao">
          <FlowerOrderFields />
        </section>

        <div className="fz-zones">
          <ZoneSwitcher tabs={zoneTabs} current="flower" tone="floral" />
        </div>
        <footer className="fz-foot">{FLOWER_BADGE_TEXT}. Đơn hoa do tiệm hoa chuẩn bị và giao; Tubu Tree thu tiền và hỗ trợ sau bán.</footer>
      </div>
    </div>
  );
}
