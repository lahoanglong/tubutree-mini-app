import { MAX_IMAGE_BYTES } from '@/lib/image-compress';

/** Cạnh dài khi nén ảnh trước khi tải lên Cloudinary: ảnh chụp điện thoại vài MB không cần gửi nguyên bản qua mạng di động. */
const UPLOAD_MAX_DIM = 1600;
const UPLOAD_QUALITY = 0.82;
/** JPEG nhỏ hơn mức này và cạnh dài vừa thì gửi nguyên, nén lại chỉ làm xấu thêm. */
const UPLOAD_KEEP_BYTES = 500 * 1024;

function decodeImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh'));
    reader.onload = (e) => {
      const src = e.target?.result as string;
      if (!src) return reject(new Error('Tệp rỗng'));
      const img = new Image();
      img.onerror = () => reject(new Error('Không tải được ảnh'));
      img.onload = () => resolve(img);
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

/** Nền trắng vì JPEG không có độ trong suốt; null khi không có canvas 2D. */
function renderJpeg(img: HTMLImageElement, maxDim: number, quality: number): string | null {
  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    if (width > height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/jpeg';
  const bin = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Bản gửi lên Cloudinary, cùng hành vi `prepareForCloudinary` của Mini App. Chỉ JPEG lớn mới nén: PNG/WebP/GIF giữ nguyên
 * (nền trong suốt, QR, logo), và mọi lỗi giải mã (HEIC, ảnh quá lớn, không có canvas) cũng gửi nguyên file để Cloudinary
 * tự xử lý thay vì báo lỗi cho khách.
 */
export async function prepareForCloudinary(file: File): Promise<Blob> {
  if (file.type !== 'image/jpeg') return file;
  try {
    const img = await decodeImage(file);
    if (file.size <= UPLOAD_KEEP_BYTES && Math.max(img.width, img.height) <= UPLOAD_MAX_DIM) return file;
    const dataUrl = renderJpeg(img, UPLOAD_MAX_DIM, UPLOAD_QUALITY);
    return dataUrl ? dataUrlToBlob(dataUrl) : file;
  } catch {
    return file;
  }
}

const COVER_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Ảnh bìa tràn khung bài 768px; hẹp hơn mức này thì vỡ nét ở máy tính. */
export const COVER_MIN_WIDTH = 800;

export class ArticleCoverError extends Error {
  constructor(readonly reason: 'type' | 'size' | 'small' | 'broken') {
    super(reason);
    this.name = 'ArticleCoverError';
  }
}

/**
 * Ảnh bìa bài Cẩm nang trước khi tải lên. Khác `prepareForCloudinary`: ảnh này công khai cho mọi khách và cho thẻ chia sẻ, nên tệp sai loại, quá cỡ, quá hẹp
 * hay hỏng thì từ chối kèm lý do thay vì gửi nguyên; PNG và WebP nặng cũng nén sang JPEG.
 */
export async function prepareArticleCover(file: File): Promise<Blob> {
  if (!COVER_TYPES.has(file.type)) throw new ArticleCoverError('type');
  if (file.size > MAX_IMAGE_BYTES) throw new ArticleCoverError('size');
  let img: HTMLImageElement;
  try {
    img = await decodeImage(file);
  } catch {
    throw new ArticleCoverError('broken');
  }
  if (img.width < COVER_MIN_WIDTH) throw new ArticleCoverError('small');
  if (file.size <= UPLOAD_KEEP_BYTES && img.width <= UPLOAD_MAX_DIM) return file;
  // Giới hạn theo chiều rộng: thu theo cạnh dài thì ảnh dọc của điện thoại ra hẹp hơn mức tối thiểu ở trên.
  const maxDim = Math.round(UPLOAD_MAX_DIM * Math.max(1, img.height / img.width));
  const dataUrl = renderJpeg(img, maxDim, UPLOAD_QUALITY);
  return dataUrl ? dataUrlToBlob(dataUrl) : file;
}
