'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { listCoupons, updateCoupon, type AdminCoupon, type CouponStatusFilter } from '@/lib/admin-client';
import { formatDate } from '@/lib/format-date';
import { AdminPagination } from './admin-pagination';
import { useConfirm } from './confirm-dialog';
import { CouponEditDrawer, couponDates, couponOffer, couponState, couponUsed } from './coupon-edit-drawer';
import { BTN_SECONDARY, FIELD_CLASS, TOUCH_H, ToneBadge, chipClass, LoadError, ListSkeleton } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const PAGE_SIZE = 20;
const STATUS_FILTERS: { value: CouponStatusFilter; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'active', label: 'Đang chạy' },
  { value: 'upcoming', label: 'Sắp diễn ra' },
  { value: 'inactive', label: 'Đã tắt' },
  { value: 'expired', label: 'Đã hết hạn' },
];

/**
 * Danh sách mã đã tạo (ADMINOPS-8): mỗi mã một dòng ngắn và một nút Sửa; tắt/bật, gia hạn, tên hiển thị nằm trong ngăn sửa.
 * Voucher cá nhân sinh tự động (chào mừng, sinh nhật, mua chung...) không hiện trừ khi tìm đúng mã.
 * `actions`: nút của tab (tạo mã, thẻ in) đứng cùng hàng với bộ lọc.
 */
