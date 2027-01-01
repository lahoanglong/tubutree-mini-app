import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSmartNavigate } from '../../lib/smart-nav';
import { CalendarClock, ChevronDown, ChevronUp, Gift, Leaf, Ticket, Truck, type LucideIcon } from 'lucide-react';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { HOME_GIFT_HEIGHT } from '@tubutree/app-core/home-layout';
import { getNewCustomerOffer, type NewCustomerOffer } from '../../services/account-api';
import { getErrorMessage } from '../../services/api';
import { fetchHasAnyOrder, getPublicConfig, type PublicConfig } from '../../services/shop-api';
import { useAuthStore } from '../../store/auth';
import { isGuestUser } from '../../utils/guest-user';
import { vi } from '../../i18n/vi';
import { SUBSCRIPTIONS_IN_MINIAPP } from '../../utils/features';
import { formatDate, formatVnd } from '../../utils/format';
import { haptic } from '../../utils/haptic';
import { earnPctOf, percentLabel } from '@tubutree/app-core/loyalty-copy';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Icon } from '../ui/icon';
import { Skeleton } from '../ui/skeleton';
import { Text } from '../ui/text';
import { useOrderingPaused } from '../consult/ordering-paused';

const SECTION_PAD = '0 16px';

interface Benefit {
  icon: LucideIcon;
  text: string;
  /** Bản ngắn cho dòng tóm tắt: câu đủ xuống hai dòng cạnh nút hành động. */
  short?: string;
}

/**
 * Các lợi ích mua trực tiếp (giao hàng, điểm, và giảm khi đặt định kỳ nếu Mini App đang mở định kỳ), mọi con số lấy từ cấu hình công khai (không viết cứng ở đây). Thiếu số (API cũ chưa trả) thì bỏ
 * dòng đó thay vì hiện con số mặc định.
 */
export function directBenefits(cfg: PublicConfig, orderingPaused = false): Benefit[] {
  const out: Benefit[] = [];
  const first = cfg.newCustomer?.firstOrderFreeShip;
  if (orderingPaused) {
    // Đang tạm ngưng đặt hàng thì không hứa miễn phí giao.
  } else if (first?.enabled) {
    out.push({
      icon: Truck,
      text: first.minSubtotal > 0 ? vi.home.newGift.freeShipFirstFrom(formatVnd(first.minSubtotal)) : vi.home.newGift.freeShipFirst,
    });
  } else {
    const from = formatVnd(cfg.freeshipThreshold);
    out.push({ icon: Truck, text: vi.home.newGift.freeShipFrom(from), short: vi.home.newGift.freeShipFromShort(from) });
  }
  const earnPct = cfg.loyalty ? earnPctOf(cfg.loyalty) : null;
  if (cfg.loyalty && earnPct != null) {
    out.push({ icon: Leaf, text: vi.home.newGift.points(percentLabel(earnPct), formatVnd(cfg.loyalty.vndPerPointRedeem)) });
  }
  if (SUBSCRIPTIONS_IN_MINIAPP && !orderingPaused) {
    out.push({ icon: CalendarClock, text: vi.home.newGift.subscribe(Math.round(cfg.subscribeDiscountPct * 100)) });
  }
  return out;
}

function voucherAmountText(v: NonNullable<NewCustomerOffer['welcomeVoucher']>): string {
  if (v.type === 'PERCENT') return `${v.value}%`;
  if (v.type === 'FREESHIP') return 'freeship';
  return formatVnd(v.value);
}

function voucherTitle(v: NonNullable<NewCustomerOffer['welcomeVoucher']>): string {
  if (v.type === 'PERCENT') return vi.home.newGift.voucherPercent(v.value);
  if (v.type === 'FREESHIP') return vi.home.newGift.voucherFreeship;
  return vi.home.newGift.voucherAmount(formatVnd(v.value));
}

export interface NewCustomerGiftProps {
  /** Vẽ thay khi khách không còn ưu đãi này (đã có đơn, lỗi tải, thiếu cấu hình): dải ngữ cảnh không để trống. */
  fallback?: ReactNode;
}

/**
 * Khối "Quà khách mới" ở Trang chủ (D2-07b): voucher chào mừng của khách (nếu có) và các lợi ích mua trực tiếp. Chỉ khách chưa có
 * đơn theo định nghĩa đơn đầu của API (GET /me/new-customer-offer); khách chưa đăng nhập thì chỉ thấy phần lợi ích.
 * Thu gọn là một hàng cao ít nhất `HOME_GIFT_HEIGHT` (biểu tượng, tiêu đề, câu lợi ích, nút); phần chi tiết chỉ mở khi khách chạm.
 * Câu lợi ích xuống dòng, không cắt "…": nó mang điều kiện đơn tối thiểu của quà đang hứa.
 * Đang tải: khung chờ cùng chiều cao. Lỗi tải hay thiếu cấu hình không được hiện số suy đoán: vẽ `fallback` (không có thì không vẽ gì).
 */
