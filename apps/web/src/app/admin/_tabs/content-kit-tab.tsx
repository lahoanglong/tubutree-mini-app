'use client';

import { useId, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getContentKit, saveContentKit, type ContentKitFaq } from '@/lib/admin-client';
import { ProductPicker } from '@/components/admin/product-picker';
import type { PickedItem } from '@/components/admin/search-picker';
import { BTN_LINK, BTN_LINK_DANGER, BTN_PRIMARY, FIELD_CLASS, ListSkeleton, INPUT_CLASS, TOUCH_H } from '@/components/admin/ui';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { CARD_CLASS } from './shared';

// ── Content Kit CTV (bài mẫu/USP/FAQ/media per-sản phẩm) ──
// Emoji trong caption mẫu là nội dung CTV sẽ đăng, không phải biểu tượng giao diện: viết bằng mã escape để bánh cóc emoji chỉ bắt icon.
const CAPTION_PLACEHOLDER = 'Mình đang dùng sản phẩm này, ưng lắm! Mua qua {link} nhé {ten_ctv} \u{1F33F}';

export function ContentKitTab() {
  const [pickedProduct, setPickedProduct] = useState<PickedItem | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin-content-kit', loadedId],
    queryFn: () => getContentKit(loadedId as string),
    enabled: !!loadedId,
  });

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Soạn bộ nội dung theo sản phẩm</h2>
        <p className="mb-2 text-xs text-stone-500">
          Chọn sản phẩm bằng cách gõ tên (không cần dấu) hoặc SKU. Trong caption dùng{' '}
          <code>{'{ten_ctv}'}</code> và <code>{'{link}'}</code> — hệ thống sẽ tự chèn tên CTV + link giới thiệu khi CTV xem.
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <ProductPicker mode="product" label="Chọn sản phẩm cho bộ nội dung" value={pickedProduct} onChange={setPickedProduct} className="min-w-[14rem] flex-1" />
          <button
            onClick={() => pickedProduct && setLoadedId(pickedProduct.id)}
            disabled={!pickedProduct}
            className={BTN_PRIMARY}
          >
            Tải
          </button>
        </div>
      </div>

      {loadedId && q.isLoading && <ListSkeleton label="Đang tải bộ nội dung" rows={3} className="h-20" />}
      {loadedId && q.isError && <p className="text-sm text-danger-fg">{loadErrorText(q.error)}</p>}
      {loadedId && q.isSuccess && (
        <ContentKitEditor key={loadedId} productId={loadedId} initial={q.data} />
      )}
    </div>
  );
}

function ContentKitEditor({
  productId,
  initial,
}: {
  productId: string;
  initial: { captions: string[]; usps: string[]; faqs: ContentKitFaq[] | null; videoUrls: string[] } | null;
}) {
  const qc = useQueryClient();
  const uid = useId();
  const [captions, setCaptions] = useState((initial?.captions ?? []).join('\n'));
  const [usps, setUsps] = useState((initial?.usps ?? []).join('\n'));
  const [videoUrls, setVideoUrls] = useState((initial?.videoUrls ?? []).join('\n'));
  const [faqs, setFaqs] = useState<ContentKitFaq[]>(initial?.faqs ?? []);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const toLines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

  const save = useMutation({
    mutationFn: () =>
      saveContentKit(productId, {
        captions: toLines(captions),
        usps: toLines(usps),
        videoUrls: toLines(videoUrls),
        faqs: faqs.filter((f) => f.q.trim() && f.a.trim()),
      }),
    onSuccess: () => {
      setMsg({ ok: true, text: 'Đã lưu bộ nội dung!' });
      void qc.invalidateQueries({ queryKey: ['admin-content-kit', productId] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const setFaq = (i: number, patch: Partial<ContentKitFaq>) =>
    setFaqs((fs) => fs.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  const field = `${FIELD_CLASS} ${TOUCH_H} grow basis-40`;

  return (
    <div className={CARD_CLASS}>
      <div className="mb-2 break-all text-sm font-medium text-stone-900">Sản phẩm: {productId}</div>

      <label htmlFor={`${uid}-captions`} className="mb-1 block text-xs font-medium text-stone-600">Bài mẫu (mỗi dòng 1 caption)</label>
      <textarea
        id={`${uid}-captions`}
        value={captions}
        onChange={(e) => setCaptions(e.target.value)}
        rows={5}
        placeholder={CAPTION_PLACEHOLDER}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <label htmlFor={`${uid}-usps`} className="mb-1 block text-xs font-medium text-stone-600">USP / điểm bán hàng (mỗi dòng 1 ý)</label>
      <textarea
        id={`${uid}-usps`}
        value={usps}
        onChange={(e) => setUsps(e.target.value)}
        rows={3}
        placeholder={'Nguyên liệu tự nhiên'}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <label htmlFor={`${uid}-videos`} className="mb-1 block text-xs font-medium text-stone-600">Video URL (mỗi dòng 1 link)</label>
      <textarea
        id={`${uid}-videos`}
        value={videoUrls}
        onChange={(e) => setVideoUrls(e.target.value)}
        rows={2}
        placeholder={'https://...'}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <div className="mb-1 text-xs font-medium text-stone-600">FAQ (câu hỏi thường gặp)</div>
      <div className="space-y-1">
        {faqs.map((f, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <input
              placeholder="Câu hỏi"
              aria-label={`Câu hỏi ${i + 1}`}
              value={f.q}
              maxLength={300}
              onChange={(e) => setFaq(i, { q: e.target.value })}
              className={field}
            />
            <input
              placeholder="Câu trả lời"
              aria-label={`Câu trả lời ${i + 1}`}
              value={f.a}
              maxLength={2000}
              onChange={(e) => setFaq(i, { a: e.target.value })}
              className={field}
            />
            <button onClick={() => setFaqs((fs) => fs.filter((_, idx) => idx !== i))} className={`${BTN_LINK_DANGER} text-xs`}>
              Xoá
            </button>
          </div>
        ))}
      </div>
      <button
        onClick={() => setFaqs((fs) => [...fs, { q: '', a: '' }])}
        className={`${BTN_LINK} mt-1 text-sm`}
      >
        + Thêm FAQ
      </button>

      <div className="mt-3">
        <button
          onClick={() => { setMsg(null); save.mutate(); }}
          disabled={save.isPending}
          className={BTN_PRIMARY}
        >
          {save.isPending ? 'Đang lưu…' : 'Lưu bộ nội dung'}
        </button>
        {msg && <span className={`ml-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
