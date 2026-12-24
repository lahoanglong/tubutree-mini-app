import Link from 'next/link';
import './zone-switcher.css';
import { FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { zoneCrossSellOf, type ZoneKey, type ZoneTab } from '@tubutree/app-core/zone-switcher';

const hrefOf = (t: ZoneTab): string => (t.key === 'main' ? '/' : t.key === 'flower' ? FLOWER_ZONE_PATH : `/s/${encodeURIComponent(t.slug ?? '')}`);

/**
 * Thanh chuyển khu: Homecare / Thực phẩm / Hoa. Máy chủ render, không JS. `tone` chỉ đổi màu cho khớp nhận diện của khu đang xem:
 * 'floral' dùng biến `--fz-*` nên chỉ đặt được bên trong `.fz-root`. Dưới 2 khu thì không vẽ gì (cờ tắt giữ nguyên trang).
 * Một dòng gợi ý đi tiếp duy nhất, không thêm nút; `crossSell={false}` bỏ dòng đó (trang hoa chia buồn).
 */
export function ZoneSwitcher({ tabs, current, tone = 'neutral', crossSell = true }: { tabs: readonly ZoneTab[]; current: ZoneKey; tone?: 'neutral' | 'floral'; crossSell?: boolean }) {
  if (tabs.length < 2) return null;
  const next = crossSell ? zoneCrossSellOf(tabs, current) : null;
  return (
    <div className={`zs zs-${tone}`} data-testid="zone-switcher" data-zone-current={current}>
      <nav aria-label="Khu mua sắm" className="zs-tabs">
        {tabs.map((t) => (
          <Link key={t.key} href={hrefOf(t)} className="zs-tab" aria-current={t.key === current ? 'page' : undefined} data-zone={t.key}>
            {t.label}
          </Link>
        ))}
      </nav>
      {next && (
        <p className="zs-next">
          <Link href={hrefOf(next.tab)} data-testid="zone-cross-sell">
            {next.text} <span aria-hidden>→</span>
          </Link>
        </p>
      )}
    </div>
  );
}
