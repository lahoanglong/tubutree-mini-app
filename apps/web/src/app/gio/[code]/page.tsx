import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cartShareTitle } from '@tubutree/app-core/commerce/cart-share-view';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { ui } from '@/lib/guest-ui';
import { PAGE_NARROW } from '@/lib/page-frame';
import { loadSharedCart } from './load';
import { SharedCartView } from './shared-cart-view';

type Props = { params: Promise<{ code: string }> };

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const cart = await loadSharedCart(code).catch(() => null);
  const title = cart?.state === 'open' ? cartShareTitle(cart.share.items.length) : fillLazyCopy('cartShare.title');
  const description = fillLazyCopy('cartShare.previewBody');
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: false },
    alternates: null,
    openGraph: { type: 'website', siteName: 'Tubu Tree', locale: 'vi_VN', title, description },
  };
}

/** Người nhận mở link "Gửi giỏ này" (cờ cart.share_enabled). Mã sai và mã hết hạn ra cùng một trang, nên trang không lộ mã nào từng có thật. */
export default async function SharedCartPage({ params }: Props) {
  const { code } = await params;
  const cart = await loadSharedCart(code);
  if (cart.state === 'off') notFound();
  if (cart.state === 'gone') {
    return (
      <main className={`${PAGE_NARROW} py-6 md:py-10`}>
        <section data-testid="shared-cart-gone" className={`flex flex-col items-center gap-3 p-6 text-center ${ui.card}`}>
          <h1 className={ui.pageTitle}>{fillLazyCopy('cartShare.goneTitle')}</h1>
          <p className="text-sm text-[color:var(--color-text-secondary)]">{fillLazyCopy('cartShare.goneBody')}</p>
          <Link href="/san-pham" className={ui.btnPrimary}>
            {fillLazyCopy('cartShare.browse')}
          </Link>
        </section>
      </main>
    );
  }
  return (
    <main className={`${PAGE_NARROW} pb-6 md:pt-6`}>
      <SharedCartView code={cart.share.code} items={cart.share.items} />
    </main>
  );
}
