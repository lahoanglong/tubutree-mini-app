import type { Metadata } from 'next';
import { EventWheelView } from '@/components/event-wheel/wheel-view';
import { getOpenWheel } from '@/lib/api';
import { wheelPageMetadata } from '@/lib/wheel-share-meta';

/** Dựng mỗi lần mở: bản dựng sẵn lúc build (API chưa lên) mang thẻ mặc định, bot chia sẻ đọc trúng thì Facebook và Zalo nhớ thẻ đó rất lâu. */
export const dynamic = 'force-dynamic';

export function generateMetadata(): Promise<Metadata> {
  return wheelPageMetadata(() => getOpenWheel());
}

export default function QuayQuaPage() {
  return <EventWheelView />;
}
