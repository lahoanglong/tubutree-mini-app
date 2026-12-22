import type { WheelGift } from '@tubutree/app-core/api/event-wheel';
import { Button } from '../ui/button';

/** Túi quà của tôi: dùng dưới vòng quay và khi vòng quay đã đóng mà khách còn quà. */
export function GiftBag({ gifts, note, onTake }: { gifts: WheelGift[]; note?: string; onTake: (gift: WheelGift) => void }) {
  const sub = { display: 'block', color: 'var(--color-text-secondary)' };
  return (
    <div style={{ margin: '.75rem 1rem 0', borderRadius: '1rem', background: 'var(--color-bg-surface)', padding: '1rem' }}>
      <h3 style={{ margin: 0 }}>Túi quà của tôi</h3>
      {note && <p role="status" style={{ ...sub, marginTop: '.25rem' }}>{note}</p>}
      {gifts.map((g) => (
        <div key={g.id} className="flex items-center gap-3" style={{ minHeight: '3.5rem' }}>
          <span style={{ flex: 1 }}>
            {g.label}
            <small style={sub}>{g.sub}</small>
          </span>
          {g.live && <Button onPress={() => onTake(g)}>{g.status === 'IN_CART' ? 'Xem giỏ' : 'Nhận quà ngay'}</Button>}
        </div>
      ))}
    </div>
  );
}
