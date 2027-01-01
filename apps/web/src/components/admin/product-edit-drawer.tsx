'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { parseStoryConfig, type ProductStoryConfig } from '@tubutree/shared-types';
import { getAdminProduct, patchAdminProduct, type CategoryOption, type ProductDetail, type ProductPatch } from '@/lib/product-categories';
import { formatVnd } from '@/lib/format-vnd';
import { variationLabel } from '@/lib/variation-label';
import { ImageUrlField } from './image-url-field';
import { ProductStoryStudio } from './product-story-studio';
import { MarketplaceLinksField } from './marketplace-links-field';
import { SideDrawer, useSideDrawerClose } from './side-drawer';
import { useToastedMessage } from './admin-toast';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLASS, ListSkeleton, Notice, TOUCH_H, chipClass } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const MAX_IMAGES = 8;
const errText = (e: unknown, fallback: string) => (e instanceof Error ? actionErrorText(e) : fallback);

// Câu chuyện trỏ ảnh của món theo số thứ tự. Form giữ số theo Ô NHẬP (ô trống vẫn chiếm chỗ); Studio và API đếm theo danh sách đã bỏ ô trống.
// Ô đang trống được đẩy lên dải 50+ để Studio không vẽ ảnh kế bên, và trả về đúng ô khi có link mới. API nhận tối đa 40 ảnh và số ô 2 chữ số.
// Số ô ngoài danh sách (ảnh đã mất từ trước) để nguyên: tự bỏ là xoá dữ liệu khi admin không sửa gì ở câu chuyện.
const REMOVED_SLOT = 50;

function mapStorySlots(story: ProductStoryConfig | null, productId: string, map: (slot: number) => number | null): ProductStoryConfig | null {
  if (story === null) return null;
  const own = new RegExp(`^(/public-image/product/${productId}/)(\\d{1,2})(\\?.*)?$`);
  return {
    ...story,
    scenes: story.scenes.map((scene) => {
      if (scene.kind !== 'ingredient_assembly') return scene;
      return {
        ...scene,
        steps: scene.steps.map((step) => {
          const m = step.photoUrl ? own.exec(step.photoUrl) : null;
          if (!m) return step;
          const slot = map(Number(m[2]));
          if (slot !== null) return { ...step, photoUrl: `${m[1]}${slot}${m[3] ?? ''}` };
          const { photoUrl: _photo, crop: _crop, ...rest } = step;
          return rest;
        }),
      };
    }),
  };
}

const filledSlots = (images: readonly string[]) => images.flatMap((url, i) => (url.trim() ? [i] : []));

const toSavedSlots = (story: ProductStoryConfig | null, productId: string, images: readonly string[]) => {
  const filled = filledSlots(images);
  return mapStorySlots(story, productId, (field) => (filled.includes(field) ? filled.indexOf(field) : field < images.length ? REMOVED_SLOT + field : field));
};

const toFieldSlots = (story: ProductStoryConfig | null, productId: string, images: readonly string[]) => {
  const filled = filledSlots(images);
  return mapStorySlots(story, productId, (saved) => (saved >= REMOVED_SLOT ? saved - REMOVED_SLOT : (filled[saved] ?? saved)));
};

const dropRemovedPhotos = (story: ProductStoryConfig | null, productId: string) => mapStorySlots(story, productId, (slot) => (slot >= REMOVED_SLOT ? null : slot));

/**
 * Sửa một sản phẩm. Tên và giá không sửa ở đây vì đồng bộ Pancake ghi đè hai chỗ này mỗi lần chạy; ảnh, mô tả, ẩn/hiện,
 * nổi bật, danh mục là phần của Tubu Tree. Hàng của đối tác thì đối tác tự sửa ảnh và mô tả qua bản nháp để chờ duyệt.
 */
export function ProductEditDrawer({
  id,
  categories,
  onClose,
  onSaved,
}: {
  id: string;
  categories: CategoryOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const q = useQuery({ queryKey: ['admin-product', id], queryFn: () => getAdminProduct(id) });
  const [dirty, setDirty] = useState(false);
  // Mở lại từ cache cũ thì react-query trả bản cũ ngay rồi tải lại nền: chờ bản tải xong mới dựng form, nếu không form giữ chữ/danh mục cũ.
  // Đã dựng thì giữ nguyên dù về sau có lần tải lại nền (sau khi lưu), để không mất chữ đang gõ.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (q.data && !q.isFetching) setReady(true);
  }, [q.data, q.isFetching]);
  // Nút Lưu/Đóng sống trong chân dính của ngăn kéo nhưng đọc trạng thái của form: form đưa chúng vào ô này bằng portal.
  const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
  const showForm = !!q.data && ready;
  return (
    <SideDrawer title={q.data?.name ?? 'Sản phẩm'} onClose={onClose} dirty={dirty} footer={showForm ? <div ref={setFooterSlot} /> : undefined}>
      {(q.isLoading || (q.data && !ready)) && <ListSkeleton label="Đang tải sản phẩm" rows={4} className="h-14" />}
      {q.isError && <Notice tone="danger" role="alert">{errText(q.error, 'Không tải được sản phẩm.')}</Notice>}
      {q.data && ready && <Form product={q.data} categories={categories} footerSlot={footerSlot} onSaved={onSaved} onDirtyChange={setDirty} />}
    </SideDrawer>
  );
}

