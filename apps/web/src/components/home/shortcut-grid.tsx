'use client';

import Link from 'next/link';
import { Apple, BookOpen, ChevronRight, Flower2, FlaskConical, Gift, RefreshCw, Recycle, Sprout, Ticket, Users, Zap, type LucideIcon } from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { zoneFreeshipNote } from '@tubutree/app-core/commerce/zone-tabs';
import { homeRecycleRow, SHORTCUT_TINT_VARS } from '@tubutree/app-core/home-layout';
import { serviceGridCells, type ServiceCellId } from '@/lib/home-service-grid';
import { useAuthPhase } from '@/lib/auth-phase';
import { useRecycleOpenRequests } from '@/lib/use-recycle-open-requests';
import { useEngagementDots } from '@/lib/use-engagement-dots';
import { usePublicConfig } from '@/lib/use-public-config';
import { Icon } from '@/components/mini';

const ICONS: Record<ServiceCellId, LucideIcon> = {
  food: Apple,
  flower: Flower2,
  enzyme: FlaskConical,
  guides: BookOpen,
  garden: Sprout,
  refill: Recycle,
  combo: Gift,
  voucher: Ticket,
  flash: Zap,
  groupBuy: Users,
  subscription: RefreshCw,
};

/**
 * Lối tắt Trang chủ web kiểu sàn: dòng nhắc "Đổi rác lấy quà" (`homeRecycleRow`) rồi LƯỚI 8 ICON DỊCH VỤ NHANH 2x4 (`serviceGridCells`: Thực phẩm, Hoa tươi, Enzyme, Cẩm nang,
 * Vườn Xanh, Đổi vỏ Refill, Combo, Mã giảm giá). Mọi ô là liên kết thật (crawler, mở tab mới), dựng tĩnh ngay từ khung hình đầu nên CLS = 0 (ô cao cố định, luôn 2 hàng).
 * Khu chưa bật cờ thì ô đó nhường chỗ cho lối đang chạy thật (xem `serviceGridCells`). Ô Vườn Xanh mang chấm "có việc hôm nay" (chỉ vẽ sau khi tải nhiệm vụ của khách đã đăng nhập).
 */
export function ShortcutGrid({ initialConfig, flashLive }: { initialConfig?: PublicConfig; /** `false` = đã biết không có suất Giờ vàng nào có món. `undefined` = chưa biết (giữ). */ flashLive?: boolean }) {
  const cfg = usePublicConfig(initialConfig);
  const authed = useAuthPhase() === 'authenticated';
  const wastePaused = cfg.isLoaded && !cfg.waste.enabled;
  const recycleOpenRequests = useRecycleOpenRequests(authed, wastePaused);
  // Cùng khoá truy vấn với thanh đáy nên không thêm lệnh gọi.
  const gardenDot = useEngagementDots(true, 0).garden;

  const recycle = homeRecycleRow({ wastePausedWithOpenRequests: wastePaused && recycleOpenRequests });
  const recycleTint = SHORTCUT_TINT_VARS.sage;
  const cells = serviceGridCells(cfg, { gardenDot, flashLive });
  // Cùng dòng với thanh khu của Mini App: chỉ khi có khu Thực phẩm/Hoa và ngưỡng đã là số thật của máy chủ (bản dựng sẵn ở server cũng tính là thật).
  const zoneNote = cfg.isLoaded && cells.some((c) => c.id === 'food' || c.id === 'flower') ? zoneFreeshipNote(cfg.freeshipThreshold) : null;

  return (
    <section aria-label={homeCopy.shortcuts.title} data-testid="shortcut-grid">
      <Link href={recycle.webHref} data-testid="home-recycle-row" data-pillar="recycle" aria-label={`${recycle.title}. ${recycle.line}`} className="tubu-recycle-row tubu-press">
        <span aria-hidden="true" className="tubu-recycle-row-icon" style={{ background: recycleTint.bg, color: recycleTint.fg }}>
          <Icon icon={Recycle} size="md" tone="current" />
        </span>
        <span className="tubu-recycle-row-text">
          <span className="tubu-recycle-row-title">{recycle.title}</span>
          {' '}
          <span className="tubu-recycle-row-line">{recycle.line}</span>
        </span>
        <span aria-hidden="true" className="tubu-recycle-row-chev">
          <Icon icon={ChevronRight} size="sm" tone="current" />
        </span>
      </Link>
      <div className="tubu-shortcut-grid" data-testid="service-grid">
        {cells.map((c) => {
          const tint = SHORTCUT_TINT_VARS[c.tint];
          return (
            <Link key={c.id} href={c.href} data-service={c.id} data-pillar={c.id === 'flash' ? 'retail' : c.id} aria-label={c.ariaLabel} className="tubu-shortcut-cell tubu-press">
              <span aria-hidden="true" className="tubu-shortcut-icon" style={{ background: tint.bg, color: tint.fg }}>
                <Icon icon={ICONS[c.id]} size="md" tone="current" />
                {c.dot && <span data-testid="garden-card-dot" className="tubu-remind-dot tubu-remind-dot--card" />}
              </span>
              <span data-shortcut-label="" className="tubu-shortcut-label">
                {c.label}
              </span>
            </Link>
          );
        })}
      </div>
      {zoneNote && (
        <p data-testid="zone-freeship-note" className="text-caption m-0 flex items-center" style={{ minHeight: 'calc(var(--space-inset-page) * 1.5)', color: 'var(--color-text-success)' }}>
          {zoneNote}
        </p>
      )}
    </section>
  );
}
