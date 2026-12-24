'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ExternalClaimDailyFunnelDay, ScanFunnelStep, ScanShopStep } from '@tubutree/shared-types';
import { getExternalClaimDailyFunnel } from '@/lib/admin-client';
import { groupThousands } from '@/lib/external-claims';
import { LoadError, ScrollRegion } from './ui';

/** Nhãn mã kết quả của lượt gửi mã; mã lạ hiện nguyên mã để ops vẫn thấy số. */
const ERROR_LABELS: Record<string, string> = {
  UNMATCHED: 'Chưa thấy đơn',
  REJECTED_PHONE_MISMATCH: 'SĐT lệch',
  REJECTED_PHONE_CONFIRM_REQUIRED: 'Cần nhập lại SĐT',
  REJECTED_PHONE_CONFIRM_WRONG: 'Nhập SĐT sai',
  REJECTED_PHONE_CONFIRM_LOCKED: 'Khoá nhập SĐT',
  REJECTED_ALREADY_CLAIMED: 'Mã đã dùng',
  REJECTED_NOT_ELIGIBLE_USER: 'Tài khoản chưa đủ điều kiện',
  REJECTED_APP_ORDER: 'Đơn đặt trên app',
  REJECTED_TOO_OLD: 'Đơn quá cũ',
};

/** Phần trên của phễu (số phiên ẩn danh đi qua từng bước trước lúc gửi mã); cột chỉ hiện khi đã có số liệu, tức cờ đo đã bật. */
export const TOP_STEPS: readonly { key: ScanFunnelStep; label: string }[] = [
  { key: 'view', label: 'Mở trang' },
  { key: 'form', label: 'Thấy biểu mẫu' },
  { key: 'camera', label: 'Bật camera' },
  { key: 'manual', label: 'Gõ tay' },
  { key: 'decoded', label: 'Đọc được mã' },
];

/** Phần mua tiếp sau khi quét (kệ bán chạy cho khách chưa đăng nhập), cùng cách đếm phiên với phần trên. */
const SHOP_STEPS: readonly { key: ScanShopStep; label: string }[] = [
  { key: 'shelf', label: 'Thấy kệ hàng' },
  { key: 'add', label: 'Thêm giỏ từ kệ' },
  { key: 'order', label: 'Đặt đơn' },
];

/** Máy chủ bản cũ chưa trả `top` (web và API lên lệch nhau vài phút): coi là 0. */
const topOf = (d: ExternalClaimDailyFunnelDay, key: ScanFunnelStep): number => (d as Partial<ExternalClaimDailyFunnelDay>).top?.[key] ?? 0;

export const errorLabel = (code: string): string => ERROR_LABELS[code] ?? code;

/** '2026-12-13' → '13/12'. */
export const dayLabel = (key: string): string => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

export function errorTotal(d: ExternalClaimDailyFunnelDay): number {
  return Object.values(d.errors).reduce<number>((a, b) => a + b, 0);
}

/**
 * Phễu theo ngày 14 ngày: lượt gửi mã → khớp tự động / chờ duyệt / lỗi theo lý do, và ảnh đơn → duyệt / từ chối. Chỉ số đếm, không có tên
 * hay SĐT khách. Đóng sẵn để tab không dài thêm; dữ liệu chỉ tải khi mở.
 */
export function ExternalClaimsDailyFunnelCard() {
  const [opened, setOpened] = useState(false);
  return (
    <details
      data-external-daily-funnel
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) setOpened(true);
      }}
      className="rounded-card border border-stone-200 bg-stone-0"
    >
      <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-medium text-stone-900 sm:min-h-[36px]">
        Phễu theo ngày (14 ngày)
      </summary>
      {opened && <DailyBody />}
    </details>
  );
}

