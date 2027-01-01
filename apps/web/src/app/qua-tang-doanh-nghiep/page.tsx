import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchGiftLanding } from '@tubutree/app-core/api/bundle';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { b2bGiftPhotos } from '@tubutree/app-core/commerce/b2b-gifting';
import { JsonLd } from '@/components/seo/json-ld';
import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';
import { CorporateGiftsView } from './corporate-gifts-view';

export const revalidate = 60;

const SEO = {
  path: '/qua-tang-doanh-nghiep',
  title: 'Quà tặng doanh nghiệp',
  description: 'Quà sống xanh, quà Tết, hoa sự kiện cho doanh nghiệp. Đặt càng nhiều, giảm càng sâu. Nhập số phần quà để xem mức chiết khấu và nhận báo giá.',
};

/** Bảng bậc khi cờ `b2b.gifting_enabled` bật, null khi tắt. `next build` thường chạy khi API chưa lên: dựng như đang tắt, ISR thay bản đúng sau 60 giây. */
async function loadTiers() {
  try {
    return (await getPublicConfig(createServerHttp({ revalidate })))?.b2bGifting?.tiers ?? null;
  } catch (e) {
    if (e instanceof ApiNotFoundError || (e instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build')) return null;
    throw e;
  }
}

/** Ảnh chỉ để minh hoạ: đọc lỗi thì trang báo giá vẫn mở. */
async function loadPhotos() {
  try {
    return b2bGiftPhotos((await fetchGiftLanding(createServerHttp({ revalidate })))?.combos ?? []);
  } catch {
    return [];
  }
}

const seoFor = (paused: boolean) => (paused ? { ...SEO, description: SEO.description.replace(' Đặt càng nhiều, giảm càng sâu.', '') } : SEO);

export async function generateMetadata(): Promise<Metadata> {
  return (await loadTiers()) ? staticPageMetadata(seoFor(await serverOrderingPaused(revalidate))) : {};
}

/** Cờ tắt thì trang là 404, không lộ tên hay mô tả trang chưa mở. */
export default async function CorporateGiftsPage() {
  const tiers = await loadTiers();
  if (!tiers) notFound();
  return (
    <>
      <CorporateGiftsView tiers={tiers} photos={await loadPhotos()} />
      <JsonLd data={staticPageJsonLd(seoFor(await serverOrderingPaused(revalidate)))} />
    </>
  );
}
