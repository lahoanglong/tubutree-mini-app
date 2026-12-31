'use client';

import { useContext, useLayoutEffect, useState } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { MessageCircle, MessageSquare, Phone } from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { ORDERING_PAUSED_CTA, ORDERING_PAUSED_NOTICE } from '@tubutree/app-core/commerce/ordering-pause';
import { tubuZaloUrl } from '@tubutree/app-core/order-zalo';
import { publicConfigQuery, supportContactQuery } from '@tubutree/app-core/queries/config';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button } from '@/components/mini/button';
import { Sheet } from '@/components/ui/sheet';
import { coreHttp } from '@/lib/core-http';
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
}

/** Nút duy nhất thay mọi lối đặt hàng khi khoá tạm ngưng bật: mở ngăn chọn Zalo hoặc gọi hotline. */
export function ConsultButton({ variant = 'button', fullWidth, size, className }: ConsultButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    // Sheet ở portal nhưng sự kiện React vẫn nổi lên thẻ chứa nút: chặn để không mở luôn trang sản phẩm.
    <span className={fullWidth ? 'flex w-full' : 'inline-flex'} onClick={(e) => e.stopPropagation()}>
      {variant === 'icon' ? (
        <button type="button" aria-label={ORDERING_PAUSED_CTA} onClick={() => setOpen(true)} className={`inline-flex h-11 w-11 items-center justify-center text-stone-700 ${className ?? ''}`}>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-0 shadow-e1">
            <MessageCircle size={18} aria-hidden />
          </span>
        </button>
      ) : (
        <Button fullWidth={fullWidth} size={size} className={className} onPress={() => setOpen(true)}>
          {ORDERING_PAUSED_CTA}
        </Button>
      )}
      <ConsultSheet open={open} onClose={() => setOpen(false)} />
    </span>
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
