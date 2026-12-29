'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { listUsers, blockUser, unblockUser, setUserRole, type UserRole, type AdminUser, downloadUsersCsv } from '@/lib/admin-client';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { DealerTierSelect } from '@/components/admin/dealer-tier-select';
import { AccountDeletionPanel, deletionsQuery } from '@/components/admin/account-deletion-panel';
import { AccountMergePanel, mergeCasesQuery } from '@/components/admin/account-merge-panel';
import { useSection } from '@/components/admin/section-hash';
import { SegmentedTabs, type SegmentedTabItem } from '@/components/ui/segmented-tabs';
import { RowMenu } from '@/app/merchant/row-menu';
import { BTN_PRIMARY, BTN_SECONDARY, chipClass, FIELD_CLASS, INPUT_CLASS, ListSkeleton, LoadError, Notice, TableSkeleton, Field, TOUCH_H } from '@/components/admin/ui';
import { AdminPagination } from '@/components/admin/admin-pagination';
import { useToastedMessage } from '@/components/admin/admin-toast';
import { UserDetailDrawer } from '@/components/admin/user-detail-drawer';
import { UsersList, USER_ROLE_LABELS } from '@/components/admin/users-list';
import { SideDrawer, useNarrowScreen } from '@/components/admin/side-drawer';
import { actionErrorText } from '@/lib/admin-error-text';
import { isPhoneInput, stripInvisible } from '@/lib/admin-visible-text';
import { STAFF_USER_MAX_PAGE, staffUserSearchProblem } from '@/lib/staff-user-search';
import { ADMIN_KEYS_EXCEPT_USERS, isInputRejection, BUSY_CLASS } from './shared';

const ROLES: UserRole[] = ['CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN'];

const SECTION_IDS = ['danh-sach', 'account-deletions', 'account-merge'] as const;
type SectionId = (typeof SECTION_IDS)[number];

/** Số việc chờ trên tab: 0 thì không hiện; tải hỏng thì hiện "!" để không trông như hết việc. */
const waiting = (q: { data?: unknown[]; isError: boolean }) => (q.isError ? '!' : q.data?.length || undefined);

type UsersTabProps = { isAdmin?: boolean; onOpenOrder?: (code: string) => void; onOpenUserOrders?: (userId: string, label: string) => void };

/** Khung mục Người dùng: danh sách, yêu cầu xoá (chỉ ADMIN, API chỉ nhận ADMIN) và ca cần gộp, mỗi khối một tab con theo dấu # của URL. */
export function UsersTab({ isAdmin = true, ...list }: UsersTabProps) {
  const [picked, setSection] = useSection<SectionId>(SECTION_IDS);
  const deletionsQ = useQuery({ ...deletionsQuery('PENDING'), enabled: isAdmin });
  const casesQ = useQuery(mergeCasesQuery);
  const items: (SegmentedTabItem & { key: SectionId })[] = [
    { key: 'danh-sach', label: 'Danh sách' },
    ...(isAdmin ? [{ key: 'account-deletions' as const, label: 'Yêu cầu xoá', count: waiting(deletionsQ) }] : []),
    { key: 'account-merge', label: 'Gộp tài khoản', count: waiting(casesQ) },
  ];
  const section: SectionId = items.some((i) => i.key === picked) ? picked : 'danh-sach';
  // Tab đã mở thì giữ trong cây (ẩn bằng hidden): chữ gõ dở và lời lỗi của lệnh không hoàn tác không mất khi sang tab khác.
  const [opened, setOpened] = useState<ReadonlySet<SectionId>>(() => new Set([section]));
  if (!opened.has(section)) setOpened(new Set([...opened, section]));
  const body: Record<SectionId, () => ReactNode> = {
    'danh-sach': () => <UsersPane isAdmin={isAdmin} {...list} />,
    'account-deletions': () => <AccountDeletionPanel />,
    'account-merge': () => <AccountMergePanel isAdmin={isAdmin} />,
  };

  return (
    <div className="space-y-2">
      <SegmentedTabs label="Mục Người dùng" items={items} value={section} onChange={(key) => setSection(key as SectionId)} scroll />
      {!isAdmin && picked === 'account-deletions' && (
        <div data-denied-section>
          <Notice tone="warning" role="status">Bạn chưa có quyền mở Yêu cầu xoá. Chỉ quản trị viên mở được.</Notice>
        </div>
      )}
      {items
        .filter((i) => opened.has(i.key))
        .map((i) => (
          <div key={i.key} role="tabpanel" aria-label={i.label} hidden={i.key !== section}>
            {body[i.key]()}
          </div>
        ))}
    </div>
  );
}

