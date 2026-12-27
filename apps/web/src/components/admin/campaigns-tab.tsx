'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CampaignPlacement } from '@tubutree/app-core/api/campaign';
import {
  deleteAdminCampaign,
  getAdminCampaign,
  listAdminCampaigns,
  updateAdminCampaign,
  type AdminCampaignRow,
  type AdminCampaignStatus,
} from '@/lib/admin-campaigns-client';
import { formatVnRange } from '@/lib/admin-campaign-form';
import { campaignRoiText } from '@/lib/admin-roi';
import type { Tone } from '@/lib/recycling';
import { AUDIENCE_LABELS, CampaignForm, PLACEMENT_LABELS } from './campaign-form';
import { useConfirm } from './confirm-dialog';
import {
  BTN_LINK,
  BTN_LINK_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  ListSkeleton,
  LoadError,
  ToneBadge,
  chipClass,
} from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

type Filter = CampaignPlacement | '';
const FILTERS: { k: Filter; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'HOME_TOP', label: PLACEMENT_LABELS.HOME_TOP },
  { k: 'OFFERS_TOP', label: PLACEMENT_LABELS.OFFERS_TOP },
];
const STATUS: Record<AdminCampaignStatus, { label: string; tone: Tone }> = {
  live: { label: 'Đang chạy', tone: 'success' },
  scheduled: { label: 'Sắp chạy', tone: 'info' },
  ended: { label: 'Đã kết thúc', tone: 'neutral' },
  off: { label: 'Đang tắt', tone: 'warning' },
};
// API cũ (web mới chạy trước khi API lên bản có kiểm sức khoẻ) chưa trả `health`: coi như không có vấn đề.
const NO_HEALTH = { blockers: 0, warnings: 0 };
const healthOf = (row: AdminCampaignRow) => row.health ?? NO_HEALTH;
const msg = (e: unknown, fallback: string) => (e instanceof Error ? actionErrorText(e) : fallback);

/** Form đang mở thì Sửa và Tắt/Bật của dòng bị khoá: Tắt rồi Lưu form sẽ bật lại chiến dịch (form giữ giá trị lúc mở), Sửa dòng khác làm mất bản nháp. */
const FORM_OPEN_HINT = 'Đóng form đang mở trước.';

/** Nhãn lỗi chặn/cảnh báo của một dòng; không có gì thì không vẽ. */
function HealthBadges({ health }: { health: AdminCampaignRow['health'] }) {
  if (health.blockers === 0 && health.warnings === 0) return null;
  return (
    <>
      {health.blockers > 0 && (
        <ToneBadge tone="danger" title="Còn lỗi chặn: chưa bật được cho tới khi sửa">
          {health.blockers} lỗi chặn
        </ToneBadge>
      )}
      {health.warnings > 0 && <ToneBadge tone="warning">{health.warnings} cảnh báo</ToneBadge>}
    </>
  );
}

