'use client';

import { displayProvinceName } from '@tubutree/app-core/province-display';
import { RowListSkeleton } from '@/components/ui/skeleton';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Plus } from 'lucide-react';
import { useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthPhase } from '@/lib/auth-phase';
import { useOptionalAuth } from '@/lib/auth-context';
import { addressToForm, isLegacyGeo } from '@/lib/address-form';
import { createAddress, deleteAddress, getAddresses, updateAddress, type AddressDTO } from '@/lib/shop-client';
import { ui } from '@/lib/guest-ui';
import { AddressForm } from '@/components/address-form';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { mini } from '@/components/order-mobile/mobile-ui';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';
import { ErrorState } from '@/components/ui/error-state';
import { ZoneScopeNote } from '@/components/zone/zone-scope-note';
import { actionErrorText } from '@/lib/error-text';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';
import { useSheetSeq } from '@/lib/use-sheet-seq';

// Chỉ sổ địa chỉ rỗng mới cần màn trống: không kéo nó vào bundle đầu của trang.
const MiniEmptyState = dynamic(() => import('@/components/mini/empty-state').then((m) => m.EmptyState), { ssr: false });

/** ActionLink của Mini App: chữ 14px/600 xanh (Xóa đỏ), không gạch chân. */
const LINK_MINI = 'tubu-press min-w-11 justify-center max-md:text-sm max-md:no-underline max-md:text-[color:var(--color-text-brand)]';

const NOTICE_MS = 4000;

/** Việc khách làm trên MỘT địa chỉ: đặt mặc định hoặc xoá. Chung một khoá theo id nên hai việc của cùng địa chỉ không chồng nhau, địa chỉ khác vẫn chạy song song. */
type AddressOp = { op: 'default' | 'delete'; id: string };
const ADDRESS_OP_KEY = ['address-op'] as const;

const line = (a: AddressDTO) => [a.street, a.ward, a.district, displayProvinceName(a.province)].filter(Boolean).join(', ');

