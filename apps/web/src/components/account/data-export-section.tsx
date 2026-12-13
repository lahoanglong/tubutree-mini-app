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
  if (!enabled) return null;
  const busy = state.kind === 'busy';

  async function run() {
    if (busy) return;
    setState({ kind: 'busy' });
    try {
      saveAsFile(await fetchDataExport(coreHttp));
      setState({ kind: 'done' });
    } catch (e) {
      setState({ kind: 'error', text: dataExportErrorText(e instanceof ApiError ? e.status : undefined) });
    }
  }

  return (
    <section className={`${ui.card} p-4 ${mini.card}`} aria-labelledby="data-export-title" data-data-export>
      <h2 id="data-export-title" className="text-sm font-bold text-stone-900">
        {DATA_EXPORT_COPY.title}
      </h2>
      <p className="mt-1 text-xs text-stone-700">{DATA_EXPORT_COPY.intro}</p>
      <button type="button" onClick={() => void run()} aria-busy={busy || undefined} aria-disabled={busy || undefined} className={`${ui.btnSecondary} mt-3 w-full ${mini.secondary}`}>
        {busy ? DATA_EXPORT_COPY.busy : DATA_EXPORT_COPY.button}
      </button>
      {state.kind === 'done' && (
        <p role="status" className="mt-2 text-xs text-stone-700">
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
