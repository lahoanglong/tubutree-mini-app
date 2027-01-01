'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useContext, useState, type ReactNode } from 'react';
import { CalendarClock, ChevronDown, ChevronUp, Gift, Leaf, Ticket, Truck, type LucideIcon } from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { HOME_GIFT_HEIGHT } from '@tubutree/app-core/home-layout';
import type { NewCustomerOffer } from '@tubutree/app-core/api/loyalty';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { newCustomerOfferQuery } from '@tubutree/app-core/queries/loyalty';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase, useAuthRestoring } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { HomeRestoreHintContext } from '@/lib/home-restore-context';
import { homeText } from '@/lib/home-text';
import { earnPctOf, percentLabel } from '@/lib/points-boost';
import { LG_UP, MD_UP } from '@/lib/use-media-query';
import { Card, Icon, Skeleton, Text } from '@/components/mini';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { guestCartReminderOn, useGuestCartReminder } from '@/lib/guest-cart/reminder';
import type { GuestCartReminderProps } from './guest-cart-reminder';
import { useBreakpointSide } from './use-breakpoint-side';

// Chỉ khách còn giỏ cũ mới tải mã này. Tải hỏng thì giữ nguyên Quà khách mới, không làm vỡ Trang chủ.
const GuestCartReminder = lazy(() =>
  import('./guest-cart-reminder').then(
    (m) => ({ default: m.GuestCartReminder }),
    () => ({ default: ({ fallback }: GuestCartReminderProps) => <>{fallback}</> }),
  ),
);

interface Benefit {
  icon: LucideIcon;
  text: string;
  /** Bản ngắn cho dòng tóm tắt ở điện thoại: câu đủ xuống hai dòng cạnh nút hành động. */
  short?: string;
}

/**
 * 3 lợi ích mua trực tiếp, mọi con số lấy từ cấu hình công khai (không viết cứng ở đây). Thiếu số (API cũ chưa trả) thì bỏ
 * dòng đó thay vì hiện con số mặc định.
 */
export function directBenefits(cfg: PublicConfig): Benefit[] {
  const out: Benefit[] = [];
  const first = cfg.newCustomer?.firstOrderFreeShip;
  // Đơn đầu chỉ là ưu đãi RIÊNG khi ngưỡng đơn đầu thấp hơn ngưỡng chung (hoặc không có ngưỡng). Ngưỡng đơn đầu >= ngưỡng chung thì mọi đơn từ mức đó đều được miễn phí giao:
  // nói "cho đơn đầu tiên" sẽ khiến khách tưởng chỉ đơn đầu mới được, nên dùng câu chung.
  const firstIsExtra = first?.enabled && (first.minSubtotal <= 0 || first.minSubtotal < cfg.freeshipThreshold);
  if (!cfg.orderingPaused) {
    if (first?.enabled && firstIsExtra) {
      out.push({
        icon: Truck,
        text: first.minSubtotal > 0 ? homeText.newGift.freeShipFirstFrom(formatVnd(first.minSubtotal)) : homeText.newGift.freeShipFirst,
      });
    } else {
      const from = formatVnd(cfg.freeshipThreshold);
      out.push({ icon: Truck, text: homeText.newGift.freeShipFrom(from), short: homeText.newGift.freeShipFromShort(from) });
    }
  }
  const earnPct = cfg.loyalty ? earnPctOf(cfg.loyalty) : null;
  if (cfg.loyalty && earnPct != null) {
    out.push({ icon: Leaf, text: homeText.newGift.points(percentLabel(earnPct), formatVnd(cfg.loyalty.vndPerPointRedeem)) });
  }
  if (!cfg.orderingPaused) {
    out.push({ icon: CalendarClock, text: homeText.newGift.subscribe(Math.round(cfg.subscribeDiscountPct * 100)) });
  }
  return out;
}

/** Lời mời của khách web chưa đăng nhập (chủ chốt 07/12, UX-03): không nêu số tiền hay mã vì chưa chắc đăng nhập nào cũng nhận được; chỉ Web, Mini giữ lời hứa riêng. */
const WEB_MEMBER_INVITE = 'Đăng nhập Zalo để nhận ưu đãi thành viên';
/** Cùng lời mời cho dòng tóm tắt ở điện thoại: ở khổ 360 dòng đó chỉ rộng khoảng 175px, câu đủ bị cắt "…". */
const WEB_MEMBER_INVITE_SHORT = 'Ưu đãi cho thành viên Zalo';

