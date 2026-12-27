'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setConfig, type ConfigRow } from '@/lib/admin-client';
import { configValue } from '@/lib/admin-config-forms';
import {
  DEFAULT_OFF_WARNING,
  FEATURE_FLAGS,
  FLAG_GROUPS,
  type FeatureFlag,
} from '@/lib/admin-feature-flags';
import { useConfirm } from './confirm-dialog';
import { BTN_LINK, BTN_SECONDARY, INPUT_CLASS, Notice, TOUCH_H, ToneBadge } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { choiceValue, POINT_GROUPS, switchOn, type GrowthControl, type GrowthGroup } from '@/app/admin/growth-hub/growth-controls';
import { GrowthRows } from '@/app/admin/growth-hub/growth-hub-controls';

/** Bỏ dấu và chữ hoa: gõ "tinh nang" hay "win-back" đều lọc ra cờ có chữ đó. */
const fold = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

const inWords = (f: FeatureFlag, needle: string) => fold(`${f.label} ${f.description}`).includes(needle);
const inKeys = (f: FeatureFlag, needle: string) => fold(`${f.key} ${f.relatedKeys ?? ''}`).includes(needle);

const itemText = (i: GrowthControl) =>
  [i.label, 'description' in i ? i.description : '', 'hint' in i ? i.hint : '', i.kind === 'choice' ? i.options.map((o) => o.label).join(' ') : '', i.key].join(' ');

const FLAG_LIST: FeatureFlag[] = FEATURE_FLAGS;
const NO_GROUPS: GrowthGroup[] = [];

/** Phần bên phải tiêu đề nhóm: số công tắc đang bật, hoặc lựa chọn đang chạy của nhóm chỉ có một ô chọn. */
function growthSummary(group: GrowthGroup, rows: ConfigRow[] | undefined): string {
  const switches = group.items.filter((i) => i.kind === 'switch');
  if (!rows) return `${group.items.length} mục`;
  if (switches.length > 0) return `Đang bật ${switches.filter((i) => switchOn(rows, i)).length}/${switches.length}`;
  const choice = group.items.find((i) => i.kind === 'choice');
  return choice ? (choice.options.find((o) => o.value === choiceValue(rows, choice))?.label ?? '') : '';
}

/**
 * Khoá nào chưa có dòng trong DB vẫn lưu được: API tự tạo dòng cho các khoá có luật ghi riêng.
 * `extraGroups`: nhóm có cả ô số và ô chọn (game, giao diện theo mùa, mời bạn), nằm cuối danh sách, chung ô tìm và nút "Đang bật".
 */
