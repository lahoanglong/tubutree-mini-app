'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { CartShareLineDTO } from '@tubutree/shared-types';
import { addSharedCart } from '@tubutree/app-core/api/cart-share';
import { cartSharePath } from '@tubutree/app-core/commerce/cart-share';
import { cartShareRow, cartShareSummary } from '@tubutree/app-core/commerce/cart-share-view';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { ProductTile } from '@/components/mini';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { PageHeader } from '@/components/ui/page-header';
import { useAuthPhase } from '@/lib/auth-phase';
import { addSharedToGuestCart, captureCartShareSource } from '@/lib/cart-share';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { formatVnd } from '@/lib/format-vnd';
import { useGuestCartFlag } from '@/lib/guest-cart/flag';
import { saveGuestReorderNote } from '@/lib/guest-cart/reorder';
import { ui, uiBar } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';
import { useActionLock } from '@/lib/use-action-lock';

/** Trang nhận giỏ: các món với giá hôm nay và một nút đưa hết vào giỏ của người nhận. */
export function SharedCartView({ code, items }: { code: string; items: CartShareLineDTO[] }) {
  const router = useRouter();
  const qc = useQueryClient();
  const phase = useAuthPhase();
  const guestCart = useGuestCartFlag();
  const { busy, run } = useActionLock();
  const [error, setError] = useState('');
  const paused = useOrderingPaused();
  const { subtotal, buyable } = cartShareSummary(items);
  const waiting = phase === 'loading' || (phase === 'guest' && guestCart.pending);

  useEffect(() => captureCartShareSource(code), [code]);

  const add = async () => {
    setError('');
    if (phase === 'guest') {
      const out = guestCart.enabled ? addSharedToGuestCart(items) : null;
      if (out?.kind !== 'added') return router.push(loginHref(cartSharePath(code)));
      if (out.note) saveGuestReorderNote(out.note);
      return router.push('/gio-hang');
    }
    try {
      const { inCart } = await addSharedCart(coreHttp, code);
      if (inCart === 0) return setError(fillLazyCopy('cartShare.allGone'));
      void qc.invalidateQueries({ queryKey: ['cart'] });
      router.push('/gio-hang');
    } catch (e) {
      setError(actionErrorText(e));
    }
  };

  const cta = (testId: string, className: string) => paused ? <ConsultButton fullWidth /> : (
    <button
      type="button"
      data-testid={testId}
      aria-busy={busy}
      aria-disabled={busy || waiting}
      onClick={() => {
        if (!waiting) void run('add', add);
      }}
      className={`${className} ${busy ? 'opacity-60' : ''}`}
    >
      {fillLazyCopy('cartShare.cta')}
    </button>
  );

  return (
    <>
      <PageHeader title={fillLazyCopy('cartShare.title')} subtitle={fillLazyCopy('cartShare.sub', { n: items.length })} parentHref="/" />
      <ul className="mt-3 flex list-none flex-col gap-2 p-0">
        {items.map((item) => {
          const row = cartShareRow(item);
          return (
            <li key={item.variationId} data-testid="shared-cart-line" data-status={item.status}>
              <ProductTile
                view={row.view}
                variant="line"
                href={`/san-pham/${encodeURIComponent(item.slug)}`}
                note={row.note}
                dimMedia={!row.buyable}
                footer={
                  row.warning ? (
                    <p className="flex items-center gap-1 text-caption text-warning-fg">
                      <AlertTriangle size={13} aria-hidden className="shrink-0" />
                      {row.warning}
                    </p>
                  ) : undefined
                }
              />
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-sm text-[color:var(--color-text-danger)]">
          {error}
        </p>
      )}
      {buyable === 0 ? (
        <div className="mt-6 flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-[color:var(--color-text-secondary)]">{fillLazyCopy('cartShare.allGone')}</p>
          <Link href="/san-pham" className={ui.btnPrimary}>
            {fillLazyCopy('cartShare.browse')}
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-4 hidden items-center justify-end gap-4 md:flex">
            <span className="text-sm text-[color:var(--color-text-secondary)]">
              {fillLazyCopy('cartShare.subtotal')} <b className="tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(subtotal)}</b>
            </span>
            {cta('shared-cart-add-desktop', ui.btnPrimary)}
          </div>
          <StickyActionBar label={fillLazyCopy('cartShare.cta')}>
            <div className="flex items-center gap-2.5">
              <div className="flex-1">
                <div className="text-label text-[color:var(--color-text-secondary)]">{fillLazyCopy('cartShare.subtotal')}</div>
                <div
                  data-testid="shared-cart-total"
                  className="whitespace-nowrap text-[length:var(--type-title-md-size)] font-bold leading-[var(--type-title-md-lh)] tabular-nums text-[color:var(--color-text-primary)]"
                >
                  {formatVnd(subtotal)}
                </div>
              </div>
              {cta('shared-cart-add', `${uiBar.primary} flex-1 whitespace-nowrap`)}
            </div>
          </StickyActionBar>
        </>
      )}
    </>
  );
}
