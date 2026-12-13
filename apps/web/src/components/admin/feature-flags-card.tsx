'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setConfig, type ConfigRow } from '@/lib/admin-client';
import { configValue } from '@/lib/admin-config-forms';
import { DEFAULT_OFF_WARNING, FEATURE_FLAGS, type FeatureFlag } from '@/lib/admin-feature-flags';
import { useConfirm } from './confirm-dialog';
import { INPUT_CLASS, Notice, TOUCH_H, ToneBadge } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

/** Bỏ dấu và chữ hoa: gõ "tinh nang" hay "win-back" đều lọc ra cờ có chữ đó. */
const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

/** Khoá nào chưa có dòng trong DB vẫn lưu được: API tự tạo dòng cho các khoá có luật ghi riêng. */
export function FeatureFlagsCard({ rows, onOpenSupportChat }: { rows: ConfigRow[] | undefined; onOpenSupportChat?: () => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const needle = fold(filter.trim());
  const isOn = (flag: FeatureFlag) => configValue<unknown>(rows, flag.key, flag.fallback) === true;
  const shown = needle ? FEATURE_FLAGS.filter((f) => fold(`${f.label} ${f.description} ${f.key}`).includes(needle)) : FEATURE_FLAGS;
  const onCount = FEATURE_FLAGS.filter(isOn).length;

  const toggle = useMutation({
    mutationFn: async ({ flag, next }: { flag: FeatureFlag; next: boolean }) => {
      await setConfig(flag.key, next);
      return flag.key;
    },
    onSuccess: (key) => {
      setFailure(null);
      setSavedKey(key);
      void qc.invalidateQueries({ queryKey: ['admin-config'] });
    },
    onError: (e, { flag }) => {
      setSavedKey(null);
      setFailure({ key: flag.key, text: actionErrorText(e) });
    },
  });
  // Hỏi trước khi gọi mutate: bấm Huỷ thì không có mutation nào chạy, nên không làm cũ các khoá admin.
  const askToggle = async (flag: FeatureFlag, next: boolean) => {
    const ok = await confirm({
      title: next ? `Bật "${flag.label}"?` : `Tắt "${flag.label}"?`,
      message: `${flag.description}\n\n${next ? flag.onWarning ?? 'Có hiệu lực ngay.' : flag.offWarning ?? DEFAULT_OFF_WARNING}`,
      confirmLabel: next ? 'Bật' : 'Tắt',
      tone: next ? 'default' : 'danger',
    });
    if (ok) toggle.mutate({ flag, next });
  };

  return (
    <section aria-labelledby="feature-flags-title" data-feature-flags className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h2 id="feature-flags-title" className="font-display text-base font-semibold text-stone-900">Bật/tắt tính năng</h2>
      <p className="mt-0.5 text-xs text-stone-600">Bấm công tắc để bật hoặc tắt với khách. Mỗi lần đổi đều hỏi lại trước khi lưu.</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <input
          type="search"
          aria-label="Lọc tính năng"
          placeholder="Lọc theo tên, mô tả hoặc khoá, vd win-back"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className={`${INPUT_CLASS} ${TOUCH_H} min-w-0 max-w-md flex-1`}
        />
        <p data-flags-count className="text-xs font-medium text-stone-700">
          {rows ? `Đang bật ${onCount}/${FEATURE_FLAGS.length}` : `Có ${FEATURE_FLAGS.length} tính năng`}
          {needle && ` · hiện ${shown.length}`}
        </p>
      </div>
      {failure && !shown.some((f) => f.key === failure.key) && (
        <div className="mt-3">
          <Notice tone="danger" role="alert">{`${FEATURE_FLAGS.find((f) => f.key === failure.key)?.label ?? failure.key}: ${failure.text}`}</Notice>
        </div>
      )}
      {needle && shown.length === 0 && <p role="status" className="mt-3 text-sm text-stone-600">Không có tính năng nào khớp &quot;{filter.trim()}&quot;.</p>}
      <ul className="mt-3 divide-y divide-stone-200">
        {shown.map((flag) => {
          const on = isOn(flag);
          const busy = toggle.isPending && toggle.variables?.flag.key === flag.key;
          return (
            <li key={flag.key} data-flag={flag.key} className="flex items-start gap-3 py-3">
              {flag.manageIn ? (
                <span aria-hidden="true" className="mt-0.5 inline-block h-6 w-11 shrink-0" />
              ) : (
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={flag.label}
                disabled={!rows || toggle.isPending}
                onClick={() => void askToggle(flag, !on)}
                className="mt-0.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center sm:min-h-[36px] sm:min-w-[36px]"
              >
                <span className={`relative inline-block h-6 w-11 rounded-full transition-colors ${on ? 'bg-forest-600' : 'bg-stone-400'} ${busy ? 'opacity-60' : ''}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-stone-0 transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
                </span>
              </button>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-stone-900">{flag.label}</p>
                  <ToneBadge tone={on ? 'success' : 'neutral'}>{on ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-600">{flag.description}</p>
                {flag.manageIn && (
                  onOpenSupportChat ? (
                    <button type="button" onClick={onOpenSupportChat} className="mt-1 inline-flex min-h-[44px] items-center text-xs font-medium text-forest-700 underline sm:min-h-[36px]">
                      {flag.manageIn.label}
                    </button>
                  ) : (
                    <p className="mt-1 text-xs text-stone-600">Bật/tắt ở mục Chat CSKH (Khách hàng, Chat CSKH).</p>
                  )
                )}
                {failure?.key === flag.key && <div className="mt-1.5"><Notice tone="danger" role="alert">{failure.text}</Notice></div>}
                {savedKey === flag.key && !failure && <p role="status" className="mt-1 text-xs text-success-fg">Đã lưu.</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {dialog}
    </section>
  );
}
