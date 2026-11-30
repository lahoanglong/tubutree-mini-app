import type { Metadata } from 'next';
import { LandingJsonLd } from '@/components/seo/landing-json-ld';
import { landingMetadataWithTemplate } from '@/lib/landing-seo';

// Có trang con công khai (/vuon-xanh/chon-chuan-xanh): tiêu đề dạng chuỗi ở layout cắt template gốc, nên trang con mất hậu tố "— Tubu Tree".
export const metadata: Metadata = landingMetadataWithTemplate('garden');

export default function GameLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <LandingJsonLd landing="garden" />
    </>
  );
}