export function NewCustomerGift({ fallback }: NewCustomerGiftProps) {
  const navigate = useSmartNavigate();
  const paused = useOrderingPaused();
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const userId = useAuthStore((s) => s.user?.id);
  const user = useAuthStore((s) => s.user);
  const ensurePhoneOrThrow = useAuthStore((s) => s.ensurePhoneOrThrow);
  // Tài khoản khách (vào bằng thiết bị, chưa liên kết Zalo): máy chủ cố ý trả isNewCustomer=false để không hứa quà nó không phát.
  // Đây lại là nhóm cần mồi nhất, nên vẫn hiện lợi ích và mời liên kết Zalo để nhận quà; quà chỉ vào ví sau khi liên kết.
  const guestAccount = authed && user ? isGuestUser(user) : false;
  const [expanded, setExpanded] = useState(false);
  const [linking, setLinking] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [linkFailure, setLinkFailure] = useState<string>(homeCopy.guestGift.failed);
  // Cùng queryKey/hàm với usePublicConfig → một cache; cần trạng thái lỗi riêng để ẩn khối thay vì hiện giá trị dự phòng.
  const cfgQ = useQuery({ queryKey: ['public-config'], queryFn: getPublicConfig, staleTime: 5 * 60_000 });
  const offerQ = useQuery({
    queryKey: ['new-customer-offer', userId],
    queryFn: getNewCustomerOffer,
    enabled: authed && !guestAccount,
    retry: false,
  });

  // Máy chủ không phân biệt được tài khoản khách đã có đơn (luôn trả isNewCustomer=false), nên hỏi riêng đã có đơn chưa (khối của
  // /home/me, lùi về danh sách đơn): đã có đơn thì không hứa quà chào mừng dành cho khách chưa mua.
  const ordersQ = useQuery({ queryKey: ['orders', 'home-has-any', userId], queryFn: fetchHasAnyOrder, enabled: guestAccount, retry: false });
  const guestHasOrders = guestAccount && ordersQ.data === true;

  // Chưa biết có phải khách mới: giữ chỗ bằng khung chờ cao bằng dải thật (cũng là chiều cao thẻ thành viên) để trang không nhảy.
  // Lỗi tải hay thiếu cấu hình thì thu lại: khối quảng bá phụ, không đáng một thẻ lỗi và không được hiện số suy đoán.
  if (cfgQ.isError || (authed && !guestAccount && offerQ.isError) || (guestAccount && ordersQ.isError)) return fallback ?? null;
  if (cfgQ.isPending || (authed && !guestAccount && offerQ.isPending) || (guestAccount && ordersQ.isPending)) return <NewCustomerGiftSkeleton />;
  if (guestAccount && guestHasOrders) return fallback ?? null;
  if (authed && !guestAccount && offerQ.data?.isNewCustomer !== true) return fallback ?? null;

  const voucher = authed && !guestAccount && !paused ? (offerQ.data?.welcomeVoucher ?? null) : null;
  // Khách chưa có mã riêng: nói mệnh giá mã chào mừng từ cấu hình công khai (thiếu thì không hứa số).
  const promised = guestAccount && !paused ? (cfgQ.data!.newCustomer?.welcomeVoucher ?? null) : null;
  const benefits = directBenefits(cfgQ.data!, paused);
  if (paused && benefits.length === 0) return fallback ?? null;
  // Dòng tóm tắt dưới tiêu đề: mã chào mừng (nếu có) kèm đơn tối thiểu, không thì lợi ích đầu tiên.
  const headline = voucher
    ? [vi.home.newGift.voucherShort(voucherAmountText(voucher)), voucher.minOrder ? vi.home.newGift.voucherMinOrder(formatVnd(voucher.minOrder)).toLowerCase() : null].filter(Boolean).join(' · ')
    : promised && promised.amount > 0
      ? [vi.home.newGift.voucherShort(formatVnd(promised.amount)), promised.minOrder ? vi.home.newGift.voucherMinOrder(formatVnd(promised.minOrder)).toLowerCase() : null].filter(Boolean).join(' · ')
      : (benefits[0]!.short ?? benefits[0]!.text);

  const linkZalo = async () => {
    setLinking('busy');
    try {
      const phone = await ensurePhoneOrThrow();
      // null = khách bấm từ chối ở hộp xin số điện thoại của Zalo (không phải lỗi máy chủ): nói rõ lý do và cách nhận lại, không hỏi lại tự động.
      setLinkFailure(homeCopy.guestGift.declined);
      setLinking(phone ? 'idle' : 'failed');
    } catch (err) {
      setLinkFailure(getErrorMessage(err));
      setLinking('failed');
    }
  };

  const voucherDetail: ReactNode = voucher
    ? [voucher.minOrder ? vi.home.newGift.voucherMinOrder(formatVnd(voucher.minOrder)) : null, vi.home.newGift.voucherExpires(formatDate(voucher.endAt))]
        .filter(Boolean)
        .join(' · ')
    : null;

  return (
    <section aria-label={vi.home.newGift.title} style={{ padding: SECTION_PAD }}>
      <Card variant="flat" padding={0}>
        <div style={{ minHeight: HOME_GIFT_HEIGHT, boxSizing: 'border-box', padding: '4px var(--space-inline-md) 4px var(--space-inline-lg)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-inline-sm)' }}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${vi.home.newGift.title}: ${headline}. ${expanded ? vi.home.newGift.collapse : vi.home.newGift.expand}`}
            className="tubu-press"
            onClick={() => {
              haptic('light');
              setExpanded((v) => !v);
            }}
            style={{ flex: '1 1 144px', minWidth: 0, minHeight: 44, display: 'flex', alignItems: 'center', gap: 8, padding: 0, border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
          >
            <Icon icon={Gift} tone="brand" style={{ flex: '0 0 auto' }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-xs)', minWidth: 0 }}>
                <Text variant="label" as="div" style={{ minWidth: 0 }}>
                  {vi.home.newGift.title}
                </Text>
                <Icon icon={expanded ? ChevronUp : ChevronDown} size="sm" tone="muted" style={{ flex: '0 0 auto' }} />
              </span>
              <Text variant="caption" tone="secondary" as="div">
                {headline}
              </Text>
            </span>
          </button>
          {guestAccount ? (
            !paused && (
              <Button
                loading={linking === 'busy'}
                aria-label={homeCopy.guestGift.cta}
                onPress={() => {
                  haptic('light');
                  return linkZalo();
                }}
                style={{ minWidth: 0, flex: '0 0 auto' }}
              >
                {homeCopy.guestGift.ctaShort}
              </Button>
            )
          ) : (
            <Button
              variant="secondary"
              onPress={() => {
                haptic('light');
                navigate('/browse');
              }}
              style={{ minWidth: 0, flex: '0 0 auto' }}
            >
              {vi.home.newGift.cta}
            </Button>
          )}
        </div>
        {linking === 'failed' && (
          <Text variant="caption" tone="danger" as="p" style={{ margin: 0, padding: '0 16px 8px' }}>
            {linkFailure}
          </Text>
        )}
        {expanded && (
          <div style={{ padding: '0 16px 16px' }}>
            {voucher && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 4 }}>
                <Icon icon={Ticket} tone="brand" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Text variant="label" as="div">
                    {voucherTitle(voucher)}
                  </Text>
                  <Text variant="caption" tone="secondary" as="div">
                    {voucherDetail}
                  </Text>
                </div>
              </div>
            )}
            {promised && promised.amount > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 4 }}>
                <Icon icon={Ticket} tone="brand" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Text variant="label" as="div">
                    {vi.home.newGift.voucherAmount(formatVnd(promised.amount))}
                  </Text>
                  <Text variant="caption" tone="secondary" as="div">
                    {[promised.minOrder ? vi.home.newGift.voucherMinOrder(formatVnd(promised.minOrder)) : null, guestAccount ? homeCopy.guestGift.ctaHint : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </div>
              </div>
            )}
            <Text variant="caption" tone="secondary" as="p" style={{ marginTop: 12 }}>
              {vi.home.newGift.benefitsTitle}
            </Text>
            <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {benefits.map((b) => (
                <li key={b.text} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <Icon icon={b.icon} size="sm" tone="brand" style={{ flex: '0 0 auto', marginTop: 3 }} />
                  <Text variant="body-sm" tone="secondary">
                    {b.text}
                  </Text>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </section>
  );
}

function NewCustomerGiftSkeleton() {
  return (
    <div data-testid="new-customer-gift-loading" aria-hidden="true" style={{ padding: SECTION_PAD }}>
      <Skeleton height={HOME_GIFT_HEIGHT} radius="var(--radius-card)" />
    </div>
  );
}
