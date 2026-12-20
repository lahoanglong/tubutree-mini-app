import type { Metadata } from 'next';
import { EcoQuizView } from '@/components/event-quests/eco-quiz-view';

export const metadata: Metadata = { title: 'Đố vui môi trường', robots: { index: false } };

export default async function EcoQuizPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <EcoQuizView slug={slug} />;
}
