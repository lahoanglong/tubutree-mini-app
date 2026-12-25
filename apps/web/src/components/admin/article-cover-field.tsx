'use client';

import { useEffect, useRef, useState } from 'react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { ImageDropZone } from '@/app/admin/image-drop-zone';
import { isCloudinaryConfigured, uploadToCloudinary } from '@/components/account/cloudinary-upload';
import { ArticleCoverError, COVER_MIN_WIDTH, prepareArticleCover } from '@/components/account/prepare-for-cloudinary';
import { Field, INPUT_CLASS } from '@/components/admin/ui';

const REFUSED: Record<ArticleCoverError['reason'], string> = {
  type: 'Chỉ nhận ảnh JPEG, PNG hoặc WebP.',
  size: 'Ảnh quá lớn (tối đa 20MB). Chọn ảnh nhỏ hơn.',
  small: `Ảnh cần rộng ít nhất ${COVER_MIN_WIDTH}px để không bị vỡ. Chọn ảnh lớn hơn.`,
  broken: 'Không mở được ảnh này. Chọn ảnh khác.',
};
const UPLOAD_FAILED = 'Chưa tải được ảnh lên. Kiểm tra mạng rồi thử lại, hoặc dán link ảnh.';

/** Ảnh bìa và chữ tả ảnh. Cột ảnh chỉ lưu link, nên bản web chưa bật kho ảnh thì chỉ còn ô dán link; tải lỗi thì báo, ảnh đang có giữ nguyên. */
export function ArticleCoverField({
  cover,
  alt,
  saved,
  disabled,
  onChange,
  onUploadingChange,
}: {
  cover: string;
  alt: string;
  /** Ảnh và chữ tả ở bản máy chủ đang giữ. */
  saved: { cover: string; alt: string };
  disabled: boolean;
  onChange: (patch: { coverImage?: string; coverAlt?: string }) => void;
  onUploadingChange: (uploading: boolean) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const latest = useRef({ cover, alt });
  useEffect(() => {
    latest.current = { cover, alt };
  }, [cover, alt]);

  const onFile = async (file: File) => {
    if (lock.current) return;
    lock.current = true;
    const before = latest.current;
    setError(null);
    setUploading(true);
    onUploadingChange(true);
    try {
      const url = await uploadToCloudinary(await prepareArticleCover(file));
      if (!url) {
        setError(UPLOAD_FAILED);
        return;
      }
      // Chữ tả của ảnh cũ sai với ảnh mới nên xoá; chữ gõ trong lúc chờ tải, hoặc gõ sẵn khi ảnh đã lưu chưa đổi, là của ảnh mới nên giữ.
      const typedAhead = before.cover === saved.cover && before.alt !== saved.alt;
      const oldAlt = before.cover.trim() !== '' && latest.current.alt === before.alt && !typedAhead;
      onChange({ coverImage: url, ...(oldAlt ? { coverAlt: '' } : {}) });
    } catch (e) {
      setError(e instanceof ArticleCoverError ? REFUSED[e.reason] : UPLOAD_FAILED);
    } finally {
      lock.current = false;
      setUploading(false);
      onUploadingChange(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-stone-700">Ảnh bìa (cần có mới đăng được)</span>
      {cover.startsWith('https://') && (
        // eslint-disable-next-line @next/next/no-img-element -- xem trước ảnh bìa, nguồn ngoài
        <img
          key={cover}
          src={cover}
          alt=""
          loading="lazy"
          decoding="async"
          onError={hideBrokenImage}
          className="aspect-video w-full max-w-sm rounded-control border border-stone-200 object-cover"
        />
      )}
      {isCloudinaryConfigured() && (
        <ImageDropZone
          label="Ảnh bìa"
          pickLabel={uploading ? 'Đang tải ảnh…' : cover ? 'Đổi ảnh' : 'Tải ảnh lên'}
          hint={`JPEG, PNG hoặc WebP, rộng ít nhất ${COVER_MIN_WIDTH}px. Khung ngang 16:9, phần dư bị cắt.`}
          busy={uploading}
          disabled={disabled}
          onFile={(f) => void onFile(f)}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-danger-fg">
          {error}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Link ảnh bìa" hint="Tải ảnh lên thì link tự điền. Có sẵn link https thì dán vào đây.">
          <input
            className={INPUT_CLASS}
            type="url"
            inputMode="url"
            value={cover}
            maxLength={2000}
            disabled={uploading}
            onChange={(e) => {
              setError(null);
              onChange({ coverImage: e.target.value });
            }}
            placeholder="https://…"
          />
        </Field>
        <Field label="Chữ thay thế ảnh" hint="Tả ngắn ảnh cho người dùng trình đọc màn hình. Có ảnh thì phải tả mới đăng được.">
          <input className={INPUT_CLASS} value={alt} maxLength={200} onChange={(e) => onChange({ coverAlt: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}
