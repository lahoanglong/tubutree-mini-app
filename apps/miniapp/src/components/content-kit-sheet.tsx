import { useSnackbar } from 'zmp-ui';
import { Share2, Copy } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { fetchContentKit } from '../services/affiliate-api';
import { getLoadErrorMessage } from '../services/api';
import { useActionLock, useShareWithFallback } from './share-sheet';
import { haptic } from '../utils/haptic';
import { viContentKit } from '../i18n/vi-catalog';
import { BottomSheet } from './ui/bottom-sheet';
import { Button } from './ui/button';
import { Heading, Text } from './ui/text';
import { Skeleton } from './ui/skeleton';
import { ErrorState } from './ui/empty-state';
import { copyText } from '../utils/clipboard';
import { miniAppLink } from '../utils/miniapp-link';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SharePoster } from './share-poster';

/**
 * `app.miniapp_base_url` (URL gốc Mini App, vd https://zalo.me/s/<Mini App ID>) chưa cấu hình thì API trả đường dẫn tương
 * đối của Mini App ('/product/<slug>?ref=..'): dán vào Zalo/Facebook không mở được, nên ghép link Mini App
 * (zalo.me/s/<id>/...), nơi /product/<slug> là route thật: người nhận ở lại trong Zalo, không phải đăng nhập lại như link web.
 * URL tuyệt đối do API dựng từ `app.miniapp_base_url` đã trỏ vào Mini App nên giữ nguyên.
 */
function absoluteLink(link: string): string {
  if (!link.startsWith('/')) return link;
  return miniAppLink(link);
}

/**
 * Thay `relative` bằng `absolute` trong bài mẫu, chỉ khi nó đứng đầu từ (đầu chuỗi, sau khoảng trắng hay ngoặc mở): nếu
 * không, "https://app.tubutree.com/product/x?ref=A" (admin gõ sẵn link tuyệt đối) sẽ bị chèn domain lần thứ hai.
 * Không dùng lookbehind vì webview Zalo cũ trên iOS không hiểu cú pháp này.
 */
function withAbsoluteLink(caption: string, relative: string, absolute: string): string {
  if (absolute === relative) return caption;
  const escaped = relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return caption.replace(new RegExp(`(^|[\\s(\\[])${escaped}`, 'g'), (_m, lead: string) => `${lead}${absolute}`);
}

/** Bài mẫu do admin soạn tay có thể thiếu {link}: chép thiếu mã giới thiệu thì CTV mất hoa hồng. */
function shareFallbackText(caption: string | undefined, link: string): string {
  if (!caption) return link;
  return caption.includes('ref=') ? caption : `${caption} ${link}`;
}

/**
 * "Bộ nội dung bán hàng" theo từng sản phẩm — CTV mở lên là copy/chia sẻ được ngay:
 * bài mẫu đã tự chèn tên CTV + link giới thiệu, USP, FAQ, video tham khảo.
 */
