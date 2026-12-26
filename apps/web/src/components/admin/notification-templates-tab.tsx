'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getConfig,
  listNotificationTemplates,
  templateVariableProblem,
  updateNotificationTemplate,
  type AdminNotificationTemplate,
  type NotificationDelivery,
} from '@/lib/admin-client';
import { TEMPLATE_PREVIEW_HASH } from '@/app/admin/admin-tabs';
import { ReminderPreviewBoard } from '@/app/admin/xem-truoc-tin-nhac/reminder-preview-board';
import { BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_XS, INPUT_CLASS, Notice, ToneBadge, LoadError, ListSkeleton, chipClass } from './ui';
import type { Tone } from '@/lib/recycling';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';
import { copyText } from '@/lib/copy-text';
import { fold } from './admin-nav';
import { NotificationPreviewPanel } from './notification-preview-panel';
import { readableBody, templateName } from './notification-template-names';
import { templateFlagWarnings } from '@/lib/notification-template-lint';

const DELIVERY: Record<NotificationDelivery, { tone: Tone; label: string }> = {
  ZNS: { tone: 'success', label: 'Gửi Zalo + trong app' },
  ZNS_MISSING_TEMPLATE_ID: { tone: 'warning', label: 'Thiếu mã mẫu Zalo' },
  INAPP: { tone: 'neutral', label: 'Chỉ trong app' },
};

export type ZnsFilter = 'all' | NotificationDelivery;
export const ZNS_FILTERS: ReadonlyArray<{ key: ZnsFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'ZNS_MISSING_TEMPLATE_ID', label: 'Thiếu mã mẫu Zalo' },
  { key: 'ZNS', label: 'Đang gửi Zalo' },
  { key: 'INAPP', label: 'Chỉ trong app' },
];

export const filterTemplates = (rows: readonly AdminNotificationTemplate[], f: ZnsFilter) => (f === 'all' ? [...rows] : rows.filter((t) => t.delivery === f));

/** Tìm theo tên, nội dung hoặc mã kỹ thuật; không cần gõ dấu. */
const matchesQuery = (t: AdminNotificationTemplate, query: string) =>
  fold(`${templateName(t.code)} ${readableBody(t.bodyTemplate, t.variables)} ${t.code}`).includes(fold(query.trim()));

/**
 * Bản tóm tắt dán vào form đăng ký mẫu ZNS (Zalo duyệt 7–14 ngày): các mẫu đang hiện mà chưa gửi được ZNS, lượt gửi 30 ngày nhiều trước. Biến
 * `{{x}}` đổi sang cú pháp tham số `<x>` của ZNS, kèm nghĩa của từng tham số. Rỗng khi mọi mẫu đang hiện đã gửi ZNS.
 */
export function znsSubmissionSummary(rows: readonly AdminNotificationTemplate[]): string {
  const need = rows
    .filter((t) => t.delivery !== 'ZNS')
    .sort((a, b) => b.sent30d.INAPP + b.sent30d.ZNS - (a.sent30d.INAPP + a.sent30d.ZNS) || a.code.localeCompare(b.code));
  if (need.length === 0) return '';
  const blocks = need.map((t, i) => {
    const sent = t.sent30d.INAPP + t.sent30d.ZNS;
    const params = t.variables?.length ? t.variables.map((v) => `<${v.key}> (${v.label})`).join(', ') : 'không có';
    return [
      `${i + 1}. ${templateName(t.code)}, mã ${t.code} (${sent} lượt / 30 ngày)`,
      `Nội dung: ${t.bodyTemplate.replace(/\{\{\s*(\w+)\s*\}\}/g, '<$1>')}`,
      `Tham số: ${params}`,
    ].join('\n');
  });
  return [`Mẫu ZNS cần đăng ký: ${need.length} mẫu, lượt gửi 30 ngày nhiều trước.`, ...blocks].join('\n\n');
}

const previewInUrl = () => typeof window !== 'undefined' && window.location.hash === `#${TEMPLATE_PREVIEW_HASH}`;

