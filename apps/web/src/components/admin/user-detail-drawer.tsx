'use client';

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@/lib/shop-client';
import {
  forfeitUserCommissions,
  getUserDetail,
  getWasteUserFlags,
  revokeUserSessions,
  setStaffPermissions,
  setWasteUserFlags,
  STAFF_PERMISSION_LABELS,
  type AdminUserDetail,
  type AdminUserEvent,
  type StaffPermission,
} from '@/lib/admin-client';
import { ORDER_STATUS_LABELS } from '@/lib/export-csv';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { pointsDebtAmount, pointsReasonDetail, walletTxLabel } from '@/lib/ledger-labels';
import { MARKETPLACE_POINTS_ORDER_ONLY_NOTE } from '@tubutree/shared-types';
import { formatCount, pointsSummary } from '@/lib/checkout-points';
import { GoodwillCreditSection } from './goodwill-credit-section';
import { SideDrawer } from './side-drawer';
import { BTN_DANGER_OUTLINE, BTN_PRIMARY, BTN_SECONDARY, Notice, ToneBadge, LoadError } from './ui';
import { useConfirm } from './confirm-dialog';
import { actionErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';

// Mọi lệnh ghi trong ngăn này có ô lý do do admin gõ (DTO kiểm độ dài): reloadWhenStale(..., true) coi 400 là lỗi nhập hiện tại chỗ, chỉ 404/409 chờ tải lại.
// Quy tắc chỉ quyết định việc CHỜ tải lại trước khi nhả khoá: lỗi khác nhả ngay, và trên production MutationCache vẫn làm cũ khoá `admin-*` ở lỗi đó.

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả tiêu điểm về body khi nút đang giữ tiêu điểm bị disabled. */
const BUSY_CLASS = 'aria-disabled:opacity-60';

const ROLE_LABELS: Record<string, string> = {
  CUSTOMER: 'Khách hàng',
  AFFILIATE: 'CTV',
  DEALER: 'Đại lý',
  STAFF: 'Nhân viên',
  ADMIN: 'Quản trị',
};
const roleLabel = (r: string | null) => (r ? (ROLE_LABELS[r] ?? r) : '—');
const onOff = (v: string | null) => (v === 'true' ? 'Bật' : v === 'false' ? 'Tắt' : '—');
const permLabel = (v: string | null) => (v ? v.split(',').join(' + ') : 'không có');

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
        {title}
        {count !== undefined && ` (${count})`}
      </h3>
      <div className="mt-2 text-sm">{children}</div>
    </section>
  );
}

// Dòng STOREFRONT_PARTNER lưu `<id gian hàng>` hoặc `<id gian hàng>:ADMIN_TOGGLE` (admin bật tay): chỉ phần sau đánh dấu là nội bộ.
const ADMIN_TOGGLE_SUFFIX = ':ADMIN_TOGGLE';
function partnerReasonLabel(reason: string): string {
  return reason.endsWith(ADMIN_TOGGLE_SUFFIX)
    ? `gian hàng ${reason.slice(0, -ADMIN_TOGGLE_SUFFIX.length)} · admin bật tay`
    : `gian hàng ${reason}`;
}

const EXPORT_LABEL: Record<string, string> = {
  'orders/export': 'Xuất đơn hàng',
  'users/export': 'Xuất người dùng',
  'order-items/export': 'Xuất dòng hàng',
  'exports/tax': 'Xuất thuế TNCN CTV',
  'exports/payouts': 'Xuất lệnh rút tiền',
  'exports/refunds': 'Xuất hoàn tiền khách',
  'exports/ctv-links': 'Xuất hoa hồng CTV theo link',
};

