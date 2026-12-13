import type { Metadata } from 'next';
import { ogBase, withBrand } from '@/lib/og';
import { PAGE_NARROW } from '@/lib/page-frame';
import BoxView from './box-view';

const TITLE = 'Hộp định kỳ';

// Trang theo cờ và theo tài khoản: không lập chỉ mục.
export const metadata: Metadata = {
  title: TITLE,
  robots: { index: false, follow: false },
  openGraph: { ...ogBase, title: withBrand(TITLE), url: '/hop-dinh-ky' },
};

export default function SubscriptionBoxPage() {
  return (
    <main className={`${PAGE_NARROW} py-6`}>
      <BoxView />
    </main>
  );
}
