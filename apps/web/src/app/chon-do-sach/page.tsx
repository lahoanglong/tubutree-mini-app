import type { Metadata } from 'next';
import { ecoQuizCopy } from '@tubutree/app-core/commerce/eco-home-quiz';
import { ogBase, withBrand } from '@/lib/og';
import { PAGE_NARROW } from '@/lib/page-frame';
import EcoQuizView from './eco-quiz-view';

const TITLE = ecoQuizCopy('title');

// Trang tương tác theo cờ, không có nội dung để lập chỉ mục (xem NOINDEX_PUBLIC_PATHS): follow để crawler vẫn tới sản phẩm.
export const metadata: Metadata = {
  title: TITLE,
  robots: { index: false, follow: true },
  openGraph: { ...ogBase, title: withBrand(TITLE), url: '/chon-do-sach' },
};

export default function EcoQuizPage() {
  return (
    <main className={`${PAGE_NARROW} py-6`}>
      <EcoQuizView />
    </main>
  );
}
