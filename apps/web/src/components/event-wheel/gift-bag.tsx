import Link from 'next/link';
import type { WheelGift } from '@tubutree/app-core/api/event-wheel';
import { wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import { ui } from '@/lib/guest-ui';
import { useOrderingPaused } from '@/components/ordering-pause';
import { PrizeThumb } from './wheel-face';

/** Túi quà của tôi: dùng dưới vòng quay và khi vòng quay đã đóng mà khách còn quà. */
export function GiftBag({ gifts, note, busy, onTake }: { gifts: WheelGift[]; note?: string; busy?: boolean; onTake: (gift: WheelGift) => void }) {
  const cartClosed = useOrderingPaused();
  return (
    <div className="mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4">
      <h3 className="font-semibold text-[color:var(--color-text-primary)]">Túi quà của tôi</h3>
      {note && <p role="status" className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{note}</p>}
      {gifts.map((g) => (
        <div key={g.id} className="mt-3 flex min-h-14 items-center gap-3">
          {(() => {
            const item = (
              <>
                <span className={`h-14 w-14 shrink-0 ${g.live ? '' : 'opacity-50 grayscale'}`}>
                  <PrizeThumb url={g.imageUrl} px={56} />
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {g.label}
                  <small className="block text-caption text-[color:var(--color-text-secondary)]">{g.sub}</small>
                  {g.live && <small className="block text-caption text-[color:var(--color-text-secondary)]">{wheelTaskCopy.giftWithOrder}</small>}
                </span>
              </>
            );
            return g.live && g.slug ? (
              <Link href={`/san-pham/${encodeURIComponent(g.slug)}`} className="flex min-w-0 flex-1 items-center gap-3 active:opacity-70">
                {item}
              </Link>
            ) : (
              item
            );
          })()}
          {g.live && !cartClosed && (
            <button type="button" className={ui.btnPrimary} disabled={busy} onClick={() => onTake(g)}>
              {busy ? wheelCopy.working : g.status === 'IN_CART' ? 'Xem giỏ' : 'Nhận quà ngay'}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
