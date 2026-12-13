import { useState } from 'react';
import { DATA_EXPORT_COPY, dataExportErrorText } from '@tubutree/app-core/data-export-copy';
import { usePublicConfig } from '../hooks/use-public-config';
import { api } from '../services/api';
import { copyText } from '../utils/clipboard';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

/**
 * Khối "Tải dữ liệu của tôi" ở Cài đặt (cờ `me.data_export_enabled`; ẩn khi tắt). Webview Zalo không lưu được tệp nên dữ liệu được SAO CHÉP vào
 * clipboard để khách dán vào ghi chú. Máy chủ giữ hạn mức một lần mỗi 24 giờ.
 */
export function DataExportSection() {
  const enabled = usePublicConfig().dataExportEnabled === true;
  const [state, setState] = useState<{ kind: 'idle' | 'busy' } | { kind: 'done' | 'error'; text: string }>({ kind: 'idle' });
  // Máy chủ trừ lượt 24 giờ ngay khi trả dữ liệu: chép lỗi thì giữ dữ liệu ở đây để chép lại bằng lần chạm mới, KHÔNG gọi API lần nữa (sẽ bị 429).
  const [held, setHeld] = useState<string | null>(null);
  if (!enabled) return null;

  async function run() {
    if (state.kind === 'busy') return;
    if (held !== null) {
      const again = await copyText(held);
      if (again) setHeld(null);
      setState(again ? { kind: 'done', text: DATA_EXPORT_COPY.doneCopied } : { kind: 'error', text: DATA_EXPORT_COPY.copyFailed });
      return;
    }
    setState({ kind: 'busy' });
    try {
      const data = await api.get<Record<string, unknown>>('/me/data-export').then((r) => r.data);
      const text = JSON.stringify(data, null, 2);
      const copied = await copyText(text);
      if (!copied) setHeld(text);
      setState(copied ? { kind: 'done', text: DATA_EXPORT_COPY.doneCopied } : { kind: 'error', text: DATA_EXPORT_COPY.copyFailed });
    } catch (e) {
      setState({ kind: 'error', text: dataExportErrorText((e as { response?: { status?: number } }).response?.status) });
    }
  }

  return (
    <div className="tubu-data-export" data-data-export>
      <Card padding={16}>
        <Text as="h2" className="tubu-data-export-title">
          {DATA_EXPORT_COPY.title}
        </Text>
        <Text variant="caption" tone="secondary" as="div">
          {DATA_EXPORT_COPY.intro}
        </Text>
        <div className="tubu-data-export-action">
          <Button fullWidth variant="secondary" loading={state.kind === 'busy'} onPress={() => void run()}>
            {state.kind === 'busy' ? DATA_EXPORT_COPY.busy : held !== null ? DATA_EXPORT_COPY.copyAgain : DATA_EXPORT_COPY.button}
          </Button>
        </div>
        {(state.kind === 'done' || state.kind === 'error') && (
          <div role={state.kind === 'error' ? 'alert' : 'status'} className="tubu-data-export-note">
            <Text variant="caption" tone={state.kind === 'error' ? 'danger' : 'secondary'}>
              {state.text}
            </Text>
          </div>
        )}
      </Card>
    </div>
  );
}
