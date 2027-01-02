'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/client-api';
import { errText } from '@/components/staff/staff-shell';
import { formatDate } from '@/lib/format-date';
import { BTN_PRIMARY, BTN_XS_SECONDARY, Field, INPUT_CLASS, Notice } from './ui';

interface Grant {
  phone: string;
  expiresAt: string;
  note: string | null;
}

const PHONE_RE = /^0\d{8,10}$/;
const PATH = '/admin/order-test-grants';

/** Cấp quyền đặt thử lúc tạm ngưng đặt hàng. Chỉ tải danh sách khi mở. */
export function OrderTestGrantCard() {
  const [open, setOpen] = useState(false);
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [phone, setPhone] = useState('');
  const [days, setDays] = useState('7');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action?: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action?.();
      setGrants(await apiFetch<Grant[]>(PATH));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const d = Number(days);
  const valid = PHONE_RE.test(phone.trim()) && Number.isInteger(d) && d >= 1 && d <= 30;

  return (
    <details
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open && grants === null) void run();
      }}
    >
      <summary className="cursor-pointer py-2 text-sm font-semibold text-stone-800">Quyền đặt thử</summary>
      {/* Dựng khi mở: ô số và nút ở đây trùng nhãn với form cấp quyền nhân sự ngay trên. */}
      {open && (
      <>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          void run(async () => {
            await apiFetch(`${PATH}/grant`, { method: 'POST', body: { phone: phone.trim(), days: d } });
            setPhone('');
          });
        }}
      >
        <p className="text-xs text-stone-600">Đơn thử không tới kho, chỉ huỷ được. Người được cấp đăng nhập lại để thấy nút mua.</p>
        <Field label="Số điện thoại">
          <input className={INPUT_CLASS} inputMode="tel" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Số ngày (1 tới 30)">
          <input className={INPUT_CLASS} inputMode="numeric" maxLength={2} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <button type="submit" className={BTN_PRIMARY} disabled={!valid || busy}>
          Cấp quyền
        </button>
      </form>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <ul className="mt-2 space-y-1">
        {grants?.map((g) => (
          <li key={g.phone} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {g.phone}, hết hạn {formatDate(g.expiresAt)}
            </span>
            <button type="button" className={BTN_XS_SECONDARY} disabled={busy} onClick={() => void run(() => apiFetch(`${PATH}/revoke`, { method: 'POST', body: { phone: g.phone } }))}>
              Thu hồi
            </button>
          </li>
        ))}
      </ul>
      </>
      )}
    </details>
  );
}
