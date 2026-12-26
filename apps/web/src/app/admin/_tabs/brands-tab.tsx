'use client';

import { useState } from 'react';
import { Check, Store } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@/lib/shop-client';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import {
  listBrands,
  createBrand,
  updateBrand,
  verifyBrand,
  listBrandProducts,
  linkBrandByName,
  detachBrandProducts,
  listPromotions,
  createPromotion,
  deletePromotion,
  listDealerRewards,
  createDealerReward,
  deleteDealerReward,
  type AdminBrand,
  type BrandCert,
} from '@/lib/admin-client';
import { ImageUrlField } from '@/components/admin/image-url-field';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { VnDateInput } from '@/components/admin/vn-date-input';
import type { PickedItem } from '@/components/admin/search-picker';
import { UserPicker } from '@/components/admin/user-picker';
import { BTN_LINK, BTN_LINK_DANGER, BTN_PRIMARY, BTN_SECONDARY, FIELD_CLASS, LoadError, Field, INPUT_CLASS, TOUCH_H, ToneBadge } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { VND_AMOUNT_ERROR, vndInvalid, vndNum } from '@/lib/vnd-amount';
import type { AdminMsg } from '@/components/admin/admin-toast';
import { BUSY_CLASS, CreateDrawer, Empty, ListHeader, tabLoading, useDeleteConfirm, isInputRejection, localDateIso, LIST_ITEM_CLASS } from './shared';
import { ROW_MENU_ITEM_DANGER, RowMenu } from '@/components/admin/row-menu';

const ROW_CLASS = 'rounded-card border border-stone-200 bg-stone-0 px-3 py-2';