function EventLine({ e }: { e: AdminUserEvent }) {
  const what =
    e.kind === 'ROLE'
      ? `Vai trò ${roleLabel(e.fromValue)} → ${roleLabel(e.toValue)}`
      : e.kind === 'STAFF_PERMISSIONS'
        ? `Nhóm việc ${permLabel(e.fromValue)} → ${permLabel(e.toValue)}`
        : e.kind === 'STOREFRONT_PARTNER'
          ? `Gian hàng đối tác: ${onOff(e.fromValue)} → ${onOff(e.toValue)}`
          : e.kind === 'COMMISSION_FORFEIT'
            ? `Huỷ hoa hồng chờ rút ${formatVnd(Number(e.fromValue ?? 0))}`
            : e.kind === 'WALLET_FORFEIT'
              ? `Xoá tài khoản: bỏ số dư Ví ${formatVnd(Number(e.fromValue ?? 0))}`
            : e.kind === 'AFFILIATE_REVOKE'
              ? e.toValue
                ? 'Thu hồi quyền CTV'
                : 'Mở lại quyền CTV'
              : e.kind === 'SESSIONS_REVOKED'
                ? `Cắt mọi phiên đăng nhập${e.toValue ? ` (${e.toValue} phiên)` : ''}`
              : e.kind === 'ZALO_LINKED'
                ? 'Tài khoản Email đã gắn Zalo'
              : e.kind === 'ZALO_LINK_CONFLICT'
                ? 'Gắn Zalo bị từ chối: Zalo thuộc tài khoản khác'
              : e.kind === 'ACCOUNT_MERGED'
                ? 'Admin gộp tài khoản'
              : e.kind === 'POINTS_TRANSFER_LOSS'
                ? `Chuyển điểm đơn sàn sang người khác: đã dùng ${Math.max(0, Number(e.fromValue ?? 0) - Number(e.toValue ?? 0))} điểm không thu hồi được`
              : e.kind === 'PHONE_LINKED'
                ? `Khách tự gắn số điện thoại bằng mã${e.toValue ? ` (${e.toValue})` : ''}`
              : e.kind === 'PHONE_LINK_CONFLICT'
                ? 'Gắn số điện thoại bị từ chối: số thuộc tài khoản khác'
              : e.kind === 'PHONE_UNLINKED'
                ? `Gỡ số liên hệ tự gõ${e.fromValue ? ` (${e.fromValue})` : ''}: chủ số đã xác minh ở tài khoản khác`
              : e.kind === 'BLOCK'
                ? 'Khoá tài khoản'
                : 'Mở khoá';
  return (
    <li className="py-1.5">
      <div className="font-medium text-stone-900">{what}</div>
      <div className="text-xs text-stone-500">
        {formatDateTime(e.createdAt)} · {e.actorName ?? (e.actorId ? e.actorId : 'hệ thống')}
        {e.reason && ` · ${e.kind === 'STOREFRONT_PARTNER' ? partnerReasonLabel(e.reason) : e.reason}`}
      </div>
    </li>
  );
}

/** Chi tiết một người dùng (ADMINOPS-11): đơn, sổ ví, Điểm Xanh, lịch sử vai trò/khoá; ADMIN gán nhóm việc cho nhân viên. */
export function UserDetailDrawer({
  userId,
  isAdmin,
  onClose,
  onOpenOrder,
  onOpenUserOrders,
}: {
  userId: string;
  isAdmin: boolean;
  onClose: () => void;
  /** Bấm mã đơn: sang tab Đơn hàng mở đúng đơn đó. Không truyền thì mã chỉ là chữ. */
  onOpenOrder?: (code: string) => void;
  /** "Xem tất cả N đơn": sang tab Đơn hàng lọc theo khách này (tên để ghi nhãn bộ lọc). */
  onOpenUserOrders?: (userId: string, label: string) => void;
}) {
  const q = useQuery({ queryKey: ['admin-user-detail', userId], queryFn: () => getUserDetail(userId) });
  const title = q.data ? (q.data.user.fullName ?? q.data.user.phone ?? 'Người dùng') : 'Người dùng';
  return (
    <SideDrawer title={title} onClose={onClose}>
      {q.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được chi tiết người dùng.</LoadError>}
      {q.data && <DetailBody d={q.data} isAdmin={isAdmin} onOpenOrder={onOpenOrder} onOpenUserOrders={onOpenUserOrders} />}
    </SideDrawer>
  );
}

