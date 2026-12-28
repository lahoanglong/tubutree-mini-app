'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { parseStoryConfig, STORY_LIMITS, STORY_PARTS, type AssemblyStep, type ProductStoryConfig, type StoryPart, type StoryPhotoCrop } from '@tubutree/shared-types';
import type { ProductDetail as PublicProduct } from '@tubutree/app-core/api/catalog';
import { resolveStoryConfig } from '@tubutree/app-core/commerce/product-story';
import { checkStoryCompleteness } from '@tubutree/app-core/commerce/story-completeness';
import { photoStyle, storyPartHeading, storyPartSteps } from '@tubutree/app-core/commerce/story-parts';
import { ProductStoryShowcase } from '@/components/mini/product-story-showcase';
import { servedImageUrl } from '@/lib/image-src';
import { extractStoryAssets, generateStoryDraft, type ProductDetail, type StoryAssetsResult, type StoryDraftProvider } from '@/lib/product-categories';
import { actionErrorText } from '@/lib/admin-error-text';
import { StoryCompletenessPanel, storyPublication } from './story-completeness-panel';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, FIELD_CLASS, Field, INPUT_CLASS, Notice, TOUCH_H, chipClass } from './ui';

const EMPTY: ProductStoryConfig = { version: 1, enabled: true, scenes: [] };
const IMAGE_URL = /\.(png|jpe?g|webp|gif)(\?.*)?$/i;
const AI_NOTE_MAX = 500;
const PROVIDER_NAME: Record<StoryDraftProvider, string> = { antigravity: 'Antigravity', anthropic: 'Claude', deepseek: 'DeepSeek', gemini: 'Gemini' };
const FULL_CROP: StoryPhotoCrop = { xPct: 0, yPct: 0, wPct: 100 };
const CROP_FIELDS = [
  { key: 'xPct', label: 'Từ mép trái (%)', min: 0, max: 95 },
  { key: 'yPct', label: 'Từ mép trên (%)', min: 0, max: 300 },
  { key: 'wPct', label: 'Bề rộng lấy (%)', min: 5, max: 100 },
] as const;

const parseNumber = (raw: string): number | null => {
  const n = Number(raw.trim().replace(',', '.'));
  return raw.trim() !== '' && Number.isFinite(n) ? n : null;
};
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n * 10) / 10));

/** Đường dẫn lưu cho ảnh thứ `slot` của món: ảnh tải thẳng (base64) trỏ tới endpoint ảnh, API đóng mã `v` lúc lưu; ảnh link giữ nguyên link. */
const photoRef = (productId: string, images: readonly string[], slot: number): string => (images[slot]!.startsWith('data:') ? `/public-image/product/${productId}/${slot}` : images[slot]!);

/** Ảnh vẽ được ngay trong form: ảnh của chính món lấy từ danh sách đang sửa (có thể chưa lưu). Ô không còn thì null. */
function formPhoto(photoUrl: string, productId: string, images: readonly string[]): string | null {
  const own = new RegExp(`^/public-image/product/${productId}/(\\d{1,2})(?:\\?|$)`).exec(photoUrl);
  return own ? (images[Number(own[1])] ?? null) : photoUrl;
}

/** Sản phẩm dạng khách thấy, dựng từ dữ liệu admin, để Live Preview vẽ đúng thành phần của khách. */
function previewProduct(p: ProductDetail): PublicProduct {
  const variations = p.variations ?? [];
  return {
    id: p.id,
    slug: p.slug ?? '',
    brand: p.brand,
    name: p.name,
    shortDesc: p.shortDesc,
    description: p.description,
    images: p.images,
    thumbnail: p.images[0] ?? null,
    basePrice: p.basePrice,
    salePrice: p.salePrice,
    certifications: p.certifications ?? [],
    ingredients: Array.isArray(p.ingredients) ? (p.ingredients as PublicProduct['ingredients']) : null,
    variations: variations.map((v) => ({ id: v.id, sku: '', name: v.name, attributes: {}, retailPrice: p.basePrice, salePrice: null, stock: 1 })),
  };
}

