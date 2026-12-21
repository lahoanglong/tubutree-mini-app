'use client';

import { useState } from 'react';
import { fetchDataExport } from '@tubutree/app-core/api/account';
import { DATA_EXPORT_COPY, DATA_EXPORT_FILE_NAME, dataExportErrorText } from '@tubutree/app-core/data-export-copy';
import { mini } from '@/components/order-mobile/mobile-ui';
import { ApiError } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';

function saveAsFile(data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = DATA_EXPORT_FILE_NAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Nút "Tải dữ liệu của tôi": chỉ hiện khi cấu hình công khai báo cờ `me.data_export_enabled` bật. Máy chủ giữ hạn mức một lần mỗi 24 giờ. */
export function DataExportSection() {
  const enabled = usePublicConfig().dataExportEnabled === true;
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'done' } | { kind: 'error'; text: string }>({ kind: 'idle' });
  // Máy chủ trừ lượt 24 giờ ngay khi trả dữ liệu: lưu tệp lỗi (trình duyệt chặn tải) thì giữ dữ liệu để lưu lại, KHÔNG gọi API lần nữa (sẽ bị 429).
  const [held, setHeld] = useState<unknown>(null);
  if (!enabled) return null;
  const busy = state.kind === 'busy';

  async function run() {
    if (busy) return;
    if (held !== null) {
      try {
        saveAsFile(held);
        setHeld(null);
        setState({ kind: 'done' });
      } catch {
        setState({ kind: 'error', text: DATA_EXPORT_COPY.saveFailed });
      }
      return;
    }
    setState({ kind: 'busy' });
    let data: unknown;
    try {
      data = await fetchDataExport(coreHttp);
    } catch (e) {
      setState({ kind: 'error', text: dataExportErrorText(e instanceof ApiError ? e.status : undefined) });
      return;
    }
    try {
      saveAsFile(data);
      setState({ kind: 'done' });
    } catch {
      setHeld(data);
      setState({ kind: 'error', text: DATA_EXPORT_COPY.saveFailed });
      return;
    }
  }

  return (
    <section className={`${ui.card} p-4 ${mini.card}`} aria-labelledby="data-export-title" data-data-export>
      <h2 id="data-export-title" className="text-sm font-bold text-[color:var(--color-text-primary)]">
        {DATA_EXPORT_COPY.title}
      </h2>
      <p className="mt-1 text-xs text-[color:var(--color-text-primary)]">{DATA_EXPORT_COPY.intro}</p>
      <button type="button" onClick={() => void run()} aria-busy={busy || undefined} aria-disabled={busy || undefined} className={`${ui.btnSecondary} mt-3 w-full ${mini.secondary}`}>
        {busy ? DATA_EXPORT_COPY.busy : held !== null ? DATA_EXPORT_COPY.saveAgain : DATA_EXPORT_COPY.button}
      </button>
      {state.kind === 'done' && (
        <p role="status" className="mt-2 text-xs text-[color:var(--color-text-primary)]">
          {DATA_EXPORT_COPY.doneWeb}
        </p>
      )}
      {state.kind === 'error' && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {state.text}
        </p>
      )}
    </section>
  );
}
