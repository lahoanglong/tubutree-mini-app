import type { Metadata } from 'next';
import { EventWheelView } from '@/components/event-wheel/wheel-view';

export const metadata: Metadata = { title: 'Quay quà', robots: { index: false } };

export default async function SeasonalEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <EventWheelView slug={slug} />;
}