export function CouponList({ actions }: { actions?: ReactNode } = {}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [page, setPage] = useState(1);
  const listTopRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const [searchOpen, setSearchOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<CouponStatusFilter>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Bản chụp của mã đang sửa: lưu xong mã có thể rời bộ lọc đang xem (vd tắt mã khi lọc "Đang chạy") mà ngăn vẫn phải còn.
  const [editing, setEditing] = useState<AdminCoupon | null>(null);
  const q = useQuery({
    queryKey: ['admin-coupons', page, keyword, status],
    queryFn: () => listCoupons({ page, limit: PAGE_SIZE, q: keyword, status }),
  });
  const { data } = q;
  useEffect(() => {
    if (data) setEditing((cur) => cur && (data.data.find((c) => c.id === cur.id) ?? cur));
  }, [data]);
  const patch = useMutation({
    mutationFn: (v: { id: string; body: Parameters<typeof updateCoupon>[1]; done: string }) => updateCoupon(v.id, v.body),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: v.done });
      setEditing((cur) => (cur?.id === v.id ? { ...cur, ...v.body } : cur));
      void qc.invalidateQueries({ queryKey: ['admin-coupons'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const toggle = async (c: AdminCoupon) => {
    setMsg(null);
    if (c.isActive) {
      const ok = await confirm({
        title: `Tắt mã ${c.code}`,
        message: 'Khách sẽ không áp được mã này nữa (đơn đã đặt bằng mã vẫn giữ nguyên). Bật lại được bất cứ lúc nào.',
        confirmLabel: 'Tắt mã',
        tone: 'danger',
      });
      if (!ok) return;
    }
    patch.mutate({ id: c.id, body: { isActive: !c.isActive }, done: c.isActive ? `Đã tắt mã ${c.code}.` : `Đã bật lại mã ${c.code}.` });
  };

  const extend = async (c: AdminCoupon, dayKey: string, onDone: () => void) => {
    if (!dayKey) return;
    setMsg(null);
    const endAt = new Date(`${dayKey}T23:59:59+07:00`).toISOString();
    if (endAt < c.endAt) {
      const ok = await confirm({
        title: `Rút ngắn hạn mã ${c.code}`,
        message: `Rút ngắn hạn: mã hết hạn sớm với cả khách đã nhận. Hạn mới đến hết ${formatDate(endAt)}.`,
        confirmLabel: 'Rút ngắn hạn',
        tone: 'danger',
      });
      if (!ok) return;
    }
    patch.mutate({ id: c.id, body: { endAt }, done: `Đã đổi hạn mã ${c.code} đến hết ${formatDate(endAt)}.` }, { onSuccess: onDone });
  };

  const saveListing = (c: AdminCoupon, next: { listed: boolean; title: string | null }) => {
    setMsg(null);
    const done = next.listed ? `Mã ${c.code} sẽ hiện ở mục Nhận mã của khách.` : c.listed ? `Đã ẩn mã ${c.code} khỏi mục Nhận mã.` : `Đã lưu tên hiển thị của mã ${c.code}.`;
    patch.mutate({ id: c.id, body: { listed: next.listed, title: next.title }, done });
  };

  const pickStatus = (value: CouponStatusFilter) => {
    setStatus(value);
    setPage(1);
  };
  const search = (value: string) => {
    setKeyword(value.toUpperCase());
    setPage(1);
  };

  const total = q.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const now = Date.now();
  const count = q.data ? ` (${total})` : '';

  return (
    <section aria-label="Mã đã tạo" className="space-y-3">
      <h2 className="sr-only">Mã đã tạo{count}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Trạng thái mã" value={status} onChange={(e) => pickStatus(e.target.value as CouponStatusFilter)} className={`${FIELD_CLASS} ${TOUCH_H} flex-1 md:hidden`}>
          {STATUS_FILTERS.map((f) => (
            <option key={f.value || 'all'} value={f.value}>
              {f.label}
              {status === f.value ? count : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Tìm mã"
          aria-expanded={searchOpen}
          aria-controls={searchId}
          onClick={() => {
            // Đóng ô tìm thì bỏ luôn từ khoá: không để danh sách bị lọc bởi một ô đang ẩn.
            if (searchOpen && keyword) search('');
            flushSync(() => setSearchOpen(!searchOpen));
            if (!searchOpen) searchRef.current?.focus();
          }}
          className={`${BTN_SECONDARY} inline-flex min-w-[44px] shrink-0 items-center justify-center md:hidden`}
        >
          <Search aria-hidden="true" className="h-4 w-4" />
        </button>
        <input
          ref={searchRef}
          id={searchId}
          type="search"
          aria-label="Tìm mã"
          placeholder="Tìm mã"
          maxLength={64}
          value={keyword}
          onChange={(e) => {
            // Gõ ở màn rộng rồi thu nhỏ hay xoay máy: ô tìm phải còn hiện khi danh sách đang lọc theo nó.
            setSearchOpen(true);
            search(e.target.value);
          }}
          className={`${FIELD_CLASS} ${TOUCH_H} ${searchOpen ? '' : 'hidden'} order-last w-full md:order-none md:block md:w-36 lg:w-48`}
        />
        <div className="hidden flex-wrap gap-1 md:flex" role="group" aria-label="Lọc trạng thái mã">
          {STATUS_FILTERS.map((f) => (
            <button key={f.value || 'all'} type="button" aria-pressed={status === f.value} className={chipClass(status === f.value)} onClick={() => pickStatus(f.value)}>
              {f.label}
              {status === f.value && count && <span aria-hidden="true">{count}</span>}
            </button>
          ))}
        </div>
        {actions && <div className="flex shrink-0 gap-2 md:ml-auto">{actions}</div>}
      </div>
      {msg && !editing && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
      {q.isLoading && <ListSkeleton label="Đang tải danh sách mã" rows={4} className="h-16" />}
      {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được danh sách mã.</LoadError>}
      {q.data && q.data.data.length === 0 && <p className="text-sm text-stone-500">Chưa có mã nào khớp bộ lọc.</p>}
      <ul ref={listTopRef} className="scroll-mt-24 space-y-2">
        {q.data?.data.map((c) => {
          const st = couponState(c, now);
          return (
            <li
              key={c.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-sm lg:grid-cols-[14rem_minmax(0,1fr)_auto_auto]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-all font-mono font-semibold text-stone-900">{c.code}</span>
                <ToneBadge tone={st.tone}>{st.label}</ToneBadge>
              </div>
              <p className="text-xs text-stone-700 sm:text-sm">{couponOffer(c)}</p>
              <p className="col-span-2 mt-0.5 text-xs tabular-nums text-stone-500 lg:col-auto lg:mt-0">
                {couponDates(c)} · {couponUsed(c)}
              </p>
              <button
                type="button"
                aria-label={`Sửa mã ${c.code}`}
                className={`${BTN_SECONDARY} col-start-2 row-span-2 row-start-1 lg:col-auto lg:row-auto`}
                onClick={() => {
                  setMsg(null);
                  setEditing(c);
                }}
              >
                Sửa
              </button>
            </li>
          );
        })}
      </ul>
      <AdminPagination page={page} totalPages={pages} total={total} noun="mã" onPageChange={setPage} scrollTargetRef={listTopRef} />
      {editing && (
        <CouponEditDrawer
          key={editing.id}
          coupon={editing}
          pending={patch.isPending}
          msg={msg}
          onToggle={toggle}
          onExtend={extend}
          onSaveListing={saveListing}
          onClose={() => {
            setMsg(null);
            setEditing(null);
          }}
        />
      )}
      {dialog}
    </section>
  );
}