function voucherTitle(v: NonNullable<NewCustomerOffer['welcomeVoucher']>): string {
  if (v.type === 'PERCENT') return homeText.newGift.voucherPercent(v.value);
  if (v.type === 'FREESHIP') return homeText.newGift.voucherFreeship;
  return homeText.newGift.voucherAmount(formatVnd(v.value));
}

/**
 * Quà khách mới trong dải ngữ cảnh của Trang chủ (D2-07b): voucher chào mừng của khách (nếu có) và 3 lợi ích mua trực tiếp. Chỉ khách chưa có
 * đơn theo định nghĩa đơn đầu của API (GET /me/new-customer-offer); khách chưa đăng nhập thì chỉ thấy phần lợi ích.
 * Thu gọn cao tối thiểu `HOME_GIFT_HEIGHT` (64px) ở điện thoại: icon + tiêu đề + câu lợi ích + nút hành động 44px cùng hàng; chữ dài hay cỡ chữ lớn thì xuống hàng và dải cao thêm, không cắt. Chi tiết mở bằng nút gập.
 * Chi tiết luôn mở từ md chỉ cho khách vãng lai (HTML server đã có dải cao đúng như vậy); khách có phiên giữ dải gọn tới lg, xem `openFromMd`.
 * Đang tải: khung chờ cùng chiều cao; lỗi tải hay thiếu cấu hình, hay khách không còn ưu đãi: vẽ `fallback` (thẻ thành viên) để dải không trống.
 * Khách chưa đăng nhập được hứa mã chào mừng theo cấu hình công khai và nút "Nhận quà" dẫn tới đăng nhập (như Mini App).
 */
