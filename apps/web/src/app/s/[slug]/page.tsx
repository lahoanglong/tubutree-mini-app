import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { Globe, MapPin, Phone } from 'lucide-react';
import { sampleShareText } from '@tubutree/app-core/storefront-signup';
import { storefrontHead } from '@tubutree/app-core/commerce/storefront-head';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneOfSlug, zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { createServerHttp } from '@/lib/core-http-server';
import { ZoneSwitcher } from '@/components/zones/zone-switcher';
import { getReturnWindowDays, getStorefront } from '@/lib/api';
import { ogBase, withBrand } from '@/lib/og';
import { SITE_URL } from '@/lib/site';
import { StorefrontTracker } from '@/components/storefront-tracker';
import { isPartnerStore } from '@/lib/partner-store';
import { LearnStorefrontLink, MoreAtTubuLink, StorefrontEmpty } from '@/components/affiliate/storefront-owner';
import { storefrontBadgeLabel } from '@/lib/storefront-badge';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { storefrontJsonLd } from '@/lib/seo/storefront-structured-data';
import { StorefrontBody } from '@/components/shop-page/storefront-body';
import { StorefrontTrustChips } from '@/components/shop-page/storefront-trust-chips';

export const revalidate = 300;

// Không dựng sẵn trang nào lúc build; trang đầu tiên của mỗi đường dẫn dựng khi có người vào rồi giữ theo revalidate (ISR thay vì dựng mỗi lượt).
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const sf = await getStorefront(slug);
  if (!sf) return { title: 'Gian hàng' };
  // Ảnh chia sẻ do opengraph-image.tsx của trang này dựng: ảnh gốc có thể là base64 nên không đưa thẳng vào og:image.
  const canonical = `${SITE_URL}/s/${sf.slug}`;
  const title = sampleShareText(sf.title, sf.isSample);
  const description = sampleShareText(sf.headerNote ?? 'Gian hàng sống xanh trên Tubu Tree', sf.isSample);
  return {
    title,
    description,
    // Gian hàng mẫu là noindex: không canonical và og:url (hai tín hiệu mâu thuẫn).
    ...(sf.isSample ? {} : { alternates: { canonical } }),
    // Ảnh chia sẻ do opengraph-image.tsx của trang này dựng nên không rải `ogBase.images`.
    openGraph: { type: ogBase.type, siteName: ogBase.siteName, locale: ogBase.locale, title: withBrand(title), description, ...(sf.isSample ? {} : { url: canonical }) },
    twitter: { card: 'summary_large_image', title: withBrand(title), description },
    ...(sf.isSample ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const sf = await getStorefront(slug);
  if (!sf) notFound();
  const returnWindowDays = await getReturnWindowDays();
  // Chỉ gian hàng thuộc một khu mới có thanh chuyển khu; cờ tắt thì cấu hình không trả thẻ khu và trang giữ nguyên.
  const zoneConfig = await getPublicConfig(createServerHttp({ revalidate })).catch(() => undefined);
  const zoneTabs = zoneTabsOf(zoneConfig);
  const zoneKey = zoneOfSlug(zoneConfig, sf.slug);

  // Chỉ gian hàng tự giao mới gửi hàng từ kho riêng; gian hàng CTV/nhãn hàng bán hàng kho Tubu, địa chỉ cũ còn lưu không được
  // hiện như "kho xuất hàng" (SELLER-8). Vì vậy kho không đi xuống thân trang client: chỉ khối dựng sẵn bên dưới mới có chữ kho.
  const selfFulfils = isPartnerStore(sf);
  const warehouseParts = [
    sf.warehouseAddress,
    sf.warehouseWard,
    sf.warehouseDistrict,
    sf.warehouseCity,
  ].filter(Boolean);
  const fullWarehouseAddress = selfFulfils && warehouseParts.length > 0 ? warehouseParts.join(', ') : null;
  const contactPhone = selfFulfils ? sf.warehousePhone : null;
  const badgeLabel = storefrontBadgeLabel(sf);
  // Thân trang chạy ở máy khách nên mọi thứ truyền vào đều nằm trong HTML: gian hàng lớn chỉ gửi phần đầu, tab Sản phẩm tải tiếp theo trang.
  const { collections, stats, firstPage } = storefrontHead(
    (sf.collections ?? [])
      .map((c) => ({ ...c, kind: c.kind ?? 'NORMAL', layout: c.layout ?? 'GRID', items: (c.items ?? []).filter((it) => Boolean(it?.product)) }))
      .filter((c) => c.items.length > 0),
  );
  // Gian hàng đã đăng, không phải gian hàng mẫu: OnlineStore + ItemList đúng các sản phẩm có trong HTML.
  const inHtml = firstPage ? [{ items: firstPage.items.map((product) => ({ product })) }] : collections;
  const jsonLd = storefrontJsonLd({ slug: sf.slug, title: sf.title, headerNote: sf.headerNote, isSample: sf.isSample, avatarUrl: sf.avatarUrl, collections: inHtml });

  const intro = (
    <>
      {sf.subdomainEnabled && sf.subdomain && (
        <p className="flex items-center gap-1 px-4 pt-2 text-xs font-medium text-stone-600 md:px-0">
          <Globe className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
          <span>https://{sf.subdomain}.tubutree.com</span>
        </p>
      )}

      {(fullWarehouseAddress || contactPhone) && (
        <div className="mx-4 mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-card border border-stone-200 bg-stone-50 p-3.5 text-xs text-stone-700 md:mx-0">
          {fullWarehouseAddress && (
            <div className="flex items-center gap-1.5">
              <MapPin className="h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
              <span>
                <strong className="font-semibold text-stone-900">Kho xuất hàng:</strong>{' '}
                {fullWarehouseAddress}
              </span>
            </div>
          )}
          {contactPhone && (
            <div className="flex items-center gap-1.5">
              <Phone className="h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
              <span>
                <strong className="font-semibold text-stone-900">Hotline:</strong>{' '}
                <a
                  href={`tel:${contactPhone}`}
                  className="inline-flex min-h-11 items-center font-semibold text-stone-900 underline hover:text-forest-700"
                >
                  {contactPhone}
                </a>
              </span>
            </div>
          )}
        </div>
      )}
      {/* Đã BỎ card "Thanh toán trực tiếp cho Đối tác" (VietQR thẳng vào bankBin/bankAccountNo
       * của storefront) — audit A2-01=A5-02=A6-03 (2026-09-27): mã QR này không gắn với đơn
       * hàng/số tiền nào (chỉ addInfo=DONHANG_<slug>, không phải mã đơn thật), nên khách quét
       * và chuyển khoản xong là MẤT DẤU VẾT hoàn toàn — không đơn nào được tạo, không cách nào
       * đối soát. Quyết định: MỌI thanh toán chuyển khoản đều phải đi qua checkout thật (nhận
       * tiền vào tài khoản Tubu, xem bank-transfer.service.ts) để có đơn + đối soát; không
       * storefront nào (CTV/dealer/brand) được nhận tiền trực tiếp cho tới khi có một hệ thống
       * đối tác-tự-thu-tiền thật sự (xem A5-34, còn mở). */}

      <StorefrontTrustChips returnWindowDays={returnWindowDays} />
    </>
  );

  return (
    <main data-page-bleed className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0 md:py-8 max-md:pb-[calc(90px+var(--safe-bottom))]`}>
      {/* Ghi nhớ gian hàng để đơn đặt sau đó còn ghi nhận hoa hồng CTV + áp combo của gian hàng. */}
      <StorefrontTracker slug={sf.slug} type={sf.type ?? undefined} referralCode={sf.referralCode} />

      {zoneKey !== 'main' && <ZoneSwitcher tabs={zoneTabs} current={zoneKey} />}

      <StorefrontBody
        storefront={{
          slug: sf.slug,
          title: sf.title,
          type: sf.type,
          isPartner: sf.isPartner,
          isSample: sf.isSample,
          headerNote: sf.headerNote,
          coverUrl: sf.coverUrl,
          avatarUrl: sf.avatarUrl,
          ownerTier: sf.ownerTier,
          referralCode: sf.referralCode,
        }}
        head={{ collections, stats, firstPage }}
        builtAt={Date.now()}
        badgeLabel={badgeLabel}
        intro={intro}
      />

      {collections.length === 0 && <StorefrontEmpty referralCode={sf.referralCode} />}
      {sf.type === 'CTV' && <LearnStorefrontLink referralCode={sf.referralCode} />}
      {collections.length > 0 && <MoreAtTubuLink referralCode={sf.referralCode} />}
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />}
    </main>
  );
}
