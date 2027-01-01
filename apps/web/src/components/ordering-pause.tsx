'use client';

import { useContext, useLayoutEffect, useState } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { ExternalLink, MessageCircle, MessageSquare, Phone, Store } from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { BUY_ELSEWHERE_ASK_ZALO, BUY_ELSEWHERE_CTA, ORDERING_PAUSED_CTA, ORDERING_PAUSED_NOTICE, ORDER_TEST_MODE_NOTICE, isOrderTester } from '@tubutree/app-core/commerce/ordering-pause';
import { MARKETPLACE_LABELS, resolveMarketplaceLinks, type MarketplacePlatform, type ProductMarketplaceData } from '@tubutree/app-core/commerce/marketplace-links';
import { AuthContext } from '@/lib/auth-context-ref';
import { tubuZaloUrl } from '@tubutree/app-core/order-zalo';
import { publicConfigQuery, supportContactQuery } from '@tubutree/app-core/queries/config';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button } from '@/components/mini/button';
import { Sheet } from '@/components/ui/sheet';
import { coreHttp } from '@/lib/core-http';
import { countMarketplaceClick } from '@/lib/marketplace-click';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { platformBridge } from '@/lib/platform-bridge';
import { usePublicConfig } from '@/lib/use-public-config';

/** Khớp mặc định của API: lỗi đọc cấu hình thì khách vẫn còn đường gọi. */
const DEFAULT_HOTLINE = '0984 606 774';
const CONFIG_KEY = publicConfigQuery(coreHttp).queryKey;

/**
 * Chỉ đọc cấu hình công khai đã có trong bộ nhớ đệm (đầu trang và `providers` luôn tải): các thẻ, hàng dùng chung
 * không tự sinh request và vẫn dựng được khi không có QueryClient. Máy chủ là chốt chặn thật.
 * Nghe kho ngoài lượt vẽ, chỉ đổi state khi cờ đổi (xem app/frame-store-hooks.spec.ts); layout effect để không chớp nút mua.
 */
export function useOrderingPaused(): boolean {
  const switchedOn = useOrderingSwitch();
  const tester = useIsOrderTester();
  return switchedOn && !tester;
}

function useIsOrderTester(): boolean {
  return isOrderTester(useContext(AuthContext)?.user?.role);
}

/** Dải báo cho ADMIN, STAFF biết mình đang đặt thử trong lúc khách không đặt được. */
export function OrderTestModeStrip() {
  const switchedOn = useOrderingSwitch();
  const tester = useIsOrderTester();
  if (!switchedOn || !tester) return null;
  return (
    <p role="status" className="bg-stone-100 px-4 py-1 text-center text-xs font-semibold text-stone-800">
      {ORDER_TEST_MODE_NOTICE}
    </p>
  );
}

function useOrderingSwitch(): boolean {
  const client = useContext(QueryClientContext);
  const [paused, setPaused] = useState(false);
  useLayoutEffect(() => {
    if (!client) return;
    const read = () => setPaused(client.getQueryData<PublicConfig>(CONFIG_KEY)?.orderingPaused === true);
    read();
    return client.getQueryCache().subscribe(read);
  }, [client]);
  return paused;
}

function ContactOptions() {
  const q = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const zaloPhone = usePublicConfig().tubuZaloPhone;
  const hotline = q.isError ? DEFAULT_HOTLINE : (q.data?.hotline ?? null);
  return (
    <div className="flex flex-col gap-2 pb-2">
      {platformBridge.oa.available ? (
        <Button fullWidth icon={MessageSquare} onPress={() => void platformBridge.oa.openChat()}>
          {fillCopy('support.oa')}
        </Button>
      ) : (
        <a href={tubuZaloUrl(zaloPhone)} target="_blank" rel="noopener noreferrer" className="zaui-btn zaui-btn-primary zaui-btn-full-width zaui-btn-prefix-icon tubu-btn min-h-11 rounded-control font-semibold">
          <div className="zaui-btn-container">
            <span className="zaui-btn-icon">
              <MessageSquare size={16} aria-hidden />
            </span>
            <span>{fillCopy('support.oa')}</span>
          </div>
        </a>
      )}
      {hotline && (
        <a href={`tel:${hotline.replace(/[^\d+]/g, '')}`} className="zaui-btn zaui-btn-secondary zaui-btn-full-width zaui-btn-prefix-icon tubu-btn min-h-11 rounded-control font-semibold">
          <div className="zaui-btn-container">
            <span className="zaui-btn-icon">
              <Phone size={16} aria-hidden />
            </span>
            <span className="tabular-nums">{fillCopy('support.hotline', { phone: formatPhoneDisplay(hotline) })}</span>
          </div>
        </a>
      )}
    </div>
  );
}