export function NewCustomerGift({ initialConfig, fallback }: { initialConfig?: PublicConfig; fallback?: ReactNode } = {}) {
  const [expanded, setExpanded] = useState(false);
  const phase = useAuthPhase();
  const restoring = useAuthRestoring();
  const authed = phase === 'authenticated';
  const { user, zaloLoginConfigured } = useAuth();
  const userId = user?.id;
  // Khách có phiên chỉ biết là khách mới sau khi phiên và ưu đãi đã về, lúc đó HTML đầu đã vẽ dải ngữ cảnh 64px: ở md–lg dải nằm trên mọi khối
  // (từ lg nó đứng cột bên cạnh khối giới thiệu), nên mở chi tiết hay giữ khung chờ cao hơn 64px ở khổ đó đẩy cả trang xuống. Vậy chỉ khách vãng lai mở sẵn từ md.
  // Chốt theo lần dựng đầu: HTML vãng lai mà sau hydrate mới thấy cờ phiên (cookie mất, localStorage còn) vẫn giữ đúng chiều cao đã vẽ.
  const prebuiltRestore = useContext(HomeRestoreHintContext) !== null;
  const [openFromMd] = useState(() => !authed && !restoring && !prebuiltRestore);
  // Nút gập chỉ hiện dưới khổ mở sẵn; tiêu đề tĩnh và chi tiết (khi chưa mở) chỉ hiện từ khổ đó. Sau hydrate phần đang ẩn rời DOM.
  const side = useBreakpointSide(openFromMd ? MD_UP : LG_UP);
  // Cùng queryKey/hàm với usePublicConfig → một cache; cần trạng thái lỗi riêng để ẩn khối thay vì hiện giá trị dự phòng.
  // placeholderData (không phải initialData): HTML server vẫn có khối này, nhưng bản dựng ISR có thể cũ tới vài phút nên trình duyệt phải tải
  // cấu hình thật; initialData làm cache coi bản dựng sẵn là mới và các khối khác (lối tắt Đổi rác...) đọc nhầm cấu hình cũ.
  const cfgQ = useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000, ...(initialConfig ? { placeholderData: initialConfig } : {}) });
  const offerQ = useQuery({ ...newCustomerOfferQuery(coreHttp, userId), enabled: authed, retry: false });

  // Khách chưa đăng nhập còn giỏ bỏ dở: hàng đầu của dải nhường chỗ cho dòng nhắc giỏ. Chỉ tin cấu hình vừa hỏi máy chủ, không tin bản dựng sẵn.
  const reminder = useGuestCartReminder(phase === 'guest' && !cfgQ.isPlaceholderData && !cfgQ.data?.orderingPaused && guestCartReminderOn(cfgQ.data));
  const [reminderShown, setReminderShown] = useState(false);

  // Mất mạng lúc khôi phục phiên: chưa biết là ai nên không hứa gì. Đang khôi phục một phiên đã có, hay chưa biết có phải khách mới:
  // giữ chỗ bằng khung chờ cao bằng dải thật (cũng là chiều cao thẻ thành viên) để trang không nhảy. 'loading' mà không có cờ phiên là
  // khách vãng lai thật (HTML server dựng sẵn bản này nên Danh mục không nhảy sau hydrate).
  if (phase === 'unavailable') return fallback ?? null;
  if (cfgQ.isError || (authed && offerQ.isError)) return fallback ?? null;
  if (restoring || cfgQ.isPending || (authed && offerQ.isPending)) return <NewCustomerGiftSkeleton openFromMd={openFromMd} />;
  if (authed && offerQ.data?.isNewCustomer !== true) return fallback ?? null;

  const paused = cfgQ.data!.orderingPaused === true;
  const voucher = authed && !paused ? (offerQ.data?.welcomeVoucher ?? null) : null;
  // Khách chưa đăng nhập chưa có mã riêng: nói mệnh giá mã chào mừng từ cấu hình công khai (thiếu thì không hứa số), kèm nút đăng nhập để nhận.
  // Chỉ Zalo (và SĐT, chỉ hiện cùng Zalo) cấp mã khi đăng nhập; Email và Google tạo tài khoản chưa có SĐT nên không nhận mã (isRealUser).
  // Cờ máy chủ loginZaloFirst là tín hiệu Zalo web dùng được (tắt có chủ ý khi chưa duyệt); biến build zaloLoginConfigured chỉ chặn thêm.
  const zaloUsable = cfgQ.data!.loginZaloFirst === true && zaloLoginConfigured !== false;
  const promised = authed || paused || !zaloUsable ? null :(cfgQ.data!.newCustomer?.welcomeVoucher ?? null);
  const benefits = directBenefits(cfgQ.data!);
  if (paused && benefits.length === 0) return fallback ?? null;
  const minOrderShort = (min: number | null | undefined) => (min ? homeText.newGift.voucherMinOrder(formatVnd(min)).toLowerCase() : null);
  const headline = voucher
    ? [homeText.newGift.voucherShort(voucherAmountText(voucher)), minOrderShort(voucher.minOrder)].filter(Boolean).join(' · ')
    : promised && promised.amount > 0
      ? WEB_MEMBER_INVITE_SHORT
      : (benefits[0]!.short ?? benefits[0]!.text);
  const voucherDetail = voucher
    ? [voucher.minOrder ? homeText.newGift.voucherMinOrder(formatVnd(voucher.minOrder)) : null, homeText.newGift.voucherExpires(formatDate(voucher.endAt))]
        .filter(Boolean)
        .join(' · ')
    : null;

  const giftRow = (
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-sm)', minHeight: HOME_GIFT_HEIGHT, boxSizing: 'border-box', padding: 'var(--space-inline-xs) var(--space-inline-md) var(--space-inline-xs) var(--space-inline-lg)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Điện thoại: nút gập (Mini App). Từ khổ chi tiết luôn mở sẵn, nút ẩn hẳn (không còn trong cây trợ năng) và tiêu đề là chữ tĩnh. */}
            {side !== 'above' && (
              <div className={openFromMd ? 'md:hidden' : 'lg:hidden'}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`${homeText.newGift.title}: ${headline}. ${expanded ? homeText.newGift.collapse : homeText.newGift.expand}`}
                  className="tubu-press"
                  onClick={() => setExpanded((v) => !v)}
                  style={{ width: '100%', minHeight: 44, display: 'flex', alignItems: 'center', gap: 'var(--space-inline-sm)', padding: 0, border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  <Icon icon={Gift} tone="brand" />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-xs)' }}>
                      <Text variant="label" as="div">
                        {homeText.newGift.title}
                      </Text>
                      <Icon icon={expanded ? ChevronUp : ChevronDown} size="sm" tone="muted" />
                    </span>{' '}
                    {/* Không khoá chiều cao dòng bằng px, không `overflow: hidden`: chân chữ và cỡ chữ lớn phải còn nguyên, dải cao thêm khi cần. */}
                    {/* Từ khổ chi tiết luôn mở sẵn thì mã và điều kiện đã nằm ở khối chi tiết ngay bên dưới: ẩn dòng tóm tắt để không nói một ưu đãi hai lần (UX-12). */}
                    <span data-testid="new-customer-gift-headline" className={openFromMd ? 'md:hidden' : 'lg:hidden'}>
                      <Text variant="caption" tone="secondary" as="div" style={{ lineHeight: 1.5 }}>
                        {headline}
                      </Text>
                    </span>
                  </span>
                </button>
              </div>
            )}
            {side !== 'below' && (
              <div className={`hidden min-h-11 min-w-0 items-center gap-2 ${openFromMd ? 'md:flex' : 'lg:flex'}`}>
                <Icon icon={Gift} tone="brand" />
                <Text variant="label" as="div">
                  {homeText.newGift.title}
                </Text>
              </div>
            )}
          </div>
          {promised && promised.amount > 0 ? (
            <Link href="/dang-nhap" aria-label={homeCopy.guestGift.cta} className="zaui-btn zaui-btn-primary tubu-btn" style={CTA_STYLE}>
              <span>{homeCopy.guestGift.ctaShort}</span>
            </Link>
          ) : (
            <Link href="/san-pham" className="zaui-btn zaui-btn-secondary tubu-btn" style={CTA_STYLE}>
              <span>{homeText.newGift.cta}</span>
            </Link>
          )}
        </div>
  );

  return (
    <section aria-label={reminderShown ? fillWebCopy('guestCart.reminder.region') : homeText.newGift.title}>
      <Card variant="flat" padding={0}>
        {reminder.due ? (
          <Suspense fallback={giftRow}>
            <GuestCartReminder fallback={giftRow} paused={expanded} onShownChange={setReminderShown} onHide={reminder.hide} />
          </Suspense>
        ) : (
          giftRow
        )}
        {/* Điện thoại: mở bằng nút gập. Từ md (khách có phiên: từ lg) luôn mở: bề ngang đủ chỗ cho quyền lợi, không bắt khách bấm mũi tên để thấy mã và ba lợi ích. */}
        {(expanded || side !== 'below') && (
          <div data-testid="new-customer-gift-details" className={expanded ? undefined : openFromMd ? 'hidden md:block' : 'hidden lg:block'}>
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
                      {WEB_MEMBER_INVITE}
                    </Text>
                  </div>
                </div>
              )}
              <Text variant="caption" tone="secondary" as="p" style={{ marginTop: 12 }}>
                {homeText.newGift.benefitsTitle}
              </Text>
              <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0 md:grid md:grid-cols-3 md:gap-4 lg:flex lg:flex-col lg:gap-2">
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
          </div>
        )}
      </Card>
    </section>
  );
}

