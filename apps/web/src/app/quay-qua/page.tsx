import type { Metadata } from 'next';
import { EventWheelView } from '@/components/event-wheel/wheel-view';

export const metadata: Metadata = { title: 'Quay quà', robots: { index: false } };

export default function QuayQuaPage() {
  return <EventWheelView />;
}