/** Đang ở tab "Xem trước" hay không, theo `#xem-truoc` trên URL. Ghi bằng replaceState: nút Quay lại không phải đi qua từng tab. */
function usePreviewTab(): [boolean, (preview: boolean) => void] {
  const [preview, setPreview] = useState(previewInUrl);
  useEffect(() => {
    const onHash = () => setPreview(previewInUrl());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const select = (next: boolean) => {
    setPreview(next);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${next ? `#${TEMPLATE_PREVIEW_HASH}` : ''}`);
  };
  return [preview, select];
}

/**
 * Mẫu thông báo, hai tab: "Mẫu tin" (kênh gửi, mã mẫu Zalo đã duyệt, nội dung trong app) và "Xem trước" (`#xem-truoc`). Khách chỉ nhận tin Zalo khi
 * mẫu là kênh ZNS VÀ có mã mẫu; còn lại thông báo chỉ hiện khi khách tự mở app. API xếp mẫu cần xử lý (ZNS thiếu mã) lên đầu, rồi theo số lượt gửi
 * 30 ngày để biết nên xin duyệt mẫu nào trước.
 */
export function NotificationTemplatesTab({ canEditAll = true }: { canEditAll?: boolean }) {
  const q = useQuery({ queryKey: ['admin-notification-templates'], queryFn: listNotificationTemplates });
  // Cờ đọc ở nền: nhân viên không có quyền đọc cấu hình thì truy vấn lỗi và chỉ không có cảnh báo lệch cờ.
  const configQ = useQuery({ queryKey: ['admin-config'], queryFn: () => getConfig(), retry: false });
  const warnings = q.data && configQ.data ? templateFlagWarnings(q.data, Object.fromEntries(configQ.data.map((c) => [c.key, c.value]))) : [];
  const [preview, selectPreview] = usePreviewTab();
  const [filter, setFilter] = useState<ZnsFilter>('all');
  const [query, setQuery] = useState('');
  const [registerOpen, setRegisterOpen] = useState(false);
  const [copyMsg, setCopyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const visible = canEditAll ? q.data : q.data?.filter((t) => t.staffEditable);
  const rows = visible ? filterTemplates(visible, filter).filter((t) => matchesQuery(t, query)) : undefined;
  const shown = new Set(rows?.map((t) => t.code));
  // Khớp với ô lọc: nhân viên chỉ đếm mẫu họ thấy.
  const missing = filterTemplates(visible ?? [], 'ZNS_MISSING_TEMPLATE_ID').length;
  const zns = q.data?.filter((t) => t.delivery === 'ZNS').length ?? 0;
  const summary = rows ? znsSubmissionSummary(rows) : '';
  const summaryCount = rows?.filter((t) => t.delivery !== 'ZNS').length ?? 0;
  const copySummary = async () => {
    const ok = await copyText(summary);
    setCopyMsg(ok ? { ok: true, text: `Đã chép ${summaryCount} mẫu, dán vào đơn đăng ký trên Zalo.` } : { ok: false, text: 'Trình duyệt chặn chép. Thử lại hoặc dùng trình duyệt khác.' });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Mục mẫu thông báo" className="flex gap-1.5">
          <button type="button" aria-pressed={!preview} onClick={() => selectPreview(false)} className={chipClass(!preview)}>
            Mẫu tin
          </button>
          <button type="button" aria-pressed={preview} onClick={() => selectPreview(true)} className={chipClass(preview)}>
            Xem trước
          </button>
        </div>
        {!preview && visible && (
          <>
            <button type="button" aria-expanded={registerOpen} onClick={() => setRegisterOpen((v) => !v)} className={`${BTN_XS_SECONDARY} ml-auto md:order-1`}>
              Đăng ký mẫu Zalo{missing > 0 && ` (${missing})`}
            </button>
            <div className="flex w-full gap-2 md:w-auto md:flex-1">
              <input
                type="search"
                name="find"
                aria-label="Tìm mẫu tin"
                placeholder="Tìm mẫu tin"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCopyMsg(null);
                }}
                className={`${FIELD_XS} flex-1 md:max-w-xs`}
              />
              <select
                aria-label="Lọc theo kênh gửi"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as ZnsFilter);
                  setCopyMsg(null);
                }}
                className={`${FIELD_XS} w-40 shrink-0 md:w-auto`}
              >
                {ZNS_FILTERS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {`${f.label} (${filterTemplates(visible, f.key).length})`}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>

      {preview && (
        <div className="space-y-3">
          <NotificationPreviewPanel defaultOpen={!canEditAll} />
          {canEditAll && <ReminderPreviewBoard />}
        </div>
      )}

      {/* Giữ danh sách trong trang khi sang "Xem trước" để chữ đang viết dở không mất. */}
      <div hidden={preview}>
        <div className="space-y-2">
          {registerOpen && visible && (
            <Notice tone={missing > 0 || zns === 0 ? 'warning' : 'info'}>
              <p>
                {zns === 0
                  ? 'Chưa có mẫu nào gửi qua Zalo: mọi thông báo (đơn hàng, nhắc điểm sắp hết hạn, mã giảm giá...) chỉ hiện khi khách tự mở app. '
                  : `${zns} mẫu đang gửi qua Zalo. `}
                {missing > 0 && `${missing} mẫu gửi Zalo chưa có mã mẫu nên đang chỉ gửi trong app. `}
                Đăng ký mẫu tin trên Zalo (Zalo duyệt trong 7–14 ngày), duyệt xong thì nhập mã mẫu ở đây. Chưa đăng ký được thì nhờ người quản trị kỹ thuật.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copySummary()} disabled={!summary} className={BTN_XS_SECONDARY}>
                  Chép bản xin duyệt ({summaryCount} mẫu)
                </button>
                {copyMsg && (
                  <span role={copyMsg.ok ? 'status' : 'alert'} className={`text-xs ${copyMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
                    {copyMsg.text}
                  </span>
                )}
              </div>
            </Notice>
          )}
          {warnings.length > 0 && (
            <Notice tone="warning">
              <p className="font-semibold">Mẫu tin lệch với cờ đang bật ({warnings.length})</p>
              <ul className="mt-1 list-disc space-y-1 pl-4" data-template-warnings>
                {warnings.map((w) => (
                  <li key={w.code}>
                    <span className="font-medium">{templateName(w.code)}</span>: {w.text}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {q.isLoading && <ListSkeleton label="Đang tải mẫu thông báo" rows={4} className="h-16" />}
          {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được danh sách mẫu thông báo.</LoadError>}
          {visible && visible.length > 0 && (
            <div className={shown.size > 0 ? 'rounded-card border border-stone-200 bg-stone-0' : undefined}>
              {visible.map((t) => (
                <TemplateRow key={t.code} item={t} canEditDelivery={canEditAll} hidden={!shown.has(t.code)} />
              ))}
            </div>
          )}
          {rows && rows.length === 0 && <p className="text-sm text-stone-600">Không có mẫu nào khớp.</p>}
          {!canEditAll && (
            <Notice tone="info">
              Mẫu đơn hàng, tiền, đối tác chỉ quản trị viên sửa. Đổi kênh gửi hay mã mẫu Zalo (tính phí mỗi tin) nhờ quản trị viên.
            </Notice>
          )}
        </div>
      </div>
    </div>
  );
}

/** Một dòng gọn; bấm "Sửa" mới hiện mã, kênh và ô nhập. Chữ đang gõ nằm ở dòng nên gập lại hay lọc đi không mất. */
function TemplateRow({ item, canEditDelivery, hidden }: { item: AdminNotificationTemplate; canEditDelivery: boolean; hidden: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const saved = { channel: item.channel === 'ZNS' ? 'ZNS' : 'INAPP', zaloTemplateId: item.zaloTemplateId ?? '', bodyTemplate: item.bodyTemplate };
  // Chỉ giữ ô đã gõ: ô chưa đụng tới luôn theo bản mới tải, để lần lưu sau không đè chữ người khác vừa sửa.
  const [edit, setEdit] = useState<Partial<typeof saved>>({});
  const setF = (patch: Partial<typeof saved>) => setEdit((cur) => ({ ...cur, ...patch }));
  const f = { ...saved, ...edit };
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () =>
      updateNotificationTemplate(item.code, {
        channel: f.channel as 'INAPP' | 'ZNS',
        zaloTemplateId: f.zaloTemplateId.trim() || null,
        bodyTemplate: f.bodyTemplate.trim(),
      }),
    onSuccess: () => {
      setMsg({ ok: true, text: 'Đã lưu.' });
      void qc.invalidateQueries({ queryKey: ['admin-notification-templates'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const name = templateName(item.code);
  const missingId = f.channel === 'ZNS' && !f.zaloTemplateId.trim();
  // API chỉ chặn khi lần lưu đổi kênh hoặc mã mẫu: sửa chữ của mẫu ZNS đang thiếu mã sẵn thì vẫn lưu được.
  const needsId = missingId && (f.channel !== saved.channel || f.zaloTemplateId.trim() !== saved.zaloTemplateId);
  const bodyProblem = templateVariableProblem(item.variables, f.bodyTemplate);
  const dirty = f.channel !== saved.channel || f.zaloTemplateId.trim() !== saved.zaloTemplateId || f.bodyTemplate.trim() !== saved.bodyTemplate;
  // Bản tải lại đã khớp chữ vừa lưu thì bỏ phần nháp.
  const [loaded, setLoaded] = useState(item);
  if (loaded !== item) {
    setLoaded(item);
    if (!dirty) setEdit({});
  }
  const d = DELIVERY[item.delivery];
  const sent = item.sent30d.INAPP + item.sent30d.ZNS;
  const failed = item.znsFailed30d ?? 0;

  return (
    <div data-template={item.code} hidden={hidden} className="border-b border-stone-100 px-3 py-2 last:border-b-0">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span data-name className="min-w-0 break-words text-sm font-medium text-stone-900">
              {name}
            </span>
            {item.delivery !== 'INAPP' && <ToneBadge tone={d.tone}>{d.label}</ToneBadge>}
            {failed > 0 && <ToneBadge tone="danger">{failed} lượt gửi Zalo lỗi</ToneBadge>}
            {dirty && !open && <ToneBadge tone="warning">Chưa lưu</ToneBadge>}
          </div>
          <div className="text-xs text-stone-600 md:flex md:gap-2">
            <p className="shrink-0">
              {item.delivery === 'INAPP' && `${d.label} · `}
              {sent} lượt / 30 ngày
            </p>
            {!open && <p className="min-w-0 truncate">{readableBody(item.bodyTemplate, item.variables)}</p>}
          </div>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Đóng' : 'Sửa'} mẫu ${name}`}
          onClick={() => setOpen((v) => !v)}
          className={`${BTN_XS_SECONDARY} shrink-0`}
        >
          {open ? 'Đóng' : 'Sửa'}
        </button>
      </div>
      {open && (
        <div className="pb-1">
          <p data-code className="mt-2 break-all text-xs text-stone-600">
            Mã kỹ thuật: <span className="font-mono">{item.code}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-xs text-stone-600">
              <span className="mb-1 block">Kênh</span>
              <select
                name="channel"
                value={f.channel}
                onChange={(e) => setF({ channel: e.target.value })}
                disabled={!canEditDelivery}
                className={FIELD_XS}
              >
                <option value="INAPP">Trong app</option>
                <option value="ZNS">Zalo + trong app</option>
              </select>
            </label>
            <label className="text-xs text-stone-600">
              <span className="mb-1 block">Mã mẫu Zalo</span>
              <input
                name="zaloTemplateId"
                inputMode="numeric"
                placeholder="vd 231570"
                maxLength={20}
                value={f.zaloTemplateId}
                onChange={(e) => setF({ zaloTemplateId: e.target.value })}
                disabled={!canEditDelivery}
                className={`${FIELD_XS} w-36`}
              />
            </label>
          </div>
          {item.znsConfigKey ? (
            <p className="mt-1 text-xs text-stone-500">
              Mã mẫu Zalo đang lấy từ cấu hình <span className="font-mono">{item.znsConfigKey}</span>, không phải ô trên.
            </p>
          ) : null}
          <label className="mt-2 block text-xs text-stone-600">
            <span className="mb-1 block">Nội dung trong app</span>
            <textarea
              name="bodyTemplate"
              rows={2}
              maxLength={1000}
              value={f.bodyTemplate}
              onChange={(e) => setF({ bodyTemplate: e.target.value })}
              aria-invalid={bodyProblem ? true : undefined}
              className={INPUT_CLASS}
            />
          </label>
          {item.variables && (
            <div data-variables className="mt-1 text-xs text-stone-600">
              {item.variables.length === 0 ? (
                <span>Mẫu này không có chỗ điền thông tin riêng cho từng khách.</span>
              ) : (
                <>
                  <span>Chỗ điền thông tin của từng khách (bấm để thêm vào cuối nội dung): </span>
                  <span className="inline-flex flex-wrap gap-1 align-middle">
                    {item.variables.map((v) => (
                      <button
                        key={v.key}
                        type="button"
                        title={`Thêm {{${v.key}}}`}
                        onClick={() => setF({ bodyTemplate: `${f.bodyTemplate}{{${v.key}}}` })}
                        className="min-h-[44px] rounded-control border border-stone-450 bg-stone-0 px-2 py-0.5 text-stone-700 hover:bg-stone-50 sm:min-h-0"
                      >
                        {v.label} <code>{`{{${v.key}}}`}</code>
                      </button>
                    ))}
                  </span>
                </>
              )}
            </div>
          )}
          {bodyProblem && (
            <p role="alert" className="mt-1 text-xs text-danger-fg">
              {bodyProblem}
            </p>
          )}
          {missingId && <p className="mt-1 text-xs text-warning-fg">Kênh Zalo cần mã mẫu Zalo đã duyệt.</p>}
          {failed > 0 && (
            <div data-zns-failure className="mt-2">
              <Notice tone="danger" role="status">
                {failed} lượt gửi Zalo lỗi trong 30 ngày, khách chưa nhận tin Zalo
                {item.znsLastError ? `. Lần gần nhất (${formatDateTime(item.znsLastError.at)}): ${item.znsLastError.text}` : '.'}
              </Notice>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMsg(null);
                save.mutate();
              }}
              disabled={!dirty || needsId || !f.bodyTemplate.trim() || Boolean(bodyProblem) || save.isPending}
              className={BTN_XS_PRIMARY}
            >
              {save.isPending ? 'Đang lưu…' : 'Lưu'}
            </button>
            {msg && (
              <span role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
                {msg.text}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