export default function AddressBookPage() {
  const phase = useAuthPhase();
  const userId = useOptionalAuth()?.user?.id;
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Nút Huỷ khoá lúc đang lưu nhưng "Sửa" của dòng khác hay "Thêm địa chỉ mới" thay form đi được: lệnh lưu cũ xong muộn không được đóng form của dòng khác hay form Thêm
  // vừa mở lại và xoá chữ khách đang gõ. Mở lại ĐÚNG dòng đang lưu thì form dựng từ danh sách cũ (chưa có bản vừa lưu): vẫn đóng như trước, giữ nó thì lần Lưu sau
  // trả giá trị cũ về.
  const editingIdNow = useRef(editingId);
  editingIdNow.current = editingId;
  const addSeq = useSheetSeq(adding);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const deleteTriggers = useRef(new Map<string, HTMLButtonElement>());
  const keepRef = useRef<HTMLButtonElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusFor = useRef<string | null>(null);

  const addrQ = useQuery({ queryKey: ['addresses'], queryFn: getAddresses, enabled: phase === 'authenticated' });
  const retrying = useRef(false);
  const retryLoad = () => {
    if (retrying.current) return undefined;
    retrying.current = true;
    const release = () => {
      retrying.current = false;
    };
    return addrQ.refetch().then(release, (err: unknown) => {
      release();
      throw err;
    });
  };
  // Trả lời hứa để khoá của địa chỉ còn giữ tới khi sổ mới về (tối đa `settleWithin`, kẻo mạng chậm giữ nút lâu hơn lệnh đã xong): nhả sớm thì "Đặt mặc định" bấm được lần hai trên số liệu cũ.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['addresses'] }), qc.invalidateQueries({ queryKey: ['quote'] })]);

  // Báo "Đã xóa" như snackbar của Mini App: tự tắt sau vài giây và tắt ngay khi có thao tác khác bắt đầu.
  const [removedNotice, setRemovedNotice] = useState(false);
  useEffect(() => {
    if (!removedNotice) return;
    const t = setTimeout(() => setRemovedNotice(false), NOTICE_MS);
    return () => clearTimeout(t);
  }, [removedNotice]);

  // Lỗi nhớ theo từng địa chỉ: `mutation.error` chỉ giữ lệnh sau cùng nên lệnh của địa chỉ A lỗi sau khi địa chỉ B đã chạy sẽ mất lời báo.
  const [opErrors, setOpErrors] = useState<ReadonlyMap<string, unknown>>(() => new Map());
  const clearError = (id: string) => setOpErrors((prev) => (prev.has(id) ? new Map([...prev].filter(([k]) => k !== id)) : prev));
  // Địa chỉ bị máy chủ báo không còn (404) rồi sổ tải lại: dòng của nó biến mất cùng lời báo trong dòng, nên lời báo được đưa lên đầu trang tới khi khách làm việc khác.
  const clearOrphanErrors = () => {
    const ids = new Set(qc.getQueryData<AddressDTO[]>(['addresses'])?.map((x) => x.id));
    setOpErrors((prev) => (prev.size === 0 || [...prev.keys()].every((k) => ids.has(k)) ? prev : new Map([...prev].filter(([k]) => ids.has(k)))));
  };
  const deleteOk = useRef(false);
  const addressOp = useLockedMutation(
    {
      mutationKey: ADDRESS_OP_KEY,
      mutationFn: async (v: AddressOp): Promise<unknown> => (v.op === 'delete' ? deleteAddress(v.id) : updateAddress(v.id, { isDefault: true })),
      onMutate: (v) => {
        setRemovedNotice(false);
        clearError(v.id);
        clearOrphanErrors();
        if (v.op === 'delete') deleteOk.current = false;
      },
      onSuccess: (_d, v) => {
        if (v.op === 'delete') {
          deleteOk.current = true;
          setConfirmId((cur) => (cur === v.id ? null : cur));
          setRemovedNotice(true);
          // Lần tải lại có thể bị lần làm mới của lệnh sau huỷ hoặc lỗi mạng: dòng đã xoá không được ở lại chờ chúng.
          qc.setQueryData<AddressDTO[]>(['addresses'], (list) => list?.filter((x) => x.id !== v.id));
        }
        return settleWithin(refresh());
      },
      onError: (error, v) => {
        setOpErrors((prev) => new Map(prev).set(v.id, error));
        if (v.op === 'delete') setConfirmId((cur) => (cur === v.id ? null : cur));
        return serverRejectedState(error) ? settleWithin(refresh()) : undefined;
      },
    },
    (v) => v.id,
  );
  // Mọi việc đang bay (không chỉ lệnh sau cùng): nút của đúng các địa chỉ đó báo aria-busy, địa chỉ khác vẫn bấm được.
  const inFlightOps = useMutationState({ filters: { mutationKey: ADDRESS_OP_KEY, status: 'pending' }, select: (m) => m.state.variables as AddressOp });
  const opOf = new Map(inFlightOps.map((v) => [v.id, v.op] as const));
  const busyKey = inFlightOps.map((v) => v.id).join('|');

  // Hộp xác nhận xóa thay chính nút "Xóa" của dòng nên focus phải được dời theo: vào "Giữ lại" (lựa chọn an toàn) khi mở, khi đóng
  // về nút "Xóa" của dòng đó. Xóa xong thì dòng biến mất ngay khỏi bộ nhớ đệm (không đợi tải lại), nên về nút "Thêm địa chỉ mới"
  // sau khi sổ mới về và khoá nhả. Chờ hết việc đang bay của địa chỉ đó vì kết quả xóa đến sau lúc hộp đóng.
  useEffect(() => {
    if (confirmId === null) return;
    restoreFocusFor.current = confirmId;
    keepRef.current?.focus();
  }, [confirmId]);
  useEffect(() => {
    const id = restoreFocusFor.current;
    if (confirmId !== null || id === null || busyKey.split('|').includes(id)) return;
    restoreFocusFor.current = null;
    const trigger = deleteOk.current ? undefined : deleteTriggers.current.get(id);
    (trigger ?? addButtonRef.current)?.focus();
  }, [confirmId, busyKey]);

  if (phase === 'loading') {
    return (
      <Shell>
        <AuthLoading />
      </Shell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <Shell>
        <SessionUnavailable />
      </Shell>
    );
  }
  if (phase === 'guest') {
    return (
      <Shell>
        <LoginRequired message="Đăng nhập để quản lý sổ địa chỉ của bạn." returnTo="/tai-khoan/dia-chi" />
      </Shell>
    );
  }

  const addresses = addrQ.data ?? [];

  return (
    <Shell>
      {addrQ.isLoading && <RowListSkeleton label="Đang tải địa chỉ…" className="mt-1" />}
      {addrQ.isError && <ErrorState message="Không tải được sổ địa chỉ." onRetry={retryLoad} />}
      {removedNotice && (
        <p role="status" className="mb-3 text-sm font-medium text-success-fg">
          Đã xoá địa chỉ.
        </p>
      )}

      {addrQ.isSuccess &&
        [...opErrors]
          .filter(([id]) => !addresses.some((a) => a.id === id))
          .map(([id, error]) => (
            <p key={id} role="alert" className={`mb-3 ${ui.error}`}>
              {actionErrorText(error)}
            </p>
          ))}

      {addrQ.isSuccess && <ZoneScopeNote className="mb-3" />}

      {addrQ.isSuccess && addresses.length === 0 && !adding && (
        <div className="max-md:-mx-4">
          <MiniEmptyState art="leaf" heading="Bạn chưa có địa chỉ giao hàng nào" />
        </div>
      )}

      {addresses.length > 0 && (
        <ul className="space-y-3">
          {addresses.map((a) => (
            <li
              key={a.id}
              className={`p-4 ${ui.card} ${
                a.isDefault
                  ? 'max-md:border-[1.5px] max-md:border-[color:var(--color-action-primary-bg)] max-md:shadow-none'
                  : mini.card
              }`}
            >
              {editingId === a.id ? (
                <AddressForm
                  title="Sửa địa chỉ"
                  headingLevel={2}
                  submitLabel="Lưu"
                  initial={addressToForm(a)}
                  userId={userId}
                  onSubmit={async (payload) => {
                    await updateAddress(a.id, payload);
                    if (editingIdNow.current === a.id) setEditingId(null);
                    refresh();
                  }}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words font-semibold text-[color:var(--color-text-primary)] max-md:text-sm">
                      {a.recipient} · {a.phone}
                    </span>
                    {a.isDefault && (
                      <span className="rounded-full bg-[var(--color-action-secondary-bg)] px-2 py-0.5 text-xs font-medium text-[color:var(--color-action-secondary-fg)]">Mặc định</span>
                    )}
                  </div>
                  <p className="mt-1 break-words text-sm text-[color:var(--color-text-primary)] max-md:mt-0.5 max-md:text-[length:var(--type-caption-size)] max-md:text-[color:var(--color-text-secondary)]">{line(a)}</p>
                  {opErrors.has(a.id) && (
                    <p role="alert" className={`mt-1 ${ui.error}`}>
                      {actionErrorText(opErrors.get(a.id))}
                    </p>
                  )}
                  {isLegacyGeo(a) && (
                    <p className="mt-1 text-xs font-medium text-warning-fg">
                      Địa chỉ theo địa giới cũ nên chưa giao được. Bấm Sửa để chọn lại tỉnh/phường.
                    </p>
                  )}

                  {confirmId === a.id ? (
                    <div
                      role="alertdialog"
                      aria-labelledby={`del-${a.id}`}
                      aria-describedby={`del-note-${a.id}`}
                      className="mt-3 rounded-control border border-danger-fg bg-danger-bg p-3"
                    >
                      <p id={`del-${a.id}`} className="font-semibold text-[color:var(--color-text-primary)]">
                        Xoá địa chỉ này?
                      </p>
                      <p id={`del-note-${a.id}`} className="mt-1 text-sm text-[color:var(--color-text-primary)]">
                        Các đơn đã đặt trước đây vẫn giữ nguyên địa chỉ giao.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {/* Đang xoá thì không đóng hộp: kết quả xoá vẫn đến, và nút không `disabled` thật vì "Xoá" đang giữ focus (Chromium thả focus về body). */}
                        <button
                          ref={keepRef}
                          type="button"
                          onClick={() => {
                            if (opOf.has(a.id)) return;
                            setConfirmId(null);
                          }}
                          aria-disabled={opOf.has(a.id) || undefined}
                          className={ui.btnPrimary}
                        >
                          Giữ lại
                        </button>
                        <button
                          type="button"
                          onClick={() => addressOp.mutate({ op: 'delete', id: a.id })}
                          aria-busy={opOf.get(a.id) === 'delete' || undefined}
                          aria-disabled={opOf.has(a.id) || undefined}
                          className={`${ui.btnSecondary} border-danger-fg text-danger-fg`}
                        >
                          {opOf.get(a.id) === 'delete' ? 'Đang xoá…' : 'Xoá'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAdding(false);
                          setEditingId(a.id);
                        }}
                        aria-label={`Sửa địa chỉ của ${a.recipient}`}
                        className={`${ui.btnText} ${LINK_MINI}`}
                      >
                        Sửa
                      </button>
                      {!a.isDefault && (
                        <button
                          type="button"
                          onClick={() => addressOp.mutate({ op: 'default', id: a.id })}
                          aria-busy={opOf.get(a.id) === 'default' || undefined}
                          aria-disabled={opOf.has(a.id) || undefined}
                          aria-label={`Đặt mặc định cho địa chỉ của ${a.recipient}`}
                          className={`${ui.btnText} ${LINK_MINI}`}
                        >
                          Đặt mặc định
                        </button>
                      )}
                      <button
                        ref={(el) => {
                          if (el) deleteTriggers.current.set(a.id, el);
                          else deleteTriggers.current.delete(a.id);
                        }}
                        type="button"
                        onClick={() => {
                          if (opOf.has(a.id)) return;
                          clearError(a.id);
                          setConfirmId(a.id);
                        }}
                        aria-disabled={opOf.has(a.id) || undefined}
                        aria-label={`Xoá địa chỉ của ${a.recipient}`}
                        className={`${ui.btnText} tubu-press min-w-11 justify-center text-danger-fg max-md:no-underline max-md:text-sm max-md:text-[color:var(--color-text-danger)]`}
                      >
                        Xoá
                      </button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4">
        {adding ? (
          <AddressForm
            title="Thêm địa chỉ"
            userId={userId}
            headingLevel={2}
            submitLabel="Lưu"
            onSubmit={async (payload) => {
              const sent = addSeq.mark();
              await createAddress(payload);
              if (addSeq.isCurrent(sent)) setAdding(false);
              refresh();
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          addrQ.isSuccess && (
            <button
              ref={addButtonRef}
              type="button"
              onClick={() => {
                setEditingId(null);
                setAdding(true);
              }}
              className={`${ui.btnPrimary} w-full gap-2 sm:w-auto ${addresses.length > 0 ? 'max-md:border-transparent max-md:bg-[var(--color-action-secondary-bg)] max-md:text-[color:var(--color-action-secondary-fg)] max-md:shadow-none max-md:hover:bg-[var(--color-action-secondary-bg-pressed)]' : ''}`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Thêm địa chỉ mới
            </button>
          )
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0`}>
      <PageHeader title="Sổ địa chỉ" backHref="/tai-khoan" backLabel="Tài khoản" />
      <div className="mt-4 max-md:px-4">{children}</div>
    </main>
  );
}