function DetailBody({ d, isAdmin, onOpenOrder, onOpenUserOrders }: { d: AdminUserDetail; isAdmin: boolean; onOpenOrder?: (code: string) => void; onOpenUserOrders?: (userId: string, label: string) => void }) {
  const u = d.user;
  // Câu báo huỷ hoa hồng nằm ở đây, ngoài `ForfeitCommissions`: xong thì khoản chờ về 0 và mục đó bị gỡ khỏi trang cùng câu báo.
  const [forfeitMsg, setForfeitMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const pts = pointsSummary(u);
  return (
    <div className="space-y-3">
      <Section title="Hồ sơ">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
          <dt className="text-stone-500">SĐT</dt>
          <dd className="break-words">
            {u.phone ?? u.guestPhone ?? '—'}
            {!u.phone && u.guestPhone && <span className="block text-xs text-stone-500">Số trên đơn, chưa xác minh</span>}
          </dd>
          <dt className="text-stone-500">Vai trò</dt>
          <dd>
            {roleLabel(u.role)}
            {u.tier && <span className="text-stone-500"> · {u.tier.name}</span>}
          </dd>
          <dt className="text-stone-500">Số dư ví</dt>
          <dd className="font-medium">{formatVnd(u.walletBalance)}</dd>
          <dt className="text-stone-500">Điểm Xanh</dt>
          <dd>
            {formatCount(pts.total)}
            <span data-points-lots className="block text-xs text-stone-500">
              Thường {formatCount(pts.standard)} · Không hết hạn {formatCount(pts.converted)} · Từ đơn sàn {formatCount(pts.marketplace)}
            </span>
            {pts.marketplaceNote && <span className="block text-xs text-stone-500">{MARKETPLACE_POINTS_ORDER_ONLY_NOTE}</span>}
          </dd>
          <dt className="text-stone-500">Tham gia</dt>
          <dd>{formatDateTime(u.createdAt)}</dd>
          {u.referralCode && (
            <>
              <dt className="text-stone-500">Mã giới thiệu</dt>
              <dd>{u.referralCode}</dd>
            </>
          )}
        </dl>
        {u.isBlocked && (
          <div className="mt-2">
            <ToneBadge tone="danger">Đã khoá {u.blockedAt ? formatDateTime(u.blockedAt) : ''}</ToneBadge>
            {u.blockedReason && <p className="mt-1 text-xs text-stone-600">Lý do: {u.blockedReason}</p>}
          </div>
        )}
        {u.affiliateRevokedAt && (
          <div className="mt-2">
            <Notice tone="warning">
              Đã thu hồi quyền CTV ngày {formatDate(u.affiliateRevokedAt)}. Hoa hồng cũ bị giữ; đổi vai trò sang CTV hoặc Đại lý để cấp lại.
            </Notice>
            {isAdmin && d.forfeitableCommission && <ForfeitCommissions userId={u.id} pending={d.forfeitableCommission} onMessage={setForfeitMsg} />}
          </div>
        )}
        {forfeitMsg && (
          <div className="mt-2">
            <Notice tone={forfeitMsg.tone} role={forfeitMsg.tone === 'danger' ? 'alert' : 'status'}>
              {forfeitMsg.text}
            </Notice>
          </div>
        )}
      </Section>

      {isAdmin && u.role === 'STAFF' && <StaffPermissionsForm userId={u.id} current={u.staffPermissions} />}

      {isAdmin && <WasteFlagsSection userId={u.id} />}

      {/* Tặng cho tài khoản nhân sự hoặc đang khoá bị máy chủ từ chối: ẩn luôn nút để không mở form vô ích. */}
      {isAdmin && u.role !== 'ADMIN' && u.role !== 'STAFF' && !u.isBlocked && (
        <GoodwillCreditSection userId={u.id} customerName={u.fullName ?? u.phone ?? 'Khách'} orderCodes={d.orders.items.map((o) => o.code)} />
      )}

      {isAdmin && u.sessionsRevocable !== false && <RevokeSessionsSection userId={u.id} />}

      <Section title="Đơn hàng" count={d.orders.total}>
        {d.orders.items.length === 0 ? (
          <p className="text-stone-500">Chưa có đơn.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.orders.items.map((o) => (
              <li key={o.id} className="flex flex-wrap justify-between gap-x-2 py-1.5">
                <span>
                  {onOpenOrder ? (
                    <button type="button" onClick={() => onOpenOrder(o.code)} className="min-h-[44px] font-bold text-forest-700 underline-offset-2 hover:underline sm:min-h-0">
                      {o.code}
                    </button>
                  ) : (
                    <b>{o.code}</b>
                  )}{' '}
                  <span className="text-xs text-stone-500">· {formatDateTime(o.createdAt)}</span>
                  {o.fulfiller === 'MERCHANT' && <span className="text-xs text-stone-500"> · gian hàng tự giao</span>}
                </span>
                <span className="text-right">
                  <span className="font-medium">{formatVnd(o.total)}</span>{' '}
                  <span className="text-xs text-stone-500">{ORDER_STATUS_LABELS[o.status] ?? o.status}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {onOpenUserOrders && d.orders.total > 0 ? (
          <button type="button" onClick={() => onOpenUserOrders(u.id, u.fullName ?? u.phone ?? 'khách này')} className={`${BTN_SECONDARY} mt-2`}>
            Xem tất cả {d.orders.total} đơn
          </button>
        ) : (
          d.orders.total > d.orders.items.length && (
            <p className="mt-1 text-xs text-stone-500">Hiện {d.orders.items.length} đơn mới nhất — tìm theo SĐT ở tab Đơn hàng để xem hết.</p>
          )
        )}
      </Section>

      <Section title="Sổ ví" count={d.wallet.length}>
        {d.wallet.length === 0 ? (
          <p className="text-stone-500">Chưa có giao dịch ví.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.wallet.map((w) => (
              <li key={w.id} className="flex justify-between gap-x-2 py-1.5">
                <span className="min-w-0 flex-1 break-words">
                  {w.reason ?? walletTxLabel(w.type)}
                  <span className="block text-xs text-stone-500">{formatDateTime(w.createdAt)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={w.delta < 0 ? 'text-danger-fg' : 'text-success-fg'}>
                    {w.delta > 0 ? '+' : ''}
                    {formatVnd(w.delta)}
                  </span>
                  <span className="block text-xs text-stone-500">còn {formatVnd(w.balanceAfter)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Điểm Xanh" count={d.points.length}>
        {d.points.length === 0 ? (
          <p className="text-stone-500">Chưa có biến động điểm.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.points.map((p) => (
              <li key={p.id} className="flex justify-between gap-x-2 py-1.5">
                <span className="min-w-0 flex-1 break-words">
                  {pointsReasonDetail(p.reason)}
                  <span className="block text-xs text-stone-500">
                    {formatDateTime(p.createdAt)}
                    {p.expiresAt && ` · hết hạn ${formatDateTime(p.expiresAt)}`}
                  </span>
                </span>
                <span className={`shrink-0 ${p.delta < 0 || pointsDebtAmount(p.reason) !== null ? 'text-danger-fg' : 'text-success-fg'}`}>
                  {pointsDebtAmount(p.reason) !== null ? (
                    `nợ ${pointsDebtAmount(p.reason)}`
                  ) : (
                    <>
                      {p.delta > 0 ? '+' : ''}
                      {p.delta}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Lịch sử vai trò">
        {d.roleHistory.length === 0 && d.grants.length === 0 ? (
          <p className="text-stone-500">Chưa đổi vai trò.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.roleHistory.map((e) => (
              <EventLine key={e.id} e={e} />
            ))}
            {d.grants.map((g) => (
              <li key={g.id} className="py-1.5">
                <div className="font-medium text-stone-900">
                  Cấp quyền theo SĐT: {roleLabel(g.role)}
                  {g.revokedAt && <span className="text-danger-fg"> · đã thu hồi {formatDateTime(g.revokedAt)}</span>}
                  {!g.revokedAt && g.expiresAt && new Date(g.expiresAt).getTime() <= Date.now() && (
                    <span className="text-danger-fg"> · đã hết hạn {formatDateTime(g.expiresAt)}</span>
                  )}
                </div>
                <div className="text-xs text-stone-500">
                  {formatDateTime(g.createdAt)} · {g.grantedByName ?? g.grantedBy}
                  {g.note && ` · ${g.note}`}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {(d.partnerHistory?.length ?? 0) > 0 && (
        <Section title="Gian hàng đối tác" count={d.partnerHistory!.length}>
          <ul className="divide-y divide-stone-100">
            {d.partnerHistory!.map((e) => (
              <EventLine key={e.id} e={e} />
            ))}
          </ul>
        </Section>
      )}

      {(d.recentExports?.length ?? 0) > 0 && (
        <Section title="20 lần xuất gần nhất" count={d.recentExports!.length}>
          <ul className="divide-y divide-stone-100">
            {d.recentExports!.map((x) => (
              <li key={x.id} className="py-2">
                <p className="font-medium text-stone-800">
                  {EXPORT_LABEL[x.route] ?? x.route} · {x.rowCount} dòng
                </p>
                <p className="text-xs text-stone-500">
                  {formatDateTime(x.createdAt)}
                  {Object.keys(x.filters).length > 0 && ` · ${Object.entries(x.filters).map(([k, v]) => `${k}: ${String(v)}`).join(', ')}`}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Khoá và phiên đăng nhập">
        {d.blockHistory.length === 0 ? (
          <p className="text-stone-500">Chưa từng bị khoá hay cắt phiên.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.blockHistory.map((e) => (
              <EventLine key={e.id} e={e} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function ForfeitCommissions({
  userId,
  pending,
  onMessage,
}: {
  userId: string;
  pending: { count: number; amount: number };
  onMessage: (m: { tone: 'success' | 'danger'; text: string }) => void;
}) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  // Khoá giữ tới khi chi tiết người dùng mới về (tối đa 4 giây): nhả sớm thì nút còn đó với số khoản cũ và bấm lại huỷ lần hai.
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-user-detail', userId] });
  const run = useLockedMutation({
    mutationFn: (reason: string) => forfeitUserCommissions(userId, reason),
    onSuccess: (r) => {
      onMessage({ tone: 'success', text: `Đã huỷ ${r.cancelled} khoản hoa hồng, tổng ${formatVnd(r.amount)}.` });
      return settleWithin(refresh());
    },
    onError: (e) => {
      onMessage({ tone: 'danger', text: actionErrorText(e) });
      return reloadWhenStale(e, refresh, true);
    },
  });
  const start = async () => {
    if (run.isPending) return;
    const reason = await ask({
      title: 'Huỷ hoa hồng chờ rút',
      message: `Huỷ ${pending.count} khoản hoa hồng đã duyệt, tổng ${formatVnd(pending.amount)}, của người đã bị thu hồi quyền CTV? Không hoàn tác được và tiền không vào Ví.`,
      confirmLabel: 'Huỷ hoa hồng',
      cancelLabel: 'Giữ lại',
      tone: 'danger',
      input: { label: 'Lý do', required: true, maxLength: 500, validate: (t) => (t.trim().length < 3 ? 'Lý do cần ít nhất 3 ký tự.' : null) },
    });
    if (reason) run.mutate(reason);
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`}
        aria-busy={run.isPending || undefined}
        aria-disabled={run.isPending || undefined}
        onClick={() => void start()}
      >
        Huỷ hoa hồng chờ rút
      </button>
      <p className="mt-1 text-xs tabular-nums text-stone-500">
        Còn {pending.count} khoản, {formatVnd(pending.amount)} đang chờ.
      </p>
      {dialog}
    </div>
  );
}

function StaffPermissionsForm({ userId, current }: { userId: string; current: StaffPermission[] }) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const [perms, setPerms] = useState<StaffPermission[]>(current);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  // Khoá giữ tới khi chi tiết người dùng mới về (tối đa 4 giây): nhả sớm thì nhóm việc đang hiện còn là bản cũ nên nút vẫn bấm được.
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-user-detail', userId] });
  const save = useLockedMutation({
    mutationFn: (reason: string) => setStaffPermissions(userId, perms, reason),
    onSuccess: (r) => {
      setMsg({ tone: 'success', text: r.changed ? 'Đã lưu nhóm việc — có hiệu lực ở lần thao tác kế tiếp của nhân viên.' : 'Không có gì thay đổi.' });
      return settleWithin(refresh());
    },
    onError: (e) => {
      setMsg({ tone: 'danger', text: actionErrorText(e) });
      return reloadWhenStale(e, refresh, true);
    },
  });
  const dirty = [...perms].sort().join(',') !== [...current].sort().join(',');
  const askSave = async () => {
    if (save.isPending) return;
    setMsg(null);
    const reason = await ask({
      title: 'Lưu nhóm việc',
      message: 'Đổi nhóm việc của nhân viên này? Có hiệu lực ở lần thao tác kế tiếp của họ.',
      confirmLabel: 'Lưu nhóm việc',
      input: { label: 'Lý do đổi nhóm việc', placeholder: 'VD: chuyển sang phụ trách kho', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ tone: 'danger', text: 'Lý do cần ít nhất 3 ký tự.' });
      return;
    }
    save.mutate(reason);
  };
  return (
    <Section title="Nhóm việc nhân viên">
      <p className="text-xs text-stone-500">Không chọn nhóm: chỉ dùng quầy thu ngân, Đổi rác, chấm công.</p>
      <div className="mt-2 space-y-1">
        {(Object.keys(STAFF_PERMISSION_LABELS) as StaffPermission[]).map((p) => (
          <label key={p} className="flex min-h-[44px] items-center gap-2 sm:min-h-[32px]">
            <input
              type="checkbox"
              checked={perms.includes(p)}
              onChange={(e) => setPerms((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
              className="h-4 w-4 accent-forest-600"
            />
            <span>{STAFF_PERMISSION_LABELS[p]}</span>
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={!dirty}
        aria-busy={save.isPending || undefined}
        aria-disabled={save.isPending || undefined}
        onClick={() => void askSave()}
        className={`${BTN_PRIMARY} ${BUSY_CLASS} mt-2`}
      >
        {save.isPending ? 'Đang lưu…' : 'Lưu nhóm việc'}
      </button>
      {msg && (
        <div className="mt-2">
          <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>
            {msg.text}
          </Notice>
        </div>
      )}
      {dialog}
    </Section>
  );
}

function RevokeSessionsSection({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Khoá giữ tới khi chi tiết mới về (lịch sử khoá/cắt phiên có dòng mới): nhả sớm thì chạm lại ghi thêm một lần cắt phiên.
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-user-detail', userId] });
  const revoke = useLockedMutation({
    mutationFn: (reason: string) => revokeUserSessions(userId, reason),
    onSuccess: () => {
      setMsg({ ok: true, text: 'Đã cắt mọi phiên đăng nhập. Người này đăng nhập lại là dùng được.' });
      return settleWithin(refresh());
    },
    onError: (e) => {
      setMsg({ ok: false, text: actionErrorText(e) });
      return reloadWhenStale(e, refresh, true);
    },
  });
  const onClick = async () => {
    if (revoke.isPending) return;
    setMsg(null);
    const reason = await ask({
      title: 'Cắt phiên đăng nhập',
      message: 'Người này bị đăng xuất khỏi Mini App và web ngay. Tài khoản không bị khoá, đăng nhập lại được.',
      confirmLabel: 'Cắt phiên',
      tone: 'danger',
      input: { label: 'Lý do cắt phiên', placeholder: 'VD: khách báo mất điện thoại, nghi lộ phiên', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do cắt phiên cần ít nhất 3 ký tự.' });
      return;
    }
    revoke.mutate(reason);
  };
  return (
    <Section title="Phiên đăng nhập">
      <button
        type="button"
        className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`}
        aria-busy={revoke.isPending || undefined}
        aria-disabled={revoke.isPending || undefined}
        onClick={() => void onClick()}
      >
        Cắt phiên
      </button>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-xs ${msg.ok ? 'text-stone-700' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
      {dialog}
    </Section>
  );
}

type FlagChange = { blocked: boolean } | { shipLocked: boolean };

function WasteFlagsSection({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const [err, setErr] = useState<string | null>(null);
  const flagsQ = useQuery({ queryKey: ['admin-waste-user-flags', userId], queryFn: () => getWasteUserFlags(userId) });
  // Khoá giữ tới khi cờ mới về (tối đa 4 giây): nút Khoá/Mở khoá đảo theo cờ nên nhả sớm thì chạm lại gửi cùng một chiều lần hai.
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-waste-user-flags', userId] });
  const save = useLockedMutation({
    mutationFn: (v: FlagChange & { reason: string }) => setWasteUserFlags(userId, v),
    onSuccess: () => {
      setErr(null);
      return settleWithin(
        Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['admin-waste-requests'] }), qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] })]),
      );
    },
    onError: (e) => {
      setErr(actionErrorText(e));
      return reloadWhenStale(e, refresh, true);
    },
  });
  const change = async (title: string, confirmLabel: string, locking: boolean, patch: FlagChange) => {
    if (save.isPending) return;
    const reason = await ask({
      title,
      message: 'Lý do được lưu kèm người thao tác.',
      confirmLabel,
      tone: locking ? 'danger' : 'default',
      input: { label: 'Lý do', required: true, maxLength: 500 },
    });
    if (reason) save.mutate({ ...patch, reason });
  };
  const f = flagsQ.data;
  const busyFlag = save.isPending && save.variables ? ('blocked' in save.variables ? 'blocked' : 'shipLocked') : null;
  return (
    <Section title="Đổi rác">
      {flagsQ.isLoading && <p className="text-stone-500">Đang tải…</p>}
      {flagsQ.isError && (
        <LoadError onRetry={() => void flagsQ.refetch()} retrying={flagsQ.isFetching}>
          Không tải được trạng thái khoá đổi rác.
        </LoadError>
      )}
      {f && !flagsQ.isError && (
        <div className="space-y-2">
          {(f.blockedAt || f.shipLockedAt) && (
            <div className="space-y-1">
              {f.blockedAt && <ToneBadge tone="danger" wrap>Đang khoá đổi rác từ {formatDateTime(f.blockedAt)}</ToneBadge>}
              {f.shipLockedAt && <ToneBadge tone="warning" wrap>Đang khoá gửi kho và thu kèm đơn từ {formatDateTime(f.shipLockedAt)}</ToneBadge>}
              {f.reason && <p className="text-xs text-stone-600">Lý do: {f.reason}</p>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {f.blockedAt ? (
              <button type="button" className={`${BTN_SECONDARY} ${BUSY_CLASS}`} aria-busy={busyFlag === 'blocked' || undefined} aria-disabled={save.isPending || undefined} onClick={() => void change('Mở khoá đổi rác', 'Mở khoá', false, { blocked: false })}>
                Mở khoá đổi rác
              </button>
            ) : (
              <button type="button" className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`} aria-busy={busyFlag === 'blocked' || undefined} aria-disabled={save.isPending || undefined} onClick={() => void change('Khoá đổi rác', 'Khoá', true, { blocked: true })}>
                Khoá đổi rác
              </button>
            )}
            {f.shipLockedAt ? (
              <button type="button" className={`${BTN_SECONDARY} ${BUSY_CLASS}`} aria-busy={busyFlag === 'shipLocked' || undefined} aria-disabled={save.isPending || undefined} onClick={() => void change('Mở khoá gửi kho', 'Mở khoá', false, { shipLocked: false })}>
                Mở khoá gửi kho
              </button>
            ) : (
              <button type="button" className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`} aria-busy={busyFlag === 'shipLocked' || undefined} aria-disabled={save.isPending || undefined} onClick={() => void change('Khoá gửi kho', 'Khoá', true, { shipLocked: true })}>
                Khoá gửi kho
              </button>
            )}
          </div>
        </div>
      )}
      {err && (
        <div className="mt-2">
          <Notice tone="danger" role="alert">{err}</Notice>
        </div>
      )}
      <a href={`/admin?tab=waste&wasteUser=${encodeURIComponent(userId)}`} className="mt-2 inline-block text-forest-700 underline">
        Xem yêu cầu đổi rác của khách
      </a>
      {dialog}
    </Section>
  );
}
