'use client';

import { useRef, useState } from 'react';
import type { CartShareLineInput } from '@tubutree/shared-types';
import { createCartShare } from '@tubutree/app-core/api/cart-share';
import { cartShareContentKey, cartShareLines, cartShareUrl } from '@tubutree/app-core/commerce/cart-share';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { PageHeader } from '@/components/ui/page-header';
import { rememberOwnCartShare } from '@/lib/cart-share';
import { copyText } from '@/lib/copy-text';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { guestDeviceId } from '@/lib/guest-checkout/keys';
import { SITE_URL } from '@/lib/site';
import { useActionLock } from '@/lib/use-action-lock';
import { usePublicConfig } from '@/lib/use-public-config';

/** Tiêu đề trang giỏ kèm nút "Gửi giỏ này" (cờ cart.share_enabled); lời báo nằm ngay dưới tiêu đề. */
export function CartHeader({ lines }: { lines: readonly CartShareLineInput[] }) {
  const cfg = usePublicConfig();
  const { busy, run } = useActionLock();
  const [note, setNote] = useState('');
  const made = useRef<{ key: string; url: string } | null>(null);
  const items = cartShareLines(lines);
  const on = cfg.isLoaded && cfg.cartShareEnabled === true && items.length > 0;

  const send = async () => {
    setNote('');
    const key = cartShareContentKey(items);
    const fresh = made.current?.key !== key;
    if (fresh) {
      try {
        const { code } = await createCartShare(coreHttp, items, guestDeviceId());
        rememberOwnCartShare(code);
        made.current = { key, url: cartShareUrl(SITE_URL, code) };
      } catch (e) {
        setNote(actionErrorText(e));
        return;
      }
    }
    const { url } = made.current!;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: fillCopy('cart.shareTitle'), url });
        return;
      } catch (e) {
        if ((e as { name?: string } | null)?.name === 'AbortError') return;
      }
    }
    if (await copyText(url)) setNote(fillCopy('cart.shareCopied'));
    // Safari chỉ cho mở bảng chia sẻ và chép ngay sau cú chạm; chờ tạo link lâu thì cả hai bị chặn, lần bấm sau link đã có sẵn nên gửi được.
    else setNote(fillCopy(fresh ? 'cart.shareReady' : 'cart.shareCopyFailed'));
  };

  return (
    <>
      <PageHeader
        title="Giỏ hàng"
        className="md:mt-1"
        actions={
          on ? (
            <button
              type="button"
              data-testid="cart-share"
              aria-busy={busy}
              aria-disabled={busy}
              onClick={() => void run('share', send)}
              className={`tubu-press inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-[color:var(--color-text-brand)] ${busy ? 'opacity-60' : ''}`}
            >
              {fillCopy('cart.share')}
            </button>
          ) : null
        }
      />
      {on && (
        <p role="status" className={note ? 'mt-2 px-4 text-sm text-[color:var(--color-text-secondary)] md:px-0' : 'sr-only'}>
          {note}
        </p>
      )}
    </>
  );
}
