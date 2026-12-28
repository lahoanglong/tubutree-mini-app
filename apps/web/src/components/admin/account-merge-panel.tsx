'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listAccountMergeCases,
  mergeAccounts,
  previewAccountMerge,
  type AccountMergeBalances,
  type AccountMergePreview,
  type AccountMergeSide,
  type AccountMergeTableDiff,
  type ZaloConflictCase,
} from '@/lib/admin-client';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { ApiError } from '@/lib/client-api';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { settleWithin } from '@/lib/settle-within';
import { useToastedMessage, type AdminMsg } from './admin-toast';
import { useConfirm } from './confirm-dialog';
import { DlRow, ListSkeleton, LoadError, Notice, ScrollRegion, ToneBadge } from './ui';
import { USER_ROLE_LABELS } from './users-list';

const CASES_KEY = 'admin-account-merge-cases';
const PLAN_CHANGED = 'ACCOUNT_MERGE_PLAN_CHANGED';
const BLOCKED = 'ACCOUNT_MERGE_BLOCKED';

const BTN_PREVIEW =
  'min-h-11 rounded-control border border-stone-450 bg-stone-0 px-3.5 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-50 aria-disabled:opacity-60';
const BTN_MERGE =
  'min-h-11 rounded-control bg-danger-fg px-3.5 py-1.5 text-sm font-medium text-stone-0 hover:brightness-90 aria-disabled:opacity-60';

const PROFILE_FIELD_LABELS: Record<string, string> = {
  fullName: 'tên',
  avatarUrl: 'ảnh đại diện',
  email: 'email',
  dob: 'ngày sinh',
  phone: 'số điện thoại',
};

// Khớp normalizeConfirm của API: bỏ dấu, cắt khoảng trắng, viết hoa; "gộp", "GỘP", "gop" đều qua.
const isMergeWord = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase() === 'GOP';

const num = formatVnNumber;

/** Cũng là nguồn số chờ trên tab "Gộp tài khoản". */
export const mergeCasesQuery = { queryKey: [CASES_KEY], queryFn: listAccountMergeCases };

/** Gộp tài khoản Email vào tài khoản Zalo cho ca "Zalo đã thuộc tài khoản khác". */
export function AccountMergePanel({ isAdmin }: { isAdmin: boolean }) {
  const q = useQuery(mergeCasesQuery);
  // Thẻ biến mất khi ca của nó được gộp nên lời báo thành công đứng ở đây; có thanh toast thì đẩy lên đó.
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const inlineMsg = useToastedMessage(msg);
  const cases = q.data ?? [];

  if (q.isError) {
    return (
      <section aria-label="Tài khoản cần gộp">
        <LoadError onRetry={() => q.refetch()} retrying={q.isFetching}>
          {loadErrorText(q.error)}
        </LoadError>
      </section>
    );
  }
  if (q.isLoading) return <ListSkeleton label="Đang tải tài khoản cần gộp" rows={2} className="h-24" />;

  return (
    <section className="space-y-3" aria-labelledby="account-merge-heading" aria-busy={q.isFetching || undefined}>
      <h2 id="account-merge-heading" className="sr-only">Tài khoản cần gộp</h2>
      {cases.length > 0 && <p className="text-xs text-stone-600">Zalo khách muốn gắn đã thuộc tài khoản khác.</p>}
      {inlineMsg && (
        <Notice tone={inlineMsg.ok ? 'success' : 'danger'} role={inlineMsg.ok ? 'status' : 'alert'}>
          {inlineMsg.text}
        </Notice>
      )}
      {cases.length > 0 && !isAdmin && <p className="text-sm text-stone-600">Báo admin để gộp.</p>}
      {cases.length === 0 && <p className="text-sm text-stone-500">Không có tài khoản nào cần gộp.</p>}
      <div className="space-y-3">
        {cases.map((c) => (
          <CaseCard key={`${c.sourceId}:${c.targetId}`} c={c} isAdmin={isAdmin} onMerged={(text) => setMsg({ ok: true, text })} />
        ))}
      </div>
    </section>
  );
}

