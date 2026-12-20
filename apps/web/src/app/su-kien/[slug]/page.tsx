import type { Metadata } from 'next';
import { EventWheelView } from '@/components/event-wheel/wheel-view';
import { getWheelShareCard } from '@/lib/api';
import { wheelShareMetadata } from '@/lib/wheel-share-meta';

type MetaProps = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params, searchParams }: MetaProps): Promise<Metadata> {
  const [{ slug }, { w }] = await Promise.all([params, searchParams]);
  return wheelShareMetadata(slug, w, getWheelShareCard);
}

export default async function SeasonalEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <EventWheelView slug={slug} />;
}