function CampaignRow({
  row,
  formOpen,
  onEdit,
  onError,
}: {
  row: AdminCampaignRow;
  formOpen: boolean;
  onEdit: () => void;
  onError: (id: string, text: string | null) => void;
}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-campaigns'] });
  const toggle = useMutation({
    mutationFn: (isActive: boolean) => updateAdminCampaign(row.id, { isActive }),
    onSuccess: () => {
      onError(row.id, null);
      void refresh();
    },
    onError: (e) => onError(row.id, msg(e, 'Không đổi được trạng thái.')),
  });
  const del = useMutation({
    mutationFn: () => deleteAdminCampaign(row.id),
    onSuccess: () => {
      onError(row.id, null);
      void refresh();
    },
    onError: (e) => onError(row.id, msg(e, 'Không xoá được chiến dịch.')),
  });
  const askToggle = async () => {
    // Chốt chiều ngay lúc hỏi: danh sách có thể tải lại khi hộp đang mở.
    const next = !row.isActive;
    const ok = await confirm({
      title: next ? `Bật chiến dịch "${row.title}"?` : `Tắt chiến dịch "${row.title}"?`,
      message: next
        ? new Date(row.endAt).getTime() < Date.now()
          ? `Khung ngày đã qua (${formatVnRange(row.startAt, row.endAt)}): bật cũng không hiện. Sửa ngày trước.`
          : `Banner hiện ở ${PLACEMENT_LABELS[row.placement]} trong khung ${formatVnRange(row.startAt, row.endAt)}.`
        : 'Banner và trang chiến dịch ẩn với khách ngay. Sản phẩm và mã giảm giá gắn kèm được giữ nguyên.',
      confirmLabel: next ? 'Bật' : 'Tắt',
      tone: next ? 'default' : 'danger',
    });
    if (ok) toggle.mutate(next);
  };
  const askDelete = async () => {
    const ok = await confirm({
      title: 'Xoá chiến dịch',
      message: `Xoá "${row.title}"? Banner và trang chiến dịch biến mất với khách ngay, không hoàn tác được. Muốn giữ lại để dùng sau thì chỉ cần Tắt.`,
      confirmLabel: 'Xoá chiến dịch',
      cancelLabel: 'Giữ lại',
      tone: 'danger',
    });
    if (ok) del.mutate();
  };
  const st = STATUS[row.status];
  // Chiến dịch đang tắt mà còn lỗi chặn thì máy chủ từ chối bật: khoá sẵn nút kèm lý do thay vì để bấm rồi báo lỗi.
  const turnOnBlocked = !row.isActive && healthOf(row).blockers > 0;
  const toggleHint = formOpen
    ? FORM_OPEN_HINT
    : turnOnBlocked
      ? `Còn ${healthOf(row).blockers} lỗi chặn. Bấm Sửa để xem và khắc phục trước khi bật.`
      : undefined;
  const meta = [
    PLACEMENT_LABELS[row.placement],
    AUDIENCE_LABELS[row.audience],
    `${row.productCount} sản phẩm`,
    `${row.couponCount} mã`,
  ].join(' · ');
  const roi = campaignRoiText(row);
  return (
    <div className="flex flex-wrap items-center gap-3">
      {row.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={row.image}
          src={row.image}
          alt=""
          onError={hideBrokenImage}
          className="h-10 w-24 shrink-0 rounded-control bg-stone-100 object-cover"
        />
      ) : (
        <span aria-hidden="true" className="h-10 w-24 shrink-0 rounded-control bg-stone-100" />
      )}
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
          <span className="break-words">{row.title}</span>
          <ToneBadge tone={st.tone}>{st.label}</ToneBadge>
          <HealthBadges health={healthOf(row)} />
        </div>
        <div className="break-words text-xs text-stone-600">
          {formatVnRange(row.startAt, row.endAt)}
        </div>
        <div className="break-words text-xs text-stone-500">{meta}</div>
        {roi && (
          <div data-testid="campaign-roi" className="break-words text-xs tabular-nums text-stone-600">
            {roi}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2">
        <button
          type="button"
          aria-label={`Sửa chiến dịch ${row.title}`}
          disabled={formOpen}
          title={formOpen ? FORM_OPEN_HINT : undefined}
          onClick={onEdit}
          className={BTN_SECONDARY}
        >
          Sửa
        </button>
        <button
          type="button"
          aria-label={`${row.isActive ? 'Tắt' : 'Bật'} chiến dịch ${row.title}`}
          disabled={formOpen || toggle.isPending || turnOnBlocked}
          title={toggleHint}
          onClick={() => void askToggle()}
          className={BTN_SECONDARY}
        >
          {row.isActive ? 'Tắt' : 'Bật'}
        </button>
        <button
          type="button"
          aria-label={`Xoá chiến dịch ${row.title}`}
          disabled={del.isPending}
          onClick={() => void askDelete()}
          className={BTN_LINK_DANGER}
        >
          Xoá
        </button>
      </div>
      {dialog}
    </div>
  );
}

function EditForm({
  id,
  onDone,
  onCancel,
}: {
  id: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const q = useQuery({
    queryKey: ['admin-campaign', id],
    queryFn: () => getAdminCampaign(id),
    gcTime: 0,
  });
  if (q.isError) {
    return (
      <div className="space-y-2">
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          Không tải được chiến dịch.
        </LoadError>
        <button type="button" onClick={onCancel} className={BTN_LINK}>
          Đóng
        </button>
      </div>
    );
  }
  if (!q.data) return <ListSkeleton label="Đang tải chiến dịch" rows={4} className="h-14" />;
  return <CampaignForm key={q.data.id} initial={q.data} onDone={onDone} onCancel={onCancel} />;
}

/**
 * Tab "Chiến dịch": banner đầu Trang chủ và Ưu đãi (kèm trang chiến dịch, sản phẩm và mã giảm giá gắn theo). Lọc theo vị trí, bật/tắt tại dòng, sửa, xoá sau khi xác nhận.
 * Mốc ngày giờ luôn là giờ Việt Nam.
 */
export function CampaignsTab() {
  const [filter, setFilter] = useState<Filter>('');
  const [form, setForm] = useState<{ mode: 'create' } | { mode: 'edit'; id: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const q = useQuery({
    queryKey: ['admin-campaigns', filter || 'all'],
    queryFn: () => listAdminCampaigns(filter || undefined),
  });
  const rows = onlyIssues
    ? q.data?.filter((r) => healthOf(r).blockers + healthOf(r).warnings > 0)
    : q.data;
  const setError = (id: string, text: string | null) => setRowError(text ? { id, text } : null);
  const done = () => {
    setForm(null);
    setNotice('Đã lưu chiến dịch.');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Lọc theo vị trí" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.k || 'all'}
                type="button"
                aria-pressed={filter === f.k}
                onClick={() => setFilter(f.k)}
                className={chipClass(filter === f.k)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Lọc nhanh" className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={onlyIssues}
              onClick={() => setOnlyIssues((v) => !v)}
              className={chipClass(onlyIssues)}
            >
              Có vấn đề
            </button>
          </div>
        </div>
        {!form && (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setForm({ mode: 'create' });
            }}
            className={BTN_PRIMARY}
          >
            Tạo chiến dịch
          </button>
        )}
      </div>

      {notice && (
        <p role="status" className="text-sm text-success-fg">
          {notice}
        </p>
      )}
      {form?.mode === 'create' && <CampaignForm onDone={done} onCancel={() => setForm(null)} />}
      {form?.mode === 'edit' && (
        <EditForm id={form.id} onDone={done} onCancel={() => setForm(null)} />
      )}

      <div className="space-y-3">
        {q.isError && (
          <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
            Không tải được danh sách chiến dịch.
          </LoadError>
        )}
        {rows?.map((row) => (
          <div key={row.id} className="rounded-card border border-stone-200 bg-stone-0 p-3">
            <CampaignRow
              row={row}
              formOpen={form !== null}
              onEdit={() => {
                setNotice(null);
                setForm({ mode: 'edit', id: row.id });
              }}
              onError={setError}
            />
            {rowError?.id === row.id && (
              <p role="alert" className="mt-2 text-sm text-danger-fg">
                {rowError.text}
              </p>
            )}
          </div>
        ))}
        {onlyIssues && q.data && q.data.length > 0 && rows?.length === 0 && (
          <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
            Không có chiến dịch nào có vấn đề.
          </p>
        )}
        {q.data?.length === 0 && (
          <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
            Chưa có chiến dịch nào. Bấm “Tạo chiến dịch” để thêm banner đầu tiên.
          </p>
        )}
      </div>
    </div>
  );
}
