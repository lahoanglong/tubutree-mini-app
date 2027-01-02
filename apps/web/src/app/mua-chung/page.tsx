import type { Metadata } from 'next';
import { ogBase, withBrand } from '@/lib/og';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';
import { GroupBuyView } from './group-buy-view';

export const revalidate = 300;

const TITLE = 'Mua chung giá tốt';
const DESCRIPTION = 'Rủ thêm bạn cho đủ nhóm — đủ người, ai cũng nhận mã giảm giá khi mua chung trên Tubu Tree.';

export async function generateMetadata(): Promise<Metadata> {
  const paused = await serverOrderingPaused();
  const title = paused ? 'Mua chung' : TITLE;
  const description = paused ? DESCRIPTION.replace(' khi mua chung trên Tubu Tree', '') : DESCRIPTION;
  return {
    title,
    description,
    alternates: { canonical: '/mua-chung' },
    openGraph: { ...ogBase, url: '/mua-chung', title: withBrand(title), description },
  };
}

export default function GroupBuyPage() {
  return <GroupBuyView />;
}
