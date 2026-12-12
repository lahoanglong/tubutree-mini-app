'use client';

import { useState } from 'react';
import type { AdminExternalClaimContest, ExternalClaimState } from '@/lib/admin-client';
import { dismissExternalClaimContest, transferExternalClaim } from '@/lib/admin-client';
import { adminClaimErrorText } from '@/lib/external-claims';
import { formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { BTN_XS_PRIMARY, BTN_XS_SECONDARY, Notice } from './ui';

/** R52: nhãn nhật ký của hai thao tác tranh chấp (bảng nhãn chung nằm ở lib/external-claims.ts, gói khác đang sửa chữ ở đó). */
export const CONTEST_EVENT_LABEL: Record<string, string> = {
  CONTESTED: 'Có người khác cũng nhận đơn này',
  TRANSFER: 'Chuyển điểm sang người nhận đúng',
};

/**
 * R52 (chủ chốt 12/12): đơn Shopee chỉ hiện 2 số cuối SĐT, người thứ hai cũng nhận được đơn thì claim vào hàng kiểm duyệt. Khối này liệt kê
 * người đang tranh chấp; CSKH bấm "Chuyển điểm sang người này" (claim đã cộng: chỉ ADMIN, thu hồi điểm người trước rồi cộng người mới) hoặc
 * "Bỏ qua". Không hiện SĐT đầy đủ: chỉ SĐT đã che.
 */
export function ExternalClaimContests({
  claimId,
  maskedCode,
  state,
  contests,
  isAdmin,
  canAct,
  onDone,
}: {
  claimId: string;
  maskedCode: string;
  state: ExternalClaimState;
  contests: AdminExternalClaimContest[];
  isAdmin: boolean;
  canAct: boolean;
  onDone: () => Promise<unknown>;
}) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const credited = state === 'CREDITED';
  const mayTransfer = canAct && (!credited || isAdmin);

  const run = async (job: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await job() });
      await onDone();
    } catch (e) {
      setMsg({ ok: false, text: adminClaimErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const transfer = async (c: AdminExternalClaimContest) => {
    const who = `${c.name ?? (c.guest ? 'khách chưa đăng nhập' : 'thành viên')} · ${c.phoneMasked ?? 'không có SĐT'}`;
    const ok = await confirm({
      title: 'Chuyển điểm sang người này',
      message: credited
        ? `Mã ${maskedCode} đã cộng điểm cho người trước. Chuyển sang ${who}: thu hồi điểm của người trước (không làm âm số dư) rồi cộng đủ điểm cho người này. Cả hai nhận thông báo. Có ghi nhật ký.`
        : `Chuyển yêu cầu ${maskedCode} sang ${who} rồi duyệt. Người trước nhận thông báo điểm không được cộng và nằm lại trong danh sách tranh chấp (chuyển ngược được). Có ghi nhật ký.`,
      confirmLabel: 'Chuyển điểm',
      ...(credited ? { tone: 'danger' as const } : {}),
    });
    if (ok) await run(async () => (await transferExternalClaim(claimId, c.attemptId)).message);
  };

  const dismiss = async (c: AdminExternalClaimContest) => {
    const ok = await confirm({
      title: 'Bỏ qua người này',
      message: `Xác định ${c.phoneMasked ?? 'người này'} không phải người nhận đơn ${maskedCode}. Yêu cầu giữ nguyên người nhận hiện tại.`,
      confirmLabel: 'Bỏ qua',
    });
    if (ok) await run(async () => (await dismissExternalClaimContest(c.attemptId), 'Đã bỏ qua.'));
  };

  return (
    <div className="mt-1.5" data-claim-contests>
      <div className="font-medium">Người khác cũng nhận đơn này</div>
      {credited && !isAdmin && <div className="text-stone-500">Yêu cầu đã cộng điểm: chỉ ADMIN chuyển được.</div>}
      <ul className="mt-0.5 space-y-1">
        {contests.map((c) => (
          <li key={c.attemptId} data-contest={c.attemptId} className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums">
              {c.name ?? (c.guest ? 'Khách chưa đăng nhập' : 'Thành viên')} · {c.phoneMasked ?? 'không có SĐT'} · {formatDateTime(c.createdAt)}
            </span>
            {canAct && (
              <>
                <button type="button" className={BTN_XS_PRIMARY} disabled={busy || !mayTransfer} onClick={() => void transfer(c)} data-contest-transfer>
                  Chuyển điểm sang người này
                </button>
                <button type="button" className={BTN_XS_SECONDARY} disabled={busy} onClick={() => void dismiss(c)} data-contest-dismiss>
                  Bỏ qua
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {msg && <Notice tone={msg.ok ? 'success' : 'danger'}>{msg.text}</Notice>}
      {dialog}
    </div>
  );
}
