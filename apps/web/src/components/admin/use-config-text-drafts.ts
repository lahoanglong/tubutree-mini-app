'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setConfig, type ConfigRow } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { trimVisible } from '@/lib/admin-visible-text';

/** Giá trị chữ đã lưu của một khoá cấu hình; chưa có dòng hoặc không phải chữ thì là chuỗi rỗng. */
export const configText = (rows: ConfigRow[] | undefined, key: string): string => {
  const v = rows?.find((r) => r.key === key)?.value;
  return typeof v === 'string' ? v : '';
};

/** Chữ đang gõ và nút Lưu cho các khoá cấu hình dạng chữ. Giá trị gửi đi là chuỗi thường đã cắt khoảng trắng, chủ không phải gõ dấu ngoặc kép. */
export function useConfigTextDrafts(rows: ConfigRow[] | undefined) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ key: string; ok: boolean; text: string } | null>(null);

  const valueOf = (key: string) => draft[key] ?? configText(rows, key);
  const savedValueOf = (key: string) => trimVisible(valueOf(key));
  const dirty = (key: string) => draft[key] !== undefined && savedValueOf(key) !== configText(rows, key);
  const setValue = (key: string, value: string) => setDraft((d) => ({ ...d, [key]: value }));

  const save = useMutation({
    mutationFn: async (keys: string[]) => {
      const sent = new Map(keys.map((key) => [key, savedValueOf(key)]));
      for (const [key, value] of sent) await setConfig(key, value);
      return sent;
    },
    onSuccess: (sent, keys) => {
      setMsg({ key: keys[0]!, ok: true, text: 'Đã lưu.' });
      // Chỉ bỏ nháp trùng với chữ vừa gửi: gõ thêm trong lúc chờ lưu thì phần đó vẫn còn và vẫn lưu tiếp được.
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => sent.get(k) !== trimVisible(v))));
      void qc.invalidateQueries({ queryKey: ['admin-config'] });
    },
    onError: (e, keys) => setMsg({ key: keys[0]!, ok: false, text: actionErrorText(e) }),
  });

  return { valueOf, savedValueOf, dirty, setValue, save, msg };
}