function CaseCard({ c, isAdmin, onMerged }: { c: ZaloConflictCase; isAdmin: boolean; onMerged: (text: string) => void }) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const [preview, setPreview] = useState<AccountMergePreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Ref vì `isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau (hoặc chạm lúc hộp xác nhận đang mở) vẫn gửi hai lệnh.
  // Xem trước và gộp dùng chung một khoá: gộp không được chạy chồng lên lần xem trước đang lấy khoá dòng của hai tài khoản.
  const busy = useRef(false);

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: [CASES_KEY] }), qc.invalidateQueries({ queryKey: ['admin-users'] })]);

  const previewMut = useMutation({
    meta: { skipAdminInvalidate: true },
    mutationFn: () => previewAccountMerge(c.sourceId, c.targetId),
    onSuccess: (p) => {
      setPreview(p);
      // Đã gộp ở máy khác: ca không còn trong danh sách.
      if (p.status === 'ALREADY_MERGED') void qc.invalidateQueries({ queryKey: [CASES_KEY] });
    },
    onError: (e) => setProblem(actionErrorText(e)),
    onSettled: () => {
      busy.current = false;
    },
  });

  const mergeMut = useMutation({
    mutationFn: (v: { planHash: string; confirm: string }) => mergeAccounts({ sourceId: c.sourceId, targetId: c.targetId, ...v }),
    onSuccess: (r) => {
      setPreview(null);
      onMerged(
        r.status === 'MERGED'
          ? `Đã gộp tài khoản Email vào tài khoản Zalo "${sideName(c.target)}". Đã chuyển ${num(r.moved)} dòng dữ liệu.`
          : 'Hai tài khoản này đã được gộp từ trước.',
      );
      // Giữ khoá tới khi danh sách mới về: nhả sớm thì thẻ còn nút và chạm lại ra lỗi "đã gộp".
      return settleWithin(refresh());
    },
    onError: (e) => {
      // Dữ liệu đã đổi sau lúc xem trước (mã lệch, hoặc nay bị chặn): bản xem trước cũ sai, bắt xem trước lại.
      if (e instanceof ApiError && (e.code === PLAN_CHANGED || e.code === BLOCKED)) setPreview(null);
      setProblem(actionErrorText(e));
    },
    onSettled: () => {
      busy.current = false;
    },
  });

  const runPreview = () => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    setPreview(null);
    previewMut.mutate();
  };

  const ready = preview && preview.status === 'READY' && preview.planHash && preview.sourceId === c.sourceId && preview.targetId === c.targetId ? preview : null;

  const runMerge = async () => {
    if (busy.current || !ready?.planHash) return;
    busy.current = true;
    setProblem(null);
    const planHash = ready.planHash;
    const text = await ask({
      title: 'Gộp tài khoản?',
      message: [
        `Gộp tài khoản Email "${sideName(c.source)}" vào tài khoản Zalo "${sideName(c.target)}".`,
        'Đơn hàng, Điểm Xanh, Ví, voucher và địa chỉ sẽ chuyển sang tài khoản Zalo.',
        'Từ nay đăng nhập Email sẽ mở tài khoản Zalo.',
        'Không hoàn tác được. Không gửi tin nào cho khách.',
      ].join('\n'),
      confirmLabel: 'Gộp tài khoản',
      cancelLabel: 'Không gộp',
      tone: 'danger',
      input: {
        label: 'Gõ GỘP để xác nhận',
        placeholder: 'GỘP',
        maxLength: 20,
        required: true,
        validate: (t) => (t.trim() === '' || isMergeWord(t) ? null : 'Gõ GỘP để xác nhận.'),
      },
    });
    if (!text) {
      busy.current = false;
      return;
    }
    mergeMut.mutate({ planHash, confirm: text });
  };

  return (
    <article className="rounded-card border border-stone-200 bg-stone-0 p-4 tabular-nums" aria-label={`Ca gộp: ${sideName(c.source)} và ${sideName(c.target)}`}>
      <p className="text-xs text-stone-600">
        Khách bấm gắn Zalo {num(c.attempts)} lần · gần nhất {formatDateTime(c.lastAt)}
      </p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <SideColumn title="Tài khoản Email (sẽ gộp đi)" s={c.source} />
        <SideColumn title="Tài khoản Zalo (giữ lại)" s={c.target} />
      </div>

      {isAdmin && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={runPreview} aria-busy={previewMut.isPending || undefined} aria-disabled={previewMut.isPending || mergeMut.isPending || undefined} className={BTN_PREVIEW}>
            Xem trước gộp
          </button>
          {ready && (
            <button type="button" onClick={() => void runMerge()} aria-busy={mergeMut.isPending || undefined} aria-disabled={mergeMut.isPending || undefined} className={BTN_MERGE}>
              Gộp
            </button>
          )}
          {(previewMut.isPending || mergeMut.isPending) && <span className="text-xs text-stone-500">{mergeMut.isPending ? 'Đang gộp…' : 'Đang xem trước…'}</span>}
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {problem}
        </p>
      )}
      {isAdmin && preview && <PreviewResult p={preview} />}
      {dialog}
    </article>
  );
}

const sideName = (s: AccountMergeSide) => s.fullName || s.email || s.phone || s.id;

function SideColumn({ title, s }: { title: string; s: AccountMergeSide }) {
  const points = s.points;
  return (
    <div className="min-w-0 rounded-control border border-stone-200 p-3 text-sm">
      <h3 className="text-xs font-semibold text-stone-600">{title}</h3>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 break-words font-semibold text-stone-900">{s.fullName || 'Không rõ tên'}</span>
        {s.isBlocked && <ToneBadge tone="danger">Đã khoá</ToneBadge>}
        {s.deleted && <ToneBadge tone="danger">Đã xoá</ToneBadge>}
        {s.mergedIntoId && <ToneBadge tone="neutral">Đã gộp</ToneBadge>}
      </div>
      <dl className="mt-2 space-y-1 break-words text-stone-700">
        <DlRow label="SĐT">{s.phone ?? '—'}</DlRow>
        <DlRow label="Email">{s.email ?? '—'}</DlRow>
        <DlRow label="Tạo lúc">{formatDate(s.createdAt)}</DlRow>
        <DlRow label="Đơn hàng">
          {num(s.orders.count)}
          {s.orders.lastAt && ` (gần nhất ${formatDate(s.orders.lastAt)})`}
        </DlRow>
        <DlRow label="Điểm Xanh">
          {num(points.standard)} · {num(points.converted)} quy từ xu cũ · {num(points.marketplace)} đơn sàn
        </DlRow>
        <DlRow label="Lô điểm còn hạn">
          {num(points.activeLots)}
          {points.nextExpiry && ` (hạn gần nhất ${formatDate(points.nextExpiry)})`}
        </DlRow>
        <DlRow label="Ví">{formatVnd(s.walletBalance)}</DlRow>
        <DlRow label="Voucher">
          {num(s.vouchers.usable)} dùng được / {num(s.vouchers.total)}
        </DlRow>
        <DlRow label="Địa chỉ">{num(s.addresses)}</DlRow>
        <DlRow label="CTV">
          {USER_ROLE_LABELS[s.role] ?? s.role}
          {s.ctvRevoked && ' · đã thu hồi'} · hoa hồng {num(s.ctv.commissions)} khoản (chờ {formatVnd(s.ctv.commissionPending)}) · {num(s.ctv.affiliateLinks)} link ·{' '}
          {s.ctv.storefront ? 'có gian hàng' : 'không có gian hàng'}
        </DlRow>
      </dl>
    </div>
  );
}

function PreviewResult({ p }: { p: AccountMergePreview }) {
  if (p.status === 'ALREADY_MERGED') {
    return (
      <div className="mt-3">
        <Notice tone="info">Hai tài khoản này đã được gộp rồi. Danh sách sẽ cập nhật.</Notice>
      </div>
    );
  }
  if (p.status === 'BLOCKED') {
    return (
      <div className="mt-3">
        <Notice tone="warning">
          <span className="font-medium">Chưa gộp được:</span>
          <ul className="mt-1 list-disc pl-4">
            {p.blockers.map((b) => (
              <li key={b.code + b.message}>{b.message}</li>
            ))}
          </ul>
        </Notice>
      </div>
    );
  }
  const filled = p.profileFilled.map((f) => PROFILE_FIELD_LABELS[f] ?? f);
  const cleared = (p.sourceCleared ?? []).map((f) => PROFILE_FIELD_LABELS[f] ?? f);
  return (
    <div className="mt-3 space-y-3 border-t border-stone-200 pt-3">
      <p className="text-xs text-stone-600">
        Xem trước chỉ đọc, chưa ghi gì. Mã xem trước: <span className="font-mono text-stone-800">{p.planHash?.slice(0, 8)}</span>
      </p>
      {p.scanPointsCut && p.scanPointsCut.claims > 0 && (
        <Notice tone="warning">
          Tổng điểm đơn sàn của hai tài khoản vượt trần tháng: {num(p.scanPointsCut.claims)} mã chưa cộng bớt {num(p.scanPointsCut.points)} điểm và chuyển chờ duyệt.
        </Notice>
      )}
      {p.tables.length > 0 && (
        <ul className="divide-y divide-stone-200 rounded-control border border-stone-200 text-sm">
          {p.tables.map((t) => (
            <TableRow key={t.table} t={t} />
          ))}
        </ul>
      )}
      {p.balances && <BalancesBlock b={p.balances} />}
      {p.kept.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-stone-600">Ở lại tài khoản Email</h4>
          <ul className="mt-1 grid gap-x-4 gap-y-0.5 text-xs text-stone-700 sm:grid-cols-2">
            {p.kept.map((k) => (
              <li key={k.table} className="min-w-0 break-words">
                {k.label}: {k.count === null ? 'không đếm' : num(k.count)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {filled.length > 0 && <p className="text-xs text-stone-700">Hồ sơ Zalo được điền thêm từ tài khoản Email: {filled.join(', ')}.</p>}
      {cleared.length > 0 && <p className="text-xs text-stone-700">Tài khoản Email bị bỏ (không sang tài khoản Zalo vì nó đã có): {cleared.join(', ')}.</p>}
    </div>
  );
}

const ID_LISTS: { key: 'moved' | 'folded' | 'created' | 'targetChanged' | 'targetRemoved' | 'stayed' | 'stayedChanged'; label: string }[] = [
  { key: 'moved', label: 'Chuyển sang tài khoản Zalo' },
  { key: 'folded', label: 'Gộp vào dòng có sẵn rồi xoá' },
  { key: 'created', label: 'Tạo mới' },
  { key: 'targetChanged', label: 'Dòng có sẵn của Zalo bị đổi' },
  { key: 'targetRemoved', label: 'Dòng có sẵn của Zalo bị thay' },
  { key: 'stayed', label: 'Ở lại tài khoản Email' },
  { key: 'stayedChanged', label: 'Ở lại tài khoản Email nhưng bị đổi' },
];

function TableRow({ t }: { t: AccountMergeTableDiff }) {
  return (
    <li>
      <details>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
          <span className="min-w-0 basis-full break-words font-medium text-stone-900 sm:basis-56">{t.label}</span>
          <Count label="chuyển" n={t.moved.length} />
          <Count label="gộp vào dòng có sẵn" n={t.folded.length} />
          <Count label="ở lại" n={t.stayed.length} />
          <Count label="đích đổi" n={t.targetChanged.length} />
          <Count label="tạo mới" n={t.created.length} />
        </summary>
        <div className="space-y-2 px-3 pb-3">
          {ID_LISTS.filter((l) => t[l.key].length > 0).map((l) => (
            <div key={l.key}>
              <div className="text-xs font-medium text-stone-700">
                {l.label} ({num(t[l.key].length)})
              </div>
              <ScrollRegion label={`${l.label}: ${t.label}`} className="mt-1 max-h-32 overflow-y-auto rounded-control bg-stone-50 p-2">
                <div className="whitespace-pre-wrap break-all font-mono text-xs text-stone-800">{t[l.key].join('\n')}</div>
              </ScrollRegion>
            </div>
          ))}
        </div>
      </details>
    </li>
  );
}

function Count({ label, n }: { label: string; n: number }) {
  return (
    <span className={`text-xs ${n > 0 ? 'text-stone-900' : 'text-stone-500'}`}>
      {label} <span className="font-semibold">{num(n)}</span>
    </span>
  );
}

type Balances = NonNullable<AccountMergePreview['balances']>;

const BALANCE_ROWS: { label: string; of: (b: AccountMergeBalances) => number; money?: boolean }[] = [
  { label: 'Điểm Xanh lô thường', of: (b) => b.pointsBalance },
  { label: 'Điểm quy từ xu cũ', of: (b) => b.pointsConvertedBalance },
  { label: 'Điểm đơn sàn', of: (b) => b.pointsMarketplaceBalance },
  { label: 'Ví', of: (b) => b.walletBalance, money: true },
  { label: 'Hoàn tiền chờ', of: (b) => b.cashbackPending, money: true },
];

function BalancesBlock({ b }: { b: Balances }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <BalanceSide title="Tài khoản Email" before={b.before.source} after={b.after.source} />
      <BalanceSide title="Tài khoản Zalo" before={b.before.target} after={b.after.target} />
    </div>
  );
}

function BalanceSide({ title, before, after }: { title: string; before: AccountMergeBalances; after: AccountMergeBalances }) {
  return (
    <div className="min-w-0 rounded-control border border-stone-200 p-3 text-sm">
      <h4 className="text-xs font-semibold text-stone-600">{title}: trước → sau gộp</h4>
      <dl className="mt-1 space-y-0.5 break-words text-stone-700">
        {BALANCE_ROWS.map((r) => {
          const fmt = (n: number) => (r.money ? formatVnd(n) : num(n));
          return (
            <DlRow key={r.label} label={r.label}>
              {fmt(r.of(before))} → <span className="font-semibold text-stone-900">{fmt(r.of(after))}</span>
            </DlRow>
          );
        })}
      </dl>
    </div>
  );
}
