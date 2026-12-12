'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/mini/button';
import { Text } from '@/components/mini/text';
import { metaPageView, readMetaConsent, startMetaPixel, stopMetaPixel, writeMetaConsent, type MetaConsent } from '@/lib/meta-pixel';

export const META_CONSENT_COPY = {
  title: 'Tubu Tree xin phép dùng cookie quảng cáo',
  body: 'Tubu Tree dùng cookie của Meta (Facebook) để biết quảng cáo nào giúp bạn tìm thấy shop. Tubu Tree không gửi số điện thoại, email hay địa chỉ của bạn.',
  accept: 'Đồng ý',
  decline: 'Không, cảm ơn',
} as const;

/** Khu quản trị và nhân viên không phải khách mua hàng: không hỏi, không đo. */
const PORTAL_RE = /^\/(admin|nhan-vien|dai-ly|ctv|merchant)(\/|$)/;

/**
 * Meta Pixel của web (R57). Chỉ được nạp khi ID đã đặt ở cấu hình công khai VÀ khách bấm Đồng ý; chưa chọn thì hiện một thẻ nhỏ nằm trong luồng
 * ngay trên chân trang (không nổi đè nội dung hay thanh dưới). Trước khi đồng ý không có request nào tới facebook.com.
 */
export function MetaPixel({ id }: { id: string }) {
  const pathname = usePathname() ?? '/';
  const [consent, setConsent] = useState<MetaConsent | null | undefined>(undefined);

  useEffect(() => {
    setConsent(readMetaConsent());
  }, []);

  useEffect(() => {
    if (consent === undefined) return;
    if (consent !== 'granted') {
      if (consent === 'denied') stopMetaPixel();
      return;
    }
    startMetaPixel(id);
    // Trang mở đầu không đủ điều kiện riêng tư (trang giới thiệu lạ): pixel không nạp, mọi sự kiện sau đó là không làm gì.
    if (typeof window.fbq !== 'function') {
      stopMetaPixel();
      return;
    }
    // Lượt đầu là PageView của trang đang mở; các lượt sau là chuyển trang phía client.
    metaPageView(pathname, window.location.search);
  }, [consent, id, pathname]);

  if (consent !== null || PORTAL_RE.test(pathname)) return null;
  const choose = (v: MetaConsent) => {
    writeMetaConsent(v);
    setConsent(v);
  };
  return (
    <aside role="region" aria-label={META_CONSENT_COPY.title} data-testid="meta-consent" className="mx-auto my-4 w-full max-w-2xl px-4">
      <div className="rounded-card border border-border bg-surface px-4 py-3">
        <Text variant="label" as="h2">
          {META_CONSENT_COPY.title}
        </Text>
        <Text variant="body-sm" tone="secondary" as="p" style={{ marginTop: 'var(--space-stack-xs)' }}>
          {META_CONSENT_COPY.body}
        </Text>
        <div className="mt-3 flex gap-2">
          <Button onPress={() => choose('granted')}>
            {META_CONSENT_COPY.accept}
          </Button>
          <Button variant="secondary" onPress={() => choose('denied')}>
            {META_CONSENT_COPY.decline}
          </Button>
        </div>
      </div>
    </aside>
  );
}