export function ContentKitSheet({
  visible,
  onClose,
  productSlug,
}: {
  visible: boolean;
  onClose: () => void;
  productSlug: string;
}) {
  const { openSnackbar } = useSnackbar();
  const shareWithFallback = useShareWithFallback();
  const lock = useActionLock();
  const q = useQuery({
    queryKey: ['content-kit', productSlug],
    queryFn: () => fetchContentKit(productSlug),
    enabled: visible && productSlug !== '',
  });

  // Trước đây không có clipboard thì `return` im lặng: chạm vào bài mẫu không có gì xảy ra và
  // cũng không nói vì sao. copyText còn có phương án execCommand cho webview cũ.
  const copy = (text: string) =>
    lock.run('copy', async () => {
      const ok = await copyText(text);
      if (ok) haptic('light');
      openSnackbar(
        ok
          ? { text: viContentKit.copied, type: 'success' }
          : { text: 'Không sao chép được — hãy chọn và chép thủ công.', type: 'error' },
      );
    });

  const data = q.data;
  const link = data ? absoluteLink(data.shareLink) : '';
  // API thay {link} trong bài mẫu bằng đúng `shareLink`; khi đó là đường dẫn tương đối thì bài mẫu cũng phải mang link tuyệt đối.
  const captions = data ? data.captions.map((c) => withAbsoluteLink(c, data.shareLink, link)) : [];
  const hasContent =
    data && (captions.length > 0 || data.usps.length > 0 || data.faqs.length > 0 || data.videoUrls.length > 0);

  return (
    <BottomSheet open={visible} onClose={onClose} title={viContentKit.sheetTitle}>
      <div style={{ maxHeight: '70vh', overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {q.isLoading && (
          <div role="status" aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton height={60} radius="var(--radius-card)" />
            <Skeleton height={60} radius="var(--radius-card)" />
          </div>
        )}

        {q.isError && (
          <ErrorState
            message={getLoadErrorMessage(q.error)}
            onRetry={() => {
              if (!q.isFetching) void q.refetch();
            }}
          />
        )}

        {data && (
          <>
            {data.images.length > 0 && (
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 12 }}>
                {data.images.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt={data.productName}
                    loading="lazy"
                    decoding="async"
                    style={{ width: 72, height: 72, borderRadius: 'var(--radius-media)', objectFit: 'cover', flexShrink: 0 }}
                    onError={hideBrokenImage}
                  />
                ))}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              <Button
                fullWidth
                icon={Share2}
                loading={lock.active === 'share'}
                aria-disabled={lock.busy || undefined}
                onPress={() => {
                  void lock.run('share', async () => {
                    haptic('light');
                    await shareWithFallback(
                      {
                        title: data.productName,
                        description: captions[0] ?? data.productName,
                        thumbnail: data.images[0],
                        path: data.shareLink,
                      },
                      shareFallbackText(captions[0], link),
                    );
                  });
                }}
              >
                {viContentKit.shareZalo}
              </Button>
              <Button fullWidth variant="secondary" icon={Copy} aria-disabled={lock.busy || undefined} onPress={() => copy(link)}>
                {viContentKit.copyLink}
              </Button>
            </div>

            <Section title={fillCopy('poster.cardHeading')}>
              <SharePoster
                input={{
                  kind: 'product',
                  name: data.productName,
                  slug: productSlug,
                  brandName: data.brandName,
                  priceVnd: data.priceVnd,
                  referralCode: data.referralCode,
                  shareLink: data.shareLink,
                }}
              />
            </Section>

            {!hasContent && (
              <Text variant="body-sm" tone="tertiary" as="div">
                {viContentKit.empty}
              </Text>
            )}

            {captions.length > 0 && (
              <Section title={viContentKit.captionsHeading}>
                {captions.map((c, i) => (
                  <CopyRow key={i} busy={lock.busy} onPress={() => void copy(c)}>
                    <Text variant="caption" tone="secondary">{c}</Text>
                  </CopyRow>
                ))}
              </Section>
            )}

            {data.usps.length > 0 && (
              <Section title={viContentKit.uspsHeading}>
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {data.usps.map((u, i) => (
                    <li key={i}>
                      <Text variant="body-sm">{u}</Text>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {data.faqs.length > 0 && (
              <Section title={viContentKit.faqHeading}>
                {data.faqs.map((f, i) => (
                  <div key={i} style={{ marginBottom: 8 }}>
                    <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>{f.q}</Text>
                    <Text variant="body-sm" tone="secondary" as="div">{f.a}</Text>
                  </div>
                ))}
              </Section>
            )}

            {data.videoUrls.length > 0 && (
              <Section title={viContentKit.videosHeading}>
                {data.videoUrls.map((url, i) => (
                  <CopyRow key={i} busy={lock.busy} onPress={() => void copy(url)}>
                    <Text variant="caption" tone="brand" style={{ wordBreak: 'break-all' }}>{url}</Text>
                  </CopyRow>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** Hàng chạm-để-sao-chép: `<button>` thật để có Tab/Enter và vùng chạm >= 44px. */
function CopyRow({ onPress, busy, children }: { onPress: () => void; busy: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className="tubu-press"
      aria-disabled={busy || undefined}
      onClick={onPress}
      style={{
        display: 'block',
        width: '100%',
        minHeight: 44,
        boxSizing: 'border-box',
        marginBottom: 6,
        padding: '8px 12px',
        textAlign: 'left',
        border: 'none',
        cursor: 'pointer',
        opacity: busy ? 0.6 : undefined,
        background: 'var(--color-bg-subtle)',
        borderRadius: 'var(--radius-control)',
      }}
    >
      {children}
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} style={{ marginTop: 4, marginBottom: 12 }}>
      <Heading variant="title-sm" style={{ marginBottom: 6 }}>{title}</Heading>
      {children}
    </section>
  );
}