function UsersPane({ isAdmin = true, onOpenOrder, onOpenUserOrders }: UsersTabProps) {
  // Trước đây gọi listUsers(1) CỐ ĐỊNH trang 1, không có UI phân trang — hệ thống có hơn 20
  // người dùng (limit mặc định của BE) thì phần còn lại vĩnh viễn không xem/không cấp quyền
  // được. Thêm page state + nút chuyển trang, mirror đúng pattern OrdersTab cùng file.
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [guests, setGuests] = useState(false);
  // CSKH (không phải ADMIN) chỉ tra từng khách: chưa gõ từ khoá hợp lệ thì không gọi API, và chỉ xem tối đa STAFF_USER_MAX_PAGE trang.
  const searchProblem = isAdmin ? null : staffUserSearchProblem(search);
  const q = useQuery({
    queryKey: ['admin-users', page, search, guests],
    queryFn: () => listUsers(page, search || undefined, guests),
    enabled: !searchProblem,
  });
  const totalPages = q.data ? Math.min(Math.ceil(q.data.meta.total / q.data.meta.limit), isAdmin ? Infinity : STAFF_USER_MAX_PAGE) : 1;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Khoá/mở khoá ở hàng cuối bảng dài: thông báo inline đứng đầu tab nằm ngoài tầm mắt nên đẩy lên toast (không có toast thì vẫn inline).
  const inlineMsg = useToastedMessage(msg);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [granting, setGranting] = useState(false);
  const narrow = useNarrowScreen();
  const listTopRef = useRef<HTMLDivElement>(null);
  const { ask, dialog } = useConfirm();
  const qc = useQueryClient();

  const exportAll = async () => {
    setMsg(null);
    setExporting(true);
    try {
      const r = await downloadUsersCsv(search || undefined, guests);
      setMsg({ ok: true, text: `Đã tải ${r.filename} — mọi người dùng khớp tìm kiếm, không chỉ trang đang xem.` });
    } catch (e) {
      setMsg({ ok: false, text: actionErrorText(e) });
    } finally {
      setExporting(false);
    }
  };
  // Khoá/mở khoá đổi `isBlocked` của chính hàng đang hiện nên giữ khoá theo người dùng tới khi danh sách mới về (tối đa `settleWithin`): nhả sớm thì
  // hàng còn nút cũ và chạm lại ra lỗi "đã khoá". Ref vì `isPending` chỉ đúng sau lần vẽ kế tiếp. Khoá và mở khoá chung một sổ vì một người chỉ ở một trạng thái.
  const acting = useRef(new Set<string>());
  const releaseUser = (_d: unknown, _e: unknown, v: { id: string }) => {
    acting.current.delete(v.id);
  };
  // Làm cũ cùng phạm vi với MutationCache.onSettled của createQueryClient (mọi khoá `admin-*`: hộp việc, số liệu...) nhưng chỉ CHỜ danh sách người dùng: khoá của nút
  // không được đợi khoá khác chậm hơn. `skipAdminInvalidate` tắt lần làm mới của MutationCache để lần của lệnh thay nó (không tải lại hai lần); vì vậy nhánh LỖI
  // cũng phải tự làm mới (onError), nếu không máy chủ đã ghi mà danh sách và ngăn chi tiết vẫn hiện chưa khoá.
  const refreshAdmin = () => {
    void qc.invalidateQueries(ADMIN_KEYS_EXCEPT_USERS);
    return qc.invalidateQueries({ queryKey: ['admin-users'] });
  };
  const onError = (e: unknown) => {
    setMsg({ ok: false, text: actionErrorText(e) });
    // Lệnh có ô lý do (DTO kiểm độ dài): 404/409 là tài khoản vừa đổi nên chờ tải lại xong mới nhả khoá; 400 là lỗi nhập, máy chủ chưa ghi gì nên không tải lại.
    const reload = reloadWhenStale(e, refreshAdmin, true);
    if (reload) return reload;
    // Mất mạng/5xx/401/403 không nói máy chủ đã ghi hay chưa: hỏi lại danh sách nhưng không bắt khoá chờ (lần tải lại hỏng không được giữ nút).
    if (!isInputRejection(e)) void refreshAdmin();
    return undefined;
  };
  const block = useMutation({
    meta: { skipAdminInvalidate: true },
    mutationFn: ({ id, reason }: { id: string; reason: string; label: string }) => blockUser(id, reason),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: `Đã khoá ${v.label}. Mọi phiên đăng nhập của người này đã bị thu hồi.` });
      return settleWithin(refreshAdmin());
    },
    onError,
    onSettled: releaseUser,
  });
  const unblock = useMutation({
    meta: { skipAdminInvalidate: true },
    mutationFn: ({ id, reason }: { id: string; reason: string; label: string }) => unblockUser(id, reason),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: `Đã mở khoá ${v.label}.` });
      return settleWithin(refreshAdmin());
    },
    onError,
    onSettled: releaseUser,
  });

  const askBlock = async (u: AdminUser) => {
    if (acting.current.has(u.id)) return;
    setMsg(null);
    const label = u.fullName ?? u.phone ?? u.id;
    const reason = await ask({
      title: 'Khoá tài khoản',
      message: `Khoá ${label}${u.phone ? ` (${u.phone})` : ''}? Người này bị đăng xuất khỏi Mini App và web ngay, không đăng nhập lại được cho tới khi mở khoá.`,
      confirmLabel: 'Khoá tài khoản',
      tone: 'danger',
      input: { label: 'Lý do khoá', placeholder: 'VD: săn mã giảm giá nhiều tài khoản, bom hàng COD', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do khoá cần ít nhất 3 ký tự.' });
      return;
    }
    acting.current.add(u.id);
    block.mutate({ id: u.id, reason, label });
  };
  const askUnblock = async (u: AdminUser) => {
    if (acting.current.has(u.id)) return;
    setMsg(null);
    const label = u.fullName ?? u.phone ?? u.id;
    const reason = await ask({
      title: 'Mở khoá tài khoản',
      message: `Mở khoá ${label}? Người này đăng nhập lại được ngay.`,
      confirmLabel: 'Mở khoá',
      input: { label: 'Lý do mở khoá', placeholder: 'VD: đã liên hệ khách, xác minh không vi phạm', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do mở khoá cần ít nhất 3 ký tự.' });
      return;
    }
    acting.current.add(u.id);
    unblock.mutate({ id: u.id, label, reason });
  };

  const guestCount = q.data?.guestCount;
  const showGuests = (on: boolean) => {
    setGuests(on);
    setPage(1);
  };
  const moreItems = [
    { label: 'Cấp vai trò theo SĐT', onSelect: () => setGranting(true) },
    { label: 'Xuất CSV người dùng', onSelect: () => void exportAll(), disabled: exporting || !q.data || q.data.meta.total === 0 },
    ...(guestCount && !guests ? [{ label: `Hiện khách vãng lai (${guestCount})`, onSelect: () => showGuests(true) }] : []),
  ];

  return (
    <div className="space-y-2">
      <h2 className="sr-only">Danh sách người dùng</h2>
      <form
        role="search"
        aria-label="Tìm người dùng"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(searchInput.trim());
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="search"
          aria-label="Tìm theo SĐT, tên hoặc mã người dùng"
          placeholder={isAdmin ? 'Tìm theo SĐT, tên hoặc mã người dùng…' : 'SĐT đủ 10 số, mã khách hoặc tên từ 3 ký tự…'}
          maxLength={100}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className={`${FIELD_CLASS} ${TOUCH_H} min-w-40 flex-1`}
        />
        <button type="submit" className={`${BTN_PRIMARY} whitespace-nowrap`}>
          Tìm
        </button>
        {search && (
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              setSearch('');
              setPage(1);
            }}
            className={`${BTN_SECONDARY} whitespace-nowrap`}
          >
            Xoá lọc
          </button>
        )}
        {isAdmin && <RowMenu label="Thêm" showLabel items={moreItems} />}
      </form>
      {(guests || (!isAdmin && !!guestCount)) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
          <button type="button" aria-pressed={guests} onClick={() => showGuests(!guests)} className={chipClass(guests)}>
            Khách vãng lai{guestCount !== undefined && ` (${guestCount})`}
          </button>
          {guests && <span>Lượt mở app chưa đăng nhập, không có SĐT; không tính vào số người dùng.</span>}
        </div>
      )}
      {exporting && <p role="status" className="text-sm text-stone-600">Đang xuất…</p>}
      {inlineMsg && (
        <p role="status" className={`text-sm ${inlineMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{inlineMsg.text}</p>
      )}
      {searchProblem ? (
        <Notice tone="info">{searchProblem}</Notice>
      ) : q.isError ? (
        <LoadError message="Không tải được danh sách người dùng." onRetry={() => q.refetch()} />
      ) : (
        <>
          {/* Chưa có dữ liệu thì không dựng bảng rỗng: bảng chỉ có tiêu đề trông như "không có ai". */}
          <div ref={listTopRef} className="scroll-mt-24">
            {q.isLoading ? (
              narrow ? <ListSkeleton label="Đang tải danh sách người dùng" rows={5} className="h-24" /> : <TableSkeleton label="Đang tải danh sách người dùng" />
            ) : (
              <UsersList
                users={q.data?.data ?? []}
                isAdmin={isAdmin}
                narrow={narrow}
                blockBusy={block.isPending}
                unblockBusy={unblock.isPending}
                onOpenDetail={setDetailId}
                onBlock={askBlock}
                onUnblock={askUnblock}
              />
            )}
          </div>
          {q.data && q.data.data.length === 0 && (
            <p className="text-sm text-stone-500">
              {search ? `Không có người dùng nào khớp “${search}”.` : 'Chưa có người dùng nào.'}
            </p>
          )}

          {q.data && <AdminPagination page={page} totalPages={totalPages} total={q.data.meta.total} noun="người dùng" onPageChange={setPage} scrollTargetRef={listTopRef} />}
        </>
      )}
      {dialog}
      {granting && <GrantRoleDrawer onDone={() => q.refetch()} onClose={() => setGranting(false)} />}
      {detailId && <UserDetailDrawer userId={detailId} isAdmin={isAdmin} onClose={() => setDetailId(null)} onOpenOrder={onOpenOrder} onOpenUserOrders={onOpenUserOrders} />}
    </div>
  );
}

const roleLabel = (r: string) => USER_ROLE_LABELS[r] ?? r;

/**
 * Hậu quả đổi vai trò, bám admin.service: nhóm việc chỉ giữ khi đích là STAFF; cờ đối tác chỉ tắt khi đích là CUSTOMER/AFFILIATE
 * (kể cả nhân viên/admin đang sở hữu gian hàng đối tác). `current` là vai trò hiện tại tra được theo SĐT; chưa tra được thì nêu dạng điều kiện.
 */
function roleChangeConsequences(target: UserRole, current?: string | null): string {
  const lines: string[] = [];
  if (current) lines.push(`Hiện là ${roleLabel(current)} → đổi sang ${roleLabel(target)}.`);
  if (target !== 'STAFF' && (!current || current === 'STAFF')) {
    lines.push(`${current ? 'Tài khoản này sẽ mất' : 'Nếu tài khoản đang là nhân viên: mất'} toàn bộ nhóm việc, đặt lại nhân viên không trả nhóm việc cũ.`);
  } else if (target === 'STAFF' && !current) {
    lines.push('Nếu tài khoản đã là nhân viên: giữ nguyên nhóm việc hiện có.');
  }
  if (target !== 'ADMIN' && (!current || current === 'ADMIN')) {
    lines.push(`${current ? 'Tài khoản này sẽ mất' : 'Nếu tài khoản đang là Quản trị: mất'} toàn quyền quản trị.`);
  }
  if (target === 'CUSTOMER' || target === 'AFFILIATE') {
    lines.push(
      'Nếu tài khoản sở hữu gian hàng đối tác (đại lý, nhân viên hoặc admin): gian hàng bị tắt quyền đối tác; gian hàng MERCHANT chuyển về CTV.',
    );
  } else if (target === 'DEALER' && (!current || current === 'DEALER')) {
    lines.push(`${current ? 'Tài khoản đã là đại lý' : 'Nếu tài khoản đã là đại lý'}: chỉ đổi bậc, gian hàng đối tác giữ nguyên.`);
  }
  // API không chặn đăng ký lại, nên nói rõ để admin không tưởng hạ về khách là đã cấm CTV.
  if (target === 'CUSTOMER' && current === 'AFFILIATE') lines.push('Hạ vai trò chỉ tạm ngừng: người này có thể tự đăng ký CTV lại.');
  else if (target === 'CUSTOMER' && !current) lines.push('Nếu tài khoản đang là CTV: hạ vai trò chỉ tạm ngừng, người này có thể tự đăng ký CTV lại.');
  return lines.join('\n');
}

/** Cùng quy tắc với searchPhone của API (admin-order-filter.ts), vì server dùng nó để chọn người cần đổi vai trò: 912345678 và 840912345678 đều về 0912345678. */
const phoneKey = (v: string) =>
  v
    .replace(/\D/g, '')
    .replace(/^840?(\d{9})$/, '0$1')
    .replace(/^([1-9]\d{8})$/, '0$1');

/** Vai trò hiện tại của SĐT (khớp đúng số, không khớp một phần); không tra được thì null để hộp xác nhận nêu hậu quả dạng điều kiện. */
async function lookupRoleByPhone(phone: string): Promise<string | null> {
  try {
    const key = phoneKey(phone);
    const res = await listUsers(1, key);
    return res.data.find((u) => u.phone && phoneKey(u.phone) === key)?.role ?? null;
  } catch {
    return null;
  }
}

/** Cấp/đổi vai trò theo SĐT — thay script SSH grant-admin.js (có guard @Roles + log ai đổi). */
function GrantRoleDrawer({ onDone, onClose }: { onDone: () => PromiseLike<unknown> | unknown; onClose: () => void }) {
  const [phone, setPhone] = useState('');
  // Không đặt vai trò mặc định: bất kỳ giá trị nào cũng là một lần đổi vai trò, và CUSTOMER còn gỡ
  // nhóm việc của nhân viên, tắt cờ đối tác của đại lý. Admin phải chọn có chủ đích.
  const [role, setRole] = useState<UserRole | ''>('');
  // DEALER bắt buộc kèm bậc (BE từ chối nếu thiếu — C-008): đại lý không bậc đặt CREDIT không bị chặn hạn mức.
  const [tierId, setTierId] = useState('');
  const needsTier = role === 'DEALER';
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const { ask, dialog } = useConfirm();
  // Ref vì `checking`/`isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau vẫn tra vai trò và mở hộp hai lần. Giữ từ lúc bấm (tra vai trò, hộp lý
  // do) tới khi lệnh VÀ lần tải lại danh sách xong (`onSettled`).
  const acting = useRef(false);
  const mut = useMutation({
    mutationFn: (v: { phone: string; role: UserRole; reason: string; tierId?: string }) => setUserRole(v.phone, v.role, v.reason, v.tierId),
    onSuccess: (r) => {
      setMsg({ ok: true, text: `Đã đổi ${r.phone ?? r.id}: ${roleLabel(r.previousRole)} → ${roleLabel(r.role)}` });
      setPhone('');
      setRole('');
      setTierId('');
      return settleWithin(onDone());
    },
    // Vai trò/người dùng vừa đổi (404/409) thì chờ tải lại danh sách rồi mới nhả khoá. 400 là lỗi nhập (SĐT, bậc, lý do) hiện ngay dưới form, không tải lại.
    // Lỗi mạng/5xx/401/403: lệnh không tự tải lại (trên production MutationCache vẫn làm cũ khoá `admin-*`).
    onError: (e: unknown) => {
      setMsg({ ok: false, text: actionErrorText(e) });
      return reloadWhenStale(e, onDone, true);
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const submit = async () => {
    if (acting.current) return;
    acting.current = true;
    let sent = false;
    try {
      sent = await confirmAndSend();
    } finally {
      if (!sent) acting.current = false;
    }
  };
  const confirmAndSend = async (): Promise<boolean> => {
    setMsg(null);
    if (!role) return false;
    // Chụp giá trị lúc bấm: hộp xác nhận và lệnh đổi phải nói về cùng một SĐT dù ô nhập có bị sửa giữa chừng.
    const target = { phone: stripInvisible(phone).trim(), role, tierId: needsTier ? tierId : undefined };
    setChecking(true);
    const current = await lookupRoleByPhone(target.phone);
    setChecking(false);
    const input = { label: 'Lý do đổi vai trò', placeholder: 'VD: nhân viên mới vào kho, đại lý đã ký hợp đồng', required: true, maxLength: 500 };
    const reason = await ask(
      role === 'ADMIN'
        ? {
            title: 'Cấp quyền ADMIN',
            message: `Cấp quyền ADMIN (toàn quyền quản trị) cho SĐT ${target.phone}?`,
            confirmLabel: 'Cấp quyền ADMIN',
            tone: 'danger',
            input,
          }
        : {
            title: 'Đổi vai trò',
            message: `Đổi vai trò của SĐT ${target.phone} sang "${roleLabel(target.role)}"?\n${roleChangeConsequences(target.role, current)}`,
            confirmLabel: 'Đổi vai trò',
            tone: 'danger',
            input,
          },
    );
    if (reason === null) return false;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do đổi vai trò cần ít nhất 3 ký tự.' });
      return false;
    }
    mut.mutate({ ...target, reason });
    return true;
  };
  const busy = mut.isPending || checking;
  // Form được xoá ngay khi đổi xong nên điều kiện hợp lệ sụp trong lúc còn giữ khoá: chỉ disabled khi không bận, để nút đang giữ focus không bị thả.
  const incomplete = !isPhoneInput(phone) || !role || (needsTier && !tierId.trim());
  // Lệnh đang chạy mà đóng ngăn thì lỗi trả về không còn chỗ hiện; đã báo xong thì đóng được dù danh sách còn đang tải lại.
  const sending = checking || (mut.isPending && !msg?.ok);
  return (
    <SideDrawer
      title="Cấp vai trò theo SĐT"
      dirty={!sending && (phone !== '' || role !== '')}
      onClose={() => {
        if (!sending) onClose();
      }}
    >
      <div className="space-y-3">
        <Field label="SĐT cần cấp quyền (đã mở Mini App)">
          <input
            className={`${INPUT_CLASS} ${TOUCH_H}`}
            placeholder="SĐT, vd 0912345678"
            maxLength={20}
            value={phone}
            disabled={checking}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field label="Vai trò cần cấp">
          <select
            aria-label="Vai trò cần cấp"
            className={`${INPUT_CLASS} ${TOUCH_H}`}
            value={role}
            disabled={checking}
            onChange={(e) => setRole(e.target.value as UserRole | '')}
          >
            <option value="">Chọn vai trò…</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>{USER_ROLE_LABELS[r] ?? r}</option>
            ))}
          </select>
        </Field>
        {needsTier && <DealerTierSelect value={tierId} onChange={setTierId} className="w-full" />}
        <button
          type="button"
          className={`${BTN_PRIMARY} ${BUSY_CLASS} w-full`}
          disabled={incomplete && !busy}
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          title={needsTier && !tierId.trim() ? 'Cần chọn bậc đại lý để cấp vai trò DEALER' : undefined}
          onClick={submit}
        >
          {mut.isPending ? 'Đang lưu…' : 'Cấp quyền'}
        </button>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>
        )}
      </div>
      {dialog}
    </SideDrawer>
  );
}