function NewCustomerGiftSkeleton({ openFromMd }: { openFromMd: boolean }) {
  return (
    // Từ khổ chi tiết luôn mở, khối thật cao hơn dải gọn của điện thoại: khung chờ cao theo đó để thẻ về không đẩy các khối dưới.
    <div data-testid="new-customer-gift-loading" aria-hidden="true" className={openFromMd ? 'md:h-64' : 'lg:h-64'}>
      <Skeleton height="100%" radius="var(--radius-card)" style={{ minHeight: HOME_GIFT_HEIGHT }} />
    </div>
  );
}

function voucherAmountText(v: NonNullable<NewCustomerOffer['welcomeVoucher']>): string {
  if (v.type === 'PERCENT') return `${v.value}%`;
  if (v.type === 'FREESHIP') return 'miễn phí giao hàng';
  return formatVnd(v.value);
}

/** Link dựng như Button secondary của Mini App (cùng lớp zaui-btn, cao 44, bo theo token) để mở thẳng /san-pham như một liên kết thật. */
const CTA_STYLE = {
  minWidth: 0,
  minHeight: 44,
  // Đệm hẹp hơn nút thường để dòng tóm tắt bên trái đủ một dòng ở khổ 390.
  paddingInline: 'var(--space-inline-md)',
  borderRadius: 'var(--radius-control)',
  fontWeight: 600,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  textDecoration: 'none',
} as const;