export interface ConsultButtonProps {
  /** `icon`: thế chỗ nút ＋ 44px trên thẻ, hàng. */
  variant?: 'button' | 'icon';
  fullWidth?: boolean;
  size?: 'md' | 'lg';
  className?: string;
  /** Nút của đúng một món: thành "Chọn nơi mua", mở ngăn các sàn. Không có (giỏ, combo, đại lý...) thì vẫn là "Nhận tư vấn". */
  productId?: string;
}

/** Nút duy nhất thay mọi lối đặt hàng khi khoá tạm ngưng bật. */
export function ConsultButton({ variant = 'button', fullWidth, size, className, productId }: ConsultButtonProps) {
  const [open, setOpen] = useState(false);
  const label = productId ? BUY_ELSEWHERE_CTA : ORDERING_PAUSED_CTA;
  const Icon = productId ? Store : MessageCircle;
  return (
    // Sheet ở portal nhưng sự kiện React vẫn nổi lên thẻ chứa nút: chặn để không mở luôn trang sản phẩm.
    <span className={fullWidth ? 'flex w-full' : 'inline-flex'} onClick={(e) => e.stopPropagation()}>
      {variant === 'icon' ? (
        <button type="button" aria-label={label} onClick={() => setOpen(true)} className={`inline-flex h-11 w-11 items-center justify-center text-stone-700 ${className ?? ''}`}>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-0 shadow-e1">
            <Icon size={18} aria-hidden />
          </span>
        </button>
      ) : (
        <Button fullWidth={fullWidth} size={size} className={className} onPress={() => setOpen(true)}>
          {label}
        </Button>
      )}
      {productId ? open && <MarketplaceSheet productId={productId} onClose={() => setOpen(false)} /> : <ConsultSheet open={open} onClose={() => setOpen(false)} />}
    </span>
  );
}

function MarketplaceSheet({ productId, onClose }: { productId: string; onClose: () => void }) {
  const path = `/products/${encodeURIComponent(productId)}`;
  const q = useQuery({
    queryKey: ['marketplace-links', productId],
    queryFn: () => coreHttp.get<ProductMarketplaceData>(`${path}/marketplace-links`),
    staleTime: 5 * 60_000,
  });
  const zaloPhone = usePublicConfig().tubuZaloPhone;
  const count = (platform: MarketplacePlatform) => countMarketplaceClick(productId, platform);
  const links = q.data && resolveMarketplaceLinks(q.data);
  return (
    <Sheet open onClose={onClose} title={BUY_ELSEWHERE_CTA}>
      <div className="flex flex-col gap-2 pb-2">
        {q.isPending && <p role="status" className="min-h-11 text-sm text-stone-700">Đang tải nơi bán…</p>}
        {q.isError && (
          <Button variant="secondary" fullWidth onPress={() => void q.refetch()}>
            Tải lại nơi bán
          </Button>
        )}
        {links?.map((l) => (
            <a
              key={l.platform}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => count(l.platform)}
              className="flex min-h-14 items-center justify-between gap-3 rounded-control border border-stone-200 px-4 py-2"
            >
              <span className="min-w-0">
                <span className="block font-semibold text-stone-900">{MARKETPLACE_LABELS[l.platform]}</span>
                <span className="block truncate text-sm text-stone-700">{l.shopName}</span>
              </span>
              <ExternalLink size={18} aria-hidden className="flex-none text-stone-700" />
            </a>
          ))}
        {links?.length === 0 ? (
          <ContactOptions />
        ) : (
          <a href={tubuZaloUrl(zaloPhone)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center text-sm font-semibold text-stone-700 underline">
            {BUY_ELSEWHERE_ASK_ZALO}
          </a>
        )}
      </div>
    </Sheet>
  );
}

export function ConsultSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <Sheet open onClose={onClose} title={ORDERING_PAUSED_CTA} description={ORDERING_PAUSED_NOTICE}>
      <ContactOptions />
    </Sheet>
  );
}

export function OrderingPausedNotice({ className }: { className?: string }) {
  return <p className={`text-sm text-stone-700 ${className ?? ''}`}>{ORDERING_PAUSED_NOTICE}</p>;
}
