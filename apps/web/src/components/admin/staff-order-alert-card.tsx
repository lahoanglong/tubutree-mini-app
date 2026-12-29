'use client';

import { useEffect, useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setConfig, type ConfigRow } from '@/lib/admin-client';
import { configValue } from '@/lib/admin-config-forms';
import { actionErrorText } from '@/lib/admin-error-text';
import { useConfirm } from './confirm-dialog';
import { BTN_PRIMARY, Field, INPUT_CLASS, Notice, ToneBadge, TOUCH_H } from './ui';

const ENABLED_KEY = 'mss.staff_order_zalo_enabled';
const RECIPIENT_KEY = 'mss.staff_order_zalo_recipient';

/** Số di động về dạng 0xxxxxxxxx, mã nhóm giữ nguyên, trống là ''. Sai dạng thì null. Trùng luật lưu ở API (mss-flag-keys.ts). */
export function normalizeAlertRecipient(raw: string): string | null {
  const v = raw.replace(/[\s.-]/g, '');
  if (v === '' || /^\d{15,25}$/.test(v)) return v;
  const phone = v.replace(/^\+?84(?=\d{9}$)/, '0');
  return /^0[35789]\d{8}$/.test(phone) ? phone : null;
}

const recipientText = (to: string) => (to.length === 10 ? `số ${to}` : `nhóm Zalo ${to}`);

/** Báo đơn mới qua Zalo: đang bật hay tắt, gửi tới đâu, sửa tại chỗ. Cùng hai khoá cấu hình với thẻ Bật/tắt tính năng. */
export function StaffOrderAlertCard({ rows }: { rows: ConfigRow[] | undefined }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const savedOn = configValue<unknown>(rows, ENABLED_KEY, false) === true;
  const savedTo = String(configValue<unknown>(rows, RECIPIENT_KEY, '') ?? '');
  const [on, setOn] = useState(savedOn);
  const [to, setTo] = useState(savedTo);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const errorId = useId();
  useEffect(() => setOn(savedOn), [savedOn]);
  useEffect(() => setTo(savedTo), [savedTo]);

  const save = useMutation({
    mutationFn: async (next: { on: boolean; to: string }) => {
      // Bật thì ghi nơi nhận trước, tắt thì ghi cờ trước: không lúc nào cờ bật mà gửi nhầm chỗ cũ.
      const writes: { key: string; value: unknown; label: string }[] = [];
      // Lúc bật luôn ghi lại nơi nhận đã xác nhận: người khác có thể vừa đổi nó sau khi trang này tải.
      if (next.to !== savedTo || (next.on && !savedOn)) writes.push({ key: RECIPIENT_KEY, value: next.to, label: 'nơi nhận' });
      if (next.on !== savedOn) writes.push({ key: ENABLED_KEY, value: next.on, label: 'bật/tắt' });
      if (!next.on) writes.reverse();
      let saved = '';
      for (const w of writes) {
        try {
          await setConfig(w.key, w.value);
          saved = w.label;
        } catch (e) {
          throw new Error(saved ? `Đã lưu ${saved}, chưa lưu được ${w.label}. ${actionErrorText(e)}` : actionErrorText(e));
        }
      }
    },
    onSuccess: () => setMsg({ ok: true, text: 'Đã lưu.' }),
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['admin-config'] }),
  });

  const submit = async () => {
    setMsg(null);
    const next = normalizeAlertRecipient(to);
    if (next === null) return setFieldError('Nơi nhận chưa đúng: nhập mã nhóm Zalo (15 đến 25 chữ số) hoặc số di động.');
    if (on && !next) return setFieldError('Nhập nơi nhận trước khi bật.');
    if (next === savedTo && on === savedOn) return setMsg({ ok: true, text: 'Không có thay đổi.' });
    const ok = await confirm({
      title: 'Lưu báo đơn mới qua Zalo?',
      message: on ? `Mỗi đơn mới và đơn khách tự huỷ sẽ nhắn tới ${recipientText(next)}. Tin có mã đơn và tổng tiền.` : 'Ngừng nhắn Zalo khi có đơn mới. Tin trong trang quản trị vẫn có.',
      confirmLabel: 'Lưu thay đổi',
    });
    if (ok) save.mutate({ on, to: next });
  };

  const busy = !rows || save.isPending;
  return (
    <section aria-labelledby="staff-order-alert-title" data-staff-order-alert className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      {dialog}
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="staff-order-alert-title" className="font-display text-base font-semibold text-stone-900">
          Báo đơn mới qua Zalo
        </h2>
        {rows && <ToneBadge tone={savedOn ? (savedTo ? 'success' : 'warning') : 'neutral'}>{savedOn ? (savedTo ? 'Đang bật' : 'Chưa có nơi nhận') : 'Đang tắt'}</ToneBadge>}
      </div>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className={`flex ${TOUCH_H} cursor-pointer items-center gap-2 text-sm text-stone-900`}>
          <input
            type="checkbox"
            role="switch"
            aria-checked={on}
            className="accent-forest-600"
            checked={on}
            disabled={busy}
            onChange={(e) => {
              setOn(e.target.checked);
              setFieldError(null);
            }}
          />
          Nhắn khi có đơn mới hoặc khách tự huỷ
        </label>
        <Field label="Nơi nhận" hint="Mã nhóm Zalo hoặc số di động">
          <input
            inputMode="tel"
            className={`${INPUT_CLASS} ${TOUCH_H} max-w-md`}
            value={to}
            disabled={busy}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? errorId : undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setFieldError(null);
            }}
          />
        </Field>
        {fieldError && (
          <p id={errorId} role="alert" className="text-xs text-danger-fg">
            {fieldError}
          </p>
        )}
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>
          {save.isPending ? 'Đang lưu…' : 'Lưu'}
        </button>
        {msg && (
          <Notice tone={msg.ok ? 'success' : 'danger'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </Notice>
        )}
      </form>
    </section>
  );
}