/** Ô số có khoảng: gõ dở ("12.") giữ nguyên chữ đang gõ, vượt khoảng thì kẹp ngay, rời ô thì về đúng giá trị đã lưu. */
function NumberField({ label, name, value, min, max, onCommit }: { label: string; name: string; value: number; min: number; max: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => {
      const n = parseNumber(t);
      return n !== null && within(n, min, max) === value ? t : String(value);
    });
  }, [value, min, max]);
  return (
    <Field label={label}>
      <input
        aria-label={name}
        inputMode="decimal"
        autoComplete="off"
        className={`${INPUT_CLASS} ${TOUCH_H}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseNumber(e.target.value);
          if (n !== null) onCommit(within(n, min, max));
        }}
        onBlur={() => setText(String(value))}
      />
    </Field>
  );
}

/** Ghi vào bước của một phần, tạo cảnh và bước khi chưa có. Tiêu đề khách thấy do `storyPartHeading` quyết, ô `title` chỉ để cấu hình hợp lệ. */
function writePart(c: ProductStoryConfig, part: StoryPart, fn: (s: AssemblyStep) => void) {
  let scene = c.scenes.find((s) => s.kind === 'ingredient_assembly' && s.steps.some((st) => st.part));
  if (!scene) {
    scene = { kind: 'ingredient_assembly', steps: [] };
    // Kịch bản kiểu cũ (vòng cung, điểm chỉ, bước không có phần) không còn chỗ vẽ: bản 5 phần thay hẳn.
    c.scenes = [scene];
  }
  if (scene.kind !== 'ingredient_assembly') return;
  let step = scene.steps.find((s) => s.part === part);
  if (!step) {
    step = { title: storyPartHeading(part), body: '', layers: [], part };
    scene.steps = [...scene.steps.filter((s) => s.part), step].sort((a, b) => STORY_PARTS.indexOf(a.part!) - STORY_PARTS.indexOf(b.part!));
  }
  fn(step);
}

/**
 * Soạn câu chuyện 5 phần và xem trước ngay. Thành phần có kiểm soát: `value` null là "đang dùng bản mẫu",
 * lần sửa đầu tiên chốt bản đó thành cấu hình riêng rồi mới đổi.
 */
export function ProductStoryStudio({
  product,
  value,
  onChange,
  disabled = false,
}: {
  product: ProductDetail;
  value: ProductStoryConfig | null;
  onChange: (next: ProductStoryConfig | null) => void;
  disabled?: boolean;
}) {
  const [mode, setMode] = useState<'phone' | 'desktop'>('phone');
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [found, setFound] = useState<StoryAssetsResult | null>(null);
  const [fullOpen, setFullOpen] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiInfo, setAiInfo] = useState<{ provider: StoryDraftProvider; warnings: string[] } | null>(null);

  const { id: productId, images } = product;
  const preset = useMemo(() => resolveStoryConfig({ slug: product.slug ?? '' }), [product.slug]);
  const current = value ?? preset ?? EMPTY;
  const check = value ? parseStoryConfig(value) : null;
  const preview = useMemo(() => previewProduct(product), [product]);
  const steps = storyPartSteps(current);

  const edit = (fn: (c: ProductStoryConfig) => void) => {
    const next = structuredClone(current);
    fn(next);
    setNote(null);
    onChange(next);
  };
  const setPhoto = (part: StoryPart, photoUrl: string) =>
    edit((c) =>
      writePart(c, part, (s) => {
        if (photoUrl) s.photoUrl = photoUrl;
        else delete s.photoUrl;
        delete s.crop;
      }),
    );

  const extract = useMutation({
    mutationFn: () => {
      const v = link.trim();
      return extractStoryAssets(productId, IMAGE_URL.test(v) ? { imageUrls: [v] } : { pageUrl: v });
    },
    onSuccess: setFound,
  });

  // Bản nháp AI chỉ thay câu chữ của phần AI viết được; ảnh, vùng ảnh và công tắc giữ nguyên. Chưa lưu: admin xem trước rồi tự bấm Lưu.
  const draft = useMutation({
    mutationFn: () => generateStoryDraft(productId, aiNote),
    onSuccess: (r) => {
      setAiInfo({ provider: r.provider, warnings: r.warnings });
      const written = storyPartSteps(r.config);
      edit((c) => {
        for (const part of STORY_PARTS) {
          const body = written[part]?.body;
          if (body) writePart(c, part, (s) => void (s.body = body));
        }
      });
    },
  });

  const previewConfig = useMemo(() => {
    const next = structuredClone(current);
    for (const scene of next.scenes) {
      if (scene.kind !== 'ingredient_assembly') continue;
      for (const s of scene.steps) {
        const src = s.photoUrl && formPhoto(s.photoUrl, productId, images);
        if (src) s.photoUrl = src;
        else delete s.photoUrl;
      }
    }
    return next;
  }, [current, productId, images]);
  const completeness = useMemo(
    () => checkStoryCompleteness(current, { unsaved: value === null, baseline: preset, photoAvailable: (url) => formPhoto(url, productId, images) !== null }),
    [current, value, preset, productId, images],
  );
  const complete = completeness.verdict === 'ready';

  return (
    <fieldset className="min-w-0 space-y-4" disabled={disabled}>
      <legend className="text-sm font-medium text-stone-900">Câu chuyện sản phẩm</legend>
      <p className="text-xs text-stone-600">Năm phần, mỗi phần một ảnh thật và một câu ngắn. Thiếu phần nào thì khách không thấy cả khối.</p>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-800 sm:min-h-0">
          <input
            type="checkbox"
            data-testid="story-enabled"
            checked={current.enabled}
            disabled={disabled}
            onChange={(e) =>
              edit((c) => {
                c.enabled = e.target.checked;
              })
            }
          />
          Bật câu chuyện sản phẩm
        </label>
        {preset && (
          <button
            type="button"
            data-testid="story-load-draft-preset"
            className={BTN_SECONDARY}
            disabled={disabled}
            onClick={() => {
              setNote('Đã nạp bản mẫu ở trạng thái Nháp (chưa bật). Đối chiếu chữ với bao bì, xem thử, rồi bật câu chuyện và bấm Lưu sản phẩm.');
              onChange({ ...preset, enabled: false });
            }}
          >
            Nạp bản mẫu (Nháp)
          </button>
        )}
        {value && (
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={disabled}
            onClick={() => {
              setNote(null);
              onChange(null);
            }}
          >
            {preset ? 'Dùng bản mẫu' : 'Xoá câu chuyện'}
          </button>
        )}
      </div>
      <div className="space-y-2" data-testid="story-ai">
        <label className="block text-sm font-medium text-stone-900" htmlFor={`story-ai-note-${productId}`}>
          Ghi chú cho AI (tuỳ chọn)
        </label>
        <textarea
          id={`story-ai-note-${productId}`}
          className={`${INPUT_CLASS} min-h-[64px]`}
          placeholder="Hạn dùng, cách dùng, ai nên mua…"
          maxLength={AI_NOTE_MAX}
          rows={2}
          value={aiNote}
          disabled={disabled}
          onChange={(e) => setAiNote(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" data-testid="story-ai-generate" className={BTN_PRIMARY} disabled={disabled || draft.isPending} onClick={() => draft.mutate()}>
            {draft.isPending ? 'AI đang soạn…' : '✨ AI viết 5 câu'}
          </button>
          <span className="text-xs text-stone-600">Chỉ điền vào khung bên dưới để xem trước. Chưa lưu cho đến khi bấm Lưu sản phẩm.</span>
        </div>
        {draft.isError && (
          <Notice tone="danger" role="alert">
            {draft.error instanceof Error ? actionErrorText(draft.error) : 'AI chưa soạn được câu chuyện.'}
          </Notice>
        )}
        {aiInfo && !draft.isError && (
          <Notice tone={aiInfo.warnings.length > 0 ? 'warning' : 'info'} role="status">
            <span data-testid="story-ai-result">{PROVIDER_NAME[aiInfo.provider]} đã viết câu cho các phần có dữ liệu, ảnh giữ nguyên. Đối chiếu với bao bì trước khi đăng.</span>
            {aiInfo.warnings.length > 0 && (
              <ul className="mt-1 list-disc pl-5" data-testid="story-ai-warnings">
                {aiInfo.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </Notice>
        )}
      </div>
      {!value && preset && <p className="text-xs text-stone-600">Đang dùng bản mẫu, chưa lưu cấu hình riêng. Sửa bất kỳ mục nào bên dưới để tạo cấu hình riêng.</p>}
      {note && (
        <Notice tone="warning" role="status">
          {note}
        </Notice>
      )}
      {check && !check.ok && (
        <Notice tone="danger" role="alert">
          Cấu hình không hợp lệ: {check.error}.
        </Notice>
      )}

      <div className="space-y-2">
        <div className="text-sm font-medium text-stone-900">Lấy ảnh từ link</div>
        <p className="text-xs text-stone-600">Chỉ dùng ảnh của nhãn hàng, của gian hàng mình, hoặc đã được cho phép.</p>
        <div className="flex flex-wrap gap-2">
          <input aria-label="Link trang sản phẩm hoặc ảnh" className={`${INPUT_CLASS} ${TOUCH_H} min-w-0 flex-1`} placeholder="https://…" maxLength={2048} value={link} onChange={(e) => setLink(e.target.value)} />
          <button type="button" className={BTN_SECONDARY} disabled={disabled || extract.isPending || link.trim() === ''} onClick={() => extract.mutate()}>
            {extract.isPending ? 'Đang lấy…' : 'Lấy ảnh'}
          </button>
        </div>
        {extract.isError && (
          <Notice tone="danger" role="alert">
            {extract.error instanceof Error ? actionErrorText(extract.error) : 'Không lấy được ảnh.'}
          </Notice>
        )}
        {found && found.images.length === 0 && <p className="text-xs text-stone-600">Không tìm thấy ảnh dùng được ở link này.</p>}
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {found?.images
            .filter((im) => im.url.startsWith('https://'))
            .map((im) => (
              <li key={im.url} className="space-y-1 rounded-card border border-stone-200 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- xem trước ảnh ngoài chưa đăng ký, không qua trình tối ưu ảnh */}
                <img src={im.url} alt="" onError={hideBrokenImage} className="h-24 w-full object-contain" />
                <select
                  aria-label="Dùng ảnh này cho phần"
                  data-testid="story-found-use"
                  className={`${FIELD_CLASS} ${TOUCH_H} w-full`}
                  value=""
                  disabled={disabled}
                  onChange={(e) => e.target.value && setPhoto(e.target.value as StoryPart, im.url)}
                >
                  <option value="">Dùng cho…</option>
                  {STORY_PARTS.map((p) => (
                    <option key={p} value={p}>
                      {storyPartHeading(p)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
        </ul>
      </div>

      <ol className="space-y-3">
        {STORY_PARTS.map((part) => {
          const s = steps[part];
          const heading = storyPartHeading(part);
          const src = s?.photoUrl ? formPhoto(s.photoUrl, productId, images) : null;
          const crop = s?.crop ?? FULL_CROP;
          return (
            <li key={part} data-testid="story-part-editor" data-part={part} className="space-y-2 rounded-card border border-stone-200 p-3">
              <div className="text-sm font-medium text-stone-900">{heading}</div>
              <input
                aria-label={`Câu của phần ${heading}`}
                className={`${INPUT_CLASS} ${TOUCH_H}`}
                maxLength={STORY_LIMITS.maxBody}
                value={s?.body ?? ''}
                onChange={(e) => edit((c) => writePart(c, part, (st) => void (st.body = e.target.value)))}
              />
              <div className="flex flex-wrap items-start gap-3">
                <span className="relative block aspect-[4/3] w-32 shrink-0 overflow-hidden rounded-control border border-stone-200 bg-stone-100">
                  {src && (
                    // eslint-disable-next-line @next/next/no-img-element -- ảnh cắt theo vùng, có thể là data URL chưa lưu
                    <img key={src} data-testid="story-part-photo" src={servedImageUrl(src)} alt="" onError={hideBrokenImage} className="absolute h-auto max-w-none" style={photoStyle(s?.crop)} />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <ul className="flex flex-wrap gap-2">
                    {images.map((im, slot) => {
                      const ref = photoRef(productId, images, slot);
                      const on = src === im;
                      return (
                        <li key={`${slot}-${ref}`}>
                          <button type="button" aria-label={`Dùng ảnh ${slot + 1} cho phần ${heading}`} aria-pressed={on} className={`block size-11 overflow-hidden rounded-control border-2 ${on ? 'border-forest-600' : 'border-stone-200'}`} onClick={() => setPhoto(part, ref)}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh nhỏ trong form, có thể là data URL chưa lưu */}
                            <img src={im} alt="" onError={hideBrokenImage} className="size-full object-cover" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {s?.photoUrl && (
                    <button type="button" className={BTN_SMALL} onClick={() => setPhoto(part, '')}>
                      Bỏ ảnh
                    </button>
                  )}
                </div>
              </div>
              {src && (
                <div className="grid grid-cols-3 gap-2">
                  {CROP_FIELDS.map((f) => (
                    <NumberField
                      key={f.key}
                      label={f.label}
                      name={`${f.label}, phần ${heading}`}
                      value={crop[f.key]}
                      min={f.min}
                      max={f.max}
                      onCommit={(n) =>
                        edit((c) =>
                          writePart(c, part, (st) => {
                            const next = { ...crop, [f.key]: n };
                            st.crop = { ...next, xPct: Math.min(next.xPct, 100 - next.wPct) };
                          }),
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="text-sm font-medium text-stone-900">Xem trước</div>
          <button type="button" aria-pressed={mode === 'phone'} className={chipClass(mode === 'phone')} onClick={() => setMode('phone')}>
            Điện thoại
          </button>
          <button type="button" aria-pressed={mode === 'desktop'} className={chipClass(mode === 'desktop')} onClick={() => setMode('desktop')}>
            Máy tính
          </button>
        </div>
        <StoryCompletenessPanel result={completeness} publication={storyPublication(value, complete, complete ? preset : null)} />
        {complete && (
          <>
            <button type="button" data-testid="story-fullscreen-preview" className={BTN_SECONDARY} aria-haspopup="dialog" onClick={() => setFullOpen(true)}>
              Xem thử toàn màn hình
            </button>
            <div
              data-testid="story-preview-frame"
              data-mode={mode}
              className={`mx-auto overflow-hidden rounded-card border border-stone-300 bg-stone-0 p-3 ${mode === 'phone' ? 'w-[375px] max-w-full' : 'w-full'}`}
            >
              <ProductStoryShowcase product={preview} config={previewConfig} />
            </div>
          </>
        )}
      </div>

      {fullOpen && complete && (
        <>
          <ProductStoryShowcase product={preview} config={previewConfig} fullscreen onClose={() => setFullOpen(false)} />
          {!current.enabled && (
            <div data-testid="story-draft-banner" role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] z-[calc(var(--z-dialog)+1)] flex justify-center px-4">
              <span className="rounded-control border border-warning-fg bg-warning-bg px-3 py-1.5 text-sm font-medium text-warning-fg shadow-raised">Bản nháp — chưa hiển thị cho khách</span>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