function Form({
  product: live,
  categories,
  footerSlot,
  onSaved,
  onDirtyChange,
}: {
  product: ProductDetail;
  categories: CategoryOption[];
  footerSlot: HTMLElement | null;
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const formId = useId();
  const reasonId = useId();
  const requestClose = useSideDrawerClose();
  // Bản gốc của các trường sửa được, chốt lúc dựng form và chỉ đổi khi lưu thành công. So với `live` thì lần tải lại nền (mutation nào cũng làm cũ
  // khoá admin) làm mọi trường khác nhau và Lưu ghi đè lại những gì người khác vừa đổi mà admin không đụng tới.
  const [product, setBase] = useState<ProductDetail>(live);
  const [images, setImages] = useState<string[]>(product.images);
  const [description, setDescription] = useState(product.description);
  const [shortDesc, setShortDesc] = useState(product.shortDesc ?? '');
  const [isActive, setIsActive] = useState(product.isActive);
  const [isFeatured, setIsFeatured] = useState(product.isFeatured);
  const [categoryIds, setCategoryIds] = useState<string[]>(product.categoryIds);
  const [story, setStory] = useState<ProductStoryConfig | null>(product.storyConfig ?? null);
  const [youtube, setYoutube] = useState((product.youtubeVideos ?? []).join('\n'));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const emptiedAtSend = useRef<number[]>([]);
  useEffect(() => setMsg(null), [images, description, shortDesc, isActive, isFeatured, categoryIds, story, youtube]);
  // "Đã lưu." lên toast để thấy cả khi ngăn đã cuộn xa; lỗi giữ trong chân dính, nằm ngay cạnh nút Lưu và đứng yên tới khi sửa xong.
  const inlineMsg = useToastedMessage(msg, { successOnly: true });

  const locked = product.partnerOwned;
  const cleanImages = images.map((s) => s.trim()).filter(Boolean);
  const showBlocked = !product.isActive && product.cannotShowReason !== null;

  // Chỉ gửi phần khách sửa: gửi cả trường không đổi thì ghi đè chữ mà đồng bộ Pancake vừa cập nhật sau lúc mở màn này.
  const patch: ProductPatch = {};
  if (!locked) {
    if (JSON.stringify(cleanImages) !== JSON.stringify(product.images)) patch.images = cleanImages;
    if (description !== product.description) patch.description = description;
    if ((shortDesc.trim() || null) !== (product.shortDesc?.trim() || null)) patch.shortDesc = shortDesc.trim() || null;
    const youtubeLinks = youtube.split('\n').map((s) => s.trim()).filter(Boolean);
    if (JSON.stringify(youtubeLinks) !== JSON.stringify(product.youtubeVideos ?? [])) patch.youtubeVideos = youtubeLinks;
  }
  if (isActive !== product.isActive) patch.isActive = isActive;
  if (isFeatured !== product.isFeatured) patch.isFeatured = isFeatured;
  if (JSON.stringify([...categoryIds].sort()) !== JSON.stringify([...product.categoryIds].sort())) patch.categoryIds = categoryIds;
  // Câu chuyện trỏ ảnh theo ô: thay ảnh tại chỗ thì gửi kèm để API đóng lại mã ảnh, không thì khách mất cả khối.
  const studioStory = toSavedSlots(story, product.id, images);
  const sentStory = dropRemovedPhotos(studioStory, product.id);
  // API từ chối cả lần lưu khi câu chuyện trỏ ô không còn ảnh, nên chỉ gửi kèm theo ảnh khi mọi ô đều còn.
  const ownSlots = [...JSON.stringify(sentStory).matchAll(new RegExp(`/public-image/product/${product.id}/(\\d+)`, 'g'))].map((m) => Number(m[1]));
  const storyFollowsImages = patch.images !== undefined && ownSlots.length > 0 && ownSlots.every((slot) => slot < cleanImages.length);
  if (storyFollowsImages || JSON.stringify(sentStory) !== JSON.stringify(product.storyConfig ?? null)) patch.storyConfig = sentStory;
  const changed = Object.keys(patch).length > 0;
  // Cấu hình sai thì API từ chối 400: chặn ngay ở nút Lưu để admin thấy lỗi ở Story Studio thay vì sau khi bấm.
  const storyError = (() => {
    if (sentStory === null) return null;
    const r = parseStoryConfig(sentStory);
    return r.ok ? null : r.error;
  })();
  const storyInvalid = storyError !== null;
  // Nút Lưu khoá thì nói lý do ngay cạnh nút (lỗi chi tiết ở Story Studio nằm xa, dưới phần cuộn). Sau khi lưu xong đã có "Đã lưu.".
  const lockReason = storyError !== null ? `Chưa lưu được: cấu hình câu chuyện không hợp lệ (${storyError}). Sửa ở mục Câu chuyện sản phẩm.` : !changed && !msg?.ok ? 'Chưa có thay đổi nào để lưu.' : null;
  const studioProduct = useMemo(() => ({ ...product, images: images.map((s) => s.trim()).filter(Boolean) }), [product, images]);
  useEffect(() => onDirtyChange(changed), [changed, onDirtyChange]);

  const save = useMutation({
    mutationFn: (sent: ProductPatch) => patchAdminProduct(product.id, sent),
    onSuccess: (saved, sent) => {
      // API trả link YouTube đã chuẩn hoá (bỏ trùng, cùng một dạng): hiện lại đúng bản đã lưu.
      const savedYoutube = saved?.youtubeVideos ?? sent.youtubeVideos;
      setBase((b) => ({ ...b, ...sent, ...(savedYoutube ? { youtubeVideos: savedYoutube } : {}) }));
      // Đã lưu việc bỏ ảnh khỏi một phần thì form cũng quên ô đó, không thì ảnh dán vào ô trống sau này tự gắn lại vào phần cũ.
      if (sent.storyConfig !== undefined) {
        const emptied = emptiedAtSend.current;
        setStory((now) => mapStorySlots(now, product.id, (field) => (emptied.includes(field) ? null : field)));
      }
      if (savedYoutube) setYoutube(savedYoutube.join('\n'));
      setMsg({ ok: true, text: 'Đã lưu.' });
      onSaved();
    },
    onError: (e) => setMsg({ ok: false, text: errText(e, 'Không lưu được sản phẩm.') }),
  });

  const setImage = (i: number, v: string) => setImages((prev) => prev.map((x, j) => (j === i ? v : x)));
  const toggleCat = (cid: string) => setCategoryIds((prev) => (prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]));

  return (
    <form
      id={formId}
      className="space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (save.isPending || !changed || storyInvalid) return;
        emptiedAtSend.current = images.flatMap((url, i) => (url.trim() ? [] : [i]));
        save.mutate(patch);
      }}
    >
      <div className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm text-stone-700">
        <div>
          <span className="text-stone-500">Tên: </span>
          {product.name}
        </div>
        <div>
          <span className="text-stone-500">Giá: </span>
          {formatVnd(product.salePrice ?? product.basePrice)}
        </div>
        {/* Lấy từ `live`, không từ bản chốt của form: tồn đổi theo đơn và đồng bộ, không phải thứ đang sửa. */}
        {live.webStock && (
          <div className="mt-2" data-testid="product-web-stock">
            <div className="text-stone-500">Tồn kho trên web (chỉ xem):</div>
            {live.webStock.length === 0 ? (
              <p>Món này chưa có phân loại.</p>
            ) : (
              <ul>
                {live.webStock.map((v, _i, all) => {
                  const label = variationLabel(v.name, all.length, live.name);
                  return (
                    <li key={v.id} className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {label ? `${label} · SKU ${v.sku}` : 'Số lượng'}
                        {!v.isActive && ' (đang tắt)'}
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-stone-900">{v.stock.toLocaleString('vi-VN')}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        <p className="mt-1 text-xs text-stone-600">
          {product.partnerOwned
            ? 'Hàng của đối tác: đối tác tự sửa tên, giá, ảnh và mô tả. Ở đây chỉ ẩn/hiện, nổi bật và danh mục.'
            : product.managedByPancake
              ? 'Tên và giá lấy từ Pancake, sửa bên Pancake. Ở đây sửa ảnh, mô tả và cách hiển thị.'
              : 'Tên và giá chưa sửa được ở đây.'}
        </p>
      </div>

      {!locked && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-stone-900">Ảnh sản phẩm (ảnh đầu là ảnh đại diện)</legend>
          {images.map((img, i) => (
            <ImageUrlField key={i} label={`Ảnh ${i + 1}`} value={img} onChange={(v) => setImage(i, v)} />
          ))}
          {images.length < MAX_IMAGES && (
            <button type="button" onClick={() => setImages((p) => [...p, ''])} className={BTN_SECONDARY}>
              Thêm ảnh
            </button>
          )}
          <label className="block text-sm text-stone-700">
            Mô tả ngắn
            <input value={shortDesc} maxLength={400} onChange={(e) => setShortDesc(e.target.value)} className={`${INPUT_CLASS} ${TOUCH_H} mt-1`} />
          </label>
          <label className="block text-sm text-stone-700">
            Mô tả
            <textarea value={description} maxLength={6000} rows={6} onChange={(e) => setDescription(e.target.value)} className={`${INPUT_CLASS} ${TOUCH_H} mt-1`} />
          </label>
          <label className="block text-sm text-stone-700">
            Video YouTube (mỗi dòng một link, tối đa 6)
            <textarea
              value={youtube}
              rows={3}
              maxLength={2000}
              placeholder="https://youtu.be/…"
              data-testid="product-youtube-videos"
              onChange={(e) => setYoutube(e.target.value)}
              className={`${INPUT_CLASS} ${TOUCH_H} mt-1`}
            />
            <span className="mt-1 block text-xs text-stone-500">
              Video hiện ở trang sản phẩm trên web, khách bấm mới phát. Mini App không nhúng YouTube.
              {(product.fileVideoCount ?? 0) > 0 && ` Sản phẩm còn ${product.fileVideoCount} video từ Pancake, sửa bên Pancake.`}
            </span>
          </label>
          {product.managedByPancake && (
            <p className="text-xs text-stone-500">
              Lưu ý: ảnh bạn gỡ, thêm hoặc xếp lại ở đây được giữ qua các lần đồng bộ. Khi Pancake đổi ảnh, ảnh Pancake lên trước, ảnh bạn thêm xếp sau, ảnh đã gỡ không quay lại. Pancake có mô tả thật từ 40 ký tự thì mô tả ở đây bị thay, trừ khi mô tả ở đây đã từ 80 ký tự (đồng bộ không bao giờ đè; muốn sửa thì sửa tại đây). Pancake để
              trống thì giữ nguyên bản của bạn. Danh mục đã chọn ở đây thì đồng bộ không đổi; sản phẩm chưa có danh mục sẽ được điền theo bản đồ nhóm hàng Pancake.
            </p>
          )}
        </fieldset>
      )}

      <div className="space-y-2">
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-800 sm:min-h-0">
          <input type="checkbox" checked={isActive} disabled={locked} onChange={(e) => setIsActive(e.target.checked)} />
          Đang bán (hiện trên Mini App và web)
        </label>
        {locked && <p className="text-xs text-stone-500">Hàng của đối tác bật hoặc tắt qua gian hàng và luồng duyệt.</p>}
        {showBlocked && !isActive && <p className="text-xs text-warning-fg">Chưa bật bán được: {product.cannotShowReason}</p>}
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-800 sm:min-h-0">
          <input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} />
          Sản phẩm nổi bật
        </label>
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-stone-900">Danh mục</div>
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => {
            const on = categoryIds.includes(c.id);
            // Mục có mục con không nhận thêm sản phẩm; nếu dữ liệu cũ đã nằm ở đó thì vẫn cho gỡ.
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                disabled={!!c.hasChildren && !on}
                onClick={() => toggleCat(c.id)}
                className={`${chipClass(on)} disabled:opacity-50`}
              >
                {c.name}
              </button>
            );
          })}
        </div>
        {categories.some((c) => c.hasChildren) && (
          <p className="mt-1 text-xs text-stone-600">Mục có mục con không nhận sản phẩm: chọn một mục con của nó.</p>
        )}
      </div>

      <MarketplaceLinksField productId={product.id} />

      <ProductStoryStudio
        product={studioProduct}
        value={studioStory}
        onChange={(next) => setStory(toFieldSlots(next, product.id, images))}
      />

      {footerSlot &&
        createPortal(
          <>
            {inlineMsg && (
              <div className="mb-2">
                <Notice tone={inlineMsg.ok ? 'success' : 'danger'} role={inlineMsg.ok ? 'status' : 'alert'}>{inlineMsg.text}</Notice>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" form={formId} disabled={save.isPending || !changed || storyInvalid} aria-describedby={lockReason ? reasonId : undefined} className={BTN_PRIMARY}>
                {save.isPending ? 'Đang lưu…' : 'Lưu'}
              </button>
              <button type="button" onClick={requestClose} className={BTN_SECONDARY}>
                Đóng
              </button>
              <p id={reasonId} data-testid="save-lock-reason" role="status" className="min-w-0 flex-1 basis-40 text-xs text-stone-600 empty:hidden">
                {lockReason}
              </p>
            </div>
          </>,
          footerSlot,
        )}
    </form>
  );
}
