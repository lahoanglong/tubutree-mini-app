'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { StaffRole } from '@tubutree/app-core/api/staff';
import { adminStaffQuery } from '@tubutree/app-core/queries/staff';
import { grantDoneText, grantPermissionsHint } from '@tubutree/app-core/staff-copy';
import { coreHttp } from '@/lib/core-http';
import { usePressLock } from '@/lib/use-press-lock';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { grantStaffRole, revokeStaffRole, setStaffPermissions, STAFF_PERMISSION_LABELS, STAFF_PERMISSION_SHORT, type StaffPermission } from '@/lib/admin-client';
import { errText } from '@/components/staff/staff-shell';
import { formatDate } from '@/lib/format-date';
import { RowMenu, type RowMenuItem } from '@/app/merchant/row-menu';
import { useConfirm } from './confirm-dialog';
import { OrderTestGrantCard } from './order-test-grant-card';
import { SideDrawer } from './side-drawer';
import { StaffActions, StaffCard } from './staff-list';
import { BTN_PRIMARY, BTN_XS_SECONDARY, chipClass, Field, INPUT_CLASS, Notice, ToneBadge } from './ui';

const PHONE_RE = /^0\d{8,10}$/;
const ROLE_LABEL: Record<StaffRole, string> = { STAFF: 'Nhân viên', ADMIN: 'Quản trị' };
/** Chỉ người toàn quyền có nhãn màu; nhân viên là chữ thường. */
const roleTag = (r: StaffRole) => (r === 'ADMIN' ? <ToneBadge tone="warning">{ROLE_LABEL.ADMIN}</ToneBadge> : <span className="text-xs text-stone-600">{ROLE_LABEL[r]}</span>);
const PERMISSIONS = Object.keys(STAFF_PERMISSION_SHORT) as StaffPermission[];
const permNames = (perms: readonly string[] | undefined) => PERMISSIONS.filter((p) => perms?.includes(p)).map((p) => STAFF_PERMISSION_SHORT[p]);
const permText = (perms: readonly string[] | undefined) => permNames(perms).join(', ') || 'Chưa chọn nhóm';
/** Nhóm việc mở được những việc gì: nói ở hộp xác nhận, lúc người cấp quyền phải biết. */
const permGrants = (p: StaffPermission) => `${STAFF_PERMISSION_SHORT[p]}: ${STAFF_PERMISSION_LABELS[p].split(' — ')[1]}.`;
type OpenPerson = { kind: 'member'; id: string } | { kind: 'invite'; phone: string };
type PickerState = { dirty: boolean; busy: boolean };
const PICKER_IDLE: PickerState = { dirty: false, busy: false };
/** Hạn của lời mời do API trả; kiểu dùng chung (app-core) chưa khai báo trường này nên đọc qua đây. Lời mời cũ không có hạn thì null. */
const inviteExpiry = (p: object): string | null => (p as { expiresAt?: string | null }).expiresAt ?? null;