function DailyBody() {
  const q = useQuery({ queryKey: ['admin-external-claims-funnel-daily'], queryFn: getExternalClaimDailyFunnel, staleTime: 60_000 });
  const n = groupThousands;
  if (q.isError) {
    return (
      <div className="border-t border-stone-200 p-3">
        <LoadError onRetry={() => q.refetch()} retrying={q.isFetching}>
          Không tải được số liệu.
        </LoadError>
      </div>
    );
  }
  if (!q.data) {
    return (
      <p role="status" className="border-t border-stone-200 p-3 text-xs text-stone-500">
        Đang tải…
      </p>
    );
  }
  const days = [...q.data.days].reverse();
  const hasTop = days.some((d) => TOP_STEPS.some((s) => topOf(d, s.key) > 0));
  const hasShop = days.some((d) => d.shop !== undefined);
  const reasons = Array.from(new Set(days.flatMap((d) => Object.keys(d.errors)))).sort();
  return (
    <div className="space-y-2 border-t border-stone-200 p-3">
      <ScrollRegion label="Phễu tích điểm theo ngày">
        <table className={`w-full ${hasShop ? 'min-w-[1200px]' : hasTop ? 'min-w-[920px]' : 'min-w-[640px]'} text-left text-xs text-stone-800`}>
          <thead className="text-stone-600">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">Ngày</th>
              {hasTop && TOP_STEPS.map((s) => <th key={s.key} scope="col" data-top-col={s.key} className="px-2 py-1 text-right font-medium">{s.label}</th>)}
              <th scope="col" className="px-2 py-1 text-right font-medium">Gửi mã</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">Khớp tự động</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">Chờ duyệt</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">Lỗi</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">Ảnh đơn gửi</th>
              <th scope="col" className="px-2 py-1 text-right font-medium">Ảnh duyệt</th>
              <th scope="col" className={`py-1 pl-2 text-right font-medium ${hasShop ? 'pr-2' : ''}`}>Ảnh từ chối</th>
              {hasShop && SHOP_STEPS.map((s) => <th key={s.key} scope="col" data-shop-col={s.key} className="px-2 py-1 text-right font-medium">{s.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} data-daily-row={d.date} className="border-t border-stone-100">
                <th scope="row" className="py-1 pr-2 font-normal">{dayLabel(d.date)}</th>
                {hasTop && TOP_STEPS.map((s) => <td key={s.key} className="px-2 py-1 text-right">{n(topOf(d, s.key))}</td>)}
                <td className="px-2 py-1 text-right">{n(d.submissions)}</td>
                <td className="px-2 py-1 text-right">{n(d.matched)}</td>
                <td className="px-2 py-1 text-right">{n(d.review)}</td>
                <td className="px-2 py-1 text-right">{n(errorTotal(d))}</td>
                <td className="px-2 py-1 text-right">{n(d.photoSubmitted)}</td>
                <td className="px-2 py-1 text-right">{n(d.photoApproved)}</td>
                <td className={`py-1 pl-2 text-right ${hasShop ? 'pr-2' : ''}`}>{n(d.photoRejected)}</td>
                {hasShop && SHOP_STEPS.map((s) => <td key={s.key} className="px-2 py-1 text-right">{n(d.shop?.[s.key] ?? 0)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      {reasons.length > 0 && (
        <dl data-daily-reasons className="grid gap-x-6 gap-y-1 text-xs text-stone-800 sm:grid-cols-2">
          {reasons.map((code) => (
            <div key={code} className="flex justify-between gap-2">
              <dt className="text-stone-600">{errorLabel(code)}</dt>
              <dd>{n(days.reduce((a, d) => a + (d.errors[code] ?? 0), 0))}</dd>
            </div>
          ))}
        </dl>
      )}
      {hasTop && <p className="text-xs text-stone-500" data-top-note>Các cột đầu đếm số phiên trình duyệt (ẩn danh) đi qua từng bước trước lúc gửi mã; một phiên chỉ tính một lần mỗi bước, khách tắt theo dõi không có mặt ở đây.</p>}
      <p className="text-xs text-stone-500">Ngày tính theo giờ Việt Nam. Lỗi là lượt gửi không khớp đơn hoặc bị từ chối, tách theo lý do ở trên.</p>
    </div>
  );
}
