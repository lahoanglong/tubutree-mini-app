import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Thử nghiệm nội bộ', robots: { index: false, follow: false } };

export default function InternalPreviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