export function FeatureFlagsCard({
  rows,
  onOpenBridge,
  extraGroups = NO_GROUPS,
  onOpenPoints,
}: {
  rows: ConfigRow[] | undefined;
  onOpenBridge?: () => void;
  extraGroups?: GrowthGroup[];
  onOpenPoints?: () => void;
}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  // Chụp danh sách cờ bật lúc bấm lọc: vừa tắt một cờ thì cờ đó còn trên màn để bật lại, không biến mất dưới tay admin.
  const [onlyOn, setOnlyOn] = useState<ReadonlySet<string> | null>(null);
  const needle = fold(filter.trim());
  const filtering = !!needle || !!onlyOn;
  const isOn = (flag: FeatureFlag) => configValue<unknown>(rows, flag.key, flag.fallback) === true;
  const shown = FEATURE_FLAGS.filter(
    (f) =>
      (!onlyOn || onlyOn.has(f.key) || isOn(f)) && (!needle || inWords(f, needle) || inKeys(f, needle)),
  );
  const extraItems = extraGroups.flatMap((g) => g.items);
  const extraOn = (i: GrowthControl) =>
    i.kind === 'switch' ? switchOn(rows, i) : i.kind === 'choice' && !!rows && choiceValue(rows, i) !== i.fallback;
  const extraVisible = (i: GrowthControl) =>
    (!onlyOn || onlyOn.has(i.key) || extraOn(i)) && (!needle || fold(itemText(i)).includes(needle));
  const elsewhere = filtering && onOpenPoints ? POINT_GROUPS.flatMap((g) => g.items).filter(extraVisible) : [];
  const shownCount = shown.length + extraItems.filter(extraVisible).length;
  const onKeys = [...FLAG_LIST.filter(isOn), ...extraItems.filter(extraOn)].map((f) => f.key);
  const baseId = useId();
  // Admin tự mở/gập; bắt đầu hoặc thôi lọc thì xoá hết để mọi nhóm có cờ khớp đều mở (gõ thêm chữ giữ nguyên lựa chọn).
  const [openState, setOpenState] = useState<Record<string, boolean>>({});
  const [detailState, setDetailState] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => openState[id] ?? filtering;
  const groups = FLAG_GROUPS.map((g) => ({
    ...g,
    all: FEATURE_FLAGS.filter((f) => f.group === g.id),
    flags: shown.filter((f) => f.group === g.id),
  })).filter((g) => g.flags.length > 0);
  const failureVisible = !!failure && shown.some((f) => f.key === failure.key && isOpen(f.group));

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
      message: `${flag.description}\n\n${next ? (flag.onWarning ?? 'Có hiệu lực ngay.') : (flag.offWarning ?? DEFAULT_OFF_WARNING)}`,
      confirmLabel: next ? 'Bật' : 'Tắt',
      tone: next ? 'default' : 'danger',
    });
    if (ok) toggle.mutate({ flag, next });
  };

  return (
    <section aria-labelledby="feature-flags-title" data-feature-flags>
      <h2 id="feature-flags-title" className="sr-only">
        Bật/tắt tính năng
      </h2>
      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="Lọc tính năng"
          placeholder="Tìm công tắc, vd đổi rác"
          value={filter}
          onChange={(e) => {
            if (!fold(e.target.value.trim()) !== !needle) setOpenState({});
            setFilter(e.target.value);
          }}
          className={`${INPUT_CLASS} ${TOUCH_H} min-w-0 max-w-md flex-1`}
        />
        <button
          type="button"
          aria-pressed={!!onlyOn}
          disabled={!rows}
          onClick={() => {
            setOpenState({});
            setOnlyOn(onlyOn ? null : new Set(onKeys));
          }}
          className={`${BTN_SECONDARY} shrink-0 aria-pressed:border-forest-600 aria-pressed:bg-forest-50 aria-pressed:text-forest-800`}
        >
          {rows ? `Đang bật (${onKeys.length})` : 'Đang bật'}
        </button>
      </div>
      {filtering && shownCount > 0 && (
        <p data-flags-count className="mt-2 text-xs text-stone-600">
          Hiện {shownCount} tính năng
        </p>
      )}
      {failure && !failureVisible && (
        <div className="mt-2">
          <Notice
            tone="danger"
            role="alert"
          >{`${FEATURE_FLAGS.find((f) => f.key === failure.key)?.label ?? failure.key}: ${failure.text}`}</Notice>
        </div>
      )}
      {elsewhere.length > 0 && (
        <button type="button" data-flags-elsewhere onClick={onOpenPoints} className={`${BTN_LINK} mt-2 text-left text-xs`}>
          Ở tab Điểm Xanh: {elsewhere.map((i) => i.label).join(', ')}
        </button>
      )}
      {filtering && shownCount === 0 && elsewhere.length === 0 && (
        <p role="status" className="mt-3 text-sm text-stone-600">
          {needle
            ? `Không có tính năng nào khớp "${filter.trim()}"${onlyOn ? ' trong các tính năng đang bật' : ''}.`
            : 'Chưa bật tính năng nào.'}
        </p>
      )}
      {(groups.length > 0 || extraGroups.length > 0) && (
        <div hidden={shownCount === 0} className="mt-1.5 divide-y divide-stone-200 rounded-card border border-stone-200 bg-stone-0 px-3 sm:px-4">
          {groups.map((g) => {
            const open = isOpen(g.id);
            const listId = `${baseId}-${g.id}`;
            return (
              <div key={g.id} data-flag-group={g.id}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => setOpenState((s) => ({ ...s, [g.id]: !open }))}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2 text-left"
                  >
                    <span className="min-w-0 text-sm font-semibold text-stone-900">{g.title}</span>
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-stone-600">
                      {rows
                        ? `Đang bật ${g.all.filter(isOn).length}/${g.all.length}`
                        : `${g.all.length} tính năng`}
                      <ChevronDown
                        aria-hidden
                        className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </button>
                </h3>
                <ul
                  id={listId}
                  hidden={!open}
                  className="divide-y divide-stone-100 border-t border-stone-100"
                >
                  {g.flags.map((flag) => {
                    const on = isOn(flag);
                    const busy = toggle.isPending && toggle.variables?.flag.key === flag.key;
                    // Khớp nhờ tên khoá mà chữ trên dòng không có: mở sẵn chi tiết để thấy vì sao khớp.
                    const detail = detailState[flag.key] ?? (!!needle && !inWords(flag, needle));
                    const detailId = `${baseId}-${flag.key}`;
                    return (
                      <li key={flag.key} data-flag={flag.key} className="flex items-start gap-3 py-1.5">
                        {flag.manageIn ? (
                          <span aria-hidden="true" className="inline-block h-6 w-11 shrink-0" />
                        ) : (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            aria-label={flag.label}
                            disabled={!rows || toggle.isPending}
                            onClick={() => void askToggle(flag, !on)}
                            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center sm:min-h-[36px] sm:min-w-[36px]"
                          >
                            <span
                              className={`relative inline-block h-6 w-11 rounded-full transition-colors ${on ? 'bg-forest-600' : 'bg-stone-400'} ${busy ? 'opacity-60' : ''}`}
                            >
                              <span
                                className={`absolute top-0.5 h-5 w-5 rounded-full bg-stone-0 transition-all ${on ? 'left-[22px]' : 'left-0.5'}`}
                              />
                            </span>
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            aria-label={`Chi tiết: ${flag.label}`}
                            aria-expanded={detail}
                            aria-controls={detailId}
                            onClick={() => setDetailState((s) => ({ ...s, [flag.key]: !detail }))}
                            className={`${TOUCH_H} flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-stone-900`}
                          >
                            <span className="min-w-0">{flag.label}</span>
                            <ChevronDown
                              aria-hidden
                              className={`h-4 w-4 shrink-0 text-stone-500 transition-transform ${detail ? 'rotate-180' : ''}`}
                            />
                          </button>
                          {flag.manageIn && (
                            <ToneBadge tone={on ? 'success' : 'neutral'}>
                              {on ? 'Đang bật' : 'Đang tắt'}
                            </ToneBadge>
                          )}
                          <div id={detailId} className="text-xs leading-relaxed text-stone-600">
                            <p className={detail ? '' : 'line-clamp-2'}>{flag.description}</p>
                            {detail && (
                              <p data-flag-keys className="mt-1 break-words text-stone-500">
                                Khoá: {flag.key}.{flag.relatedKeys ? ` ${flag.relatedKeys}` : ''}
                              </p>
                            )}
                          </div>
                          {flag.manageIn &&
                            (onOpenBridge ? (
                              <button
                                type="button"
                                onClick={onOpenBridge}
                                className="mt-1 inline-flex min-h-[44px] items-center text-xs font-medium text-forest-700 underline sm:min-h-[36px]"
                              >
                                {flag.manageIn.label}
                              </button>
                            ) : (
                              <p className="mt-1 text-xs text-stone-600">Bật/tắt ở Cấu hình, mục Nối Zalo.</p>
                            ))}
                          {failure?.key === flag.key && (
                            <div className="mt-1.5">
                              <Notice tone="danger" role="alert">
                                {failure.text}
                              </Notice>
                            </div>
                          )}
                          {savedKey === flag.key && !failure && (
                            <p role="status" className="mt-1 text-xs text-success-fg">
                              Đã lưu.
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {extraGroups.map((g) => {
            const open = isOpen(g.id);
            const listId = `${baseId}-${g.id}`;
            return (
              <div key={g.id} data-growth-group={g.id} hidden={!g.items.some(extraVisible)}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => setOpenState((s) => ({ ...s, [g.id]: !open }))}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2 text-left"
                  >
                    <span className="min-w-0 text-sm font-semibold text-stone-900">{g.title}</span>
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-stone-600">
                      {growthSummary(g, rows)}
                      <ChevronDown
                        aria-hidden
                        className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </button>
                </h3>
                <div id={listId} hidden={!open} className="border-t border-stone-100">
                  {g.description && <p className="pt-2 text-xs text-stone-600">{g.description}</p>}
                  <ul className="divide-y divide-stone-100">
                    <GrowthRows group={g} rows={rows} confirm={confirm} visible={extraVisible} onOpenPoints={onOpenPoints} />
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {dialog}
    </section>
  );
}