/** Nhân sự: danh sách người có quyền, cấp quyền theo SĐT (STAFF hoặc ADMIN), thu hồi và huỷ lời mời chờ mở app. */
export function StaffRosterTab({ meId }: { meId?: string } = {}) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const staffQ = useQuery(adminStaffQuery(coreHttp));
  const retryStaff = usePressLock(() => staffQ.refetch());
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<StaffRole>('STAFF');
  const [newPerms, setNewPerms] = useState<StaffPermission[]>([]);
  const [msg, setMsg] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);
  // Trả lời hứa làm mới để khoá giữ tới khi danh sách nhân sự mới về (tối đa `settleWithin`): nhả sớm thì người vừa thu hồi còn nút "Thu hồi" và bấm lại được.
  // Lệnh bị từ chối 404/409 (người đã mất quyền ở máy khác, lời mời hết hạn) cũng tải lại, vì dòng đang hiện đã cũ; cả ba lệnh đều có ô nhập (SĐT, nhóm việc, lý do) nên 400 là lỗi nhập, chỉ hiện lời lỗi.
  // Quy tắc này chỉ quyết định việc CHỜ tải lại trước khi nhả khoá: trên production MutationCache vẫn làm cũ khoá admin-* ở lỗi khác.
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-staff'] });
  // Lời báo thành công của từng ô nhóm việc nằm ở đây, không ở trong ô: ô dựng lại bằng `key` khi nhóm việc đổi sau lần làm mới.
  const [pickerNotes, setPickerNotes] = useState<Record<string, string>>({});
  // Thêm lại SĐT của người đã là nhân viên: máy chủ thay nhóm cũ bằng nhóm chọn ở đây, nên báo trước nhóm họ đang có.
  const typedPhone = phone.trim();
  const existingStaff = role === 'STAFF' ? staffQ.data?.members.find((m) => m.role === 'STAFF' && m.phone === typedPhone) : undefined;
  const existingNames = existingStaff ? permNames(existingStaff.staffPermissions) : null;
  // Lời mời đang chờ trùng SĐT: chọn nhóm thì thay nhóm của lời mời, để trống thì lời mời giữ nhóm đã ghi.
  const pendingInvite = role === 'STAFF' && !existingStaff ? staffQ.data?.pendingInvites.find((i) => i.role === 'STAFF' && i.phone === typedPhone) : undefined;
  const pendingNames = pendingInvite ? permNames(pendingInvite.staffPermissions) : null;
  const replacesPerms = existingNames !== null || !!pendingNames?.length;

  const [adding, setAdding] = useState(false);
  const [openPerson, setOpenPerson] = useState<OpenPerson | null>(null);
  const [picker, setPicker] = useState<PickerState>(PICKER_IDLE);
  const member = openPerson?.kind === 'member' ? staffQ.data?.members.find((m) => m.id === openPerson.id) : undefined;
  const invite = openPerson?.kind === 'invite' ? staffQ.data?.pendingInvites.find((i) => i.phone === openPerson.phone) : undefined;
  // Người vừa bị thu hồi biến khỏi danh sách thì ngăn đóng hẳn, không tự bật lại khi họ được cấp quyền lần nữa.
  const gone = !!openPerson && !!staffQ.data && !member && !invite;
  useEffect(() => {
    if (gone) setOpenPerson(null);
  }, [gone]);
  const latestForm = useRef({ phone, newPerms });
  latestForm.current = { phone, newPerms };
  const show = (p: OpenPerson) => {
    setMsg(null);
    setPickerNotes({});
    setOpenPerson(p);
  };

  // Nhóm việc đang gõ và SĐT là chữ khách nhập: chỉ xoá khi vẫn đúng như lúc gửi, để chữ gõ thêm trong lúc chờ không mất.
  const grantM = useLockedMutation({
    // Nhóm việc chỉ có nghĩa với nhân viên; không chọn nhóm nào thì không gửi khoá permissions để máy chủ giữ nguyên nhóm đã lưu.
    mutationFn: async (reason: string) => {
      const to = phone.trim();
      const names = permNames(newPerms);
      const r = await grantStaffRole(to, role, reason, role === 'STAFF' && newPerms.length ? newPerms : undefined);
      return { r, to, names, alreadyStaff: existingNames !== null, sentPerms: newPerms };
    },
    onSuccess: ({ r, to, names, alreadyStaff, sentPerms }) => {
      setMsg({ tone: 'success', text: grantDoneText(r, to, names, alreadyStaff) });
      // Đang gõ dở người kế tiếp thì ngăn ở lại, lời báo hiện ngay trong ngăn.
      if (latestForm.current.phone.trim() === to && latestForm.current.newPerms === sentPerms) {
        setAdding(false);
        setRole('STAFF');
      }
      setPhone((cur) => (cur.trim() === to ? '' : cur));
      setNewPerms((cur) => (cur === sentPerms ? [] : cur));
      return settleWithin(refresh());
    },
    onError: (e) => {
      setMsg({ tone: 'danger', text: errText(e) });
      // SĐT, nhóm việc và lý do do admin nhập: 400 là lỗi nhập (SĐT sai dạng, tự cấp cho chính mình...), chỉ 404/409 tải lại.
      return reloadWhenStale(e, refresh, true);
    },
  });

  const revokeM = useLockedMutation({
    // Lời báo về muộn có thể hiện trong ngăn của người khác nên luôn nói rõ là của ai.
    mutationFn: (v: { phone: string; who: string; reason: string }) => revokeStaffRole(v.phone, v.reason),
    onSuccess: (res, { who }) => {
      setMsg(
        res.storeBlocked
          ? {
              tone: 'warning',
              text: `${who}: Đã gỡ quyền, nhưng gian hàng đối tác của người này còn việc dở nên được giữ nguyên và họ có thể chưa dùng được Cổng người bán. Xử lý ở mục Đối tác, tab "Đơn và đối soát" trên web admin xong thì: gian hàng loại CTV tắt quyền đối tác; gian hàng loại MERCHANT không tắt bằng cờ được, hãy đặt lại vai trò cho người này. Hoặc đặt lại vai trò DEALER để giữ nguyên gian hàng.`,
            }
          : { tone: 'success', text: `Đã thu hồi quyền của ${who}.` },
      );
      return settleWithin(refresh());
    },
    onError: (e, { who }) => {
      setMsg({ tone: 'danger', text: `${who}: ${errText(e)}` });
      return reloadWhenStale(e, refresh, true);
    },
  });

  /** Hỏi lý do (bắt buộc, ít nhất 3 ký tự). Trả null khi bỏ qua hoặc lý do quá ngắn (đã báo ở khung thông báo). */
  const askReason = async (opts: { title: string; message: string; confirmLabel: string; cancelLabel?: string; tone?: 'danger'; label: string; placeholder: string }) => {
    const reason = await ask({
      title: opts.title,
      message: opts.message,
      confirmLabel: opts.confirmLabel,
      cancelLabel: opts.cancelLabel,
      tone: opts.tone,
      input: { label: opts.label, placeholder: opts.placeholder, required: true, maxLength: 500 },
    });
    if (reason === null) return null;
    if (reason.length < 3) {
      setMsg({ tone: 'danger', text: 'Lý do cần ít nhất 3 ký tự.' });
      return null;
    }
    return reason;
  };

  // Cấp ADMIN là nâng quyền toàn hệ thống, rủi ro hơn hẳn STAFF nên hộp xác nhận nói rõ hơn.
  const submitGrant = async () => {
    if (grantM.isPending) return;
    setMsg(null);
    const reason = await askReason(
      role === 'ADMIN'
        ? {
            title: 'Cấp quyền ADMIN?',
            message: `Xác nhận cấp quyền ADMIN (toàn quyền quản trị) cho SĐT ${phone.trim()}?`,
            confirmLabel: 'Cấp quyền ADMIN',
            tone: 'danger',
            label: 'Lý do cấp quyền',
            placeholder: 'VD: quản lý mới của công ty',
          }
        : {
            title: 'Cấp quyền nhân viên?',
            message: [
              `Cấp quyền nhân viên cho SĐT ${phone.trim()}?`,
              ...(newPerms.length ? PERMISSIONS.filter((p) => newPerms.includes(p)).map(permGrants) : [grantPermissionsHint(existingNames, pendingNames)]),
            ].join('\n'),
            confirmLabel: 'Cấp quyền',
            label: 'Lý do cấp quyền',
            placeholder: 'VD: nhân viên kho mới vào làm',
          },
    );
    if (reason !== null) grantM.mutate(reason);
  };

  // Hạ quyền nhầm một quản trị viên thì chỉ người còn quyền mới cấp lại được.
  const askRevoke = async (p: string, who: string) => {
    if (revokeM.isPending) return;
    setMsg(null);
    const reason = await askReason({
      title: 'Thu hồi quyền?',
      message: `Thu hồi quyền của ${who}? Người này sẽ mất toàn bộ quyền nhân viên/quản trị.`,
      confirmLabel: 'Thu hồi',
      tone: 'danger',
      label: 'Lý do thu hồi',
      placeholder: 'VD: nhân viên đã nghỉ việc',
    });
    if (reason !== null) revokeM.mutate({ phone: p, who, reason });
  };

  const askCancelInvite = async (p: string) => {
    if (revokeM.isPending) return;
    setMsg(null);
    const reason = await askReason({
      title: 'Huỷ lời mời?',
      message: `Huỷ lời mời chờ mở app của SĐT ${p}? Muốn cấp lại phải thêm lại từ đầu.`,
      confirmLabel: 'Huỷ lời mời',
      cancelLabel: 'Giữ lời mời',
      tone: 'danger',
      label: 'Lý do huỷ lời mời',
      placeholder: 'VD: nhập nhầm số điện thoại',
    });
    if (reason !== null) revokeM.mutate({ phone: p, who: p, reason });
  };

  // Ngăn đang mở che trang nên lời báo hiện trong ngăn.
  const notice = msg && (
    <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>
      {msg.text}
    </Notice>
  );
  const person = member ?? invite;
  const openName = member ? (member.fullName ?? member.phone ?? 'Chưa có tên') : (invite?.phone ?? '');
  const permButton = (who: string, target: OpenPerson) => (
    <button type="button" aria-label={`Nhóm việc · ${who}`} onClick={() => show(target)} className={BTN_XS_SECONDARY}>
      Nhóm việc
    </button>
  );
  const revokeItem = (p: string, onSelect: () => void): RowMenuItem => ({
    label: 'Thu hồi',
    tone: 'danger',
    busy: revokeM.isPending && revokeM.variables?.phone === p,
    blocked: revokeM.isPending,
    onSelect,
  });

  return (
    <div className="space-y-2">
      {dialog}
      <h2 className="sr-only">Người</h2>
      <StaffActions>
        <button
          type="button"
          onClick={() => {
            setMsg(null);
            setAdding(true);
          }}
          className={BTN_PRIMARY}
        >
          Thêm người
        </button>
      </StaffActions>
      {!adding && !person && notice}

      {adding && (
        <SideDrawer
          title="Thêm người"
          onClose={() => {
            if (!grantM.isPending) setAdding(false);
          }}
        >
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submitGrant();
            }}
          >
            {notice}
            <Field label="Số điện thoại">
              <input type="tel" inputMode="numeric" placeholder="09xxxxxxxx" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value)} className={INPUT_CLASS} />
            </Field>
            <div role="group" aria-label="Vai trò" className="flex flex-wrap gap-2">
              {(['STAFF', 'ADMIN'] as const).map((r) => (
                <button key={r} type="button" aria-pressed={role === r} onClick={() => setRole(r)} className={chipClass(role === r)}>
                  {ROLE_LABEL[r]}
                </button>
              ))}
            </div>
            {role === 'STAFF' && (
              <div className="space-y-1">
                <p className="text-sm font-medium text-stone-700">Nhóm việc</p>
                <div role="group" aria-label="Nhóm việc cho người mới" className="flex flex-wrap gap-2">
                  {PERMISSIONS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={newPerms.includes(p)}
                      onClick={() => setNewPerms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]))}
                      className={chipClass(newPerms.includes(p))}
                    >
                      {STAFF_PERMISSION_SHORT[p]}
                    </button>
                  ))}
                </div>
                {replacesPerms && <p className="text-xs text-warning-fg">{grantPermissionsHint(existingNames, pendingNames)}</p>}
              </div>
            )}
            <button
              type="submit"
              disabled={!PHONE_RE.test(phone.trim())}
              aria-busy={grantM.isPending || undefined}
              aria-disabled={grantM.isPending || undefined}
              className={`${BTN_PRIMARY} w-full`}
            >
              Lưu quyền
            </button>
          </form>
        </SideDrawer>
      )}

      {person && (
        <SideDrawer
          title={`Nhóm việc · ${openName}`}
          dirty={picker.dirty}
          onClose={() => {
            // Đóng khi nhóm việc còn đang lưu là mất khoá của lệnh đó: mở lại bấm được lần hai.
            if (!picker.busy) setOpenPerson(null);
          }}
        >
          <div className="space-y-3">
            {notice}
            {member?.role === 'STAFF' && (
              <PermissionPicker
                key={`${member.id}:${(member.staffPermissions ?? []).join(',')}`}
                current={(member.staffPermissions ?? []) as StaffPermission[]}
                save={async (perms, reason) => (await setStaffPermissions(member.id, perms, reason)).changed}
                savedText="Đã lưu nhóm việc."
                note={pickerNotes[member.id]}
                onNote={(text) => setPickerNotes((cur) => ({ ...cur, [member.id]: text ?? '' }))}
                onFail={(text) => setMsg({ tone: 'danger', text })}
                onSaved={refresh}
                onState={setPicker}
              />
            )}
            {invite?.role === 'STAFF' && (
              <PermissionPicker
                key={`${invite.phone}:${(invite.staffPermissions ?? []).join(',')}`}
                current={(invite.staffPermissions ?? []) as StaffPermission[]}
                save={async (perms, reason) => {
                  await grantStaffRole(invite.phone, 'STAFF', reason, perms);
                  return true;
                }}
                savedText="Đã lưu nhóm việc của lời mời."
                note={pickerNotes[invite.phone]}
                onNote={(text) => setPickerNotes((cur) => ({ ...cur, [invite.phone]: text ?? '' }))}
                onFail={(text) => setMsg({ tone: 'danger', text })}
                onSaved={refresh}
                onState={setPicker}
              />
            )}
          </div>
        </SideDrawer>
      )}

      {staffQ.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {staffQ.isError && (
        <div role="alert" className="text-sm text-danger-fg">
          {errText(staffQ.error)}{' '}
          <button type="button" onClick={retryStaff.press} aria-busy={retryStaff.busy || undefined} aria-disabled={retryStaff.busy || undefined} className="font-medium underline">
            Thử lại
          </button>
        </div>
      )}

      {staffQ.data && (
        <>
          {staffQ.data.members.length === 0 && <p className="text-sm text-stone-500">Chưa có nhân sự.</p>}
          {staffQ.data.members.length > 0 && (
            <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {staffQ.data.members.map((m) => {
                const name = m.fullName ?? 'Chưa có tên';
                const who = m.fullName ?? m.phone ?? 'Chưa có tên';
                return (
                  <StaffCard
                    key={m.id}
                    name={name}
                    side={roleTag(m.role)}
                    sub={[m.phone ?? '—', m.role === 'STAFF' && permText(m.staffPermissions), m.id === meId && '(bạn)'].filter(Boolean).join(' · ')}
                    actions={
                      <>
                        {m.role === 'STAFF' && permButton(who, { kind: 'member', id: m.id })}
                        {m.phone && m.id !== meId && (
                          <RowMenu label={`Việc khác · ${who}`} items={[revokeItem(m.phone, () => void askRevoke(m.phone as string, m.fullName ?? (m.phone as string)))]} />
                        )}
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
          {staffQ.data.pendingInvites.length > 0 && (
            <section aria-label="Chờ mở app" className="space-y-2">
              <h3 className="text-sm font-semibold text-stone-900">Chờ mở app</h3>
              <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {staffQ.data.pendingInvites.map((p) => {
                  const until = inviteExpiry(p);
                  return (
                    <StaffCard
                      key={p.phone}
                      name={p.phone}
                      side={roleTag(p.role)}
                      sub={[until && `Hết hạn ${formatDate(until)}`, p.role === 'STAFF' && permText(p.staffPermissions)].filter(Boolean).join(' · ')}
                      actions={
                        <>
                          {p.role === 'STAFF' && permButton(p.phone, { kind: 'invite', phone: p.phone })}
                          <RowMenu label={`Việc khác · ${p.phone}`} items={[revokeItem(p.phone, () => void askCancelInvite(p.phone))]} />
                        </>
                      }
                    />
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}

      <OrderTestGrantCard />
    </div>
  );
}

/** Nhóm việc quyết định nhân viên thấy mục nào và gọi được việc nào; máy chủ kiểm lại từng lần gọi nên bỏ tick là mất quyền ngay. */
function PermissionPicker({
  current,
  save: persist,
  savedText,
  note,
  onNote,
  onFail,
  onSaved,
  onState,
}: {
  current: StaffPermission[];
  /** Lưu danh sách nhóm; trả về có thay đổi thật hay không. */
  save: (perms: StaffPermission[], reason: string) => Promise<boolean>;
  savedText: string;
  /** Lời báo thành công do thẻ cha giữ: ô này bị dựng lại (đổi `key`) ngay khi nhóm việc mới về, state của chính nó sẽ mất. */
  note: string | undefined;
  onNote: (text: string | null) => void;
  /** Lời lỗi đi lên khung thông báo chung: dòng này có thể biến mất khi danh sách tải lại sau lệnh bị từ chối. */
  onFail: (text: string) => void;
  onSaved: () => Promise<unknown>;
  /** Ngăn chứa ô này cần biết để hỏi trước khi bỏ thay đổi và không đóng khi đang lưu. */
  onState: (state: PickerState) => void;
}) {
  const [perms, setPerms] = useState<StaffPermission[]>(current);
  const { ask, dialog } = useConfirm();
  // Giữ tới khi danh sách nhân sự mới về (tối đa `settleWithin`); lệnh bị từ chối vì dòng đã cũ thì tải lại rồi mới nhả.
  const save = useLockedMutation({
    mutationFn: (v: { reason: string; perms: StaffPermission[] }) => persist(v.perms, v.reason),
    onSuccess: (changed) => {
      onNote(changed ? savedText : 'Không có gì thay đổi.');
      return settleWithin(onSaved());
    },
    onError: (e) => {
      onFail(errText(e));
      return reloadWhenStale(e, onSaved, true);
    },
  });
  const dirty = [...perms].sort().join(',') !== [...current].sort().join(',');
  const busy = save.isPending;
  useEffect(() => {
    onState({ dirty: dirty && !busy, busy });
    return () => onState(PICKER_IDLE);
  }, [onState, dirty, busy]);
  const askSave = async () => {
    if (save.isPending) return;
    onNote(null);
    const reason = await ask({
      title: 'Lưu nhóm việc',
      message: [
        ...PERMISSIONS.filter((p) => perms.includes(p) && !current.includes(p)).map((p) => `Thêm ${permGrants(p)}`),
        ...PERMISSIONS.filter((p) => !perms.includes(p) && current.includes(p)).map((p) => `Bỏ ${permGrants(p)} Mất quyền ngay.`),
        ...(perms.length ? [] : [grantPermissionsHint(null)]),
      ].join('\n'),
      confirmLabel: 'Lưu nhóm việc',
      input: { label: 'Lý do đổi nhóm việc', placeholder: 'VD: chuyển sang phụ trách kho', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      onFail('Lý do cần ít nhất 3 ký tự.');
      return;
    }
    save.mutate({ reason, perms });
  };
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-semibold text-stone-700">Nhóm việc</legend>
      {PERMISSIONS.map((p) => (
        <label key={p} className="flex min-h-[44px] items-center gap-2 text-sm text-stone-900 sm:min-h-[36px]">
          <input
            type="checkbox"
            checked={perms.includes(p)}
            onChange={(e) => setPerms((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
            className="h-4 w-4 shrink-0 accent-forest-600"
          />
          {STAFF_PERMISSION_SHORT[p]}
        </label>
      ))}
      {/* Đang lưu giữ aria-busy/aria-disabled chứ không `disabled`: nút đang giữ focus mà bị vô hiệu thì Chromium thả focus về body. Chưa đổi gì thì vẫn disabled thật. */}
      <button
        type="button"
        disabled={!dirty}
        aria-busy={save.isPending || undefined}
        aria-disabled={save.isPending || undefined}
        onClick={() => void askSave()}
        className={`${BTN_PRIMARY} aria-disabled:opacity-60`}
      >
        {save.isPending ? 'Đang lưu…' : 'Lưu nhóm việc'}
      </button>
      {note && (
        <Notice tone="success" role="status">
          {note}
        </Notice>
      )}
      {dialog}
    </fieldset>
  );
}
