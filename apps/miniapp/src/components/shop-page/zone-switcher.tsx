import { useNavigate } from 'zmp-ui';
import { zoneCrossSellOf, zoneTabsOf, type ZoneKey, type ZoneSwitcherConfig, type ZoneTab } from '@tubutree/app-core/zone-switcher';
import { haptic } from '../../utils/haptic';
import { Text } from '../ui/text';

const toOf = (t: ZoneTab) => (t.key === 'main' ? '/browse' : `/s/${encodeURIComponent(t.slug ?? '')}`);

/**
 * Thanh chuyển khu trên trang gian hàng khu (chunk tải lười của trang gian hàng, KHÔNG nằm ở entry): Homecare / Thực phẩm (/ Quà tặng) và một
 * dòng gợi ý đi tiếp. Hoa chưa có ở Mini App (thanh toán Mini App chưa có ô lời chúc và khung giờ giao), nên `includeFlower: false`.
 * Dưới 2 khu thì không vẽ gì. Không dùng role="tablist": đây là điều hướng giữa các trang.
 */
export function ZoneSwitcher({ config, current }: { config: ZoneSwitcherConfig; current: ZoneKey }) {
  const navigate = useNavigate();
  const tabs = zoneTabsOf(config, { includeFlower: false });
  if (tabs.length < 2) return null;
  const next = zoneCrossSellOf(tabs, current);
  const go = (t: ZoneTab) => {
    haptic('light');
    navigate(toOf(t));
  };
  return (
    <div data-zone-switcher="" style={{ padding: '0 var(--space-inset-page) var(--space-inset-card)' }}>
      <nav aria-label="Khu mua sắm" style={{ display: 'grid', gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`, gap: 'var(--space-inline-sm)' }}>
        {tabs.map((t) => {
          const active = t.key === current;
          return (
            <button
              key={t.key}
              type="button"
              className="tubu-press"
              aria-current={active ? 'page' : undefined}
              onClick={() => (active ? undefined : go(t))}
              style={{ minHeight: 'calc(var(--space-inset-page) * 2.75)', minWidth: 0, boxSizing: 'border-box', fontFamily: 'inherit', cursor: 'pointer', border: `1px solid ${active ? 'var(--color-text-primary)' : 'var(--color-border-subtle)'}`, borderRadius: 'var(--radius-control)', background: active ? 'var(--color-text-primary)' : 'var(--color-bg-media)' }}
            >
              <Text variant="caption" tone={active ? 'inverse' : undefined}>{t.label}</Text>
            </button>
          );
        })}
      </nav>
      {next && (
        <button type="button" data-zone-cross-sell="" className="tubu-press" onClick={() => go(next.tab)} style={{ marginTop: 'var(--space-stack-xs)', minHeight: 'calc(var(--space-inset-page) * 2.75)', padding: 0, border: 0, background: 'none', fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
          <Text variant="caption" tone="brand">{next.text} →</Text>
        </button>
      )}
    </div>
  );
}
