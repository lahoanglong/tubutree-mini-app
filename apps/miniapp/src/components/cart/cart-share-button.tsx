import { useRef, useState, type CSSProperties } from 'react';
import { useSnackbar } from 'zmp-ui';
import type { CartShareLineInput } from '@tubutree/shared-types';
import { createCartShare } from '@tubutree/app-core/api/cart-share';
import { cartShareContentKey, cartShareLines, cartShareUrl } from '@tubutree/app-core/commerce/cart-share';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { usePublicConfig } from '../../hooks/use-public-config';
import { coreHttp } from '../../services/core-http';
import { getErrorMessage } from '../../services/api';
import { shareWebLink } from '../../services/zmp-bridge';
import { capsuleExtra } from '../../utils/capsule';
import { copyText } from '../../utils/clipboard';
import { WEB_BASE_URL } from '../../utils/web-base-url';

const ZMP_USER_CANCEL = -2003;
const PAGE_HEADER_GUTTER = 16;

const BUTTON: CSSProperties = {
  padding: 0,
  background: 'none',
  border: 'none',
  flexShrink: 0,
  marginRight: capsuleExtra(PAGE_HEADER_GUTTER),
  color: 'var(--color-text-brand)',
  fontSize: 'var(--type-body-sm-size)',
  fontWeight: 600,
};

/** Nút "Gửi giỏ này" ở đầu trang giỏ (cờ cart.share_enabled): gửi link web qua Zalo vì người nhận có thể chưa có Mini App. */
export function CartShareButton({ lines }: { lines: readonly CartShareLineInput[] }) {
  const cfg = usePublicConfig();
  const { openSnackbar } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const made = useRef<{ key: string; url: string } | null>(null);
  const items = cartShareLines(lines);
  if (!cfg.isLoaded || cfg.cartShareEnabled !== true || items.length === 0) return null;

  const send = async () => {
    const key = cartShareContentKey(items);
    if (made.current?.key !== key) {
      const { code } = await createCartShare(coreHttp, items);
      made.current = { key, url: cartShareUrl(WEB_BASE_URL, code) };
    }
    const { url } = made.current;
    try {
      await shareWebLink(url);
    } catch (e) {
      if ((e as { code?: number } | null)?.code === ZMP_USER_CANCEL) return;
      const copied = await copyText(url);
      openSnackbar({ text: fillCopy(copied ? 'cart.shareCopied' : 'cart.shareCopyFailed'), type: copied ? 'success' : 'error' });
    }
  };

  const press = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await send();
    } catch (e) {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="cart-share"
      aria-busy={busy}
      aria-disabled={busy}
      onClick={() => void press()}
      className="tubu-press touch-target"
      style={{ ...BUTTON, opacity: busy ? 0.6 : 1 }}
    >
      {fillCopy('cart.share')}
    </button>
  );
}
