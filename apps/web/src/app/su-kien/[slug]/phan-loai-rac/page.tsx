import type { Metadata } from 'next';
import { SortGameView } from '@/components/event-quests/sort-game-view';

export const metadata: Metadata = { title: 'Phân loại rác', robots: { index: false } };

export default async function SortGamePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <SortGameView slug={slug} />;
}