export function BrandsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-brands'], queryFn: listBrands });
  const [form, setForm] = useState({ name: '', tagline: '' });
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  // Lỗi của các nút trong từng hàng nhãn nằm ở đây chứ không trong hàng: sau 404/409 danh sách nhãn tải lại và hàng
  // có thể biến mất, lời lỗi đặt trong hàng sẽ biến mất theo trước khi người dùng đọc.
  const [err, setErr] = useState<string | null>(null);
  // Không dùng `create.error`: nó chỉ có sau khi `onError` tải xong danh sách, lời lỗi sẽ hiện trễ.
  const [createErr, setCreateErr] = useState<unknown>(null);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const create = useLockedMutation({
    mutationFn: () => createBrand({ name: form.name.trim(), tagline: form.tagline.trim() || undefined }),
    onMutate: () => {
      setCreateErr(null);
    },
    // Khoá giữ tới khi danh sách nhãn mới về (tối đa `settleWithin`): mở lại form ngay sau khi tạo thì nút vẫn bận, không tạo trùng.
    onSuccess: () => {
      setMsg({ ok: true, text: `Đã thêm nhãn ${form.name.trim()}.` });
      setForm({ name: '', tagline: '' });
      setAdding(false);
      return settleWithin(refreshBrands());
    },
    // 400 là lỗi nhập của form tạo nhãn: không tải lại; 404/409 mới là dữ liệu cũ.
    onError: (e) => {
      setCreateErr(e);
      return reloadWhenStale(e, refreshBrands, true);
    },
  });
  const field = `${INPUT_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-3">
      <ListHeader
        title={q.data?.length ? `${q.data.length} nhãn hàng` : 'Nhãn hàng'}
        action="Thêm nhãn"
        onAction={() => {
          setMsg(null);
          setCreateErr(null);
          setAdding(true);
        }}
        msg={msg}
      />
      {err && <p role="alert" className="text-sm text-danger-fg">{err}</p>}

      <div className="space-y-2">
        {q.isLoading && tabLoading()}
        {q.isError && <LoadError message="Không tải được danh sách nhãn hàng." onRetry={() => q.refetch()} />}
        {q.data?.map((b) => <BrandRow key={b.id} brand={b} report={setErr} />)}
        {q.data?.length === 0 && <Empty>Chưa có nhãn hàng.</Empty>}
      </div>

      <DealerRewardsSection />
      {adding && (
        <CreateDrawer
          title="Thêm nhãn"
          dirty={!!form.name.trim() || !!form.tagline.trim()}
          canSubmit={!!form.name.trim() || create.isPending}
          pending={create.isPending}
          pendingLabel="Đang thêm…"
          error={createErr}
          onSubmit={() => create.mutate()}
          onClose={() => {
            setForm({ name: '', tagline: '' });
            setAdding(false);
          }}
        >
          <Field label="Tên nhãn">
            <input placeholder="Tên nhãn (vd Dừa Bến Tre)" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} />
          </Field>
          <Field label="Tagline (câu giới thiệu ngắn)">
            <input placeholder="Tagline" maxLength={200} value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} className={field} />
          </Field>
        </CreateDrawer>
      )}
    </div>
  );
}

function BrandRow({ brand, report }: { brand: AdminBrand; report: (text: string | null) => void }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const refreshProducts = () => qc.invalidateQueries({ queryKey: ['admin-brand-products', brand.id] });
  const refreshPromos = () => qc.invalidateQueries({ queryKey: ['admin-brand-promos', brand.id] });
  // Phần chung của mọi lệnh trong hàng: xoá lỗi cũ khi bắt đầu; lỗi đưa lên `report` (state của tab, không mất khi hàng biến mất) NGAY rồi mới tải lại danh sách
  // của lệnh đó nếu máy chủ từ chối vì dữ liệu cũ (400/404/409). Khoá nhả sau lần tải lại (tối đa `settleWithin`); lỗi mạng/5xx/401/403 nhả ngay.
  // Lệnh có form người dùng gõ truyền `input`: 400 là lỗi nhập nên hiện ngay trong form (không dồn lên đầu tab, nơi form đang gõ nằm ngoài tầm nhìn) và không tải lại;
  // chỉ 404/409 (hàng có thể biến mất) mới đi lên `report` và tải lại.
  const settle = (refresh: () => Promise<unknown>, start?: () => void, input?: { show: (text: string | null) => void }) => ({
    onMutate: () => {
      report(null);
      input?.show(null);
      start?.();
    },
    onError: (e: unknown) => {
      const text = actionErrorText(e);
      if (input && isInputRejection(e)) input.show(text);
      else report(text);
      return reloadWhenStale(e, refresh, !!input);
    },
  });
  const patch = useLockedMutation({
    mutationFn: (body: Partial<{ isPublished: boolean }>) => updateBrand(brand.id, body),
    ...settle(refreshBrands),
    onSuccess: () => settleWithin(refreshBrands()),
  });
  const verify = useLockedMutation({
    mutationFn: (v: boolean) => verifyBrand(brand.id, v),
    ...settle(refreshBrands),
    onSuccess: () => settleWithin(refreshBrands()),
  });
  const [owner, setOwner] = useState<PickedItem | null>(null);
  const [ownerAssigned, setOwnerAssigned] = useState(false);
  const assignOwner = useLockedMutation({
    mutationFn: () => updateBrand(brand.id, { ownerUserId: owner?.id ?? '' }),
    ...settle(refreshBrands, () => setOwnerAssigned(false)),
    onSuccess: () => {
      setOwner(null);
      setOwnerAssigned(true);
      return settleWithin(refreshBrands());
    },
  });
  const products = useQuery({ queryKey: ['admin-brand-products', brand.id], queryFn: () => listBrandProducts(brand.id), enabled: open });
  const promos = useQuery({ queryKey: ['admin-brand-promos', brand.id], queryFn: () => listPromotions(brand.id), enabled: open });
  const [linked, setLinked] = useState<number | null>(null);
  const link = useLockedMutation({
    mutationFn: () => linkBrandByName(brand.id),
    ...settle(refreshProducts, () => setLinked(null)),
    onSuccess: (r) => {
      setLinked(r.linked);
      return settleWithin(refreshProducts());
    },
  });
  // Khoá theo sản phẩm/khuyến mãi: gỡ hai món khác nhau vẫn chạy song song, chỉ chạm lặp vào CÙNG một món bị bỏ qua.
  const detach = useLockedMutation(
    {
      mutationFn: (pid: string) => detachBrandProducts(brand.id, [pid]),
      ...settle(refreshProducts),
      onSuccess: () => settleWithin(refreshProducts()),
    },
    (pid) => pid,
  );
  const [promo, setPromo] = useState({ title: '', subtitle: '', startAt: '', endAt: '' });
  const [promoStartPending, setPromoStartPending] = useState(false);
  const [promoEndPending, setPromoEndPending] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const addPromo = useLockedMutation({
    mutationFn: () => createPromotion(brand.id, {
      title: promo.title.trim(), subtitle: promo.subtitle.trim() || undefined,
      // Cùng lỗi múi giờ với voucher — xem localDateIso.
      startAt: localDateIso(promo.startAt, false, Date.now()),
      endAt: localDateIso(promo.endAt, true, Date.now() + 30 * 864e5),
    }),
    ...settle(refreshPromos, undefined, { show: setPromoError }),
    onSuccess: () => {
      setPromo({ title: '', subtitle: '', startAt: '', endAt: '' });
      return settleWithin(refreshPromos());
    },
  });
  const delPromo = useLockedMutation(
    {
      mutationFn: (pid: string) => deletePromotion(pid),
      ...settle(refreshPromos),
      onSuccess: () => settleWithin(refreshPromos()),
    },
    (pid) => pid,
  );
  const cell = 'grow basis-full sm:basis-40';
  const grow = `${INPUT_CLASS} ${TOUCH_H}`;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={ROW_CLASS}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-stone-900">
            {brand.name}
            {brand.isVerified && <span className="inline-flex items-center gap-1 text-xs text-success-fg"><Check className="h-3 w-3" aria-hidden />Chính hãng</span>}
            {!brand.isPublished && <ToneBadge tone="neutral">Nháp</ToneBadge>}
          </div>
          <div className="break-words text-xs tabular-nums text-stone-500">/{brand.slug} · {formatVnNumber(brand.followerCount)} theo dõi</div>
        </div>
        <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} shrink-0 text-sm`}>{open ? 'Thu gọn' : 'Quản lý'}</button>
      </div>

      {open && (
        <div className="mt-3 space-y-4 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => patch.mutate({ isPublished: !brand.isPublished })}
              aria-busy={patch.isPending || undefined}
              aria-disabled={patch.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
            >
              {brand.isPublished ? 'Ẩn (chuyển nháp)' : 'Đăng'}
            </button>
            <button
              onClick={() => verify.mutate(!brand.isVerified)}
              aria-busy={verify.isPending || undefined}
              aria-disabled={verify.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS} inline-flex items-center gap-1`}
            >
              {brand.isVerified ? 'Bỏ chính hãng' : <>Cấp <Check className="h-4 w-4" aria-hidden /> chính hãng</>}
            </button>
            <button
              onClick={() => link.mutate()}
              aria-busy={link.isPending || undefined}
              aria-disabled={link.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
            >
              Gán SP theo tên nhãn
            </button>
            {linked !== null && <span className="self-center text-sm text-success-fg">Đã gán <span className="tabular-nums">{linked}</span> SP</span>}
          </div>

          {/* Gán chủ nhãn (lộ trình B) — đối tác tự quản nhãn trong Mini App */}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-stone-500">Chủ nhãn:</span>
            <UserPicker value={owner} onChange={setOwner} label="Chọn đối tác làm chủ nhãn" className="min-w-[12rem] flex-1" />
            {/* Chọn xong gán là `owner` về rỗng ngay trong lúc còn giữ khoá: chỉ disabled thật khi chưa chọn VÀ không bận, để nút đang giữ focus không bị thả. */}
            <button
              onClick={() => assignOwner.mutate()}
              disabled={!owner && !assignOwner.isPending}
              aria-busy={assignOwner.isPending || undefined}
              aria-disabled={assignOwner.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
            >
              Gán chủ nhãn
            </button>
            {ownerAssigned && <span className="inline-flex items-center gap-1 text-success-fg">Đã gán <Check className="h-4 w-4" aria-hidden /></span>}
          </div>

          <BrandInfoForm brand={brand} report={report} />

          <div>
            <div className="mb-1 text-sm font-medium tabular-nums text-stone-900">Sản phẩm ({products.data?.length ?? 0})</div>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {products.data?.map((p) => {
                const detaching = detach.isPending && detach.variables === p.id;
                return (
                <div key={p.id} className={LIST_ITEM_CLASS}>
                  <span className="min-w-0 truncate">{p.name}</span>
                  <button
                    onClick={() => {
                      // Đang gỡ đúng món này thì không hỏi lại: hộp xác nhận cho một lệnh sẽ bị bỏ qua chỉ làm người dùng tưởng lệnh chạy lần nữa.
                      if (detaching) return;
                      void askDelete({
                        title: 'Gỡ sản phẩm khỏi nhãn',
                        message: `Gỡ "${p.name}" khỏi nhãn ${brand.name}? Sản phẩm không còn thuộc nhãn này cho tới khi gán lại.`,
                        confirmLabel: 'Gỡ sản phẩm',
                      }, () => detach.mutate(p.id));
                    }}
                    aria-busy={detaching || undefined}
                    aria-disabled={detaching || undefined}
                    className={`${BTN_LINK_DANGER} ${BUSY_CLASS} shrink-0 text-xs`}
                  >Gỡ</button>
                </div>
                );
              })}
              {products.data?.length === 0 && <p className="text-xs text-stone-500">Chưa có SP. Bấm “Gán SP theo tên nhãn” để liên kết catalog.</p>}
            </div>
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-stone-900">Khuyến mãi</div>
            <div className="space-y-1">
              {promos.data?.map((pm) => {
                const deleting = delPromo.isPending && delPromo.variables === pm.id;
                return (
                <div key={pm.id} className={LIST_ITEM_CLASS}>
                  <span className="min-w-0 break-words">{pm.title}{pm.subtitle ? ` · ${pm.subtitle}` : ''}</span>
                  <button
                    onClick={() => {
                      if (deleting) return;
                      void askDelete({
                        title: 'Xoá khuyến mãi',
                        message: `Xoá khuyến mãi "${pm.title}" của nhãn ${brand.name}? Không hoàn tác được.`,
                        confirmLabel: 'Xoá khuyến mãi',
                      }, () => delPromo.mutate(pm.id));
                    }}
                    aria-busy={deleting || undefined}
                    aria-disabled={deleting || undefined}
                    className={`${BTN_LINK_DANGER} ${BUSY_CLASS} shrink-0 text-xs`}
                  >Xoá</button>
                </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className={cell}>
                <Field label="Tiêu đề khuyến mãi">
                  <input placeholder="Tiêu đề (MUA 2 TẶNG 1)" maxLength={160} value={promo.title} onChange={(e) => setPromo({ ...promo, title: e.target.value })} className={grow} />
                </Field>
              </div>
              <div className={cell}>
                <Field label="Mô tả">
                  <input placeholder="Mô tả" maxLength={240} value={promo.subtitle} onChange={(e) => setPromo({ ...promo, subtitle: e.target.value })} className={grow} />
                </Field>
              </div>
              <Field label="Bắt đầu từ ngày">
                <VnDateInput ariaLabel="Khuyến mãi bắt đầu từ ngày" value={promo.startAt} onChange={(v) => setPromo({ ...promo, startAt: v })} onPendingChange={setPromoStartPending} className={field} />
              </Field>
              <Field label="Kết thúc ngày">
                <VnDateInput ariaLabel="Khuyến mãi kết thúc ngày" value={promo.endAt} min={promo.startAt || undefined} onChange={(v) => setPromo({ ...promo, endAt: v })} onPendingChange={setPromoEndPending} className={field} />
              </Field>
              <button
                onClick={() => addPromo.mutate()}
                disabled={(!promo.title.trim() || promoStartPending || promoEndPending) && !addPromo.isPending}
                aria-busy={addPromo.isPending || undefined}
                aria-disabled={addPromo.isPending || undefined}
                className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
              >Thêm KM</button>
            </div>
            {promoError && <p role="alert" className="mt-1 text-sm text-danger-fg">{promoError}</p>}
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

function BrandInfoForm({ brand, report }: { brand: AdminBrand; report: (text: string | null) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    logoUrl: brand.logoUrl ?? '',
    coverUrl: brand.coverUrl ?? '',
    tagline: brand.tagline ?? '',
    origin: brand.origin ?? '',
    story: brand.story ?? '',
  });
  const [certs, setCerts] = useState<BrandCert[]>(brand.certifications ?? []);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const save = useLockedMutation({
    mutationFn: () =>
      updateBrand(brand.id, {
        logoUrl: f.logoUrl.trim(),
        coverUrl: f.coverUrl.trim(),
        tagline: f.tagline.trim(),
        origin: f.origin.trim(),
        story: f.story.trim(),
        certifications: certs.filter((c) => c.code.trim() && c.label.trim()),
      }),
    onMutate: () => {
      report(null);
      setSaveError(null);
      setSaved(false);
    },
    onSuccess: () => {
      setSaved(true);
      return settleWithin(refreshBrands());
    },
    // 404/409 lên `report` (state của tab): danh sách nhãn tải lại và form này có thể biến mất. 400 là lỗi nhập của form (link ảnh, chứng nhận...): hiện ngay dưới nút Lưu, không tải lại.
    onError: (e) => {
      const text = actionErrorText(e);
      if (isInputRejection(e)) setSaveError(text);
      else report(text);
      return reloadWhenStale(e, refreshBrands, true);
    },
  });

  const setCert = (i: number, patch: Partial<BrandCert>) =>
    setCerts((cs) => cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const input = `${INPUT_CLASS} ${TOUCH_H}`;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="rounded-card border border-stone-200 bg-stone-50 p-3">
      <div className="mb-2 font-display text-sm font-medium text-stone-900">Thông tin nhãn</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <ImageUrlField label="Logo" value={f.logoUrl} onChange={(v) => setF({ ...f, logoUrl: v })} />
        <ImageUrlField label="Ảnh bìa" value={f.coverUrl} onChange={(v) => setF({ ...f, coverUrl: v })} />
        <Field label="Tagline">
          <input placeholder="Tagline" maxLength={200} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} className={input} />
        </Field>
        <Field label="Nguồn gốc">
          <input placeholder="Nguồn gốc (vd Bến Tre)" maxLength={200} value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value })} className={input} />
        </Field>
      </div>
      <div className="mt-2">
        <Field label="Câu chuyện thương hiệu">
          <textarea placeholder="Câu chuyện thương hiệu" value={f.story} onChange={(e) => setF({ ...f, story: e.target.value })} rows={3} maxLength={20000} className={INPUT_CLASS} />
        </Field>
      </div>

      <div className="mt-3 text-sm font-medium text-stone-900">
        Chứng nhận (khách chỉ thấy cái đã xác minh)
      </div>
      <div className="space-y-1">
        {certs.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <input placeholder="Mã (ORG)" aria-label={`Mã chứng nhận ${i + 1}`} maxLength={40} value={c.code} onChange={(e) => setCert(i, { code: e.target.value })} className={`${field} w-24`} />
            <input placeholder="Nhãn (Hữu cơ USDA)" aria-label={`Tên chứng nhận ${i + 1}`} maxLength={200} value={c.label} onChange={(e) => setCert(i, { label: e.target.value })} className={`${field} grow basis-40`} />
            <input placeholder="Link minh chứng" aria-label={`Link bằng chứng chứng nhận ${i + 1}`} maxLength={500} value={c.proofUrl ?? ''} onChange={(e) => setCert(i, { proofUrl: e.target.value })} className={`${field} w-40`} />
            <label className="inline-flex min-h-[44px] items-center gap-1.5 text-stone-700 sm:min-h-0">
              <input type="checkbox" className="h-4 w-4 accent-forest-600" checked={c.verified ?? false} onChange={(e) => setCert(i, { verified: e.target.checked })} />
              <Check className="h-4 w-4" aria-hidden /> Đã xác minh
            </label>
            <button onClick={() => setCerts((cs) => cs.filter((_, idx) => idx !== i))} className={`${BTN_LINK_DANGER} text-xs`}>Xoá</button>
          </div>
        ))}
      </div>
      <button onClick={() => setCerts((cs) => [...cs, { code: '', label: '', verified: false }])} className={`${BTN_LINK} mt-1 text-sm`}>+ Thêm chứng nhận</button>

      <div className="mt-2">
        <button
          onClick={() => save.mutate()}
          aria-busy={save.isPending || undefined}
          aria-disabled={save.isPending || undefined}
          className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
        >Lưu thông tin</button>
        {saved && <span className="ml-2 inline-flex items-center gap-1 text-sm text-success-fg">Đã lưu <Check className="h-4 w-4" aria-hidden /></span>}
        {saveError && <p role="alert" className="mt-1 text-sm text-danger-fg">{saveError}</p>}
      </div>
    </div>
  );
}

const REWARD_TYPE_LABELS: Record<string, string> = { TOUR: 'Tour', GIFT: 'Quà', OTHER: 'Khác' };

function DealerRewardsSection() {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-dealer-rewards'], queryFn: listDealerRewards });
  const [f, setF] = useState({ type: 'TOUR', title: '', description: '', threshold: '50000000', period: 'QUARTER' });
  const create = useMutation({
    mutationFn: () => createDealerReward({
      type: f.type as 'TOUR' | 'GIFT' | 'OTHER', title: f.title.trim(),
      description: f.description.trim() || undefined, threshold: vndNum(f.threshold), period: f.period,
    }),
    onSuccess: () => {
      closeForm();
      void qc.invalidateQueries({ queryKey: ['admin-dealer-rewards'] });
    },
  });
  const [adding, setAdding] = useState(false);
  const closeForm = () => {
    setF({ type: 'TOUR', title: '', description: '', threshold: '50000000', period: 'QUARTER' });
    setAdding(false);
  };
  const del = useMutation({
    mutationFn: (id: string) => deleteDealerReward(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-dealer-rewards'] }),
  });
  const field = `${INPUT_CLASS} ${TOUCH_H}`;

  return (
    <section aria-label="Thưởng doanh số đại lý" className={ROW_CLASS}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-stone-900"><Store className="h-4 w-4 shrink-0 text-forest-700" aria-hidden />Thưởng doanh số đại lý</h3>
        <button
          type="button"
          onClick={() => {
            create.reset();
            setAdding(true);
          }}
          className={`${BTN_SECONDARY} shrink-0`}
        >Thêm thưởng</button>
      </div>
      <div className="space-y-1">
        {q.isError && <LoadError message="Không tải được danh sách chương trình." onRetry={() => q.refetch()} />}
        {q.data?.map((d) => (
          <div key={d.id} className={LIST_ITEM_CLASS}>
            <span className="min-w-0 break-words">{REWARD_TYPE_LABELS[d.type] ?? d.type} · {d.title} · mốc {formatVnd(d.threshold)}/{d.period === 'YEAR' ? 'năm' : 'quý'}{d.brandId ? '' : ' · toàn shop'}</span>
            <RowMenu label={`Việc khác với ${d.title}`}>
              <button
                type="button"
                onClick={() => askDelete({
                  title: 'Xoá chương trình thưởng đại lý',
                  message: `Xoá chương trình "${d.title}"? Các yêu cầu nhận thưởng đã gửi trước đó sẽ mất liên kết với chương trình này, không hoàn tác được.`,
                  confirmLabel: 'Xoá chương trình',
                }, () => del.mutate(d.id))}
                className={ROW_MENU_ITEM_DANGER}
              >Xoá</button>
            </RowMenu>
          </div>
        ))}
        {q.data?.length === 0 && <p className="text-xs text-stone-500">Chưa có chương trình.</p>}
        {del.isError && <p className="text-xs text-danger-fg">{actionErrorText(del.error)}</p>}
      </div>
      {adding && (
      <CreateDrawer
        title="Thêm thưởng"
        dirty={!!f.title.trim() || f.threshold !== '50000000'}
        canSubmit={(!!f.title.trim() && f.threshold.trim() !== '' && !vndInvalid(f.threshold)) || create.isPending}
        pending={create.isPending}
        pendingLabel="Đang thêm…"
        error={create.error}
        onSubmit={() => create.mutate()}
        onClose={closeForm}
      >
        <Field label="Loại phần thưởng">
          <select aria-label="Loại phần thưởng" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={field}>
            {Object.entries(REWARD_TYPE_LABELS).map(([v, label]) => (
              <option key={v} value={v}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Kỳ tính doanh số">
          <select aria-label="Kỳ tính doanh số" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} className={field}>
            <option value="QUARTER">Theo quý</option>
            <option value="YEAR">Theo năm</option>
          </select>
        </Field>
        <Field label="Tiêu đề chương trình">
          <input placeholder="Tiêu đề (Tour Phú Quốc)" maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={field} />
        </Field>
        <Field label="Mốc doanh số (đ)">
          <input type="text" inputMode="numeric" placeholder="Mốc doanh số" value={f.threshold} onChange={(e) => setF({ ...f, threshold: e.target.value })} className={field} />
        </Field>
        {vndInvalid(f.threshold) && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
      </CreateDrawer>
      )}
      {dialog}
    </section>
  );
}
