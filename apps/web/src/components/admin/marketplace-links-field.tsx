'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MARKETPLACE_LABELS, MARKETPLACE_PLATFORMS, type MarketplaceLink, type MarketplacePlatform } from '@tubutree/app-core/commerce/marketplace-links';
import { apiFetch } from '@/lib/client-api';
import { actionErrorText } from '@/lib/admin-error-text';
import { BTN_SECONDARY, INPUT_CLASS, Notice } from './ui';

interface AdminLinks {
  links: MarketplaceLink[];
  clicks: Partial<Record<MarketplacePlatform, number>>;
}

type Draft = Record<MarketplacePlatform, { url: string; shopName: string }>;

const draftOf = (links: MarketplaceLink[]): Draft =>
  Object.fromEntries(
    MARKETPLACE_PLATFORMS.map((p) => {
      const l = links.find((x) => x.platform === p);
      return [p, { url: l?.url ?? '', shopName: l?.shopName ?? '' }];
    }),
  ) as Draft;

/** Link món trên sàn, lưu riêng với phần còn lại của sản phẩm. Để trống link thì gỡ. */
export function MarketplaceLinksField({ productId }: { productId: string }) {
  const client = useQueryClient();
  const key = ['admin-marketplace-links', productId];
  const path = `/admin/catalog-products/${encodeURIComponent(productId)}/marketplace-links`;
  const q = useQuery({ queryKey: key, queryFn: () => apiFetch<AdminLinks>(path) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation({
    mutationFn: (links: Draft) => apiFetch<AdminLinks>(path, { method: 'PUT', body: { links: MARKETPLACE_PLATFORMS.map((platform) => ({ platform, ...links[platform] })) } }),
    onSuccess: (data) => {
      client.setQueryData(key, data);
      setDraft(null);
    },
  });
  if (!q.data?.links) return null;
  const value = draft ?? draftOf(q.data.links);
  const set = (p: MarketplacePlatform, patch: Partial<Draft[MarketplacePlatform]>) => {
    save.reset();
    setDraft({ ...value, [p]: { ...value[p], ...patch } });
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-stone-800">Link món trên sàn</legend>
      {MARKETPLACE_PLATFORMS.map((p) => (
        <div key={p} className="space-y-1">
          <p className="text-xs text-stone-600">
            {MARKETPLACE_LABELS[p]} · {q.data.clicks[p] ?? 0} lượt bấm
          </p>
          <input type="url" aria-label={`Link ${MARKETPLACE_LABELS[p]}`} placeholder="https://" maxLength={1000} value={value[p].url} onChange={(e) => set(p, { url: e.target.value })} className={INPUT_CLASS} />
          <input type="text" aria-label={`Tên gian ${MARKETPLACE_LABELS[p]}`} placeholder="Tên gian hàng" maxLength={120} value={value[p].shopName} onChange={(e) => set(p, { shopName: e.target.value })} className={INPUT_CLASS} />
        </div>
      ))}
      {save.isError && <Notice tone="danger" role="alert">{actionErrorText(save.error)}</Notice>}
      {save.isSuccess && <Notice tone="success" role="status">Đã lưu link sàn.</Notice>}
      <button type="button" disabled={!draft || save.isPending} onClick={() => save.mutate(value)} className={BTN_SECONDARY}>
        {save.isPending ? 'Đang lưu…' : 'Lưu link sàn'}
      </button>
    </fieldset>
  );
}
